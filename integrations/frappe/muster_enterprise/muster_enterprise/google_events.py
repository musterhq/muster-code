"""Bounded, read-only Gmail and Google Chat event readers for one employee grant."""

import re
import time
from datetime import datetime, timezone

import frappe

from muster_enterprise import api, google

READONLY = {
    "gmail": "https://www.googleapis.com/auth/gmail.readonly",
    "gchat": "https://www.googleapis.com/auth/chat.messages.readonly",
}
CHAT = "https://chat.googleapis.com/v1/"
LIMIT = 20
ID_PAGE, ID_PAGES = 500, 4  # Gmail lists ids newest first; page ids (cheap) so the oldest unread come first.
WINDOW_MS = 7 * 86_400_000
SKEW_MS = 5 * 60_000
SPACE = re.compile(r"spaces/[A-Za-z0-9][A-Za-z0-9_-]{0,63}")
HEX = re.compile(r"[a-fA-F0-9]{1,32}")


def _now_ms():
    return int(time.time() * 1000)


def _clean(value, size):
    if not isinstance(value, str):
        return ""
    text = "".join(ch if ch.isprintable() else " " for ch in value)
    return " ".join(text.split())[:size]


def _balanced(text):
    depth = 0
    for ch in text:
        depth += {"(": 1, ")": -1}.get(ch, 0)
        if depth < 0:
            return False
    return depth == 0


def _scope(service, scope):
    google._require(isinstance(scope, str) and scope == scope.strip() and 0 < len(scope) <= 200
                    and scope.isprintable())
    if service == "gchat":
        google._require(SPACE.fullmatch(scope))
    else:
        google._require(not set(scope) & set("{}\"") and _balanced(scope))


def _grant(user, workspace, service):
    # Server-side identity only: the scheduler sets the session user; no browser header is read.
    google._require(service in READONLY and isinstance(user, str) and isinstance(workspace, str))
    site = api.settings()
    google._require(user and user != "Guest" and frappe.session.user == user
                    and frappe.db.get_value("User", user, "enabled"))
    row = next((r for r in api.workspaces(user) if r.name == workspace), None)
    google._require(row and row.get("enabled", 1) and getattr(row, "allow_" + service, None)
                    and google.SCOPES.get(service) == READONLY[service] and google.configured(service))
    record = google._lookup(site, user, workspace, service)
    google._require(google._active(record, service))
    return site, record


def eligible(user, workspace, service):
    try:
        _grant(user, workspace, service)
        return True
    except Exception:
        return False


def _ms(value):
    if isinstance(value, str) and re.fullmatch(r"\d{1,15}", value):
        return int(value)
    if isinstance(value, str):
        match = re.fullmatch(r"(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(\.\d+)?Z", value)
        if match:
            stamp = datetime.strptime(match[1], "%Y-%m-%dT%H:%M:%S").replace(tzinfo=timezone.utc)
            return int(stamp.timestamp() * 1000) + int(((match[2] or ".0")[1:] + "000")[:3])
    return None


def _gmail_ids(scope, since, read):
    """Matching message ids, oldest first. Gmail returns newest first, so taking only the first page would
    skip the oldest messages of a burst for good once the cursor passes them."""
    ids, token = [], None
    for _ in range(ID_PAGES):
        # after: takes whole seconds. Start one second early so a message in the same second as the cursor is
        # not lost; poll's millisecond filter and the event request key drop anything already seen.
        params = dict(q="(%s) after:%d" % (scope, since // 1000 - 1), maxResults=ID_PAGE,
                      fields="messages/id,nextPageToken,resultSizeEstimate")
        if token:
            params["pageToken"] = token
        listing = read(google.MAIL, **params)
        for match in listing.get("messages") or []:
            key = isinstance(match, dict) and match.get("id")
            if isinstance(key, str) and HEX.fullmatch(key) and key not in ids:
                ids.append(key)
        token = listing.get("nextPageToken")
        if not (isinstance(token, str) and token):
            break
    return ids[::-1]


def _gmail(scope, since, read):
    rows = []
    for key in _gmail_ids(scope, since, read)[:LIMIT]:
        msg = read(google.MAIL + "/" + key, format="metadata", metadataHeaders=["From", "Subject"],
                   fields="id,threadId,internalDate,snippet,payload/headers")
        if not isinstance(msg, dict) or msg.get("id") != key:
            continue
        headers = (msg.get("payload") or {}).get("headers") or []
        head = {h.get("name", "").lower(): h.get("value") for h in headers if isinstance(h, dict)
                and isinstance(h.get("name"), str)}
        thread = msg.get("threadId")
        subject, snippet = _clean(head.get("subject"), 300), _clean(msg.get("snippet"), 700)
        rows.append(dict(id=key, sender=_clean(head.get("from"), 200),
                         text=_clean(" — ".join(p for p in (subject, snippet) if p), 1000),
                         created_ms=_ms(msg.get("internalDate")),
                         thread=thread if isinstance(thread, str) and HEX.fullmatch(thread) else ""))
    return rows


def _gchat(scope, since, read):
    # chat.messages.readonly cannot call spaces.get; Google enforces membership on messages.list.
    after = datetime.fromtimestamp(since / 1000, timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%fZ")
    # Oldest first after the cursor, so a burst is read in order and nothing is skipped.
    listing = read(CHAT + scope + "/messages", pageSize=LIMIT, orderBy="createTime asc",
                   filter='createTime > "%s"' % after,
                   fields="messages(name,sender(name,displayName),text,createTime,thread(name))")
    own = re.compile(re.escape(scope) + r"/(messages|threads)/[A-Za-z0-9._-]{1,128}")
    rows = []
    for msg in (listing.get("messages") or [])[:LIMIT]:
        key = isinstance(msg, dict) and msg.get("name")
        if not (isinstance(key, str) and own.fullmatch(key) and "/messages/" in key) or any(r["id"] == key for r in rows):
            continue
        sender = msg.get("sender") if isinstance(msg.get("sender"), dict) else {}
        thread = (msg.get("thread") or {}).get("name") if isinstance(msg.get("thread"), dict) else ""
        rows.append(dict(id=key, sender=_clean(sender.get("displayName") or sender.get("name"), 200),
                         text=_clean(msg.get("text"), 1000), created_ms=_ms(msg.get("createTime")),
                         thread=thread if isinstance(thread, str) and own.fullmatch(thread) and "/threads/" in thread else ""))
    return rows


def poll(user, workspace, service, scope, since_ms):
    now = _now_ms()
    google._require(service in READONLY)
    _scope(service, scope)
    google._require(type(since_ms) is int and 0 <= since_ms <= now)
    since = max(since_ms, now - WINDOW_MS)
    site, record = _grant(user, workspace, service)
    refresh = frappe.get_doc(google.DOCTYPE, record.name).get_password("refresh_token")
    token = google._tokens(service, grant_type="refresh_token", refresh_token=refresh)["access_token"]

    def verify():
        # Drop any snapshot, then confirm tenant, user, workspace, grant and client are unchanged.
        frappe.db.rollback()
        current, live = _grant(user, workspace, service)
        google._require(current.site_id == site.site_id and live.name == record.name)

    def read(url, **params):
        verify()
        return google._call("GET", url, headers={"Authorization": "Bearer " + token}, params=params)

    rows = (_gmail if service == "gmail" else _gchat)(scope, since, read)
    verify()
    # ">=" as in event_watch: an unprocessed message in the cursor's millisecond is kept; the request key
    # drops the one already summarised.
    rows = [r for r in rows if isinstance(r["created_ms"], int) and since <= r["created_ms"] <= now + SKEW_MS]
    return sorted(rows, key=lambda r: (r["created_ms"], r["id"]))[:LIMIT]

"""Private Muster Chat history for answered Mattermost @Muster threads, one chat per Mattermost thread root.

``record(user, workspace, root, request, reply)`` runs only after ``mattermost_threads._send`` confirmed the bot's
reply. It re-verifies the session user, the exact route (channel, employee's Mattermost id, bot id), both posts
and their shared root, the workspace opt-ins, and a live private channel whose members are exactly the bot and
the employee. It then writes, with zero units, the employee's request (no author) and the bot reply (author
``Muster``) into one private chat, keeping the Mattermost timestamps and order. Per-post keys make it idempotent.
It sends nothing, spends nothing, and touches neither the existing Inbox claim nor Hindsight publication.
Timestamps are stored in the Frappe system timezone. The first meaningful task title (e.g. ``TASK-2026-00005``)
stays when later requests in the thread are flow or chatter.

Grants: an authenticated interactive request (session user is the employee) uses ``providers._grant``; background
work without a web request uses ``providers._worker_grant``. Both keep every live check.

Backfill: ``record(..., backfill=True)`` mirrors a past confirmed pair (e.g. after the history opt-in). Both posts
are re-read via the provider and must match the given posts exactly; the request must be the employee's own
human explicit ``@muster`` post and the reply the bot's, and every other live check still applies. Only the
original ``create_at`` is used for the opt-in timestamp check. Backfill only writes history; old posts never reach
the live action workers, which keep their own freshness checks.

Bridge identity (for api/inbox owners):
- ``is_bridge(chat)``: the chat title starts with ``TITLE_PREFIX`` *and* its conversation UUID carries a keyed
  tag over (site, owner, workspace). User-chosen UUIDs cannot pass by accident.
- ``allowed(user, workspace, chat)``: True only for a bridge chat the user may see now (fresh row, route, opt-ins,
  live membership, clean rows). Callers keep a chat when ``not is_bridge(c) or allowed(user, workspace, c)``.
- No duplicate Inbox: skip agent rows whose ``conversation`` is in ``bridge_keys(user, workspace)``; the existing
  "mattermost-thread" claim stays the single Inbox item per reply.
- No replay: never send a bridge chat's rows as model context, and refuse new posts into it (``is_bridge``).
"""
import datetime
import hashlib
import hmac
import json
import re
import time
import uuid

import frappe

KIND = "MattermostHistory"
AUTHOR = "Muster"
TITLE_PREFIX = "Mattermost · "
TASK_ID = re.compile(r"(?<![\w-])([A-Z][A-Z0-9]{1,9}(?:-\d{1,9}){1,3})(?![\w-])")
UUID4 = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}")
CLEAN_FIELDS = ("record_id", "record_type", "document_id", "orders_used", "revisions_used", "personal_used")


def _secret():
    from frappe.utils.password import get_encryption_key
    key = get_encryption_key()
    if not (isinstance(key, str) and key):
        raise frappe.PermissionError
    return key.encode()


def _mac(parts):
    return hmac.new(_secret(), json.dumps(parts).encode(), hashlib.sha256).digest()


def conversation(site_id, user, workspace, channel, root):
    """Stable UUID v4 for one thread root, scoped to site, employee and workspace, with two keyed tags."""
    raw = bytearray(hashlib.sha256(json.dumps([KIND, site_id, user, workspace, channel, root]).encode()).digest()[:8])
    raw[6] = raw[6] & 0x0F | 0x40
    raw += _mac(["bridge", site_id, user, workspace, raw.hex()])[:4]
    raw += _mac(["route", site_id, user, workspace, channel, raw[:8].hex()])[:4]
    raw[8] = raw[8] & 0x3F | 0x80
    return str(uuid.UUID(bytes=bytes(raw)))


def _tagged(value, site_id, user, workspace, channel=None):
    if not (isinstance(value, str) and UUID4.fullmatch(value)):
        return False
    raw = uuid.UUID(value).bytes
    head = raw[:8].hex()
    bridge = bytearray(_mac(["bridge", site_id, user, workspace, head])[:4])
    bridge[0] = bridge[0] & 0x3F | 0x80
    if not hmac.compare_digest(bytes(bridge), raw[8:12]):
        return False
    return channel is None or hmac.compare_digest(
        _mac(["route", site_id, user, workspace, channel, head])[:4], raw[12:16])


def _title(message):
    found = TASK_ID.search(message if isinstance(message, str) else "")
    return TITLE_PREFIX + (found.group(1) if found else "Thread")


def _meaningful(title):
    return bool(isinstance(title, str) and title.startswith(TITLE_PREFIX)
                and TASK_ID.fullmatch(title[len(TITLE_PREFIX):]))


def _key(site_id, user, workspace, channel, root, post, role):
    from muster_enterprise import policy
    return policy.request_key(site_id, user, workspace, KIND, [channel, root, post, role])


def _when(ms):
    """Mattermost epoch milliseconds as a naive datetime in the Frappe system timezone."""
    from zoneinfo import ZoneInfo
    zone = ZoneInfo(frappe.utils.get_system_timezone())
    return datetime.datetime.fromtimestamp(ms / 1000, datetime.timezone.utc).astimezone(zone).replace(tzinfo=None)


def _int(value):
    return isinstance(value, int) and not isinstance(value, bool) and value > 0


def _posts_ok(data, route, root, request, reply):
    from muster_enterprise import mattermost_threads as mt
    channel = route["channel"]
    if not (isinstance(request, dict) and isinstance(reply, dict) and mt._id(root)):
        return False
    if not (mt._id(request.get("id")) and request.get("user_id") == route["mattermost_user"]
            and request.get("channel_id") == channel and (request.get("root_id") or request["id"]) == root
            and request.get("root_id", "") in ("", root) and not request.get("delete_at") and not request.get("type")
            and _int(request.get("create_at")) and request["create_at"] > route["since_ms"]
            and isinstance(request.get("message"), str) and request["message"].strip()):
        return False
    return bool(mt._id(reply.get("id")) and reply["id"] != request["id"] and reply.get("user_id") == data["bot_id"]
                and reply.get("channel_id") == channel and reply.get("root_id") == root
                and not reply.get("delete_at") and _int(reply.get("create_at"))
                and reply["create_at"] >= request["create_at"]
                and isinstance(reply.get("message"), str) and reply["message"].strip())


def _grant(user, workspace):
    """Interactive grant for the authenticated employee's own web request; worker grant only without a request."""
    from muster_enterprise import providers
    if getattr(frappe.local, "request", None) is not None:
        if not user or user in ("Guest", "Administrator") or frappe.session.user != user:
            raise frappe.PermissionError
        return providers._grant(workspace, "mattermost")
    return providers._worker_grant(workspace)


def _originals(reader, data, route, root, request, reply):
    """Backfill: both posts re-read via the provider, identical to the given pair, human request, bot reply."""
    from muster_enterprise import mattermost_threads as mt
    found = reader.post(request["id"]), reader.post(reply["id"])
    if not all(item and mt._fingerprint(item) == mt._fingerprint(given) for item, given in zip(found, (request, reply))):
        return False
    original, answer = found
    props = original.get("props") if isinstance(original.get("props"), dict) else {}
    return bool(_posts_ok(data, route, root, original, answer) and original["user_id"] != data["bot_id"]
                and not any(props.get(f) for f in mt.AUTOMATED) and mt.TRIGGER.search(original["message"])
                and answer["create_at"] <= int(time.time() * 1000) + 60_000)


def _live(site, user, workspace, data, route, units=0, posts=None):
    """Fresh employee grant, same Mattermost account, bot identity and an exact two-member private channel."""
    from muster_enterprise import mattermost_threads as mt
    granted, target, headers, verify = _grant(user, workspace)
    if getattr(granted, "site_id", None) != site.site_id:
        return False
    host, *approved = target.split("|")
    token = mt._bot_token(data)
    if not token:
        return False
    reader = mt._Client(host, headers)
    bot = mt._Client(host, {"Authorization": "Bearer " + token, "Accept": "application/json"})
    me, channel = route["mattermost_user"], route["channel"]
    verify()
    if not (mt._checks(site, user, workspace, units, data, route, me, channel, approved, reader, bot)
            and mt._private_pair(bot, channel, me, data["bot_id"])):
        return False
    if posts is not None:
        if not _originals(reader, data, route, *posts):
            return False
        verify()
    return True


def _route(user, workspace):
    from muster_enterprise import mattermost_threads as mt
    data = mt._config()
    route = mt._route(data, user, workspace) if data else None
    return (data, route) if route else (None, None)


def record(user, workspace, root, request, reply, live=None, backfill=False):
    """Write the confirmed request/reply pair into the private thread chat. True when present afterwards.

    ``backfill=True`` accepts a past pair only after the provider re-reads and matches both posts."""
    try:
        return _record(user, workspace, root, request, reply, live, backfill is True)
    except Exception:
        frappe.db.rollback()
        frappe.clear_last_message()
        return False


def _record(user, workspace, root, request, reply, live, backfill=False):
    from muster_enterprise import api, mattermost_inbox
    if backfill and live:
        return False
    if not user or user in ("Guest", "Administrator") or frappe.session.user != user:
        return False
    data, route = _route(user, workspace)
    if not route or not _posts_ok(data, route, root, request, reply):
        return False
    site = frappe.get_single("Muster Settings")
    row = mattermost_inbox.eligible(site, user, workspace, 0)
    if not row or row.name != workspace:
        return False
    posts = (root, request, reply) if backfill else None
    if not (live() if live else _live(site, user, workspace, data, route, posts=posts)):
        return False
    frappe.db.rollback()
    if not mattermost_inbox.eligible(site, user, workspace, 0) or _route(user, workspace) != (data, route):
        return False
    channel = route["channel"]
    chat = conversation(site.site_id, user, workspace, channel, root)
    thread = api._thread(site, user, workspace, chat)
    prior_title = frappe.db.get_value("Muster Chat", dict(owner=user, workspace=workspace, site_id=site.site_id,
                                                          conversation=chat, chat_key=thread), "chat_title")
    title = prior_title if _meaningful(prior_title) else _title(request["message"])
    pairs = ((request, None, "request", 4000), (reply, AUTHOR, "reply", 3000))
    for post, author, role, limit in pairs:
        key = _key(site.site_id, user, workspace, channel, root, post["id"], role)
        prior = frappe.db.get_value("Muster Message", {"request_key": key},
                                    ["owner", "workspace", "conversation", "author"], as_dict=True)
        if prior:
            if (prior.owner, prior.workspace, prior.conversation, prior.author or None) != (user, workspace, thread, author):
                frappe.db.rollback()
                return False
            continue
        api._touch_chat(site, user, row, chat, thread, title, "robot")
        api._insert(workspace, "Agent", post["message"][:limit], key, author=author, units=0, conversation=thread)
        name = frappe.db.get_value("Muster Message", {"request_key": key}, "name")
        when = _when(post["create_at"])
        frappe.db.set_value("Muster Message", name, {"creation": when, "modified": when, "sent_day": when.date()},
                            update_modified=False)
    last = _when(max(request["create_at"], reply["create_at"]))
    found = frappe.db.get_value("Muster Chat", dict(owner=user, workspace=workspace, site_id=site.site_id,
                                                     conversation=chat, chat_key=thread), "name")
    if not found:
        frappe.db.rollback()
        return False
    frappe.db.set_value("Muster Chat", found, {"last_turn": last, "chat_title": title},
                        update_modified=False)
    frappe.db.commit()
    return True


def _field(thread, name):
    return thread.get(name) if isinstance(thread, dict) else getattr(thread, name, None)


def is_bridge(thread):
    """Bridge chat identity: Mattermost title prefix plus a valid keyed tag for (site, owner, workspace)."""
    try:
        title, value = _field(thread, "chat_title") or _field(thread, "title"), _field(thread, "conversation") or _field(thread, "id")
        workspace = _field(thread, "workspace")
        if not (isinstance(title, str) and title.startswith(TITLE_PREFIX) and isinstance(workspace, str)):
            return False
        owner = _field(thread, "owner") or frappe.session.user
        site_id = _field(thread, "site_id") or frappe.get_single("Muster Settings").site_id
        return _tagged(value, site_id, owner, workspace)
    except Exception:
        frappe.clear_last_message()
        return False


def bridge_keys(user, workspace):
    """Chat keys (``Muster Message.conversation``) of this user's bridge chats, for Inbox and context exclusion."""
    try:
        site = frappe.get_single("Muster Settings")
        rows = frappe.get_all("Muster Chat", filters=dict(owner=user, workspace=workspace, site_id=site.site_id,
                                                          chat_title=["like", TITLE_PREFIX + "%"]),
                              fields=["owner", "workspace", "site_id", "conversation", "chat_key", "chat_title"],
                              limit_page_length=0)
    except Exception:
        frappe.clear_last_message()
        return set()
    return {r.get("chat_key") for r in rows if is_bridge(r) and r.get("chat_key")}


def allowed(user, workspace, thread, live=True):
    """True only for a bridge chat this user may see now. Any doubt or revocation returns False."""
    try:
        return bool(_allowed(user, workspace, thread, live))
    except Exception:
        frappe.db.rollback()
        frappe.clear_last_message()
        return False


def _allowed(user, workspace, thread, live):
    from muster_enterprise import api, mattermost_inbox
    if not user or user in ("Guest", "Administrator") or frappe.session.user != user or not is_bridge(thread):
        return False
    site = frappe.get_single("Muster Settings")
    value = _field(thread, "conversation") or _field(thread, "id")
    if _field(thread, "workspace") != workspace or (_field(thread, "owner") or user) != user:
        return False
    fresh = frappe.db.get_value("Muster Chat", dict(owner=user, workspace=workspace, site_id=site.site_id,
                                                     conversation=value),
                                ["name", "owner", "workspace", "site_id", "conversation", "chat_key", "chat_title"],
                                as_dict=True)
    if not fresh or not is_bridge(fresh) or fresh.chat_key != api._thread(site, user, workspace, value):
        return False
    if fresh.owner != user or fresh.workspace != workspace or fresh.site_id != site.site_id:
        return False
    _, member, row = api.access(workspace, "Agent")
    if member != user or row.name != workspace:
        return False
    data, route = _route(user, workspace)
    if not route or not _tagged(value, site.site_id, user, workspace, route["channel"]):
        return False
    if not mattermost_inbox.eligible(site, user, workspace, 0):
        return False
    rows = frappe.get_all("Muster Message", filters={"conversation": fresh.chat_key, "workspace": workspace},
                          fields=["owner", "visibility", "author", "units", "request_key", *CLEAN_FIELDS],
                          limit_page_length=0)
    if not rows or not all(r.get("owner") == user and r.get("visibility") == "Agent" and r.get("request_key")
                           and not r.get("units") and (r.get("author") or None) in (None, AUTHOR)
                           and not any(r.get(f) for f in CLEAN_FIELDS) for r in rows):
        return False
    return not live or _live(site, user, workspace, data, route)

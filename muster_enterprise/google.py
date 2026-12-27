"""Per-employee OAuth. Only the browser callback is dispatched directly."""

import base64
import hashlib
import json
import re
import secrets
from datetime import timedelta
from urllib.parse import urlencode, urlsplit

import frappe

from muster_enterprise import api

DOCTYPE = "Muster Connection"
SCOPES = {
    "gmail": "https://www.googleapis.com/auth/gmail.readonly",
    "drive": "https://www.googleapis.com/auth/drive.metadata.readonly",
    "gchat": "https://www.googleapis.com/auth/chat.messages.readonly",
}
AUTH = "https://accounts.google.com/o/oauth2/v2/auth"
TOKEN = "https://oauth2.googleapis.com/token"
REVOKE = "https://oauth2.googleapis.com/revoke"
SEARCHABLE = ("gmail", "drive")
MAIL = "https://gmail.googleapis.com/gmail/v1/users/me/messages"
FILES = "https://www.googleapis.com/drive/v3/files"
CALLBACK = "/api/method/muster_enterprise.google.callback"
LOCAL_ORIGIN = "http://127.0.0.1:18278"
LOCAL_ACCOUNTS = "http://127.0.0.1:18234/live/accounts"
FORWARDED = ("HTTP_FORWARDED", "HTTP_X_FORWARDED_FOR", "HTTP_X_FORWARDED_HOST", "HTTP_X_FORWARDED_PROTO",
             "HTTP_X_FORWARDED_PORT", "HTTP_X_FORWARDED_SERVER", "HTTP_X_FORWARDED_SCHEME", "HTTP_X_REAL_IP",
             "HTTP_X_ORIGINAL_HOST", "HTTP_X_URL_SCHEME")


def _require(value):
    if not value:
        frappe.throw("Connection unavailable. Check your account and permissions.", frappe.PermissionError)


def _client(service):
    prefix = "muster_google_" + service + "_client_"
    return frappe.conf.get(prefix + "id"), frappe.conf.get(prefix + "secret")


def _local():
    return frappe.conf.get("muster_google_local_consent") is True and frappe.conf.get("muster_google_origin") == LOCAL_ORIGIN


def configured(service=None):
    origin = frappe.conf.get("muster_google_origin") or ""
    parts = urlsplit(origin)
    if frappe.conf.get("muster_google_enabled") != 1:
        return False
    if not _local() and (not isinstance(origin, str) or parts.scheme != "https" or not parts.hostname
                         or parts.username or parts.password or parts.path or parts.query or parts.fragment):
        return False
    if service is None:
        return any(configured(key) for key in SCOPES)
    key = service.lower()
    return key in SCOPES and all(_client(key))


def _access(workspace, service):
    site, user, row = api.access(workspace, "Connections")
    _require(row.name == workspace and configured(service) and getattr(row, "allow_" + service))
    return site, user, row


def _key(site, user, workspace, service):
    value = json.dumps([site.site_id, user, workspace, service])
    return hashlib.sha256(value.encode()).hexdigest()


def _lookup(site, user, workspace, service, lock=False):
    filters = dict(connection_key=_key(site, user, workspace, service), site_id=site.site_id,
                   employee=user, workspace=workspace, service=service)
    return frappe.db.get_value(DOCTYPE, filters, ["name", "connected", "client_id"],
                               as_dict=True, for_update=lock)


def _active(record, service):
    return bool(record and record.connected and record.client_id == _client(service)[0])


def status(user, row):
    site = api.settings()
    return {key: bool(configured(key) and getattr(row, "allow_" + key)
                      and _active(_lookup(site, user, row.name, key), key)) for key in SCOPES}


def _redirect():
    return frappe.conf["muster_google_origin"] + CALLBACK


def _delete(name):
    # Frappe also removes encrypted fields from __Auth. No recoverable trash copy.
    frappe.delete_doc(DOCTYPE, name, ignore_permissions=True, delete_permanently=True)


def connect(workspace, service):
    service = service.lower()
    site, user, _ = _access(workspace, service)
    existing = _lookup(site, user, workspace, service, lock=True)
    if existing:
        _require(not existing.connected)
        _delete(existing.name)
    state = secrets.token_urlsafe(32)
    verifier = secrets.token_urlsafe(48)
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")
    client, _ = _client(service)
    frappe.get_doc(dict(doctype=DOCTYPE, connection_key=_key(site, user, workspace, service),
                        workspace=workspace, employee=user, service=service, client_id=client,
                        site_id=site.site_id, state_hash=hashlib.sha256(state.encode()).hexdigest(),
                        expires_at=frappe.utils.now_datetime() + timedelta(minutes=5),
                        code_verifier=verifier, connected=0)).insert(ignore_permissions=True)
    params = dict(client_id=client, redirect_uri=_redirect(), response_type="code", state=state,
                  scope=SCOPES[service], access_type="offline", prompt="consent select_account",
                  include_granted_scopes="false", code_challenge=challenge, code_challenge_method="S256")
    return dict(site_id=site.site_id, url=AUTH + "?" + urlencode(params))


def _http(method, url, **kwargs):
    import requests

    # Never return Google error bodies, auth codes, request URLs or token values.
    with requests.Session() as client:
        client.trust_env = False
        response = client.request(method, url, timeout=(3, 10), allow_redirects=False, **kwargs)
        if response.status_code != 200:
            raise OSError("Google request failed")
        return response.json() if response.content else {}


def _call(method, url, **kwargs):
    try:
        return _http(method, url, **kwargs)
    except (OSError, ValueError):
        frappe.throw("Google could not complete this request. Check your connection.")


def _tokens(service, **grant):
    client, secret = _client(service)
    result = _call("POST", TOKEN, data=dict(client_id=client, client_secret=secret, **grant))
    _require(result.get("access_token") and result.get("scope", "").split() == [SCOPES[service]])
    return result


def _same_origin():
    if not _local():
        return True
    request = getattr(frappe, "request", None)
    environ = getattr(request, "environ", None)
    return bool(isinstance(environ, dict) and not any(key in environ for key in FORWARDED)
                and environ.get("wsgi.url_scheme") == "http" and environ.get("HTTP_HOST") == "127.0.0.1:18278"
                and environ.get("SERVER_NAME") == "127.0.0.1" and str(environ.get("SERVER_PORT")) == "18278"
                and environ.get("REMOTE_ADDR") == "127.0.0.1")


def _browser_access(doc):
    site = api.settings()
    user = frappe.session.user
    _require(user and user != "Guest" and user == doc.employee and site.site_id == doc.site_id
             and frappe.db.get_value("User", user, "enabled") and configured(doc.service)
             and doc.client_id == _client(doc.service)[0]
             and doc.connection_key == _key(site, user, doc.workspace, doc.service))
    row = next((r for r in api.workspaces(user) if r.name == doc.workspace), None)
    _require(row and getattr(row, "allow_" + doc.service))


@frappe.whitelist(methods=["GET"])
def callback(state: str, code: str = "", error: str = ""):
    # The browser's Frappe login must match the original bearer identity.
    _require(_same_origin() and isinstance(state, str) and re.fullmatch(r"[a-zA-Z0-9_-]{43}", state))
    digest = hashlib.sha256(state.encode()).hexdigest()
    name = frappe.db.get_value(DOCTYPE, {"state_hash": digest}, "name", for_update=True)
    _require(name)
    doc = frappe.get_doc(DOCTYPE, name)
    _browser_access(doc)
    _require(not doc.connected and doc.state_hash == digest)
    expired = not doc.expires_at > frappe.utils.now_datetime()
    verifier = doc.get_password("code_verifier")
    doc.state_hash = doc.code_verifier = ""
    doc.save(ignore_permissions=True)
    # Consume state even if consent is denied, expired, or the exchange fails.
    frappe.db.commit()
    if expired:
        frappe.respond_as_web_page(
            "Connection request expired",
            "This sign-in link expired. Return to Muster and start the connection again.",
            http_status_code=410, indicator_color="orange",
            primary_action=LOCAL_ACCOUNTS if _local() else None,
            primary_label="Open Muster accounts" if _local() else None)
        return
    if error or not code:
        frappe.respond_as_web_page("Not connected", "Return to Muster to try again.")
        return
    result = _tokens(doc.service, grant_type="authorization_code", code=code,
                     redirect_uri=_redirect(), code_verifier=verifier)
    _require(result.get("refresh_token"))
    # Disconnect or a new attempt during exchange invalidates this callback.
    _require(frappe.db.get_value(DOCTYPE, name, "name", for_update=True))
    doc = frappe.get_doc(DOCTYPE, name)
    _browser_access(doc)
    _require(not doc.state_hash and not doc.connected)
    doc.refresh_token = result["refresh_token"]
    doc.connected = 1
    doc.save(ignore_permissions=True)
    frappe.local.flags.commit = True
    frappe.respond_as_web_page("Connected", "Return to Muster to search your account.", success=True)


def disconnect(workspace, service):
    service = service.lower()
    site, user, _ = _access(workspace, service)
    existing = _lookup(site, user, workspace, service, lock=True)
    revoked = True
    if existing:
        token = frappe.get_doc(DOCTYPE, existing.name).get_password("refresh_token") if existing.connected else None
        _delete(existing.name)
        frappe.db.commit()
        if token:
            try:
                _http("POST", REVOKE, data={"token": token})
            except (OSError, ValueError):
                revoked = False
    return dict(site_id=site.site_id, rows=[], revoked=revoked)


def _mail(query, read):
    matches = read(MAIL, q=query, maxResults=5, fields="messages/id")
    rows = []
    for match in matches.get("messages", [])[:5]:
        key = match.get("id", "")
        if not re.fullmatch("[a-fA-F0-9]+", key):
            continue
        msg = read(MAIL + "/" + key, format="metadata", metadataHeaders="Subject",
                   fields="snippet,payload/headers")
        headers = msg.get("payload", {}).get("headers", [])
        title = next((h["value"] for h in headers if h["name"].lower() == "subject"), "(No subject)")
        rows.append(dict(id=key, title=title[:300], body=msg.get("snippet", "")[:500],
                         url="https://mail.google.com/mail/u/0/#all/" + key))
    return rows


def _drive(query, read):
    literal = query.replace("\\", "\\\\").replace("'", "\\'")
    matches = read(FILES, q=f"trashed = false and name contains '{literal}'", pageSize=10,
                   fields="files(id,name,modifiedTime)", spaces="drive")
    return [dict(id=item["id"], title=item["name"][:300], body=item.get("modifiedTime", ""),
                 url="https://drive.google.com/open?id=" + item["id"])
            for item in matches.get("files", [])[:10] if re.fullmatch(r"[A-Za-z0-9_-]+", item.get("id", ""))]


def search(workspace, service, query):
    service = service.lower()
    _require(service in SEARCHABLE)
    site, user, _ = _access(workspace, service)
    _require(isinstance(query, str) and query.strip() and len(query) <= 200)
    record = _lookup(site, user, workspace, service)
    _require(_active(record, service))
    refresh = frappe.get_doc(DOCTYPE, record.name).get_password("refresh_token")
    token = _tokens(service, grant_type="refresh_token", refresh_token=refresh)["access_token"]

    def verify():
        # A read-only request must not keep a MariaDB snapshot or a lock
        # across network I/O. Observe disconnects before returning results.
        frappe.db.rollback()
        current, employee, _ = _access(workspace, service)
        _require(current.site_id == site.site_id and employee == user)
        live = _lookup(current, user, workspace, service)
        _require(_active(live, service) and live.name == record.name)

    def read(url, **params):
        verify()
        return _call("GET", url, headers={"Authorization": "Bearer " + token}, params=params)

    rows = (_mail if service == "gmail" else _drive)(query.strip(), read)
    verify()
    return dict(site_id=site.site_id, rows=rows)

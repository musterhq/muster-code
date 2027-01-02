"""Read-only WhatsApp selected-chat events pushed by the linked Muster gateway.

The gateway signs each event with an HMAC over "<timestamp>.<raw body>" using a site_config secret.
Only explicitly mapped accounts, scopes (one exact chat id each) and participants are accepted. Events
land in a site-private spool partitioned by site, user, workspace, service and scope, and are read back
only by the mapped Frappe user in their own session. Nothing is sent, replied to or exported, the
gateway credential store is never read, and message text is never logged. See ../WHATSAPP_EVENTS.md.
"""
import hashlib
import hmac
import json
import os
import re
import time

import frappe

CONFIG_KEY = "muster_whatsapp_events"
SERVICE = "whatsapp"
SPOOL = "whatsapp_events"
DEFAULT_WINDOW_MS = 300000
MAX_WINDOW_MS = 3600000
TEXT_LIMIT = 4000
BODY_LIMIT = 16384
POLL_LIMIT = 100
EVENT_ID = re.compile(r"[A-Za-z0-9._:-]{1,128}")
JID = re.compile(r"[0-9A-Za-z.:_-]{1,64}@(s\.whatsapp\.net|g\.us|lid)")
SCOPE = re.compile(r"[a-z0-9_-]{1,64}")
SIGNATURE = re.compile(r"v1=([0-9a-f]{64})")


def _now_ms():
    return int(time.time() * 1000)


def _deny():
    raise frappe.PermissionError("WhatsApp event refused")


def _config():
    conf = (getattr(frappe, "conf", None) or {}).get(CONFIG_KEY)
    if not isinstance(conf, dict) or conf.get("enabled") is not True:
        return None
    secret = _secret(conf)
    accounts = conf.get("accounts")
    if not secret or not isinstance(accounts, dict) or not accounts:
        return None
    return conf, secret


def _secret(conf):
    if conf.get("secret_encrypted"):
        try:
            from frappe.utils.password import decrypt
            value = decrypt(conf["secret_encrypted"])
        except Exception:
            return None
    else:
        value = conf.get("secret")
    return value.encode() if isinstance(value, str) and len(value) >= 8 else None


def _window(conf):
    value = conf.get("window_ms", DEFAULT_WINDOW_MS)
    return value if isinstance(value, int) and 0 < value <= MAX_WINDOW_MS else DEFAULT_WINDOW_MS


def _valid_account(account):
    if not (isinstance(account, dict) and account.get("enabled") is True and account.get("service") == SERVICE):
        return False
    if not all(isinstance(account.get(key), str) and account.get(key) for key in ("user", "workspace")):
        return False
    scopes, people = account.get("scopes"), account.get("participants")
    return (isinstance(scopes, dict) and isinstance(people, dict) and scopes and people
            and all(isinstance(k, str) and SCOPE.fullmatch(k) and isinstance(v, str) and JID.fullmatch(v)
                    for k, v in scopes.items())
            and all(isinstance(k, str) and JID.fullmatch(k) and isinstance(v, str) and v.strip()
                    for k, v in people.items()))


def _account_for(conf, user, workspace, service):
    """The single enabled account mapped to this user and workspace, or None (absent or ambiguous)."""
    if service != SERVICE:
        return None
    matches = [a for a in conf["accounts"].values()
               if isinstance(a, dict) and a.get("user") == user and a.get("workspace") == workspace
               and a.get("enabled") is True]
    if len(matches) != 1 or not _valid_account(matches[0]):
        return None
    return matches[0]


def _owner(conf, name):
    """Accounts are usable for push only if their user+workspace mapping is unambiguous."""
    account = conf["accounts"].get(name) if isinstance(name, str) else None
    if not _valid_account(account):
        return None
    return account if _account_for(conf, account["user"], account["workspace"], SERVICE) is account else None


def _spool(user, workspace, service, scope):
    site = getattr(frappe.local, "site", "") or ""
    key = hashlib.sha256("\0".join((site, user, workspace, service, scope)).encode()).hexdigest()
    return frappe.get_site_path("private", SPOOL, key)


def accept(raw, timestamp, signature):
    """Verify and spool one gateway event. True if stored, False if a duplicate; raises when refused."""
    found = _config()
    if not found or not isinstance(raw, (bytes, bytearray)) or not raw or len(raw) > BODY_LIMIT:
        _deny()
    conf, secret = found
    match = SIGNATURE.fullmatch(signature or "") if isinstance(signature, str) else None
    if not (match and isinstance(timestamp, str) and timestamp.isdigit() and len(timestamp) <= 16):
        _deny()
    expected = hmac.new(secret, timestamp.encode() + b"." + bytes(raw), hashlib.sha256).hexdigest()
    if not hmac.compare_digest(expected, match.group(1)):
        _deny()
    if abs(_now_ms() - int(timestamp)) > _window(conf):
        _deny()
    try:
        body = json.loads(bytes(raw).decode("utf-8"))
    except (ValueError, UnicodeDecodeError):
        _deny()
    if not isinstance(body, dict):
        _deny()
    account = _owner(conf, body.get("account"))
    scope, chat, sender = body.get("scope"), body.get("chat"), body.get("sender")
    event_id, text, created = body.get("id"), body.get("text"), body.get("created_ms")
    if not account or not isinstance(scope, str) or account["scopes"].get(scope) != chat:
        _deny()
    if not isinstance(sender, str) or sender not in account["participants"]:
        _deny()
    if not (isinstance(event_id, str) and EVENT_ID.fullmatch(event_id)):
        _deny()
    if not (isinstance(text, str) and text.strip()):
        _deny()
    if not (isinstance(created, int) and not isinstance(created, bool) and 0 < created <= _now_ms() + _window(conf)):
        _deny()
    folder = _spool(account["user"], account["workspace"], SERVICE, scope)
    os.makedirs(folder, mode=0o700, exist_ok=True)
    path = os.path.join(folder, hashlib.sha256(event_id.encode()).hexdigest() + ".json")
    record = {"id": event_id, "sender": account["participants"][sender], "text": text[:TEXT_LIMIT],
              "created_ms": created, "thread": chat, "received_ms": _now_ms()}
    try:
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    except FileExistsError:
        return False
    with os.fdopen(fd, "w", encoding="utf-8") as handle:
        json.dump(record, handle)
    return True


@frappe.whitelist(allow_guest=True, methods=["POST"])
def push():
    """Gateway ingress. Guest-callable only because the HMAC signature is the credential."""
    request = getattr(frappe, "request", None)
    if request is None:
        _deny()
    stored = accept(request.get_data(cache=False), request.headers.get("X-Muster-Timestamp"),
                    request.headers.get("X-Muster-Signature"))
    return {"ok": True, "duplicate": not stored}


def _caller(user):
    session = frappe.session.user
    if not user or session != user or session in ("Guest", "Administrator"):
        return False
    return bool(frappe.db.get_value("User", user, "enabled"))


def eligible(user, workspace, service):
    """True only for the signed-in, enabled user with exactly one enabled mapping for this workspace."""
    found = _config()
    if not found or not _caller(user):
        return False
    return _account_for(found[0], user, workspace, service) is not None


def poll(user, workspace, service, scope, since_ms=0):
    """The caller's own spooled events for one mapped scope, newer than since_ms, oldest first."""
    found = _config()
    if not found or not _caller(user):
        _deny()
    account = _account_for(found[0], user, workspace, service)
    if not account or not isinstance(scope, str) or scope not in account["scopes"]:
        _deny()
    if isinstance(since_ms, bool) or not isinstance(since_ms, int):
        try:
            since_ms = int(since_ms or 0)
        except (TypeError, ValueError):
            _deny()
    chat, folder = account["scopes"][scope], _spool(user, workspace, service, scope)
    if not os.path.isdir(folder):
        return []
    events = []
    for name in os.listdir(folder):
        if not name.endswith(".json"):
            continue
        try:
            with open(os.path.join(folder, name), encoding="utf-8") as handle:
                item = json.load(handle)
        except (OSError, ValueError):
            continue
        if (isinstance(item, dict) and item.get("thread") == chat and isinstance(item.get("created_ms"), int)
                and item["created_ms"] >= since_ms):  # event_watch's cursor is inclusive; the request key dedupes
            events.append({key: item.get(key) for key in ("id", "sender", "text", "created_ms", "thread")})
    events.sort(key=lambda event: (event["created_ms"], event["id"]))
    return events[:POLL_LIMIT]

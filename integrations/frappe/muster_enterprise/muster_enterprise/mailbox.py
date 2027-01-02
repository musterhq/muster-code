"""Employee mailbox access through Frappe's native Email Account, Connected App and Communication.

MUS-SPEC-03-1171B. A mailbox is the caller's own only when an administrator has
configured an Email Account whose email_id is the caller's User email, that the
caller is linked to through User Email, and (for OAuth) whose connected_user is
the caller. Roles never imply ownership; no shared or backend-app token is used.
"""

from urllib.parse import urlsplit
import re
import frappe

from muster_enterprise import api

SERVICES = {"email": "allow_email", "outlook": "allow_outlook"}
MICROSOFT_HOSTS = ("login.microsoftonline.com", "login.live.com")
LIMIT = 20


def _deny():
    frappe.throw("Mailbox unavailable. Check your account and permissions.", frappe.PermissionError)


def _is_outlook(account):
    if account.get("service") == "Outlook.com":
        return True
    if not account.get("connected_app"):
        return False
    uri = frappe.db.get_value("Connected App", account.connected_app, "authorization_uri") or ""
    return urlsplit(uri).hostname in MICROSOFT_HOSTS


def _accounts(user, service):
    if not user or user == "Guest" or user != frappe.session.user or service not in SERVICES:
        return []
    address = (frappe.db.get_value("User", user, "email") or "").strip().lower()
    linked = set(frappe.get_all("User Email", filters={"parent": user}, pluck="email_account"))
    if not address or not linked:
        return []
    # Frappe v15 has no frappe_mail_site field (Frappe Mail accounts arrived in v16).
    meta = frappe.get_meta("Email Account")
    rows = frappe.get_all("Email Account", filters={"name": ["in", sorted(linked)], "enable_incoming": 1},
                          fields=["name", "email_id", "service", "auth_method", "connected_app", "connected_user",
                                  *[f for f in ("backend_app_flow", "frappe_mail_site") if meta.has_field(f)]])
    owned = []
    for account in rows:
        account = frappe._dict(account)
        if (account.email_id or "").strip().lower() != address:
            continue
        if account.auth_method == "OAuth":
            if account.backend_app_flow or account.connected_user != user or not account.connected_app:
                continue
        elif service == "outlook":
            continue
        if (service == "outlook") != _is_outlook(account):
            continue
        if not frappe.has_permission("Email Account", "read", doc=account.name, user=user):
            continue
        owned.append(account)
    return owned


def _mail_site(account):
    site = (account.get("frappe_mail_site") or "").strip().rstrip("/")
    if (account.get("service") == "Frappe Mail" and account.get("auth_method") == "OAuth"
            and re.fullmatch(r"https://(?:[a-z0-9][a-z0-9-]{0,62}\.)+[a-z]{2,63}",site)):
        return site
    return ""


def origin(user, row):
    if not getattr(row, "allow_email", 0):
        return ""
    accounts = [a for a in _accounts(user,"email") if a.auth_method == "OAuth"]
    return _mail_site(accounts[0]) if len(accounts) == 1 else ""


def _token(account, user):
    if account.auth_method != "OAuth":
        return True
    from frappe.integrations.doctype.connected_app.connected_app import has_token
    try:
        return bool(has_token(account.connected_app, user))
    except Exception:
        return False


def _gate(workspace, service):
    if service not in SERVICES:
        _deny()
    site, user, row = api.access(workspace, "Connections")
    if user != frappe.session.user or not getattr(row, SERVICES[service], False):
        _deny()
    return site, user


def status(user, row):
    result = {}
    for service, flag in SERVICES.items():
        if getattr(row, flag, False):
            try:
                result[service] = any(_token(a, user) for a in _accounts(user, service))
            except Exception:
                result[service] = False
    return result


def connect(workspace, service):
    site, user = _gate(workspace, service)
    oauth = [a for a in _accounts(user, service) if a.auth_method == "OAuth"]
    if len(oauth) != 1:
        _deny()
    app = frappe.get_doc("Connected App", oauth[0].connected_app)
    if not app.authorization_uri or not app.client_id:
        _deny()
    endpoint=urlsplit(app.authorization_uri)
    site_url = _mail_site(oauth[0])
    if oauth[0].service == "Frappe Mail":
        if not site_url or app.authorization_uri != site_url + "/api/method/frappe.integrations.oauth2.authorize":
            _deny()
    elif (endpoint.scheme!="https" or endpoint.username or endpoint.password or endpoint.fragment or endpoint.query
            or endpoint.hostname not in (MICROSOFT_HOSTS if service=="outlook" else ("accounts.google.com",))):
        _deny()
    url = app.initiate_web_application_flow(user=user)
    if not isinstance(url, str) or url.split("?",1)[0] != app.authorization_uri:
        _deny()
    return {"site_id": site.site_id, "url": url}


def search(workspace, service, query):
    site, user = _gate(workspace, service)
    query = (query or "").strip()[:200] if isinstance(query, str) else ""
    accounts = [a.name for a in _accounts(user, service) if _token(a, user)]
    if not accounts:
        _deny()
    filters = {"communication_medium": "Email", "sent_or_received": "Received",
               "email_account": ["in", accounts]}
    or_filters = {"subject": ["like", f"%{query}%"], "sender": ["like", f"%{query}%"]} if query else None
    found = frappe.get_list("Communication", filters=filters, or_filters=or_filters,
                            fields=["name", "subject", "sender", "communication_date", "email_account"],
                            order_by="communication_date desc", limit_page_length=LIMIT, user=user)
    rows = [{"title": doc.get("subject") or "(no subject)",
             "detail": " · ".join(str(part) for part in (doc.get("sender"), doc.get("communication_date")) if part),
             "url": "/app/communication/" + doc["name"]}
            for doc in found
            if doc.get("email_account") in accounts
            and frappe.has_permission("Communication", "read", doc=doc["name"], user=user)]
    return {"site_id": site.site_id, "rows": rows}


def disconnect(workspace, service):
    _gate(workspace, service)
    frappe.throw("Disconnect is not available here: the mailbox token is Frappe's per-user Token Cache "
                 "shared with the ERP Email Account sync, so revoking it would change that account. "
                 "Ask an administrator to unlink the Email Account.", frappe.PermissionError)

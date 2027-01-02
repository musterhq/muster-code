"""Personal GitHub App, Autodesk Docs and Atlassian grants for fixed workspace resources."""

import base64
import hashlib
import re
import secrets
from datetime import timedelta
from urllib.parse import quote, urlencode, urlsplit

import frappe
from muster_enterprise.config import get as setting, is_set, require, require_secret
from frappe.utils.password import get_decrypted_password, set_encrypted_password

from muster_enterprise import api
from muster_enterprise.google import DOCTYPE, FORWARDED, _delete, _key, _require

APS = "https://developer.api.autodesk.com"
GITHUB = "https://api.github.com"
CALLBACK = "/api/method/muster_enterprise.providers.callback"
AUTH = {"mattermost": None, "github": "https://github.com/login/oauth/authorize", "autodesk": APS + "/authentication/v2/authorize",
        "atlassian": "https://auth.atlassian.com/authorize"}
TOKEN = {"github": "https://github.com/login/oauth/access_token", "autodesk": APS + "/authentication/v2/token",
         "atlassian": "https://auth.atlassian.com/oauth/token"}
SCOPE = {"mattermost": "", "github": "offline_access", "autodesk": "data:read",
         "atlassian": "offline_access read:jira-work search:confluence"}
OPTIONAL = ("mattermost", "atlassian")
PROJECT = r"[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}"
FOLDER = r"urn:adsk\.wipprod:fs\.folder:co\.[a-zA-Z0-9_-]{1,100}"
ITEM = r"urn:adsk\.wipprod:dm\.lineage:[a-zA-Z0-9_-]{1,100}"
LOCAL_ORIGIN = "http://127.0.0.1:18278"


def _client(service):
    return setting(f"muster_{service}_client_id")


def _local(service):
    return (service == "mattermost" and setting("muster_mattermost_local_consent") is True
            and setting("muster_providers_origin") == LOCAL_ORIGIN)


def _same_origin(service):
    if not _local(service):
        return True
    request = getattr(frappe, "request", None)
    environ = getattr(request, "environ", None)
    return bool(isinstance(environ, dict) and not any(key in environ for key in FORWARDED)
                and environ.get("wsgi.url_scheme") == "http" and environ.get("HTTP_HOST") == "127.0.0.1:18278"
                and environ.get("SERVER_NAME") == "127.0.0.1" and str(environ.get("SERVER_PORT")) == "18278"
                and environ.get("REMOTE_ADDR") == "127.0.0.1")


def configured(service):
    service = service.lower()
    origin = urlsplit(setting("muster_providers_origin") or "")
    if service == "mattermost":
        from muster_enterprise import mattermost
        if not mattermost.origin() or not is_set("muster_mattermost_client_secret"):
            return False
    return bool(service in AUTH and setting("muster_providers_enabled") == 1
                and (_local(service) or origin.scheme == "https" and origin.hostname and not origin.path
                and not origin.query and not origin.fragment and not origin.username and not origin.password)
                and _client(service) and (service not in ("github", "atlassian")
                                          or is_set(f"muster_{service}_client_secret")))


def _target(row, service):
    if service == "mattermost":
        from muster_enterprise import mattermost
        approved = mattermost.channels(api.settings(), row)
        return "|".join([mattermost.origin(), *approved]) if approved else ""
    if service == "github":
        repo = (row.github_repository or "").lower()
        if (re.fullmatch(r"[a-z0-9][a-z0-9-]{0,38}/[a-z0-9._-]{1,100}", repo)
                and repo.split("/")[1] not in (".", "..")):
            return repo
    elif service == "autodesk":
        project = (row.autodesk_project or "").lower().removeprefix("b.")
        if re.fullmatch(PROJECT, project) and re.fullmatch(FOLDER, row.autodesk_folder or ""):
            return project + "/" + row.autodesk_folder
    elif service == "atlassian":
        from muster_enterprise import atlassian
        return atlassian.target(row)
    return ""


def allowed(row, service):
    service = service.lower()
    return bool(configured(service) and getattr(row, "allow_" + service, False) and _target(row, service))


def _resource(row, service):
    _require(allowed(row, service))
    return hashlib.sha256(_target(row, service).encode()).hexdigest()


def _access(workspace, service):
    site, user, row = api.access(workspace, "Connections")
    _require(row.name == workspace and allowed(row, service))
    return site, user, row


def _lookup(site, user, workspace, service, lock=False):
    return frappe.db.get_value(DOCTYPE, dict(connection_key=_key(site, user, workspace, service),
                               employee=user, site_id=site.site_id, workspace=workspace, service=service),
                               ["name", "connected", "resource_hash", "client_id", "expires_at"],
                               as_dict=True, for_update=lock)


def _matches(record, row, service):
    return bool(record and record.connected and record.client_id == _client(service)
                and record.resource_hash == _resource(row, service))


def status(user, row):
    site = api.settings()
    return {service: allowed(row, service) and _matches(_lookup(site, user, row.name, service), row, service)
            for service in AUTH if service not in OPTIONAL or getattr(row, "allow_" + service, False)}


def _redirect():
    return require("muster_providers_origin") + CALLBACK


def connect(workspace, service):
    service = service.lower()
    site, user, row = _access(workspace, service)
    existing = _lookup(site, user, workspace, service, lock=True)
    if existing:
        _require(not _matches(existing, row, service))
        _delete(existing.name)
    state, verifier = secrets.token_urlsafe(32), secrets.token_urlsafe(48)
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")
    frappe.get_doc(dict(doctype=DOCTYPE, connection_key=_key(site, user, workspace, service),
                        employee=user, workspace=workspace, service=service, site_id=site.site_id,
                        client_id=_client(service), resource_hash=_resource(row, service),
                        state_hash=hashlib.sha256(state.encode()).hexdigest(), code_verifier=verifier,
                        expires_at=frappe.utils.now_datetime() + timedelta(minutes=5),
                        connected=0)).insert(ignore_permissions=True)
    params = dict(client_id=_client(service), redirect_uri=_redirect(), state=state, scope=SCOPE[service],
                  code_challenge=challenge, code_challenge_method="S256")
    if service == "autodesk":
        params.update(response_type="code", prompt="login")
    elif service == "atlassian":
        params.pop("code_challenge")
        params.pop("code_challenge_method")
        params.update(audience="api.atlassian.com", response_type="code", prompt="consent")
    endpoint = AUTH[service]
    if service == "mattermost":
        from muster_enterprise import mattermost
        endpoint = mattermost.origin() + "/oauth/authorize"
        params.pop("scope")
        params["response_type"] = "code"
    return dict(site_id=site.site_id, url=endpoint + "?" + urlencode(params))


def _http(method, url, optional=False, **kwargs):
    import requests

    with requests.Session() as client:
        client.trust_env = False
        response = client.request(method, url, timeout=(3, 12), allow_redirects=False, **kwargs)
        if optional and response.status_code in (403, 404):
            return {}
        if response.status_code not in (200, 201, 204):
            raise OSError("Provider unavailable")
        return response.json() if response.content else {}


def _call(method, url, **kwargs):
    try:
        return _http(method, url, **kwargs)
    except (OSError, ValueError):
        frappe.throw("The connected account could not complete the request. Check access and reconnect.")


def _exchange(service, **fields):
    fields["client_id"] = _client(service)
    endpoint = TOKEN.get(service)
    if service == "mattermost":
        from muster_enterprise import mattermost
        endpoint = mattermost.origin() + "/oauth/access_token"
        fields.setdefault("grant_type", "authorization_code")
        fields["client_secret"] = require_secret("muster_mattermost_client_secret")
    elif service == "github":
        fields["client_secret"] = require_secret("muster_github_client_secret")
    elif service == "atlassian":
        fields.pop("code_verifier", None)
        fields.setdefault("grant_type", "authorization_code")
        fields["client_secret"] = require_secret("muster_atlassian_client_secret")
    elif "refresh_token" in fields:
        fields["scope"] = SCOPE[service]
    else:
        fields["grant_type"] = "authorization_code"
    body = {"json": fields} if service == "atlassian" else {"data": fields}
    result = _call("POST", endpoint, headers={"Accept": "application/json"}, **body)
    # GitHub App permissions come from registration. APS may omit the scope
    # when it matches the requested grant. Never accept broader returned scopes.
    if service == "atlassian":
        granted = result.get("scope") if isinstance(result, dict) else None
        granted = set(granted.split()) if isinstance(granted, str) else set()
        _require(granted <= set(SCOPE[service].split()) and {"read:jira-work", "search:confluence"} <= granted)
        result = dict(result, scope="")
    _require(isinstance(result, dict) and result.get("access_token") and result.get("refresh_token")
             and isinstance(result.get("expires_in"), int) and 0 < result["expires_in"] <= (31536000 if service == "mattermost" else 86400)
             and result.get("scope", "") in (("", "user") if service == "mattermost" else ("", SCOPE[service])))
    return result


def _store(name, tokens):
    # Direct encrypted storage avoids mirroring long opaque tokens into Data fields.
    for key in ("access_token", "refresh_token"):
        set_encrypted_password(DOCTYPE, name, tokens[key], fieldname=key)
    expiry = frappe.utils.now_datetime() + timedelta(seconds=tokens["expires_in"])
    frappe.db.set_value(DOCTYPE, name, {"connected": 1, "expires_at": expiry})


def _browser(doc):
    site, user = api.settings(), frappe.session.user
    _require(doc.service in AUTH and user and user != "Guest" and user == doc.employee
             and site.site_id == doc.site_id and frappe.db.get_value("User", user, "enabled")
             and doc.client_id == _client(doc.service)
             and doc.connection_key == _key(site, user, doc.workspace, doc.service))
    row = next((r for r in api.workspaces(user) if r.name == doc.workspace), None)
    _require(row and _resource(row, doc.service) == doc.resource_hash)
    return row


@frappe.whitelist(methods=["GET"])
def callback(state: str, code: str = "", error: str = ""):
    _require(isinstance(state, str) and re.fullmatch(r"[a-zA-Z0-9_-]{43}", state))
    digest = hashlib.sha256(state.encode()).hexdigest()
    name = frappe.db.get_value(DOCTYPE, {"state_hash": digest}, "name", for_update=True)
    _require(name)
    doc = frappe.get_doc(DOCTYPE, name)
    _browser(doc)
    _require(_same_origin(doc.service) and not doc.connected and doc.state_hash == digest)
    expired = not doc.expires_at or doc.expires_at <= frappe.utils.now_datetime()
    _require(doc.service == "mattermost" or not expired)
    if expired:
        _delete(name)
        frappe.db.commit()
        frappe.respond_as_web_page("Not connected", "This request expired. Return to Muster to try again.")
        return
    verifier = doc.get_password("code_verifier")
    doc.state_hash = doc.code_verifier = ""
    doc.save(ignore_permissions=True)
    frappe.db.commit()
    if error or not code:
        frappe.respond_as_web_page("Not connected", "Return to Muster to try again.")
        return
    tokens = _exchange(doc.service, code=code, code_verifier=verifier, redirect_uri=_redirect())
    _require(frappe.db.get_value(DOCTYPE, name, "name", for_update=True))
    doc = frappe.get_doc(DOCTYPE, name)
    row = _browser(doc)
    _require(_same_origin(doc.service) and not doc.connected and not doc.state_hash)
    if doc.service == "atlassian":
        from muster_enterprise import atlassian
        atlassian.cloud(_target(row, "atlassian"), {"Authorization": "Bearer " + tokens["access_token"],
                                                   "Accept": "application/json"})
    _store(name, tokens)
    frappe.local.flags.commit = True
    frappe.respond_as_web_page("Connected", "Return to Muster to search the assigned resource.", success=True)


def disconnect(workspace, service):
    service = service.lower()
    site, user, _ = _access(workspace, service)
    record = _lookup(site, user, workspace, service, lock=True)
    revoked = True
    if record:
        if service in OPTIONAL:
            # Mattermost forbids OAuth sessions from deauthorizing apps, and
            # Atlassian 3LO has no token revocation endpoint.
            _delete(record.name)
            frappe.db.commit()
            return dict(site_id=site.site_id, rows=[], revoked=not record.connected)
        key = "access_token" if service == "github" else "refresh_token"
        token = get_decrypted_password(DOCTYPE, record.name, fieldname=key) if record.connected else None
        _delete(record.name)
        frappe.db.commit()
        if token:
            try:
                if record.client_id != _client(service):
                    revoked = False
                elif service == "github":
                    _http("DELETE", GITHUB + "/applications/" + quote(record.client_id, safe="") + "/token",
                          auth=(record.client_id, require_secret("muster_github_client_secret")),
                          json={"access_token": token})
                else:
                    _http("POST", APS + "/authentication/v2/revoke",
                          data=dict(client_id=record.client_id, token=token, token_type_hint=key))
            except (OSError, ValueError):
                revoked = False
    return dict(site_id=site.site_id, rows=[], revoked=revoked)


def _github(target, query, headers):
    repo = GITHUB + "/repos/" + target
    issues = _call("GET", repo + "/issues", headers=headers,
                   params={"state": "all", "sort": "updated", "direction": "desc", "per_page": 100})
    _require(isinstance(issues, list))
    rows = []
    for item in issues:
        number, title = item.get("number"), item.get("title", "")
        if (item.get("repository_url", "").lower() != repo or type(number) is not int or number < 1
                or query not in f"#{number} {title}".casefold()):
            continue
        route = "pull" if "pull_request" in item else "issues"
        body = f"{target} · #{number} · {item.get('state', '')}"
        rows.append(dict(id=str(number), title=title[:300], body=body, url=f"https://github.com/{target}/{route}/{number}"))
    return rows[:10]


def _autodesk(target, query, headers):
    project, folder = target.split("/")
    endpoint = f"{APS}/data/v1/projects/b.{project}/folders/{quote(folder, safe='')}/contents"
    result = _call("GET", endpoint, headers=headers, params={"page[limit]": 200, "filter[type]": "items"})
    _require(isinstance(result, dict) and isinstance(result.get("data"), list))
    # The item display name may omit the extension. Use only the included
    # version referenced by this exact item's tip, never an unrelated version.
    names = {v["id"]: v.get("attributes", {}).get("name") for v in result.get("included", [])
             if v.get("type") == "versions" and v.get("id")}
    rows = []
    for item in result["data"]:
        key = item.get("id", "")
        attributes = item.get("attributes", {})
        links = item.get("relationships", {})
        tip = links.get("tip", {}).get("data", {}).get("id")
        title = names.get(tip) or attributes.get("displayName", "")
        parent = links.get("parent", {}).get("data", {}).get("id")
        if (item.get("type") != "items" or not re.fullmatch(ITEM, key) or parent != folder
                or attributes.get("hidden") or not title or query not in title.casefold()):
            continue
        url = f"https://acc.autodesk.com/docs/files/projects/{project}?" + urlencode(dict(folderUrn=folder, entityId=key))
        rows.append(dict(id=key, title=title[:300], body=attributes.get("lastModifiedTime") or "Autodesk Docs", url=url))
    return rows[:10]


def _grant(workspace, service):
    site, user, row = _access(workspace, service)
    record = _lookup(site, user, workspace, service, lock=True)
    _require(_matches(record, row, service))
    target = _target(row, service)
    if record.expires_at <= frappe.utils.now_datetime() + timedelta(seconds=60):
        # Both providers rotate refresh tokens. Serialize the exchange and
        # persist the rotated credential before making an independent read.
        refresh = get_decrypted_password(DOCTYPE, record.name, fieldname="refresh_token")
        tokens = _exchange(service, grant_type="refresh_token", refresh_token=refresh)
        _store(record.name, tokens)
        token = tokens["access_token"]
    else:
        token = get_decrypted_password(DOCTYPE, record.name, fieldname="access_token")
    frappe.db.commit()

    def verify():
        frappe.db.rollback()
        current, employee, fresh = _access(workspace, service)
        _require(current.site_id == site.site_id and employee == user and _target(fresh, service) == target)
        grant = _lookup(current, user, workspace, service)
        _require(_matches(grant, fresh, service) and grant.name == record.name)

    verify()
    headers = {"Authorization": "Bearer " + token, "Accept": "application/json"}
    return site, target, headers, verify


def _worker_access(workspace):
    """Scheduled-worker access for the current server-set employee; never reachable from a web request."""
    from muster_enterprise import mattermost_inbox
    _require(not getattr(frappe.local, "request", None))
    user = frappe.session.user
    site = frappe.get_single("Muster Settings")
    row = mattermost_inbox.eligible(site, user, workspace, 0)
    _require(row and row.name == workspace and allowed(row, "mattermost"))
    return site, user, row


def _worker_grant(workspace):
    """Mattermost grant for the scheduled mention and thread workers. Not whitelisted; takes no caller identity."""
    service = "mattermost"
    site, user, row = _worker_access(workspace)
    record = _lookup(site, user, workspace, service, lock=True)
    _require(_matches(record, row, service))
    target = _target(row, service)
    if record.expires_at <= frappe.utils.now_datetime() + timedelta(seconds=60):
        refresh = get_decrypted_password(DOCTYPE, record.name, fieldname="refresh_token")
        tokens = _exchange(service, grant_type="refresh_token", refresh_token=refresh)
        _store(record.name, tokens)
        token = tokens["access_token"]
    else:
        token = get_decrypted_password(DOCTYPE, record.name, fieldname="access_token")
    frappe.db.commit()

    def verify():
        frappe.db.rollback()
        current, employee, fresh = _worker_access(workspace)
        _require(current.site_id == site.site_id and employee == user and _target(fresh, service) == target)
        grant = _lookup(current, user, workspace, service)
        _require(_matches(grant, fresh, service) and grant.name == record.name)

    verify()
    headers = {"Authorization": "Bearer " + token, "Accept": "application/json"}
    return site, target, headers, verify


def search(workspace, service, query):
    service = service.lower()
    _require(isinstance(query, str) and query.strip() and len(query) <= 200)
    site,target,headers,verify = _grant(workspace, service)
    _require(service in ("github", "autodesk", "atlassian"))
    if service == "atlassian":
        from muster_enterprise import atlassian
        reader = atlassian.search
    else:
        reader = _github if service == "github" else _autodesk
    rows = reader(target, query.strip().casefold(), headers)
    verify()
    return dict(site_id=site.site_id, rows=rows)


def _thumbnail(version, headers):
    """Do not follow provider-supplied URLs or return the OAuth grant to the viewer."""
    import requests
    urn = base64.urlsafe_b64encode(version.encode()).decode().rstrip("=")
    try:
        with requests.Session() as client:
            client.trust_env = False
            with client.get(f"{APS}/modelderivative/v2/designdata/{urn}/thumbnail",
                            headers={**headers, "Accept":"image/png"}, params={"width":400,"height":400},
                            stream=True,allow_redirects=False,timeout=(3,8)) as response:
                if response.status_code != 200:
                    return ""
                data = response.raw.read(512001)
                if (len(data)>512000 or len(data)<24 or not data.startswith(b"\x89PNG\r\n\x1a\n")
                        or max(int.from_bytes(data[i:i+4],"big") for i in (16,20))>2048):
                    return ""
                return base64.b64encode(data).decode()
    except (OSError,requests.RequestException):
        return ""


def versions(workspace, item):
    from muster_enterprise import evidence
    _require(isinstance(item,str) and re.fullmatch(ITEM,item))
    site,target,headers,verify=_grant(workspace,"autodesk")
    project,folder=target.split("/")
    endpoint=f"{APS}/data/v1/projects/b.{project}/items/{quote(item,safe='')}"
    def tip():
        current=_call("GET",endpoint,headers=headers).get("data") or {}
        links=current.get("relationships",{})
        _require(current.get("type")=="items" and current.get("id")==item
                 and not current.get("attributes",{}).get("hidden")
                 and links.get("parent",{}).get("data",{}).get("id")==folder)
        key=links.get("tip",{}).get("data",{}).get("id")
        _require(isinstance(key,str) and 0<len(key)<1024)
        return key
    latest=tip()
    verify()
    data=_call("GET",endpoint+"/versions",headers=headers,params={"page[limit]":20})
    rows=[]
    seen=set()
    for version in data.get("data",[])[:20]:
        attrs=version.get("attributes",{})
        number=attrs.get("versionNumber")
        if (version.get("type")!="versions" or type(number)!=int or number<1 or number in seen
                or attrs.get("hidden") or version.get("relationships",{}).get("item",{}).get("data",{}).get("id")!=item):
            continue
        seen.add(number)
        rows.append(dict(title=evidence.text(attrs.get("name") or attrs.get("displayName")),
                         version=str(number), updated=evidence.text(attrs.get("lastModifiedTime"),60),
                         current="yes" if version.get("id")==latest else "no", image=""))
    current=[r for r in rows if r["current"]=="yes"]
    _require(len(current)==1)
    verify()
    current[0]["image"]=_thumbnail(latest,headers)
    verify()
    _require(tip()==latest)
    verify()
    return dict(site_id=site.site_id,rows=sorted(rows,key=lambda r:int(r["version"]),reverse=True))

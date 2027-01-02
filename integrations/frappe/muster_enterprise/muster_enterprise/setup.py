"""Muster Settings › Integrations: status, Test connection and "Copy into settings".

MUS-SPEC-13-1338B to 1338E. Every method here is for System Managers only. Nothing here returns,
logs or echoes a secret: results are plain sentences and the names of fields, never values.
"""
import json
import time
from urllib.parse import urlsplit

import frappe

from muster_enterprise import config

TIMEOUT = 10  # seconds for one Test connection, all requests together
NOT_SET_UP, READY, PROBLEM = "Not set up", "Ready", "Problem"
FAKE_CODE = "muster-connection-test"  # An authorization code no provider ever issued.

GOOGLE_TOKEN = "https://oauth2.googleapis.com/token"
GITHUB_TOKEN = "https://github.com/login/oauth/access_token"
ATLASSIAN_TOKEN = "https://auth.atlassian.com/oauth/token"
AUTODESK_TOKEN = "https://developer.api.autodesk.com/authentication/v2/token"

GOOGLE_SERVICES = (("gmail", "Gmail"), ("drive", "Google Drive"), ("gchat", "Google Chat"))
GOOGLE_WHERE = "Google Cloud Console → APIs & Services → Credentials"
WHERE = {
    "github": "GitHub → Settings → Developer settings → GitHub Apps → your Muster app",
    "atlassian": "developer.atlassian.com → My apps → your Muster app → Settings",
    "autodesk": "aps.autodesk.com → My apps → your Muster app",
    "mattermost": "Mattermost → Integrations → OAuth 2.0 Applications → your Muster app",
}
NAMES = {"github": "GitHub", "atlassian": "Atlassian", "autodesk": "Autodesk", "mattermost": "Mattermost"}

SECTIONS = {
    "basics": ["muster_google_origin", "muster_providers_origin", "muster_providers_enabled"],
    "google": ["muster_google_enabled"] + [f"muster_google_{s}_client_{p}" for s, _ in GOOGLE_SERVICES
                                           for p in ("id", "secret")],
    "mattermost": ["muster_mattermost_origin", "muster_mattermost_client_id", "muster_mattermost_client_secret"],
    "outlook": [],
    "whatsapp": ["muster_whatsapp_events", "muster_whatsapp_group_bot"],
    "atlassian": ["muster_atlassian_client_id", "muster_atlassian_client_secret"],
    "github": ["muster_github_client_id", "muster_github_client_secret"],
    "autodesk": ["muster_autodesk_client_id"],
    "hindsight": ["muster_hindsight_url", "muster_hindsight_key", "muster_hindsight_profiles",
                  "muster_hindsight_state"],
    "models": [],
    "orders": ["muster_automatic_orders", "muster_self_gateway", "muster_private_delivery"],
    "always_on": [],
    "advanced": ["muster_mattermost_routing", "muster_mattermost_threads", "muster_mattermost_mcp_workspaces",
                 "muster_thread_tools", "muster_thread_projects", "muster_thread_flow", "muster_task_transitions",
                 "muster_project_delegation", "muster_project_teams", "muster_inbox_task_execution",
                 "muster_node_path", "muster_soffice_path"],
}


class Unreachable(Exception):
    """Fixed, plain reason. Never holds provider text or a secret."""


# ---------- HTTP with one shared 10-second deadline ----------

class Deadline:
    def __init__(self, seconds=None):
        self.end = time.monotonic() + (TIMEOUT if seconds is None else seconds)

    def left(self):
        remaining = self.end - time.monotonic()
        if remaining <= 0:
            raise Unreachable("timeout")
        return remaining


def request(method, url, deadline, **kwargs):
    """(status, parsed JSON or None). Never follows redirects, never retries."""
    import requests
    remaining = deadline.left()
    try:
        with requests.Session() as session:
            session.trust_env = False
            response = session.request(method, url, timeout=(min(3, remaining), remaining),
                                       allow_redirects=False, **kwargs)
            body = response.content[:1024 * 1024] if response.content else b""
    except requests.exceptions.Timeout:
        raise Unreachable("timeout") from None
    except requests.exceptions.RequestException:
        raise Unreachable("connection") from None
    try:
        data = json.loads(body.decode("utf-8-sig")) if body else None
    except (ValueError, UnicodeDecodeError):
        data = None
    return response.status_code, data


def _host(url):
    return urlsplit(url or "").hostname or "the address"


def _unreachable(error, url, who):
    if str(error) == "timeout":
        return f"{who} didn't answer within {TIMEOUT} seconds. Check the address and try again."
    return f"Couldn't reach {who} at {_host(url)}. Check the address and your server's internet access."


def _error(data):
    if not isinstance(data, dict):
        return ""
    value = data.get("error") or data.get("errorCode") or data.get("id") or ""
    if isinstance(value, dict):
        value = value.get("code") or value.get("type") or ""
    text = " ".join(str(data.get(k) or "") for k in ("error_description", "message", "developerMessage"))
    return (str(value) + " " + text).lower()


# ---------- Status ----------

def _https_origin(value):
    parts = urlsplit(value or "")
    return bool(isinstance(value, str) and parts.scheme == "https" and parts.hostname and not parts.username
                and not parts.password and parts.path in ("",) and not parts.query and not parts.fragment)


def _scheduler_on():
    try:
        from frappe.utils.scheduler import is_scheduler_disabled
        return not is_scheduler_disabled()
    except Exception:
        return False


def _site():
    try:
        return frappe.get_single(config.DOCTYPE)
    except Exception:
        return frappe._dict()


def _status_basics():
    address = config.get("muster_providers_origin") or config.get("muster_google_origin")
    if not address:
        return NOT_SET_UP, "Add this site's web address. Google, GitHub, Jira, Autodesk and Mattermost need it."
    if not _https_origin(address):
        return PROBLEM, "Use an https address with nothing after the name, for example https://erp.example.com."
    return READY, "Sign-in pages send people back to " + address + "."


def _status_google():
    from muster_enterprise import google
    keys = SECTIONS["google"]
    if not any(config.source(k) for k in keys):
        return NOT_SET_UP, "Add the Gmail, Drive or Google Chat sign-in details from " + GOOGLE_WHERE + "."
    ready = [label for key, label in GOOGLE_SERVICES if google.configured(key)]
    missing = []
    for key, label in GOOGLE_SERVICES:
        has_id = config.is_set(f"muster_google_{key}_client_id")
        has_secret = config.is_set(f"muster_google_{key}_client_secret")
        if bool(has_id) != bool(has_secret):
            missing.append(f"Add the {label} client {'secret' if has_id else 'ID'}.")
    if config.get("muster_google_enabled") != 1:
        return PROBLEM, "Turn on “Let employees connect Google”."
    if not _https_origin(config.get("muster_google_origin")) and not google._local():
        return PROBLEM, "Add this site's web address under “Before you start”."
    if missing:
        return PROBLEM, " ".join(missing)
    if not ready:
        return PROBLEM, "Add a client ID and client secret for at least one Google service."
    return READY, "Ready for " + _join(ready) + "."


def _status_provider(service):
    from muster_enterprise import providers
    keys = SECTIONS[service]
    name = NAMES[service]
    if not any(config.source(k) for k in keys):
        return NOT_SET_UP, f"Add the {name} app details from {WHERE[service]}."
    if providers.configured(service):
        return READY, f"Employees can connect {name} in workspaces that allow it."
    if config.get("muster_providers_enabled") != 1:
        return PROBLEM, "Turn on “Let employees connect GitHub, Jira, Confluence, Autodesk and Mattermost” under “Before you start”."
    if not _https_origin(config.get("muster_providers_origin")) and not providers._local(service):
        return PROBLEM, "Add this site's web address under “Before you start”."
    if service == "mattermost":
        from muster_enterprise import mattermost
        if not mattermost.origin():
            return PROBLEM, "Use the Mattermost https address with nothing after the name, for example https://chat.example.com."
    for key in keys:
        if not config.is_set(key):
            label = "secret" if key.endswith("secret") else "ID" if key.endswith("_id") else "address"
            return PROBLEM, f"Add the {name} app {label}."
    return PROBLEM, f"The {name} details are incomplete."


def _status_hindsight():
    from muster_enterprise import memory_config
    if not any(config.source(k) for k in SECTIONS["hindsight"]):
        return NOT_SET_UP, "Add your Hindsight address and key to publish reviewed lessons."
    url, key = config.is_set("muster_hindsight_url"), config.is_set("muster_hindsight_key")
    if url and not key:
        return PROBLEM, "Add the Hindsight key."
    if key and not url:
        return PROBLEM, "Add the Hindsight address."
    if not memory_config.profiles():
        return PROBLEM, "Add a Hindsight address and key, or a destination list."
    return READY, "Shared memory can publish to " + _join(sorted(memory_config.profiles())) + "."


def _status_models():
    from muster_enterprise import settings_models
    rows = settings_models.rows()
    enabled = [r for r in rows if r.get("enabled")]
    legacy = config.get("muster_models") or {}
    if not rows and not legacy:
        return NOT_SET_UP, "Add a model below, or fetch the list from your router."
    broken = [r.get("label") for r in enabled if not settings_models.origin_ok(r.get("base_url"))]
    if broken:
        return PROBLEM, "Check the address for " + _join(broken) + ". Use https, or http://127.0.0.1 for a server on this computer."
    if rows and not enabled:
        return PROBLEM, "Every model is turned off. Enable at least one."
    count = len(enabled) + len(legacy)
    return READY, f"{count} model{'s' if count != 1 else ''} can be chosen in workspaces."


def _status_whatsapp():
    from muster_enterprise import whatsapp_events
    if not any(config.source(k) for k in SECTIONS["whatsapp"]):
        return NOT_SET_UP, "Paste the rules from your WhatsApp gateway to let it deliver messages."
    if config.get("muster_whatsapp_events") and not whatsapp_events._config():
        return PROBLEM, ("The gateway rules are incomplete. They need “enabled”: true, a secret of at least "
                         "8 characters and at least one account.")
    return READY, "Your WhatsApp gateway can deliver messages."


def _status_orders():
    if not any(config.source(k) for k in SECTIONS["orders"]):
        return NOT_SET_UP, "Turn on automatic orders when you're ready to run them."
    if not config.get("muster_automatic_orders"):
        return NOT_SET_UP, "Automatic orders are turned off."
    if not _scheduler_on():
        return PROBLEM, "Automatic orders need the scheduler. Turn it on in System Settings or ask your host."
    return READY, "Automatic orders run every five minutes."


def _status_always_on():
    site = _site()
    if not (site.get("allow_agents") and int(site.get("resident_limit") or 0) > 0):
        return NOT_SET_UP, "Turn on workspace agents and set “24/7 agents per employee” in the Agents & memory tab."
    if not _scheduler_on():
        return PROBLEM, "24/7 agents need the scheduler. Turn it on in System Settings or ask your host."
    return READY, f"Each employee can keep up to {int(site.get('resident_limit'))} agent(s) running."


def _mailboxes():
    try:
        rows = frappe.get_all("Email Account", filters={"enable_incoming": 1},
                              fields=["name", "service", "connected_app"], limit_page_length=500)
    except Exception:
        return 0, 0
    outlook = 0
    for row in rows:
        from muster_enterprise import mailbox
        try:
            outlook += bool(mailbox._is_outlook(frappe._dict(row)))
        except Exception:
            pass
    return len(rows), outlook


def _status_outlook():
    total, outlook = _mailboxes()
    if not total:
        return NOT_SET_UP, "Add each person's mailbox as an Email Account in Frappe, linked to that person."
    return READY, f"{total} mailbox(es) receive mail, {outlook} of them through Outlook."


def _status_advanced():
    if any(config.source(k) for k in SECTIONS["advanced"]):
        return READY, "Some pilot features have settings."
    return NOT_SET_UP, "Only needed for pilot features. Leave empty unless Muster support asks you."


STATUS = {"basics": _status_basics, "google": _status_google, "hindsight": _status_hindsight,
          "models": _status_models, "whatsapp": _status_whatsapp, "orders": _status_orders,
          "always_on": _status_always_on, "outlook": _status_outlook, "advanced": _status_advanced,
          **{s: (lambda s=s: _status_provider(s)) for s in ("mattermost", "atlassian", "github", "autodesk")}}


def _join(items):
    items = [str(i) for i in items]
    return items[0] if len(items) == 1 else ", ".join(items[:-1]) + " and " + items[-1]


def _label(field):
    try:
        label = frappe.get_meta(config.DOCTYPE).get_label(field)
        if isinstance(label, str) and label:
            return label
    except Exception:
        pass
    return field.replace("_", " ").capitalize()


def _from_site_config(section):
    """Fields in this section whose value still comes from site_config. Names only, never values."""
    seen, notes = set(), []
    for key in SECTIONS[section]:
        field = config.FIELDS[key][0]
        if field in seen or config.source(key) != "site_config":
            continue
        seen.add(field)
        notes.append(_label(field))
    if section == "models" and config.source("muster_models") == "site_config":
        notes.append("Model profiles")
    return notes


def section_status(section):
    try:
        state, message = STATUS[section]()
    except Exception:
        state, message = PROBLEM, "Couldn't check this section. Save, reload and try again."
    return dict(state=state, message=message, site_config=_from_site_config(section))


@frappe.whitelist(methods=["GET", "POST"])
def overview():
    frappe.only_for("System Manager")
    return {section: section_status(section) for section in SECTIONS}


# ---------- Test connection ----------

def _oauth_client_check(name, url, deadline, where, data=None, json_body=None, headers=None):
    """One harmless token request with a made-up code. The provider says whether it knows the client."""
    try:
        status, body = request("POST", url, deadline, data=data, json=json_body,
                               headers={"Accept": "application/json", **(headers or {})})
    except Unreachable as error:
        return False, _unreachable(error, url, name)
    reason = _error(body)
    if (status == 401 or "invalid_client" in reason or "incorrect_client_credentials" in reason
            or "unauthorized_client" in reason or "credentials" in reason or "access_denied" in reason):
        return False, f"{name} rejected the client ID or secret. Copy them again from {where}."
    if "redirect_uri_mismatch" in reason:
        return False, f"{name} doesn't know this site's return address. Add it to the app's allowed redirect URLs."
    if "invalid_grant" in reason or "bad_verification_code" in reason or "invalid_request" in reason or status == 400:
        return True, ""
    if 500 <= status:
        return False, f"{name} is having trouble right now (error {status}). Try again later."
    return False, f"{name} gave an unexpected answer (error {status}). Check the details and try again."


def _test_google(deadline):
    from muster_enterprise import google
    origin = config.get("muster_google_origin") or ""
    accepted, problems = [], []
    for key, label in GOOGLE_SERVICES:
        client_id, secret = google._client(key)
        if not (client_id and secret):
            continue
        ok, message = _oauth_client_check("Google", GOOGLE_TOKEN, deadline, GOOGLE_WHERE, data=dict(
            grant_type="authorization_code", code=FAKE_CODE, client_id=client_id, client_secret=secret,
            redirect_uri=origin + google.CALLBACK))
        if ok:
            accepted.append(label)
        else:
            problems.append(message.replace("the client ID or secret", f"the {label} client secret"))
    if problems:
        return False, " ".join(problems)
    if not accepted:
        return False, "Add a client ID and client secret first, then save."
    return True, "Connected. Google accepted the sign-in details for " + _join(accepted) + "."


def _test_provider(service, deadline):
    from muster_enterprise import providers
    client_id = config.get(f"muster_{service}_client_id")
    secret = config.secret(f"muster_{service}_client_secret") if service != "autodesk" else ""
    origin = config.get("muster_providers_origin") or ""
    if not client_id or (service != "autodesk" and not secret):
        return False, "Add the app ID and secret first, then save."
    redirect = origin + providers.CALLBACK
    name, where = NAMES[service], WHERE[service]
    if service == "github":
        ok, message = _oauth_client_check(name, GITHUB_TOKEN, deadline, where, data=dict(
            client_id=client_id, client_secret=secret, code=FAKE_CODE, redirect_uri=redirect))
    elif service == "atlassian":
        ok, message = _oauth_client_check(name, ATLASSIAN_TOKEN, deadline, where, json_body=dict(
            grant_type="authorization_code", client_id=client_id, client_secret=secret, code=FAKE_CODE,
            redirect_uri=redirect))
    elif service == "autodesk":
        ok, message = _oauth_client_check(name, AUTODESK_TOKEN, deadline, where, data=dict(
            grant_type="authorization_code", client_id=client_id, code=FAKE_CODE, redirect_uri=redirect,
            code_verifier="muster-connection-test-" + "0" * 30))
    else:
        return _test_mattermost(client_id, secret, redirect, deadline)
    return (True, f"Connected. {name} accepted the app details.") if ok else (False, message)


def _test_mattermost(client_id, secret, redirect, deadline):
    from muster_enterprise import mattermost
    origin = mattermost.origin()
    if not origin:
        return False, "Add the Mattermost https address first, then save."
    try:
        status, body = request("GET", origin + "/api/v4/system/ping", deadline)
    except Unreachable as error:
        return False, _unreachable(error, origin, "Mattermost")
    if status != 200 or not isinstance(body, dict) or str(body.get("status", "")).upper() != "OK":
        return False, f"{_host(origin)} answered, but not like a Mattermost server. Check the address."
    ok, message = _oauth_client_check("Mattermost", origin + "/oauth/access_token", deadline, WHERE["mattermost"],
                                      data=dict(grant_type="authorization_code", client_id=client_id,
                                                client_secret=secret, code=FAKE_CODE, redirect_uri=redirect))
    if not ok:
        return False, message
    return True, f"Connected to Mattermost at {_host(origin)}. It accepted the app ID and secret."


def _test_hindsight(deadline):
    from muster_enterprise import memory_config
    try:
        profile = memory_config.destination()
    except Exception:
        return False, "Add the Hindsight address and key, choose it under Agents & memory, then save."
    origin = (profile.get("url") or "").rstrip("/")
    parts = urlsplit(origin)
    if (not parts.hostname or parts.path or not (parts.scheme == "https" or
                                                  (parts.scheme == "http" and parts.hostname in ("127.0.0.1", "::1")))):
        return False, "Use an https Hindsight address with nothing after the name."
    if not profile.get("key"):
        return False, "Add the Hindsight key, then save."
    try:
        status, body = request("GET", origin + "/v1/default/banks", deadline,
                               headers={"Authorization": "Bearer " + profile["key"]})
    except Unreachable as error:
        return False, _unreachable(error, origin, "Hindsight")
    if status in (401, 403):
        return False, "Hindsight rejected the key. Copy it again from your Hindsight service's API keys."
    if status != 200 or not isinstance(body, dict) or not isinstance(body.get("banks"), list):
        return False, f"Hindsight answered with error {status}. Check the address."
    count = len(body["banks"])
    return True, f"Connected. Hindsight answered and has {count} memory bank{'s' if count != 1 else ''}."


def _test_models(deadline):
    from muster_enterprise import settings_models
    enabled = [r for r in settings_models.rows() if r.get("enabled")]
    if not enabled:
        return False, "Add and enable a model first, then save. Each model also has its own Test button."
    results, good = [], True
    for row in enabled[:3]:
        ok, message = settings_models.list_check(row, deadline)
        good = good and ok
        results.append(f"{row.get('label')}: {message}")
    return good, " ".join(results)


def _test_whatsapp(deadline):
    state, message = _status_whatsapp()
    note = "Your WhatsApp gateway sends messages to this site, so there is nothing to call. "
    return state == READY, note + message


def _local(function):
    def run(deadline):
        state, message = function()
        return state == READY, message
    return run


TESTS = {"google": _test_google, "hindsight": _test_hindsight, "models": _test_models, "whatsapp": _test_whatsapp,
         "basics": _local(_status_basics), "orders": _local(_status_orders), "always_on": _local(_status_always_on),
         "outlook": _local(_status_outlook),
         **{s: (lambda deadline, s=s: _test_provider(s, deadline)) for s in ("mattermost", "atlassian", "github", "autodesk")}}


@frappe.whitelist(methods=["POST"])
def test_connection(section: str):
    frappe.only_for("System Manager")
    if section not in TESTS:
        frappe.throw("Choose an integration to test.")
    try:
        ok, message = TESTS[section](Deadline())
    except Unreachable:
        ok, message = False, f"The check didn't finish within {TIMEOUT} seconds. Try again."
    except Exception:
        # Outside any provider text: never echo an exception, it could contain a secret.
        ok, message = False, "The check couldn't run. Save your changes, reload and try again."
    return dict(ok=bool(ok), state=READY if ok else PROBLEM, message=message)


# ---------- Copy site_config into Muster Settings ----------

def _write(field, kind, value):
    from frappe.utils.password import set_encrypted_password
    if kind == config.SECRET:
        set_encrypted_password(config.DOCTYPE, config.DOCTYPE, value, field)
        frappe.db.set_single_value(config.DOCTYPE, field, "*" * min(len(value), 20))
    elif kind == config.SWITCH:
        frappe.db.set_single_value(config.DOCTYPE, field, config.ON if value else config.OFF)
    elif kind == config.JSON:
        frappe.db.set_single_value(config.DOCTYPE, field, json.dumps(config.encrypt_secrets(value), indent=1))
    else:
        frappe.db.set_single_value(config.DOCTYPE, field, value.strip())


def _convert(key, kind, value):
    if kind == config.SWITCH:
        return bool(value == 1 or value is True) if key != "muster_automatic_orders" else bool(value)
    if kind == config.JSON:
        return value if isinstance(value, (dict, list)) else None
    return value if isinstance(value, str) and value.strip() else None


def copy_keys(keys):
    """Copy site_config values into empty Muster Settings fields. Never overwrites, never deletes."""
    doc = config._doc()
    conf = config._site_config()
    by_field = {}
    for key in keys:
        if key not in config.FIELDS or key in config.SITE_CONFIG_ONLY:
            continue
        by_field.setdefault(config.FIELDS[key], []).append(key)
    copied = []
    for (field, kind), members in by_field.items():
        current = frappe.db.get_single_value(config.DOCTYPE, field) if doc is not None else None
        if isinstance(current, str) and current.strip():
            continue  # An administrator's value always wins.
        values = []
        for key in members:
            try:
                raw = conf.get(key)
            except Exception:
                raw = None
            if raw is None:
                continue
            value = _convert(key, kind, raw)
            if value is not None and value not in values:
                values.append(value)
        if len(values) != 1:
            continue  # Nothing to copy, or two keys disagree: keep reading site_config.
        _write(field, kind, values[0])
        copied.append(field)
    if copied:
        _refresh()
    return copied


def copy_models():
    """Move site_config muster_models chat profiles into the Models table, keys into Password fields."""
    from muster_enterprise import settings_models
    profiles = config._site_config().get("muster_models") or {}
    if not isinstance(profiles, dict):
        return []
    existing = {(r.get("label") or "").strip().casefold() for r in frappe.get_all(
        "Muster Model", filters={"parent": config.DOCTYPE, "parenttype": config.DOCTYPE}, fields=["label"])}
    idx = frappe.db.count("Muster Model", {"parent": config.DOCTYPE}) or 0
    added = []
    for label, profile in profiles.items():
        if (not isinstance(label, str) or not isinstance(profile, dict) or label.strip().casefold() in existing
                or profile.get("kind", "chat") != "chat" or not isinstance(profile.get("model"), str)
                or not settings_models.origin_ok(profile.get("url")) or settings_models.label_problem(label)):
            continue  # On-device and unusual profiles stay in site_config, where they keep working.
        idx += 1
        key = profile.get("key")
        frappe.get_doc(dict(doctype="Muster Model", parent=config.DOCTYPE, parenttype=config.DOCTYPE,
                            parentfield="models", idx=idx, label=label.strip(), connection="OpenAI-compatible",
                            enabled=1, base_url=profile["url"], model_id=profile["model"],
                            api_key=key if isinstance(key, str) and key else None)).insert(ignore_permissions=True)
        existing.add(label.strip().casefold())
        added.append(label.strip())
    if added:
        _refresh()
    return added


def _refresh():
    clear = getattr(frappe, "clear_document_cache", None)
    if callable(clear):
        try:
            clear(config.DOCTYPE, config.DOCTYPE)
        except TypeError:
            clear(config.DOCTYPE)
    try:
        from muster_enterprise import policy
        policy.invalidate(None)
    except Exception:
        pass


def copy_all():
    return copy_keys(list(config.FIELDS)) + copy_models()


@frappe.whitelist(methods=["POST"])
def copy_from_site_config(section: str):
    frappe.only_for("System Manager")
    if section not in SECTIONS:
        frappe.throw("Choose an integration.")
    copied = copy_keys(SECTIONS[section])
    models = copy_models() if section == "models" else []
    return dict(copied=[_label(f) for f in copied] + models)

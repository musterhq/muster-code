"""Models an administrator adds in Muster Settings. The main model source, with or without Flow.

MUS-SPEC-13-1338G to 1338K. Each row of the Models table is one model people can pick. The workspace
stores only the row's name. The API key is a Password field, read here on the server just before a
call, and never returned to any client. Flow models are an optional extra (assigned_models).
"""
import json
import re
from urllib.parse import urlsplit

import frappe

from muster_enterprise import config

ROW = "Muster Model"
CHAT = "/chat/completions"
LOCAL_HOSTS = ("127.0.0.1", "::1")
MODEL_ID = re.compile(r"~?[A-Za-z0-9][A-Za-z0-9_:.\-/@]{0,139}")
MAX_MODELS = 10000
ROUTER = "router"  # Provider prefix of per-workspace router catalog labels, such as router/gpt-4o-mini.


# ---------- Rows ----------

def rows():
    """Every row of the Models table as plain dicts, without keys."""
    doc = config._doc()
    if doc is None:
        return []
    try:
        table = doc.get("models")
    except Exception:
        return []
    if not isinstance(table, list):
        return []
    result = []
    for row in table:
        get = row.get if hasattr(row, "get") else (lambda key, row=row: getattr(row, key, None))
        label = get("label")
        if isinstance(label, str) and label.strip():
            result.append(dict(name=get("name"), label=label.strip(), enabled=bool(get("enabled")),
                               base_url=get("base_url") or "", model_id=get("model_id") or "",
                               roles=get("roles") or "", connection=get("connection") or "OpenAI-compatible"))
    return result


def origin_ok(url):
    """https, or plain http to this computer. The same rule as every other direct model call."""
    if not isinstance(url, str) or not url or len(url) > 500:
        return False
    parts = urlsplit(url.strip())
    return bool(parts.hostname and not parts.username and not parts.password and not parts.query
                and not parts.fragment and (parts.scheme == "https" or
                                            (parts.scheme == "http" and parts.hostname in LOCAL_HOSTS)))


def chat_url(base):
    base = base.strip().rstrip("/")
    return base if base.endswith(CHAT) else base + CHAT


def models_url(base):
    return base.strip().rstrip("/").removesuffix(CHAT) + "/models"


def label_problem(label):
    """Plain reason a label can't be used, or "". Labels must never collide with other model sources."""
    if not isinstance(label, str) or not label.strip():
        return "Give the model a name people will see."
    label = label.strip()
    if len(label) > 140 or not label.isprintable():
        return "Use a shorter name without special characters."
    if "/" in label:
        return "Don't use a slash in the name. Router models use slashes."
    if label.casefold().startswith("flow ·") or label.casefold().startswith("flow -"):
        return "Don't start the name with Flow. Flow models use that."
    return ""


def roles_of(text):
    return [line.strip() for line in (text or "").splitlines() if line.strip()]


def _allowed(row, user):
    if not user or user == "Guest":
        return False
    wanted = set(roles_of(row.get("roles")))
    return not wanted or bool(wanted.intersection(frappe.get_roles(user)))


def _config(row):
    return dict(kind="settings", name=row["name"], label=row["label"], url=chat_url(row["base_url"]),
                model=row["model_id"].strip())


def find(label=None, name=None):
    for row in rows():
        if (label is not None and row["label"] == label) or (name is not None and row["name"] == name):
            return row
    return None


def resolve(label, user=None):
    """The model config for an enabled row this user may use, or None. Holds no key."""
    row = find(label=label)
    user = user or frappe.session.user
    if (not row or not row["enabled"] or not origin_ok(row["base_url"]) or not MODEL_ID.fullmatch(row["model_id"].strip())
            or not _allowed(row, user)):
        return None
    return _config(row)


def labels():
    """Enabled rows the current user may assign (the same role check as Flow models)."""
    return [row["label"] for row in rows() if resolve(row["label"])]


def _key(name):
    try:
        from frappe.utils.password import get_decrypted_password
        value = get_decrypted_password(ROW, name, "api_key", raise_exception=False)
    except Exception:
        return ""
    return value if isinstance(value, str) else ""


def transport(config_):
    """Recheck the row just before a call, then add its key. Only agent.complete uses this."""
    if config_.get("selection"):
        from muster_enterprise import workspace_catalog
        workspace_catalog.check(config_)
        current = workspace_catalog.route(config_["selection"], config_["workspace"])
    else:
        current = resolve(config_.get("label"))
    if current != config_:
        raise ValueError("The assigned model changed or is not available.")
    key = _key(config_["name"])
    if key and not re.fullmatch(r"[!-~]{1,4096}", key):
        raise ValueError("The saved key is not valid.")
    return {**config_, "key": key}


# ---------- Validation on save ----------

def validate(doc):
    seen = set()
    for row in doc.get("models") or []:
        problem = label_problem(row.label)
        if problem:
            frappe.throw(f"Models, row {row.idx}: {problem}")
        row.label = row.label.strip()
        if row.label.casefold() in seen:
            frappe.throw(f"Models, row {row.idx}: another model already uses the name “{row.label}”.")
        seen.add(row.label.casefold())
        row.base_url = (row.base_url or "").strip().rstrip("/")
        if not origin_ok(row.base_url):
            frappe.throw(f"Models, row {row.idx}: use an https address, or http://127.0.0.1 for a server on "
                         "this computer. Leave out any user name or password.")
        row.model_id = (row.model_id or "").strip()
        if not MODEL_ID.fullmatch(row.model_id):
            frappe.throw(f"Models, row {row.idx}: check the model ID. Copy it exactly from your provider.")
        for role in roles_of(row.roles):
            if not frappe.db.exists("Role", role):
                frappe.throw(f"Models, row {row.idx}: there is no role called “{role}”.")
        for field in ("input_price_per_million", "output_price_per_million"):
            if (row.get(field) or 0) < 0:
                frappe.throw(f"Models, row {row.idx}: a price can't be below zero.")
    address = (doc.get("router_address") or "").strip().rstrip("/")
    if address and not origin_ok(address):
        frappe.throw("Router address: use an https address, or http://127.0.0.1 for a server on this computer.")
    doc.router_address = address


# ---------- HTTP ----------

def _http(method, url, key, deadline, body=None):
    from muster_enterprise import setup
    headers = {"Authorization": "Bearer " + key} if key else {}
    return setup.request(method, url, deadline, headers=headers, json=body)


def fetch_ids(base, key, deadline=None):
    """Model IDs from an OpenAI-compatible /models list. Raises setup.Unreachable or ValueError(plain text)."""
    from muster_enterprise import setup
    if not origin_ok(base):
        raise ValueError("Use an https address, or http://127.0.0.1 for a server on this computer.")
    url = models_url(base)
    status, data = _http("GET", url, key, deadline or setup.Deadline())
    if status in (401, 403):
        raise ValueError("The router rejected the API key. Copy it again from the router's API keys page.")
    if status == 404:
        raise ValueError("The router has no model list at this address. Check that it ends in /v1.")
    if status != 200 or not isinstance(data, dict):
        raise ValueError(f"The router answered with error {status}. Check the address.")
    records = data.get("data") if isinstance(data.get("data"), list) else data.get("models")
    if not isinstance(records, list):
        raise ValueError("The router's answer had no model list.")
    ids = set()
    for item in records[:MAX_MODELS]:
        value = item if isinstance(item, str) else item.get("id") if isinstance(item, dict) else None
        if (isinstance(value, str) and MODEL_ID.fullmatch(value) and not (key and key in value)
                and not any(part in ("", ".", "..") for part in value.split("/"))):
            ids.add(value)
    return sorted(ids)


def split(base, ids):
    """Chat models and the rest, with the same filter as workspace catalogs."""
    from muster_enterprise import workspace_catalog
    data = workspace_catalog.prepare(dict(name="settings", provider=ROUTER, base=base, api="chat_completions"), ids)
    return data["chat"], data["other"]


def list_check(row, deadline):
    """Section test: one GET of the provider's model list. (ok, plain message)."""
    from muster_enterprise import setup
    try:
        ids = fetch_ids(row["base_url"], _key(row["name"]), deadline)
    except setup.Unreachable as error:
        return False, setup._unreachable(error, row["base_url"], "The provider")
    except ValueError as error:
        return False, str(error).replace("router", "provider")
    if ids and row["model_id"] not in ids:
        return False, f"Connected, but the provider doesn't list {row['model_id']}. Check the model ID."
    return True, "Connected."


def _router():
    address = (config._raw(config._doc(), "router_address") or "").strip()
    if not address:
        frappe.throw("Add the router address and key, then save.")
    key = config._password("router_key") or ""
    return address, key


@frappe.whitelist(methods=["POST"])
def fetch_router():
    """List the saved router's chat models. Nothing is added until the administrator ticks some."""
    frappe.only_for("System Manager")
    from muster_enterprise import setup
    address, key = _router()
    try:
        ids = fetch_ids(address, key)
    except setup.Unreachable as error:
        frappe.throw(setup._unreachable(error, address, "The router"))
    except ValueError as error:
        frappe.throw(str(error))
    chat, other = split(address, ids)
    added = {(r["base_url"].rstrip("/"), r["model_id"]) for r in rows()}
    return dict(models=[dict(id=i, added=(address.rstrip("/"), i) in added) for i in chat], other=len(other))


def router_label(model_id, taken):
    base = model_id.replace("/", " · ")[:140].strip()
    label, n = base, 2
    while label.casefold() in taken:
        label = f"{base[:134]} ({n})"
        n += 1
    return label


@frappe.whitelist(methods=["POST"])
def add_router_models(models):
    """Add ticked router models as rows. IDs are checked against a fresh list, never trusted from the client."""
    frappe.only_for("System Manager")
    from muster_enterprise import setup
    wanted = json.loads(models) if isinstance(models, str) else models
    if not isinstance(wanted, list) or not all(isinstance(i, str) for i in wanted) or len(wanted) > 500:
        frappe.throw("Tick the models to add.")
    address, key = _router()
    try:
        chat, _ = split(address, fetch_ids(address, key))
    except (setup.Unreachable, ValueError):
        frappe.throw("Couldn't read the router's model list again. Nothing was added.")
    doc = frappe.get_doc(config.DOCTYPE)
    taken = {(r.label or "").casefold() for r in doc.get("models") or []}
    present = {((r.base_url or "").rstrip("/"), r.model_id) for r in doc.get("models") or []}
    added = []
    for model_id in [i for i in wanted if i in set(chat)]:
        if (address.rstrip("/"), model_id) in present:
            continue
        label = router_label(model_id, taken)
        taken.add(label.casefold())
        doc.append("models", dict(label=label, connection="OpenAI-compatible", enabled=1, base_url=address,
                                  model_id=model_id, api_key=key or None))
        added.append(label)
    if added:
        doc.save()
    return dict(added=added)


@frappe.whitelist(methods=["POST"])
def test_model(row: str):
    """One tiny chat request for a saved row. Reports the result in plain words; never the key."""
    frappe.only_for("System Manager")
    from muster_enterprise import setup
    found = find(name=row)
    if not found:
        return dict(ok=False, message="Save the settings first, then test this model.")
    if not origin_ok(found["base_url"]):
        return dict(ok=False, message="Use an https address, or http://127.0.0.1 for a server on this computer.")
    key = _key(found["name"])
    body = dict(model=found["model_id"], max_tokens=5, messages=[dict(role="user", content="Reply with OK.")])
    try:
        status, data = _http("POST", chat_url(found["base_url"]), key, setup.Deadline(), body)
    except setup.Unreachable as error:
        return dict(ok=False, message=setup._unreachable(error, found["base_url"], "The provider"))
    reason = setup._error(data)
    if status == 200 and isinstance(data, dict) and isinstance(data.get("choices"), list) and data["choices"]:
        return dict(ok=True, message=f"{found['label']} answered. It's ready to use.")
    if status in (401, 403):
        message = "The provider rejected the API key. Copy it again from your provider's API keys page."
    elif status == 404 or (status == 400 and "model" in reason):
        message = "The provider doesn't know this model at this address. Check the model ID and the address."
    elif status == 429:
        message = "The provider is busy or the account is out of credit (error 429). Try again later."
    elif status == 200:
        message = "The address answered, but not like a chat model. Check that the address ends in /v1."
    else:
        message = f"The provider answered with error {status}. Check the address and model ID."
    return dict(ok=False, message=message)

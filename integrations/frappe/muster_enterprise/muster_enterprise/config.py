"""One place to read Muster settings: Muster Settings first, then site_config as a fallback.

MUS-SPEC-13-1338A. Every `muster_*` setting is read through get(). A value an administrator saved in
Muster Settings wins. An empty field falls back to the same key in site_config, so installs that
still keep settings there work unchanged. Secrets live in Password fields and are decrypted only
here, on the server. They are never returned by an API or written to a log.
"""
import json

import frappe

DOCTYPE = "Muster Settings"

DATA, SECRET, SWITCH, JSON = "data", "secret", "switch", "json"
ON, OFF = "On", "Off"

# site_config key -> (Muster Settings field, kind). Two keys may share one field.
FIELDS = {
    "muster_google_origin": ("site_address", DATA),
    "muster_providers_origin": ("site_address", DATA),
    "muster_providers_enabled": ("connections_switch", SWITCH),
    "muster_google_enabled": ("google_switch", SWITCH),
    "muster_google_gmail_client_id": ("google_gmail_client_id", DATA),
    "muster_google_gmail_client_secret": ("google_gmail_client_secret", SECRET),
    "muster_google_drive_client_id": ("google_drive_client_id", DATA),
    "muster_google_drive_client_secret": ("google_drive_client_secret", SECRET),
    "muster_google_gchat_client_id": ("google_gchat_client_id", DATA),
    "muster_google_gchat_client_secret": ("google_gchat_client_secret", SECRET),
    "muster_mattermost_origin": ("mattermost_address", DATA),
    "muster_mattermost_client_id": ("mattermost_client_id", DATA),
    "muster_mattermost_client_secret": ("mattermost_client_secret", SECRET),
    "muster_atlassian_client_id": ("atlassian_client_id", DATA),
    "muster_atlassian_client_secret": ("atlassian_client_secret", SECRET),
    "muster_github_client_id": ("github_client_id", DATA),
    "muster_github_client_secret": ("github_client_secret", SECRET),
    "muster_autodesk_client_id": ("autodesk_client_id", DATA),
    "muster_hindsight_url": ("hindsight_address", DATA),
    "muster_hindsight_key": ("hindsight_key", SECRET),
    "muster_hindsight_profiles": ("hindsight_destinations", JSON),
    "muster_hindsight_state": ("hindsight_state_folder", DATA),
    "muster_whatsapp_events": ("whatsapp_events", JSON),
    "muster_whatsapp_group_bot": ("whatsapp_group_bot", JSON),
    "muster_automatic_orders": ("automatic_orders_switch", SWITCH),
    "muster_self_gateway": ("self_gateway", JSON),
    "muster_private_delivery": ("private_delivery", JSON),
    "muster_mattermost_routing": ("mattermost_routing", JSON),
    "muster_mattermost_threads": ("mattermost_threads", JSON),
    "muster_mattermost_mcp_workspaces": ("mattermost_mcp_workspaces", JSON),
    "muster_thread_tools": ("thread_tools", JSON),
    "muster_thread_projects": ("thread_projects", JSON),
    "muster_thread_flow": ("thread_flow", JSON),
    "muster_task_transitions": ("task_transitions", JSON),
    "muster_project_delegation": ("project_delegation", JSON),
    "muster_project_teams": ("project_teams", JSON),
    "muster_inbox_task_execution": ("inbox_task_execution", JSON),
    "muster_node_path": ("node_path", DATA),
    "muster_soffice_path": ("soffice_path", DATA),
}

# Read through get() but only ever from site_config:
# - the loopback test switches relax the HTTPS checks and must never be set from a web form;
# - muster_models is kept as-is for existing installs. New models go in the Models table.
SITE_CONFIG_ONLY = frozenset(("muster_google_local_consent", "muster_mattermost_local_consent",
                              "muster_mattermost_private_pilot", "muster_models"))

# Names inside JSON settings that hold a secret. On save they are replaced by <name>_encrypted, which the
# WhatsApp, Mattermost thread and thread-tool readers already decrypt themselves.
SECRET_NAMES = frozenset(("secret", "key", "token", "bot_token", "access_token", "api_key", "client_secret", "password"))
# Readers that expect plain text get it back on read. Only these: some readers check exact key sets.
READ_PLAIN = frozenset(("key",))


def _site_config():
    conf = getattr(frappe, "conf", None)
    return conf if conf is not None else {}


def _doc():
    try:
        return frappe.get_cached_doc(DOCTYPE)
    except Exception:
        # Before migrate, during install, or without a database.
        return None


def _raw(doc, field):
    if doc is None:
        return None
    try:
        value = doc.get(field) if hasattr(doc, "get") else getattr(doc, field, None)
    except Exception:
        return None
    return value if isinstance(value, str) else None


def _password(field):
    try:
        from frappe.utils.password import get_decrypted_password
        value = get_decrypted_password(DOCTYPE, DOCTYPE, field, raise_exception=False)
    except Exception:
        return None
    return value if isinstance(value, str) and value else None


def encrypt_secrets(value):
    """Replace plain secrets inside parsed JSON with Frappe-encrypted text, recursively."""
    from frappe.utils.password import encrypt
    if isinstance(value, list):
        return [encrypt_secrets(item) for item in value]
    if not isinstance(value, dict):
        return value
    result = {}
    for name, item in value.items():
        if name in SECRET_NAMES and isinstance(item, str) and item and not value.get(name + "_encrypted"):
            result[name + "_encrypted"] = encrypt(item)
        elif name in SECRET_NAMES and isinstance(item, str) and value.get(name + "_encrypted"):
            continue  # Never keep a plain copy beside an encrypted one.
        else:
            result[name] = encrypt_secrets(item)
    return result


def _decrypt_secrets(value):
    if isinstance(value, list):
        return [_decrypt_secrets(item) for item in value]
    if not isinstance(value, dict):
        return value
    result = {name: _decrypt_secrets(item) for name, item in value.items()}
    for name in READ_PLAIN:
        encrypted = value.get(name + "_encrypted")
        if isinstance(encrypted, str) and encrypted and name not in value:
            try:
                from frappe.utils.password import decrypt
                plain = decrypt(encrypted)
            except Exception:
                continue
            if isinstance(plain, str):
                result[name] = plain
    return result


def from_settings(key):
    """The value saved in Muster Settings for this key, or None when the field is empty."""
    spec = FIELDS.get(key)
    if not spec or key in SITE_CONFIG_ONLY:
        return None
    field, kind = spec
    doc = _doc()
    raw = _raw(doc, field)
    if not raw or not raw.strip():
        return None
    if kind == SECRET:
        return None  # Secrets are read only through secret(), never through get().
    if kind == SWITCH:
        return 1 if raw == ON else 0 if raw == OFF else None
    if kind == JSON:
        try:
            return _decrypt_secrets(json.loads(raw))
        except (ValueError, TypeError, RecursionError):
            return None
    return raw.strip()


def _is_secret(key):
    return FIELDS.get(key, (None, None))[1] == SECRET


def get(key, default=None):
    """Muster Settings first, then site_config. Not for secrets: use secret()."""
    if _is_secret(key):
        raise ValueError("Read secrets with config.secret()")
    value = from_settings(key)
    if value is not None:
        return value
    try:
        value = _site_config().get(key)
    except Exception:
        return default
    return default if value is None else value


def secret(key):
    """A secret: the encrypted Password field first, then site_config. Server-side only; never return or log it."""
    if not _is_secret(key):
        raise ValueError("Not a secret setting")
    field = FIELDS[key][0]
    raw = _raw(_doc(), field)
    if raw and raw.strip():
        value = _password(field)
        if value:
            return value
    try:
        value = _site_config().get(key)
    except Exception:
        return None
    return value if isinstance(value, str) and value else None


def require_secret(key):
    value = secret(key)
    if not value:
        raise KeyError(key)
    return value


def is_set(key):
    """True when a value is saved in Muster Settings or site_config. Never decrypts anything."""
    spec = FIELDS.get(key)
    if spec and key not in SITE_CONFIG_ONLY:
        raw = _raw(_doc(), spec[0])
        if raw and raw.strip() and (spec[1] != JSON or from_settings(key) is not None):
            return True
    try:
        value = _site_config().get(key)
    except Exception:
        value = None
    return value not in (None, "", {}, [])


def has(key):
    """True when the key is set anywhere, even to an empty or disabled value (presence checks)."""
    if from_settings(key) is not None:
        return True
    try:
        return key in _site_config()
    except Exception:
        return False


def source(key):
    """Where the value comes from: "settings", "site_config" or None. Never the value itself."""
    spec = FIELDS.get(key)
    if spec and spec[1] == SECRET and key not in SITE_CONFIG_ONLY:
        raw = _raw(_doc(), spec[0])
        if raw and raw.strip():
            return "settings"
    elif from_settings(key) is not None:
        return "settings"
    try:
        value = _site_config().get(key)
    except Exception:
        value = None
    return "site_config" if value not in (None, "", {}, []) else None


def require(key):
    """Like site_config[key]: a missing value is an error, not a silent empty string."""
    value = get(key)
    if value in (None, ""):
        raise KeyError(key)
    return value

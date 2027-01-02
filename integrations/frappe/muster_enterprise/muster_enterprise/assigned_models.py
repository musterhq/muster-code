"""The workspace stores a name. Only an authorized server-side turn resolves a key.

Sources, in order: Muster Settings models, site_config muster_models, then Flow models when Flow is
installed and offered. No module-level Flow import: Frappe v15 has no Flow.
"""
import re

import frappe
from muster_enterprise.config import get as setting

PREFIX = "Flow · "


def _model(name):
    if not name or frappe.session.user == "Guest" or not frappe.session.user:
        return None
    doc = frappe.get_doc("Flow Model", name)
    if (doc.name != name or not doc.enabled or doc.embedding or not doc.provider
            or not doc.has_permission("read")):
        return None
    if doc.roles and not set(frappe.get_roles(frappe.session.user)).intersection(r.role for r in doc.roles):
        return None
    provider = frappe.get_doc("Flow Provider", doc.provider)
    if not provider.enabled or provider.name != doc.provider:
        return None
    owner, _, upstream = doc.model_id.partition("/")
    if owner != provider.name or owner in ("codex", "mock"):
        return None
    # Only the configured provider (or the site's saved gateway) chooses a host.
    base = (provider.base_url or "").rstrip("/")
    if owner == "grove" and not provider.api:
        from frappe.flow.lib.model import site_key
        base = (site_key() or {}).get("gateway_url", "").rstrip("/")
        if not base:
            return None
    if doc.base_url and doc.base_url.rstrip("/") != base:
        return None
    from muster_enterprise.provider_transport import endpoint
    api, url = endpoint(provider, doc.model_id, base)
    config = dict(kind="flow", name=name, model=upstream, url=url, api=api, provider=owner,
                  custom=provider.api or "", base=base, user=frappe.session.user)
    if owner == "azure":
        deployment = doc.model_params().get("deployment")
        if deployment:
            if not isinstance(deployment, str) or not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_.-]{0,139}", deployment):
                return None
            config["deployment"] = deployment
    return config


def flow_installed():
    """True only when the Flow app's doctypes exist. Frappe v15 has no Flow."""
    try:
        return bool(frappe.db.exists("DocType", "Flow Model"))
    except Exception:
        return False


def flow_offered():
    """Flow models are an optional extra: listed when Flow is installed and the site still offers them."""
    if not flow_installed():
        return False
    try:
        value = frappe.db.get_single_value("Muster Settings", "offer_flow_models")
    except Exception:
        return True
    return value is None or str(value) not in ("0", "")


def resolve(label,workspace=None):
    # Muster Settings models first, then site_config muster_models, then Flow (when installed and offered).
    from muster_enterprise import settings_models
    if settings_models.find(label=label):
        return settings_models.resolve(label)
    profiles = setting("muster_models") or {}
    if label in profiles:
        return profiles[label]
    if workspace and label and not label.startswith(PREFIX) and "/" in label:
        from muster_enterprise.workspace_catalog import route
        try:
            return route(label,workspace)
        except Exception:
            return None
    if not label or not label.startswith(PREFIX) or not flow_offered():
        return None
    try:
        return _model(label[len(PREFIX):])
    except Exception:
        # Optional app, revoked model, removed provider or a permission error.
        return None


def available(workspace=None):
    from muster_enterprise import settings_models
    labels = set(settings_models.labels())
    labels.update(label for label in (setting("muster_models") or {}) if not settings_models.find(label=label))
    names = []
    try:
        if not flow_offered():
            raise LookupError("Flow is not installed or not offered")
        while True:
            page=frappe.get_list("Flow Model",filters={"enabled":1,"embedding":0},pluck="name",
                                 order_by="name asc",start=len(names),limit_page_length=500)
            if not page or (names and names[-1]==page[-1]):
                break
            names.extend(page)
            if len(page)<500:
                break
    except Exception:
        names = []
    for name in names:
        if not isinstance(name, str) or not name.strip() or len(PREFIX+name) > 140 or not name.isprintable():
            continue
        label = PREFIX+name
        if label not in labels and resolve(label):
            labels.add(label)
    if workspace:
        from muster_enterprise.workspace_catalog import choices
        try:
            labels.update(choices(workspace))
        except Exception:
            pass  # A Flow-sourced catalog on a site without Flow offers nothing.
    return sorted(labels)


def check_route(config):
    if config.get("selection"):
        from muster_enterprise.workspace_catalog import check
        return check(config)
    if resolve(PREFIX + config["name"]) != config:
        raise ValueError("The assigned Flow model changed or is not available.")


def transport(config):
    from frappe.flow.lib.model import model_config

    check_route(config)
    # Flow resolves only the current session's permitted model and native key.
    # Azure names a deployment separately. Ignore arbitrary headers and all other extras.
    model = model_config(config["name"])
    if config.get("selection"):
        # Only the approved provider can supply the key. A model-specific credential must never be reused.
        seed = frappe.get_doc("Flow Model",config["name"])
        if seed.get("api_key") or model.get("model")!=seed.model_id:
            raise ValueError("The provider credential changed.")
        model = dict(model, model=config["selection"])
    if ((model.get("api") or "") != config["custom"] or
            (model.get("api_base") or "").rstrip("/") != config["base"] or
            model.get("model") != config["provider"] + "/" + config["model"]):
        raise ValueError("The Flow provider changed. Check its settings.")
    if config["provider"] == "azure":
        deployment = (model.get("model_params") or {}).get("deployment") or None
        if deployment != config.get("deployment"):
            raise ValueError("The assigned deployment changed.")
    check_route(config)
    return {**config, "key": model.get("api_key")}

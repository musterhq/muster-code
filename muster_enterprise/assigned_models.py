"""The workspace stores a name. Only an authorized server-side turn resolves a Flow key."""
import re
from urllib.parse import urlsplit

import frappe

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
    if not provider.enabled or provider.api != "chat_completions":
        return None
    # Never attach a provider's credential to a model-level URL override.
    base = (provider.base_url or "").strip().rstrip("/")
    url = urlsplit(base)
    if (url.scheme != "https" or not url.hostname or url.username or url.password or url.query
            or url.fragment or (doc.base_url and doc.base_url.rstrip("/") != base)):
        return None
    owner, _, upstream = doc.model_id.partition("/")
    if owner != provider.name or not re.fullmatch(r"[a-zA-Z0-9~][a-zA-Z0-9_./:~-]*", upstream):
        return None
    return dict(kind="flow", name=name, model=upstream, url=base+"/chat/completions")


def resolve(label):
    profiles = frappe.conf.get("muster_models") or {}
    if label in profiles:
        return profiles[label]
    if not label or not label.startswith(PREFIX):
        return None
    try:
        return _model(label[len(PREFIX):])
    except Exception:
        # Optional app, revoked model, removed provider or a permission error.
        return None


def available():
    labels = set((frappe.conf.get("muster_models") or {}).keys())
    try:
        names = frappe.get_list("Flow Model", filters={"enabled": 1, "embedding": 0},
                                pluck="name", order_by="name asc", limit_page_length=200)
    except Exception:
        names = []
    for name in names:
        if not isinstance(name, str) or not name.strip() or len(PREFIX+name) > 140 or not name.isprintable():
            continue
        label = PREFIX+name
        if label not in labels and resolve(label):
            labels.add(label)
    return sorted(labels)


def transport(config):
    from frappe.flow.lib.model import model_config

    # Always recheck the current user and live provider before asking Flow for credentials.
    if resolve(PREFIX+config["name"]) != config:
        raise ValueError("The assigned Flow model changed or is not available.")
    model = model_config(config["name"])
    if (model.get("api") != "chat_completions" or
            (model.get("api_base") or "").rstrip("/")+"/chat/completions" != config["url"] or
            model.get("model", "").partition("/")[2] != config["model"]):
        raise ValueError("The Flow provider changed. Check its settings.")
    return {**config, "key": model.get("api_key")}

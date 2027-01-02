"""Workspace-local gateway profiles. No global Flow registrations or credentials are created.

The source is a Muster Settings model on the router (any Frappe version), or a Flow model linked to a
gateway (sites with Flow). No module-level Flow import.
"""
import hashlib
import json
import re

import frappe
from muster_enterprise import assigned_models, provider_catalog

WORKSPACE = "Muster Workspace"
# The provider may return non-chat endpoints in the same /models response.
NON_CHAT = re.compile(
    r"(^|[/_.:-])(embed(?:ding|dings)?|rerank(?:er)?|speech|whisper|tts|stt|asr|transcrib\w*|translat\w*|"
    r"moderation|image|imagine|video|dall-?e|sora|stable-diffusion|flux|music|realtime|"
    r"imagen|veo|audio|ocr)(?:\d+)?([/_.:-]|$)", re.I)
MEDIA_PROVIDERS = {"aihorde","deepgram","dg","elevenlabs","rev-ai","veo-free","veoaifree-web"}


def preference_key(workspace):
    return "muster_model_"+hashlib.sha256(workspace.encode()).hexdigest()[:24]


def prepare(base, ids):
    chat, other = [], []
    for item in sorted(set(ids)):
        if not provider_catalog.MODEL.fullmatch(item) or any(p in ("",".","..") for p in item.split("/")):
            continue
        if item.split("/")[0].lower() in MEDIA_PROVIDERS or NON_CHAT.search(item):
            other.append(item)
        else:
            chat.append(item)
    return dict(source=base["name"], provider=base["provider"], base=base["base"], api=base["api"],
                chat=chat, other=other)


def registered(provider):
    # Even disabled or restricted Flow models must never acquire an alternate access path.
    return set(frappe.get_all("Flow Model",filters={"model_id":["like",provider+"/%"]},
                             pluck="model_id",limit_page_length=0))


def stored(workspace):
    if not isinstance(workspace,str) or not workspace or len(workspace)>140:
        return {}
    row=frappe.db.get_value(WORKSPACE,workspace,["enabled","user_group","model_catalog"],as_dict=True)
    if not row or not row.enabled or not row.model_catalog:
        return {}
    data=json.loads(row.model_catalog)
    if data.get("workspace")!=workspace or data.get("group")!=row.user_group or data.get("site")!=frappe.local.site:
        return {}
    return data


def _settings(data):
    return data.get("source_type") == "settings"


def _source(data):
    if not data:
        return None
    if _settings(data):
        from muster_enterprise import settings_models
        model=settings_models.resolve(data["source"])
        if not model or model["url"]!=settings_models.chat_url(data["base"]) or data["provider"]!=settings_models.ROUTER:
            return None
        return model
    if not assigned_models.flow_offered():
        return None
    model=assigned_models._model(data["source"])
    if not model or any(data[k]!=model[k] for k in ("provider","base","api")):
        return None
    return model


def choices(workspace):
    data=stored(workspace)
    base=_source(data)
    if not base:
        return []
    occupied=set() if _settings(data) else registered(data["provider"])
    prefix=data["provider"]+"/"
    return [prefix+item for item in data["chat"] if prefix+item not in occupied and len(prefix+item)<=140]


def route(label, workspace):
    data=stored(workspace)
    base=_source(data)
    if not base or not label.startswith(data["provider"]+"/"):
        return None
    model=label.partition("/")[2]
    if model not in data["chat"] or (not _settings(data) and frappe.db.exists("Flow Model",{"model_id":label})):
        return None
    return dict(base,model=model,workspace=workspace,selection=label)


def check(config):
    from muster_enterprise import api
    user=frappe.session.user
    if not user or user=="Guest" or user!=config["user"]:
        raise ValueError
    row=next((w for w in api.workspaces(user) if w.name==config["workspace"]),None)
    if (not row or not row.allow_agent or row.agent_profile!=config["selection"]
            or not row.daily_budget or not api.settings().allow_agents
            or route(config["selection"],row.name)!=config):
        raise ValueError("Model assignment or workspace access changed.")


def _settings_catalog(source):
    """A router catalog whose source is a Muster Settings model. Works without Flow."""
    from muster_enterprise import settings_models, setup
    base=settings_models.resolve(source)
    row=settings_models.find(label=source)
    if not base or not row:
        frappe.throw("Choose an enabled model from Muster Settings › Models first.")
    try:
        ids=settings_models.fetch_ids(row["base_url"],settings_models._key(row["name"]))
    except (setup.Unreachable, ValueError):
        frappe.throw("Could not refresh the router. Previous choices are unchanged.")
    if not ids or base["model"] not in ids:
        frappe.throw("The router's list did not include the assigned model. No changes saved.")
    data=prepare(dict(name=source,provider=settings_models.ROUTER,base=row["base_url"],api="chat_completions"),ids)
    data["source_type"]="settings"
    return data,base


def _flow_catalog(label, prior):
    if not assigned_models.flow_offered():
        frappe.throw("Choose a model from Muster Settings › Models first.")
    name=label.removeprefix(assigned_models.PREFIX) if label.startswith(assigned_models.PREFIX) else prior.get("source")
    base=assigned_models._model(name)
    if not base or base["custom"] not in ("chat_completions","responses"):
        frappe.throw("Select an enabled Flow chat model linked to a gateway first.")
    doc=frappe.get_doc("Flow Provider",base["provider"])
    doc.check_permission("read")
    doc.check_permission("write")
    if frappe.get_doc("Flow Model",name).get("api_key"):
        frappe.throw("Use a Flow model linked to the gateway without a separate key.")
    try:
        ids=provider_catalog._fetch(doc)
    except provider_catalog._Failure:
        frappe.throw("Could not refresh the provider. Previous choices are unchanged.")
    if not ids or base["model"] not in ids:
        frappe.throw("The catalog did not include the assigned model. No changes saved.")
    return prepare(base,ids),base


@frappe.whitelist(methods=["POST"])
def sync(workspace: str):
    """Approve a snapshot of the saved gateway, never IDs or an endpoint supplied by a client."""
    frappe.only_for("System Manager")
    row=frappe.get_doc(WORKSPACE,workspace)
    row.check_permission("write")
    if not row.enabled or not row.allow_agent:
        frappe.throw("Enable agent chat in this workspace first.")
    label=row.agent_profile or ""
    prior=stored(workspace)
    from muster_enterprise import settings_models
    source=label if settings_models.find(label=label) else (
        prior.get("source") if _settings(prior) and not label.startswith(assigned_models.PREFIX) else None)
    if source:
        data,base=_settings_catalog(source)
    else:
        data,base=_flow_catalog(label, prior)
    data.update(workspace=workspace,group=row.user_group,site=frappe.local.site)
    before=row.modified
    current=frappe.get_doc(WORKSPACE,workspace,for_update=True)
    current.check_permission("write")
    if current.modified!=before or _source(data)!=base:
        frappe.throw("Configuration changed. Reload and try again.")
    text=json.dumps(data,separators=(",",":"))
    if len(text)>1000000:
        frappe.throw("Catalog too large. No changes saved.")
    if current.agent_profile and not current.agent_profile.startswith(assigned_models.PREFIX) and current.agent_profile not in {data["provider"]+"/"+i for i in data["chat"]}:
        frappe.throw("Choose a registered model before replacing the current catalog.")
    current.db_set("model_catalog",text)
    from muster_enterprise import policy
    policy.invalidate(current)
    return dict(provider=data["provider"],total=len(data["chat"])+len(data["other"]),chat=len(data["chat"]),other=len(data["other"]))


@frappe.whitelist(methods=["POST"])
def personal(workspace: str, model: str):
    """A preference can never override an administrator's explicit individual assignment."""
    from muster_enterprise import api, policy
    user=frappe.session.user
    if not user or user=="Guest":
        api.deny()
    row=next((w for w in api.workspaces(user) if w.name==workspace),None)
    if not row or not row.allow_agent or not row.daily_budget or not stored(workspace):
        api.deny()
    if frappe.db.exists("Muster Model Assignment",dict(workspace=workspace,user=user,enabled=1)):
        frappe.throw("Your administrator assigned a model to this account.")
    if model and model not in choices(workspace):
        api.deny()
    frappe.defaults.set_user_default(preference_key(workspace),model or None,user=user)
    policy.invalidate(None)
    return model or ""


@frappe.whitelist(methods=["POST"])
def disable(workspace: str):
    frappe.only_for("System Manager")
    row=frappe.get_doc(WORKSPACE,workspace,for_update=True)
    row.check_permission("write")
    if not row.model_catalog:
        return
    prefix=json.loads(row.model_catalog)["provider"]+"/"
    active=frappe.get_all("Muster Model Assignment",filters={"workspace":workspace,"enabled":1},pluck="model")
    if any((label or "").startswith(prefix) for label in [row.agent_profile,*active]):
        frappe.throw("Select registered models for the workspace and individual assignments first.")
    row.db_set("model_catalog",None)
    from muster_enterprise import policy
    policy.invalidate(row)

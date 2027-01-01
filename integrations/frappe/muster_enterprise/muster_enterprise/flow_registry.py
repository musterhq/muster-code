"""Discover Frappe's code-registered tools without importing paths provided by an agent."""
import copy
import hashlib
import json
import re

import frappe

from muster_enterprise import api, policy, thread_flow as flow

# Identity, tenant and capabilities always flow from the authenticated request.
RESERVED = frozenset(("user", "employee", "ctx", "session", "session_id", "workspace", "site", "approval_mode",
                      "result_token", "api_key", "access_token", "ignore_permissions", "run_as", "confirmed"))
SLUG = re.compile(r"[a-z][a-z0-9_]*/[a-z][a-z0-9_]*")


def names(slugs):
    from frappe.flow.tools.builtins import tool_call_name
    pairs = {}
    for slug in slugs:
        if not isinstance(slug, str) or not SLUG.fullmatch(slug):
            continue
        name = tool_call_name(slug)
        if name in pairs or not re.fullmatch(r"[a-z][a-z0-9_]{0,63}", name):
            continue
        pairs[name] = slug
    return pairs


def approved(context, name):
    """Match enabled Flow Agent membership and the framework-generated record on each call."""
    from frappe.flow.lib.tool import Tool
    site, user, row, agent, slugs = context
    slug = names(slugs).get(name)
    if not slug or slug.startswith("frappe/"):
        raise flow.Denied()
    app, function = slug.split("/")
    if app not in frappe.get_installed_apps():
        raise flow.Denied()
    doc = flow._tool_doc(agent, slug)
    path = doc.import_path or ""
    if (doc.type != "Imported" or not doc.is_system_generated or doc.get("code")
            or not path.startswith(app + ".") or not all(part.isidentifier() for part in path.split("."))):
        raise flow.Denied()
    try:
        registered = frappe.get_attr(path)
        if not isinstance(registered, Tool) or registered.name != function:
            raise flow.Denied()
        tool = doc.to_tool()
    except (ImportError, AttributeError, frappe.ValidationError) as exc:
        raise flow.Denied() from exc
    if (tool.func is not registered.func or tool.name != name or tool.parameters != registered.parameters
            or (tool.background and not registered.background)):
        raise flow.Denied()
    # Never downgrade a confirmation required by the code, even on a stale Flow Tool row.
    gated = any(rule is not False for rule in (registered.requires_confirmation, tool.requires_confirmation,
                                              registered.needs_user, tool.needs_user))
    if gated and (not policy.can_review_flow(user) or not row.allow_inbox
                  or row.chat_access == "read-only" or not row.flow_allow_changes):
        raise flow.Denied()
    schema = copy.deepcopy(tool.parameters)
    props = schema.get("properties")
    if not isinstance(props, dict) or RESERVED.intersection(props):
        raise flow.Denied()
    if "project" in props:
        if not (row.flow_project or row.get("erp_project")):
            raise flow.Denied()
        props.pop("project")
        schema["required"] = [k for k in schema.get("required", []) if k != "project"]
    schema["additionalProperties"] = False
    return dict(name=name, description=tool.description or name, inputSchema=schema,
                requires_confirmation=gated), tool


def fingerprint(context, schema, tool):
    """Bind an Inbox decision to the current agent, callable and input contract."""
    actor = context[3]
    function = tool.func
    code = getattr(function, "__code__", None)
    import marshal
    digest = hashlib.sha256(marshal.dumps(code)).hexdigest() if code else ""
    data = [actor.name, function.__module__, function.__qualname__, digest, schema]
    return hashlib.sha256(json.dumps(data, sort_keys=True, default=str).encode()).hexdigest()


def validate(schema, args):
    """Validate the full declared shape before showing a proposal. No external schema resolution."""
    from jsonschema import Draft202012Validator
    def local(value):
        if isinstance(value, list):
            return all(local(item) for item in value)
        if not isinstance(value, dict):
            return True
        for key, child in value.items():
            if key in ("$id", "$dynamicRef") or (key == "$ref" and not str(child).startswith("#/")):
                return False
            if not local(child):
                return False
        return True
    if not isinstance(args, dict) or len(json.dumps(args, ensure_ascii=False, allow_nan=False).encode()) > 16384:
        api.deny()
    if not local(schema) or not Draft202012Validator(schema).is_valid(args):
        api.deny()

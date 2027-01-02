"""Explicit, read-only Frappe Flow Tool commands in enterprise Mattermost threads.

Only three exact commands exist: `@muster flow tools`, `@muster flow get tasks` and
`@muster flow get tasks <TASK-ID>`. Every reply, including a refusal, is preceded by a live guard()
check. Tools run as the employee, through a real enabled Flow Agent and Flow Tool, and only via an
exact adapter registered below: nothing from the thread chooses a method, import path or argument.
"""
import re
import uuid
from dataclasses import dataclass
from typing import Callable

import frappe

ID = r"(?P<id>[A-Za-z][A-Za-z0-9]*(?:-[A-Za-z0-9]+)+)"
CLAIM = re.compile(r"\s*@muster\s+flow(?:\s.*)?", re.I | re.S)
TOOLS = re.compile(r"\s*@muster\s+flow\s+tools\s*", re.I)
TASKS = re.compile(rf"\s*@muster\s+flow\s+get\s+tasks(?:\s+{ID})?\s*", re.I)
READ_RECORDS = "frappe/read_records"
BUILTINS = "frappe.flow.tools.builtins"
LIMIT = 20
TASK_FIELDS = ("status", "priority")
UNAVAILABLE = "Flow tools aren’t available in this thread."
STOPPED = "Stopped: this thread action is no longer allowed."
UNSUPPORTED = ("That Flow command isn’t supported. Use “@muster flow tools”, “@muster flow get tasks” or "
               "“@muster flow get tasks TASK-ID”. Nothing was run.")


class Stop(Exception):
    pass


class Denied(Exception):
    def __init__(self, reply=UNAVAILABLE):
        super().__init__(reply)
        self.reply = reply


@dataclass(frozen=True)
class Adapter:
    """One exact, reviewed way to call one Flow Tool from a thread.

    `module`/`attribute` name the only callable the tool may resolve to, `parameters` the exact schema
    properties it must declare, and `arguments` builds every argument server-side.
    """
    tool: str
    module: str
    attribute: str
    parameters: frozenset
    system: bool
    arguments: Callable


def _read_records_arguments(scope, fields, record=None):
    filters = dict(scope)
    if record:
        filters["name"] = record
    return dict(doctype="Task", filters=filters, fields=["name", *fields], limit=1 if record else LIMIT,
                order_by="modified desc")


SYSTEM_ADAPTERS = {
    READ_RECORDS: Adapter(READ_RECORDS, BUILTINS, "read_records",
                          frozenset({"doctype", "filters", "fields", "limit", "order_by", "parent_doctype"}),
                          True, _read_records_arguments),
}
# Custom Imported Flow Tools must be added here in code, one reviewed Adapter each; never from config.
CUSTOM_ADAPTERS = {}


def adapter(name):
    return SYSTEM_ADAPTERS.get(name) or CUSTOM_ADAPTERS.get(name)


def claims(text):
    if not isinstance(text, str) or "\n" in text.strip() or "\r" in text or len(text) > 400:
        return False
    return text.lower().count("@muster") == 1 and CLAIM.fullmatch(text) is not None


def parse(text):
    if not claims(text):
        return None
    if TOOLS.fullmatch(text):
        return dict(verb="tools", id=None)
    match = TASKS.fullmatch(text)
    if match:
        return dict(verb="tasks", id=match.group("id"))
    return dict(verb="unsupported", id=None)


def execute(user, workspace, text, guard):
    if not claims(text):
        return None
    command = parse(text)
    try:
        _check(guard)
        if command["verb"] == "unsupported":
            return UNSUPPORTED
        try:
            context = _context(user, workspace, command["verb"] == "tasks")
        except Denied as denied:
            return denied.reply
        except Stop:
            raise
        except Exception:
            return UNAVAILABLE
        if command["verb"] == "tools":
            return _tools(context, guard)
        return _tasks(context, command["id"], guard)
    except Stop:
        return STOPPED


def _check(guard):
    try:
        allowed = guard() is True
    except Exception:
        allowed = False
    if not allowed:
        raise Stop


def _binding(user, workspace):
    # The workspace binding follows the employee's current membership. Legacy configs
    # remain available only for sites that never configured an agent on this workspace.
    from muster_enterprise import compat
    if not compat.flow_installed():
        raise Denied
    agent_id = frappe.db.get_value("Muster Workspace", workspace, "flow_agent")
    if isinstance(agent_id, str) and agent_id:
        doc = frappe.get_doc("Muster Workspace", workspace)
        if not doc.get("flow_enabled"):
            raise Denied
        if doc.get("flow_follow_agent"):
            linked = frappe.get_doc("Flow Agent", doc.flow_agent)
            tools = [entry.tool for entry in linked.tools if entry.tool]
        else:
            tools = [v.strip() for v in (doc.get("flow_allowed_tools") or "").splitlines() if v.strip()]
        return doc.flow_agent, list(dict.fromkeys(tools))
    conf = (frappe.conf or {}).get("muster_thread_flow")
    if not isinstance(conf, dict) or conf.get("enabled") is not True or not isinstance(conf.get("bindings"), list):
        raise Denied
    mine = [b for b in conf["bindings"] if isinstance(b, dict) and b.get("employee") == user and b.get("workspace") == workspace]
    if len(mine) != 1 or mine[0].get("workspace") != workspace:
        raise Denied
    agent, tools = mine[0].get("agent"), mine[0].get("tools")
    if not isinstance(agent, str) or not agent.strip() or not isinstance(tools, list):
        raise Denied
    if not tools or not all(isinstance(t, str) and t for t in tools):
        raise Denied
    return agent, list(dict.fromkeys(tools))


def _roles_ok(doc, user_roles):
    rows = getattr(doc, "roles", None) or []
    roles = {getattr(r, "role", None) for r in rows} - {None}
    return bool(roles & user_roles)


def _agent(name, user):
    try:
        agent = frappe.get_doc("Flow Agent", name)
    except Exception:
        raise Denied
    if agent.name != name or agent.enabled != 1 or agent.has_permission("read") is not True:
        raise Denied
    user_roles = set(frappe.get_roles(user) or [])
    if (getattr(agent, "roles", None) and not _roles_ok(agent, user_roles)) or not agent.model:
        raise Denied
    try:
        model = frappe.get_doc("Flow Model", agent.model)
    except Exception:
        raise Denied
    if model.enabled != 1 or model.has_permission("read") is not True:
        raise Denied
    if getattr(model, "roles", None) and not _roles_ok(model, user_roles):
        raise Denied
    return agent


def _context(user, workspace, need_tasks):
    from muster_enterprise import api, thread_actions
    kinds = thread_actions.permitted(user, workspace)
    if kinds is None:
        raise Denied
    agent_name, tools = _binding(user, workspace)
    row = next((r for r in api.workspaces(user) or [] if r.name == workspace), None)
    if not row or not (row.allow_records and row.allow_agent and row.allow_inbox):
        raise Denied
    if need_tasks and ("Task" not in kinds or not row.erp_project):
        raise Denied("Tasks aren’t available in this workspace.")
    return dict(user=user, workspace=workspace, row=row, agent=_agent(agent_name, user), tools=tools)


def _tool_doc(agent, name):
    if not agent.has_tool(name):
        raise Denied(f"Flow tool {name} isn’t enabled for {agent.name}.")
    try:
        doc = frappe.get_doc("Flow Tool", name)
    except Exception:
        raise Denied(f"Flow tool {name} isn’t enabled for {agent.name}.")
    if doc.name != name or doc.enabled != 1:
        raise Denied(f"Flow tool {name} isn’t enabled for {agent.name}.")
    return doc


def _resolve(agent, name):
    spec = adapter(name)
    if spec is None:
        raise Denied(f"Flow tool {name} isn’t supported from a thread. Nothing was run.")
    doc = _tool_doc(agent, name)
    expected = f"{spec.module}.{spec.attribute}"
    if (doc.type != "Imported" or (doc.import_path or "").strip() != expected
            or bool(doc.is_system_generated) is not spec.system or getattr(doc, "code", None)):
        raise Denied(f"Flow tool {name} isn’t an approved imported tool. Nothing was run.")
    import importlib
    approved = getattr(importlib.import_module(spec.module), spec.attribute, None)
    tool = doc.to_tool()
    approved_func = getattr(approved, "func", approved)
    if approved is None or getattr(tool, "func", None) is not approved_func:
        raise Denied(f"Flow tool {name} doesn’t resolve to its approved function. Nothing was run.")
    properties = (getattr(tool, "parameters", None) or {}).get("properties")
    if not isinstance(properties, dict) or frozenset(properties) != spec.parameters:
        raise Denied(f"Flow tool {name} has an unexpected schema. Nothing was run.")
    return spec, tool


def _needs_confirmation(tool, arguments):
    rule = getattr(tool, "requires_confirmation", False)
    try:
        return bool(rule(arguments)) if callable(rule) else bool(rule)
    except Exception:
        return True


def _tools(context, guard):
    agent, lines = context["agent"], []
    for name in context["tools"]:
        if adapter(name) is None:
            lines.append(f"{name} (not supported from threads)")
            continue
        try:
            _resolve(agent, name)
        except Denied:
            lines.append(f"{name} (unavailable)")
            continue
        lines.append(f"{name} (read-only)")
    _check(guard)
    return f"Flow tools for {agent.name}: " + "; ".join(lines) + "."


def _task_fields():
    meta = frappe.get_meta("Task")
    access = set(meta.get_permlevel_access("read") or [])
    fields = []
    for key in TASK_FIELDS:
        field = meta.get_field(key)
        if field and (field.permlevel or 0) in access:
            fields.append(key)
    return fields


def _tasks(context, record, guard):
    from muster_enterprise import records
    agent, row = context["agent"], context["row"]
    if READ_RECORDS not in context["tools"]:
        return f"Flow tool {READ_RECORDS} isn’t enabled for this thread."
    try:
        spec, tool = _resolve(agent, READ_RECORDS)
        if frappe.has_permission("Task", "read") is not True:
            raise Denied("Tasks aren’t available in this workspace.")
        scope = records._scope(row, "Task")
        if not isinstance(scope, dict) or row.erp_project not in scope.values():
            raise Denied("Tasks aren’t available in this workspace.")
        fields = _task_fields()
        arguments = spec.arguments(scope, fields, record)
    except Denied as denied:
        return denied.reply
    except Exception:
        return "Tasks aren’t available in this workspace."
    if _needs_confirmation(tool, arguments):
        return f"Flow tool {READ_RECORDS} needs confirmation, so it isn’t run from a thread. Nothing was changed."
    from frappe.flow.lib.tool import ToolContext
    ctx = ToolContext(session_id=f"muster-thread-{uuid.uuid4().hex}", agent=agent.name, user=context["user"],
                      read_only=True)
    _check(guard)
    try:
        result = tool(**arguments, ctx=ctx)
    except Exception:
        return f"Couldn’t read tasks with {READ_RECORDS} right now. Nothing was changed."
    found = result.get("records") if isinstance(result, dict) else None
    if not isinstance(found, list):
        return f"Couldn’t read tasks with {READ_RECORDS} right now. Nothing was changed."
    shown = []
    for item in found[:arguments["limit"]]:
        name = item.get("name") if isinstance(item, dict) else None
        if not isinstance(name, str) or (record and name != record):
            continue
        _check(guard)
        try:
            doc = records.load(row, "Task", name)
            doc.apply_fieldlevel_read_permissions()
        except Exception:
            continue
        parts = [f"{key} {str(doc.get(key))[:80]}" for key in fields if doc.get(key) not in (None, "")]
        shown.append(f"{name}" + (f": {', '.join(parts)}" if parts else ""))
    _check(guard)
    if record:
        return f"Task {shown[0]}." if shown else f"Task {record} isn’t available in this workspace."
    if not shown:
        return "No tasks in this workspace."
    return f"Tasks via {agent.name} ({len(shown)}): " + "; ".join(shown) + "."

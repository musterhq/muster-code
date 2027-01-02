"""Employee-scoped MCP bindings for installed, reviewed Frappe Flow functions.

The model never chooses a Python entry point, employee, project, confirmation, or OAuth client.
Tool names follow Frappe's tool_call_name convention. Writes are proposals until the desktop
employee reviews them. No task is reported as saved on a permission error or empty receipt.
"""
import copy
from datetime import timedelta
import secrets
import json
import re
from muster_enterprise import api, policy, flow_registry, thread_flow as flow
import frappe

APP = "hybrowlabs_implementation"
TOOLS = {APP + "__" + name: (APP + ".assistant." + name, write) for name, write in (
    ("get_tasks", False), ("get_requirements", False), ("get_updates", False),
    ("create_tasks_from_requirements", True), ("save_requirement", True), ("save_update", True))}
TOOLS[APP + "__find_requirements_in_document"] = (APP + ".scope_tool.find_requirements_in_document", False)
REQUEST = re.compile(r"[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}")
READ = "read_records"


def validate(schema, arguments):
    if not isinstance(arguments, dict) or len(json.dumps(arguments, ensure_ascii=False).encode()) > 16384:
        api.deny()
    props = schema["properties"]
    if set(arguments) - set(props) or set(schema.get("required", [])) - set(arguments):
        api.deny()
    for k, value in arguments.items():
        prop = props[k]
        if prop.get("type") == "array" and prop.get("items", {}).get("type") == "string":
            if not isinstance(value, list) or not 1 <= len(value) <= 100 or any(
                    not isinstance(v, str) or not v.strip() or len(v) > 140 for v in value):
                api.deny()
        elif prop.get("type") == "string":
            if not isinstance(value, str) or len(value) > 12000 or "\x00" in value:
                api.deny()
        elif prop.get("type") == "integer":
            if type(value) is not int or not 0 <= value <= 10000:
                api.deny()
        elif prop.get("type") != "boolean" or type(value) is not bool:
            api.deny()
        if "enum" in prop and value not in prop["enum"]:
            api.deny()


def _scope(workspace):
    return _authorized(*api.member(), workspace)


def _authorized(site, user, workspace):
    row = next((r for r in api.workspaces(user) if r.name == workspace), None)
    if not row or not row.allow_agent or not row.allow_records:
        api.deny()
    try:
        agent, slugs = flow._binding(user, workspace)
        bound = flow._agent(agent, user)
        doc = frappe.get_doc("Muster Workspace", workspace)
        row.flow_project = doc.get("flow_project") if doc.get("flow_enabled") else None
        row.flow_allow_changes = doc.get("flow_allow_changes")
        row.flow_allow_documents = doc.get("flow_allow_documents")
    except flow.Denied:
        api.deny()
    return site, user, row, bound, slugs


def _project(row):
    # An implementation project may not be an ERPNext Project. The mapping is set by the site.
    return row.flow_project


def _resolve(context, name):
    site, user, row, agent, slugs = context
    if name == READ and flow.READ_RECORDS in slugs and row.allow_projects and row.erp_project:
        from muster_enterprise import records
        if "Task" not in records.allowed(row) or not frappe.has_permission("Task", "read"):
            raise flow.Denied()
        flow._resolve(agent, flow.READ_RECORDS)
        return dict(name=READ, description="Read tasks from this workspace only.",
                    inputSchema=dict(type="object", properties={"task": {"type": "string"}}, additionalProperties=False),
                    requires_confirmation=False), None
    if name not in TOOLS:
        return flow_registry.approved(context, name)
    if not _project(row) and not name.endswith("__find_requirements_in_document"):
        raise flow.Denied()
    slug = name.replace("__", "/", 1)
    if slug not in slugs:
        raise flow.Denied()
    path, write = TOOLS[name]
    if _project(row) and not frappe.has_permission("HI Project", "read", doc=_project(row), user=user):
        raise flow.Denied()
    document = name.endswith("__find_requirements_in_document")
    if document and not row.flow_allow_documents:
        raise flow.Denied()
    if write and (not policy.can_review_flow(user) or not row.allow_inbox
                  or row.chat_access == "read-only" or not row.flow_allow_changes):
        raise flow.Denied()
    doc = flow._tool_doc(agent, slug)
    if (doc.type != "Imported" or doc.import_path != path or not doc.is_system_generated or doc.get("code")
            or APP not in frappe.get_installed_apps()):
        raise flow.Denied()
    tool = doc.to_tool()
    approved = frappe.get_attr(path)
    if (tool.func is not getattr(approved, "func", approved) or tool.name != name or bool(tool.background) != document
            or bool(tool.requires_confirmation) != write or bool(tool.needs_user) != write):
        raise flow.Denied()
    schema = copy.deepcopy(tool.parameters)
    props = schema["properties"]
    if set(props).intersection({"user", "employee", "ctx", "session_id", "approval_mode", "workspace"}):
        raise flow.Denied()
    if "project" not in props and not name.endswith("__find_requirements_in_document"):
        raise flow.Denied()
    props.pop("project", None)
    if document:
        props["file"] = {"type":"string", "description":"Private attachment handle supplied by Muster for this workspace."}
    schema["required"] = [k for k in schema.get("required", []) if k != "project"]
    schema["additionalProperties"] = False
    return dict(name=name, description=tool.description or name, inputSchema=schema,
                requires_confirmation=write), tool


def catalog(workspace):
    context = _scope(workspace)
    tools = []
    for name in flow_registry.names(context[4]):
        try:
            tools.append(_resolve(context, name)[0])
        except flow.Denied:
            continue
    return dict(site_id=context[0].site_id, tools=tools)


def _checked(context, name, args):
    try:
        schema, tool = _resolve(context, name)
    except flow.Denied:
        api.deny()
    if name in TOOLS or name == READ:
        validate(schema["inputSchema"], args)
    else:
        flow_registry.validate(schema["inputSchema"], args)
    if name == READ:
        if args.get("task") and not re.fullmatch(flow.ID, args["task"]):
            api.deny()
    elif name.endswith("__find_requirements_in_document") and "project" not in tool.parameters["properties"]:
        # A file identifier without a project boundary must never be resolved on the model's say-so.
        file = args.get("file")
        if not file or not context[2].flow_allow_documents:
            api.deny()
        _file_session(context, file)
    return schema, tool


def _attachment(context, file, session_id):
    _, user, row, agent, _ = context
    if not all(isinstance(v, str) and 0 < len(v) <= 140 for v in (file, session_id)):
        api.deny()
    doc = frappe.get_doc("File", file)
    if (doc.owner != user or doc.attached_to_doctype != "Flow Session" or doc.attached_to_name != session_id
            or not doc.is_private or doc.is_remote_file or not doc.is_downloadable() or not doc.content_hash
            or not doc.file_name.lower().endswith((".pdf", ".docx"))):
        api.deny()
    session = frappe.get_doc("Flow Session", session_id)
    if session.owner != user or session.agent != agent.name or not session.has_permission("read"):
        api.deny()
    return doc


def _desktop(site):
    bearer = frappe.get_request_header("Authorization", "").split()[1]
    if (frappe.db.get_value("OAuth Bearer Token", bearer, "client") != site.oauth_client
            or getattr(frappe.local, "mcp_request", None)):
        api.deny()


def prepare_document(workspace, file, session_id):
    context = _scope(workspace)
    site, user, row, _, _ = context
    _desktop(site)
    try:
        _resolve(context, APP + "__find_requirements_in_document")
    except flow.Denied:
        api.deny()
    doc = _attachment(context, file, session_id)
    ticket = secrets.token_hex(24)
    frappe.get_doc(dict(doctype="Muster Flow Attachment", employee=user, workspace=row.name,
                        ticket=ticket, file=file, content_hash=doc.content_hash, flow_session=session_id,
                        expires_at=frappe.utils.now_datetime()+timedelta(minutes=15))).insert(ignore_permissions=True)
    return dict(site_id=site.site_id, file=ticket)


def _file_session(context, ticket):
    _, user, row, _, _ = context
    if not isinstance(ticket, str) or not re.fullmatch("[0-9a-f]{48}", ticket):
        api.deny()
    ref = frappe.db.get_value("Muster Flow Attachment", dict(ticket=ticket, employee=user, workspace=row.name),
                              ["flow_session", "file", "expires_at", "content_hash"], as_dict=True)
    if not ref or ref.expires_at <= frappe.utils.now_datetime():
        api.deny()
    doc = _attachment(context, ref.file, ref.flow_session)
    if doc.content_hash != ref.content_hash:
        api.deny()
    return ref


def _execute(context, name, args, request_id):
    site, user, row, agent, slugs = context
    schema, tool = _checked(context, name, args)
    if name == READ:
        text = flow._tasks(dict(user=user, row=row, agent=agent, tools=slugs), args.get("task"), lambda: True)
        if not text.startswith(("Tasks via ", "No tasks in this workspace.", "Task " + str(args.get("task")) + ":")):
            api.deny()
        return text
    from frappe.flow.lib.tool import ToolContext
    values = dict(args)
    if "project" in tool.parameters["properties"]:
        values["project"] = _project(row) or row.erp_project
    session_id = "muster-" + request_id
    if name.endswith("__find_requirements_in_document"):
        ref = _file_session(context, args["file"])
        session_id, values["file"] = ref.flow_session, ref.file
    ctx = ToolContext(session_id=session_id, agent=agent.name, user=user,
                      read_only=not schema["requires_confirmation"])
    if name not in TOOLS and not schema["requires_confirmation"]:
        with frappe.db.read_only():
            result = tool(ctx=ctx, **values)
    else:
        result = tool(ctx=ctx, **values)
    from frappe.flow.lib.tool import Pending
    if isinstance(result, Pending) or ctx.failure:
        frappe.throw("This tool requires an interactive Flow session.")
    if result is None or (result is False and name in TOOLS) or (isinstance(result, dict) and result.get("error")):
        api.deny()
    if schema["requires_confirmation"] and not result:
        frappe.throw("Frappe did not return a save receipt.")
    if len(json.dumps(result, default=str).encode()) > 250000:
        frappe.throw("The result is too large. Narrow the request.")
    return result


def invoke(workspace, tool, arguments, request_id):
    if not isinstance(tool, str) or not isinstance(request_id, str) or not REQUEST.fullmatch(request_id):
        api.deny()
    return _invoke(_scope(workspace), workspace, tool, arguments, request_id)


def _invoke(context, workspace, tool, arguments, request_id):
    site, user, row, _, _ = context
    schema, resolved = _checked(context, tool, arguments)
    if schema["requires_confirmation"]:
        proposal = dict(project=_project(row) or row.erp_project, arguments=arguments, binding=flow_registry.fingerprint(context, schema, resolved))
        if len(json.dumps(proposal, ensure_ascii=False, indent=2).encode()) > 15000:
            frappe.throw("Please split this change into smaller requests for review.")
        from muster_enterprise import flow_decisions
        receipt = flow_decisions.propose(user, workspace, tool,
                    proposal, request_id)
        if receipt["status"] != "pending":
            frappe.throw("This request has already been decided. Check the receipt in Muster.")
        return dict(site_id=site.site_id, request_id=request_id, status="proposed")
    result = _execute(context, tool, arguments, request_id)
    return dict(site_id=site.site_id, request_id=request_id, status="success", result=result)


def _view(request_id, tool, status, details, created=""):
    return dict(request_id=request_id, tool=tool, title=tool.split("__")[-1].replace("_", " ").capitalize(),
                details=json.dumps(details, indent=2, ensure_ascii=False, default=str), created=str(created), status=status)


def decisions(workspace, request_id=None, decision=None):
    from muster_enterprise import flow_decisions, merge_approvals
    site, user = api.member()
    _desktop(site)
    # Merge approvals for automatic orders share the Inbox approval card. They need no Flow binding.
    merges = merge_approvals.approvals(user, workspace)
    if request_id is not None and any(row["request_id"] == request_id for row in merges):
        if decision not in ("approve", "deny"):
            api.deny()
        return dict(site_id=site.site_id,
                    rows=[merge_approvals.decide(user, workspace, request_id, decision == "approve")])
    try:
        context = _scope(workspace)
    except frappe.PermissionError:
        if request_id is not None:
            raise
        frappe.clear_last_message()
        return dict(site_id=site.site_id, rows=merges)
    if not context[2].allow_inbox:
        api.deny()
    if request_id is None:
        rows = list(merges)
        for item in flow_decisions.list_pending(user, workspace):
            if item["arguments"].get("project") != (_project(context[2]) or context[2].erp_project):
                continue
            try:
                _resolve(context, item["tool"])
            except flow.Denied:
                continue
            rows.append(_view(item["request_id"], item["tool"], "pending", {k:v for k,v in item["arguments"].items() if k != "binding"}, item["created"]))
        return dict(site_id=site.site_id, rows=rows)
    if decision not in ("approve", "deny"):
        api.deny()
    def execute(tool, payload):
        fresh = _scope(workspace)
        schema, resolved = _checked(fresh, tool, payload["arguments"])
        if (not schema["requires_confirmation"] or payload.get("binding") != flow_registry.fingerprint(fresh, schema, resolved)
                or payload.get("project") != (_project(fresh[2]) or fresh[2].erp_project)):
            api.deny()
        return _execute(fresh, tool, payload["arguments"], request_id)
    result = flow_decisions.decide(user, workspace, request_id, decision == "approve", execute)
    return dict(site_id=site.site_id, rows=[_view(request_id, "Flow", result["status"], result.get("result"))])


def from_thread(user, workspace, text, post_id, guard):
    """Only the verified private Mattermost listener supplies the principal and post ID."""
    import uuid
    if (not user or user in ("Guest", "Administrator") or user != frappe.session.user
            or getattr(frappe.local, "request", None) or not post_id or not flow.claims(text)
            or guard() is not True):
        api.deny()
    if not frappe.db.get_value("Muster Workspace", workspace, "flow_enabled"):
        return None
    context = _authorized(api.settings(), user, workspace)
    site, _, row, _, slugs = context
    if not row.allow_mattermost_mentions or not row.allow_mattermost or not row.allow_inbox:
        api.deny()
    if not any("/" in slug and not slug.startswith("frappe/") for slug in slugs):
        return None
    body = re.sub(r"^\s*@muster\s+flow\b", "", text, count=1, flags=re.I).strip()
    choices, aliases = {}, {}
    for name in flow_registry.names(slugs):
        if "__" not in name:
            continue
        try:
            schema, _ = _resolve(context, name)
        except flow.Denied:
            continue
        if not name.endswith("__find_requirements_in_document"):
            choices[name] = schema
            alias = name.split("__", 1)[1].replace("_", " ")
            aliases[alias] = name if alias not in aliases else None
    if body.lower() == "tools":
        visible = sorted(alias for alias, value in aliases.items() if value)
        visible += [k for k in choices if k not in aliases.values()]
        return "Available here: " + ", ".join(visible)[:900] + ". Changes need review in Muster."
    action, sep, payload = body.partition("{")
    action = action.lower().strip()
    spec = choices.get(aliases.get(action, action))
    if not spec or len(body) > 4000:
        return "That command is not available here. Use @muster flow tools."
    try:
        args = json.loads("{" + payload) if sep else {}
    except ValueError:
        return "Could not read those fields. No changes were made."
    rid = str(uuid.uuid5(uuid.NAMESPACE_URL, json.dumps([site.site_id, user, workspace, post_id])))
    if guard() is not True:
        api.deny()
    response = _invoke(context, workspace, spec["name"], args, rid)
    if guard() is not True:
        api.deny()
    if response["status"] == "proposed":
        return "Ready for your review in Muster Inbox. No changes have been made in Frappe."
    result = response["result"]
    kind = action.lower().strip().split()[-1]
    rows = result.get(kind) if isinstance(result, dict) else result
    if not isinstance(rows, list):
        # Avoid re-posting free-form fields, attachments or instructions into a channel.
        if isinstance(result, dict):
            numbers = [f"{key.replace('_', ' ')}: {value}" for key,value in result.items()
                       if re.fullmatch("[a-z_]{1,30}",key) and type(value) in (int,float)]
            if numbers:
                return "; ".join(numbers)[:800]
        return "The tool returned a result. Private fields are omitted from thread replies."
    # Keep free-form and internal fields out of the channel, including embedded mentions.
    ids = [r["name"] for r in rows[:10] if isinstance(r, dict) and isinstance(r.get("name"), str)
           and re.fullmatch(r"[A-Za-z0-9._-]{1,100}", r["name"])]
    return f"{len(rows)} {kind} in this project." + (" " + ", ".join(ids) if ids else "")


def receipt(workspace, request_id):
    from muster_enterprise import flow_decisions
    context = _scope(workspace)
    site, user, row, _, _ = context
    name, payload, result = flow_decisions.status(user, workspace, request_id)
    if not row.allow_inbox or payload.get("project") != (_project(row) or row.erp_project):
        api.deny()
    _checked(context, name, payload["arguments"])
    return {**result, "site_id": site.site_id, "request_id": request_id}

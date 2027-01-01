"""Project boards are projections of the signed-in employee's ERPNext records."""
import datetime
import html
import json
import re
import frappe

from muster_enterprise import api, records, site_records

LIMIT = 100


BREAKS = re.compile(r"<\s*(br|/p|/div|/li|/h[1-6]|/tr)\b[^>]*>", re.I)
HIDDEN = re.compile(r"<(script|style|template|textarea|select|iframe|object|noscript)\b.*?</\1\s*>", re.I | re.S)
TEMPLATE = re.compile(r"\{\{.*?\}\}|\{%.*?%\}|\{#.*?#\}", re.S)
ENTITY = re.compile(r"&(#\d+|#[xX][0-9a-fA-F]+|[A-Za-z][A-Za-z0-9]*);?")
SPACES = re.compile(r"[ \t\f\v\u00a0\u2007\u202f]+")


def entity(match):
    decoded = html.unescape(match.group(0))
    unsafe = any(c in "<>" or (ord(c) < 32 and c not in "\n\t") for c in decoded)
    return match.group(0) if unsafe or decoded == match.group(0) else decoded


def text(value, limit):
    value = HIDDEN.sub("", str(value or ""))
    value = frappe.utils.strip_html(BREAKS.sub("\n", value))
    value = TEMPLATE.sub("", ENTITY.sub(entity, value)).replace("\r\n", "\n").replace("\r", "\n")
    lines = [SPACES.sub(" ", line).strip() for line in value.split("\n")]
    return re.sub(r"\n{3,}", "\n\n", "\n".join(lines)).strip()[:limit]


def due(value):
    if isinstance(value, datetime.datetime):
        return value.date().isoformat()
    if isinstance(value, datetime.date):
        return value.isoformat()
    match = re.match(r"\d{4}-\d{2}-\d{2}", str(value or "").strip())
    return match.group(0) if match else ""


def native_task(row, task):
    if not row.allow_projects or not row.muster_project or not task:
        api.deny()
    item = frappe.db.get_value("Muster Task", {"name": task, "project": row.muster_project},
                               ["name", "subject", "status", "priority"], as_dict=True)
    if not item:
        api.deny()
    return item


def standalone(site, row, project, first, task):
    filters = {"project": row.muster_project}
    if task:
        if not isinstance(task, str) or len(task) > 140:
            api.deny()
        filters["name"] = task
    # Membership was checked in scope. Desk access remains restricted to managers.
    items = frappe.get_all("Muster Task", filters=filters, fields=["name", "subject", "status", "priority",
                           "modified", "description", "due_date", "evidence"], start=first,
                           limit_page_length=LIMIT + 1, order_by="modified desc, name asc")
    more = len(items) > LIMIT
    header = dict(id=project["name"], title=project["project_name"], start=str(first),
                  next=str(first + LIMIT) if more else "", truncated="1" if more else "0",
                  focus=task if items else "")
    if task and not items:
        header["notice"] = "This task is unavailable in this project."
    rows = [header]
    for item in items[:LIMIT]:
        rows.append(dict(id=item["name"], title=item["subject"], status=item["status"],
                         priority=item.get("priority") or "", due=due(item.get("due_date")),
                         base=str(item["modified"]), description=text(item.get("description"), 4000),
                         dependencies="[]", owner="", evidence=text(item.get("evidence"), 1500),
                         priorities="[]", editable="0"))
    return dict(site_id=site.site_id, rows=rows)


def assigned(row):
    if row.allow_projects and getattr(row, "muster_project", None):
        return frappe.db.get_value("Muster Project", {"name": row.muster_project, "enabled": 1},
                                   ["name", "project_name"], as_dict=True)
    if not (row.allow_projects and row.erp_project and "erpnext" in frappe.get_installed_apps()
            and frappe.has_permission("Project", "read") and frappe.has_permission("Task", "read")):
        return None
    filters = {"name": row.erp_project}
    if row.erp_company:
        filters["company"] = row.erp_company
    matches = frappe.get_list("Project", filters=filters, fields=["name", "project_name"], limit_page_length=1)
    return matches[0] if matches else None


def flags(row):
    return api.project_flags(row)


def member_row(workspace):
    site, user = api.member()
    row = next((r for r in api.workspaces(user) if r.name == workspace), None) if isinstance(workspace, str) else None
    if not row:
        api.deny()
    return site, user, row


def entry(project, linked=False):
    return dict(id=project["name"], title=project.get("project_name") or project["name"],
                audience=project.get("audience") or "workspace", workspace=project.get("workspace") or "",
                linked="1" if linked else "0")


def catalog_rows(row, user):
    if not row.allow_projects:
        return []
    rows = []
    linked = getattr(row, "muster_project", None) and assigned(row)
    if linked:
        rows.append(entry(linked, True))
    for project in frappe.get_all("Muster Project", filters={"workspace": row.name, "enabled": 1},
                                  fields=["name", "project_name", "workspace", "audience", "owner"],
                                  order_by="project_name asc, name asc", limit_page_length=200):
        if project.get("workspace") != row.name or any(r["id"] == project["name"] for r in rows):
            continue
        if project.get("audience") == "workspace" or (project.get("audience") == "private"
                                                      and project.get("owner") == user):
            rows.append(entry(project))
    return rows[:200]


def catalog(workspace):
    site, user, row = member_row(workspace)
    if not row.allow_projects:
        api.deny()
    return dict(site_id=site.site_id, rows=catalog_rows(row, user))


def create(workspace, title, audience, request_id, tasks=""):
    site, user, row = member_row(workspace)
    if not flags(row)["project_creation"] or getattr(row, "read_only", False) or audience not in ("workspace", "private"):
        api.deny()
    title = title.strip() if isinstance(title, str) else ""
    if not title or len(title) > 140 or not isinstance(request_id, str) or not 0 < len(request_id) <= 140:
        api.deny()
    try:
        starters = json.loads(tasks) if tasks else []
    except ValueError:
        starters = None
    if not isinstance(starters, list) or len(starters) > 100 or not all(isinstance(t, str) for t in starters):
        api.deny()
    starters = [t.strip() for t in starters if t.strip()]
    if any(len(t) > 140 or len(t.splitlines()) != 1 for t in starters) or len({t.casefold() for t in starters}) != len(starters):
        api.deny()
    key = api.policy.request_key(site.site_id, user, row.name, "Project", request_id)
    existing = frappe.db.get_value("Muster Project", {"request_key": key},
                                   ["name", "project_name", "workspace", "audience", "owner", "initial_tasks"], as_dict=True)
    if existing:
        if (existing.get("workspace") != row.name or existing.get("owner") != user
                or existing.get("audience") != audience or existing.get("project_name") != title
                or existing.get("initial_tasks", "") != "\n".join(starters)):
            api.deny()
        result = entry(existing)
        result["tasks"] = str(len(starters))
        return dict(site_id=site.site_id, rows=[result])
    # Membership and the workspace opt-in were checked above. Desk access stays manager-only.
    doc = frappe.get_doc(dict(doctype="Muster Project", project_name=title, enabled=1, workspace=row.name,
                              audience=audience, request_key=key, initial_tasks="\n".join(starters)))
    doc.insert(ignore_permissions=True)
    result = entry(dict(name=doc.name, project_name=title, workspace=row.name, audience=audience))
    result["tasks"] = str(len(starters))
    return dict(site_id=site.site_id, rows=[result])


def select(row, user, selected):
    """A per-request copy of ``row`` routed to a catalog project the user may use now, or a refusal."""
    if not isinstance(selected, str) or not selected or len(selected) > 140:
        api.deny()
    match = next((p for p in catalog_rows(row, user) if p["id"] == selected), None)
    if not match:
        api.deny()
    # The stored workspace and any agent reading it keep the linked project.
    fields = dict(row) if isinstance(row, dict) else dict(vars(row))
    fields.update(muster_project=selected, erp_project="")
    return frappe._dict(fields) if isinstance(row, dict) else type(row)(**fields)


def scope(workspace, selected=""):
    site, user = api.member()
    row = next((r for r in api.workspaces(user) if r.name == workspace), None)
    if row and selected:
        row = select(row, user, selected)
    project = assigned(row) if row else None
    if not project:
        api.deny()
    return site, row, project


def related(kind, ids):
    # An assignment or comment must itself be readable. Never expand private
    # chat history or enumerate the members of a group from a project.
    if not ids or not frappe.has_permission(kind, "read"):
        return {}
    filters = {"reference_type" if kind == "ToDo" else "reference_doctype": "Task",
               "reference_name": ["in", list(ids)]}
    if kind == "ToDo":
        filters["status"] = "Open"
        field = "allocated_to"
    else:
        filters["comment_type"] = "Comment"
        field = "content"
    entries = frappe.get_list(kind, filters=filters, fields=["reference_name", field],
                              order_by="creation desc", limit_page_length=300)
    result = {}
    for entry in entries:
        key = entry["reference_name"]
        if key in ids and entry.get(field) and len(result.get(key, [])) < 3:
            result.setdefault(key, []).append(text(entry[field], 500))
    return result


def offset(value):
    value = str(value or "0")
    if not re.fullmatch(r"\d{1,6}", value) or int(value) % LIMIT:
        api.deny()
    return int(value)


def row_of(doc, row, ids, owners, evidence, can_edit):
    fields = site_records.form(row, doc) if can_edit else []
    choices = next((f["options"] for f in fields if f["key"] == "priority" and f["type"] == "Select"), [])
    doc.apply_fieldlevel_read_permissions()
    links = [d.task for d in doc.depends_on or [] if d.task in ids]
    return dict(id=doc.name, title=doc.subject or doc.name, status=doc.status or "",
                priority=doc.priority or "", due=due(doc.exp_end_date), base=str(doc.modified),
                description=text(doc.description, 4000),
                dependencies=json.dumps(links), owner=", ".join(owners.get(doc.name, [])),
                evidence="\n".join(evidence.get(doc.name, [])), priorities=json.dumps(choices),
                editable="1" if choices else "0")


def readable(name, project):
    # A task that was deleted, moved or restricted since the list loaded is skipped, never shown.
    try:
        doc = frappe.get_doc("Task", name)
        doc.check_permission("read")
    except (frappe.DoesNotExistError, frappe.PermissionError):
        return None
    return doc if doc.project == project else None


def board(workspace, start="0", task="", project=""):
    site, row, project = scope(workspace, project)
    first = offset(start)
    if getattr(row, "muster_project", None):
        return standalone(site, row, project, first, task)
    filters = {"project": row.erp_project}
    if task:
        if not isinstance(task, str) or len(task) > 140:
            api.deny()
        filters["name"] = task
    matches = frappe.get_list("Task", filters=filters, fields=["name"], order_by="modified desc, name asc",
                              limit_start=0 if task else first, limit_page_length=1 if task else LIMIT + 1)
    page = matches[:1] if task else matches[:LIMIT]
    ids = {m["name"] for m in page}
    if task:
        doc = readable(task, row.erp_project) if page else None
        ids |= {d.task for d in (doc.depends_on or [] if doc else [])}
        ids = {i for i in ids if i == task or frappe.get_list("Task", filters={"project": row.erp_project, "name": i},
                                                             fields=["name"], limit_page_length=1)}
    owners = related("ToDo", ids)
    evidence = related("Comment", ids)
    header = dict(id=project["name"], title=project.get("project_name") or project["name"],
                  start=str(first), next=str(first + LIMIT) if not task and len(matches) > LIMIT else "",
                  truncated="1" if not task and len(matches) > LIMIT else "0", focus="")
    rows = [header]
    can_edit = bool(getattr(frappe.local, "mcp_request", None) and row.allow_records
                    and "Task" in records.allowed(row))
    skipped = 0
    for item in page:
        doc = readable(item["name"], row.erp_project)
        if doc is None:
            skipped += 1
            continue
        rows.append(row_of(doc, row, ids, owners, evidence, can_edit))
    if task and len(rows) > 1:
        header["focus"] = rows[1]["id"]
    if task and len(rows) == 1:
        header["notice"] = "This task is no longer available to you. It may have moved, closed or changed access."
    elif skipped:
        header["notice"] = "Some tasks changed access while loading and are not shown."
    return dict(site_id=site.site_id, rows=rows)


def change_priority(workspace, task, base, priority):
    _, row, _ = scope(workspace)
    if getattr(row, "muster_project", None):
        api.deny()
    # Reuse the native editor's MCP, field, origin, workflow and revision checks.
    outcome = site_records.update(row, "Task", task, base, json.dumps({"priority": priority}))
    result = board(workspace, task=task)
    if len(result["rows"]) > 1:
        result["rows"][0]["notice"] = outcome["notice"]
    return result

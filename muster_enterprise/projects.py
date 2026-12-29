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


def scope(workspace):
    site, user = api.member()
    row = next((r for r in api.workspaces(user) if r.name == workspace), None)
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


def board(workspace, start="0", task=""):
    site, row, project = scope(workspace)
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

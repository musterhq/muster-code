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


def assigned(row):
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


def board(workspace):
    site, row, project = scope(workspace)
    matches = frappe.get_list("Task", filters={"project": row.erp_project}, fields=["name"],
                              order_by="modified desc, name asc", limit_page_length=LIMIT + 1)
    ids = {m["name"] for m in matches[:LIMIT]}
    owners = related("ToDo", ids)
    evidence = related("Comment", ids)
    rows = [dict(id=project["name"], title=project.get("project_name") or project["name"],
                 truncated="1" if len(matches) > LIMIT else "0")]
    can_edit = bool(getattr(frappe.local, "mcp_request", None) and row.allow_records
                    and "Task" in records.allowed(row))
    for item in matches[:LIMIT]:
        doc = frappe.get_doc("Task", item["name"])
        doc.check_permission("read")
        if doc.project != row.erp_project:
            api.deny()
        fields = site_records.form(row, doc) if can_edit else []
        choices = next((f["options"] for f in fields if f["key"] == "priority" and f["type"] == "Select"), [])
        doc.apply_fieldlevel_read_permissions()
        links = [d.task for d in doc.depends_on or [] if d.task in ids]
        rows.append(dict(id=doc.name, title=doc.subject or doc.name, status=doc.status or "",
                         priority=doc.priority or "", due=due(doc.exp_end_date), base=str(doc.modified),
                         description=text(doc.description, 4000),
                         dependencies=json.dumps(links), owner=", ".join(owners.get(doc.name, [])),
                         evidence="\n".join(evidence.get(doc.name, [])), priorities=json.dumps(choices),
                         editable="1" if choices else "0"))
    return dict(site_id=site.site_id, rows=rows)


def change_priority(workspace, task, base, priority):
    _, row, _ = scope(workspace)
    # Reuse the native editor's MCP, field, origin, workflow and revision checks.
    outcome = site_records.update(row, "Task", task, base, json.dumps({"priority": priority}))
    result = board(workspace)
    result["rows"][0]["notice"] = outcome["notice"]
    return result

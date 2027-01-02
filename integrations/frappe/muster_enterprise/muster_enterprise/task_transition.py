"""One approved Task status transition (Open -> Working) for enterprise thread commands.

Spec: ../THREAD_ACTIONS.md. Thread status edits stay banned except for a route listed in the separate
``muster_task_transitions`` site config: exactly one employee, workspace and Task, from Open to Working.
start() runs only inside the live MCP request as the employee, with no permission overrides, and reports
success only after the saved Task is re-read as Working with its project unchanged.
"""
import frappe
from muster_enterprise.config import get as setting

CONFIG_KEY = "muster_task_transitions"
FROM, TO = "Open", "Working"
ROUTE = {"employee", "workspace", "task", "from", "to"}


def _text(value):
    return isinstance(value, str) and bool(value) and value == value.strip()


def allowed(user, workspace, task, old=FROM, new=TO):
    if old != FROM or new != TO or not all(_text(v) for v in (user, workspace, task)):
        return False
    conf = setting(CONFIG_KEY)
    if not isinstance(conf, dict) or conf.get("enabled") is not True or not isinstance(conf.get("routes"), list):
        return False
    routes = conf["routes"]
    if not all(isinstance(r, dict) and set(r) == ROUTE for r in routes):
        return False
    mine = [r for r in routes if r["employee"] == user and r["workspace"] == workspace and r["task"] == task]
    return len(mine) == 1 and mine[0]["from"] == FROM and mine[0]["to"] == TO


def _stale():
    return dict(outcome="stale", notice="Someone changed this task. Nothing was changed.")


def _refused():
    return dict(outcome="refused", notice="This task can’t be started from a thread. Nothing was changed.")


def _status_writable(doc):
    from frappe.model import get_permitted_fields
    meta = frappe.get_meta("Task")
    field = meta.get_field("status") if meta.has_field("status") else None
    if not field or TO not in (field.options or "").splitlines():
        return False
    if "status" not in set(get_permitted_fields("Task", permission_type="write", ignore_virtual=True)):
        return False
    return frappe.has_permission("Task", "write", doc=doc, user=frappe.session.user) is True


def start(row, user, workspace, name, base):
    from muster_enterprise import api, records
    from muster_enterprise.site_records import form
    if not getattr(frappe.local, "mcp_request", None) or frappe.session.user != user:
        api.deny()
    if not (_text(name) and _text(base)) or not allowed(user, workspace, name):
        api.deny()
    if not (row.enabled and row.allow_records and row.allow_agent and row.allow_inbox):
        api.deny()
    if row.get("chat_access") == "read-only" or "Task" not in (records.allowed(row) or []):
        api.deny()
    doc = records.load(row, "Task", name, lock=True)
    doc.check_permission("write")
    if not form(row, doc) or not _status_writable(doc):
        return _refused()
    if doc.status != FROM:
        return _refused()
    if str(doc.modified) != base:
        return _stale()
    project, priority = doc.get("project"), doc.get("priority")
    try:
        doc.status = TO
        doc.save()
        checked = records.load(row, "Task", name)
    except frappe.TimestampMismatchError:
        frappe.db.rollback()
        frappe.clear_messages()
        return _stale()
    except frappe.PermissionError:
        frappe.db.rollback()
        raise
    except frappe.ValidationError:
        frappe.db.rollback()
        frappe.clear_messages()
        return dict(outcome="review", notice="The site didn’t accept this change. Nothing was changed.")
    if checked.status != TO or checked.get("project") != project:
        frappe.db.rollback()
        api.deny()
    return dict(outcome="saved", old=FROM, new=TO, priority=str(checked.get("priority") or priority or ""),
                updated=str(checked.modified))

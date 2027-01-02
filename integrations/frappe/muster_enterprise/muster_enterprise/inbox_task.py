"""Employee-confirmed conversion of one readable inbox item into one ERPNext Task.

Idempotency: the queue row name is sha256(site/user/source workspace/item), so a
retry can never create a second Task. Creation is serialised by a cache lock and
the primary key; on any failure the savepoint is rolled back (Task, chat, row).
The committed "Muster Inbox Task" row is the durable queue; nothing is enqueued.
"""

import hashlib
import re
import uuid

import frappe
from muster_enterprise.config import get as setting

from muster_enterprise import api, inbox, records as panels

DOCTYPE = "Muster Inbox Task"
ORIGINS = {"Gmail": "gmail", "WhatsApp": "whatsapp", "Mattermost mention": "mattermost", "Google Chat": "gchat"}
FIELDS = ["name", "employee", "source_workspace", "source_item", "workspace", "task", "conversation",
          "origin", "title", "state", "stage", "result", "modified"]
LIMIT = 115


MIN_UNITS = 32
DEFAULT_TITLE = {"Gmail": "Follow up on Gmail request", "WhatsApp": "Follow up on WhatsApp request",
                 "Mattermost mention": "Follow up on Mattermost mention", "Google Chat": "Follow up on Google Chat request"}
UNSAFE = re.compile(r"[<>]|&(#\d+|#x[0-9a-f]+|[a-z]+);|javascript:", re.I)
ROUTE_FIELDS = ("employee", "source_workspace", "source_item", "workspace")
ROUTE_BLOCKED = "This inbox item is not approved for task creation in that workspace."


def enabled():
    conf = setting("muster_inbox_task_execution") or {}
    return isinstance(conf, dict) and conf.get("enabled") is True


def _routed(user, workspace, item, target):
    conf = setting("muster_inbox_task_execution") or {}
    if not isinstance(conf, dict) or "routes" not in conf:
        return True
    routes = conf["routes"]
    if not isinstance(routes, list) or not routes or not all(
            isinstance(r, dict) and all(isinstance(r.get(f), str) and r.get(f) for f in ROUTE_FIELDS)
            for r in routes):
        return False
    matches = [r for r in routes if (r["employee"], r["source_workspace"], r["source_item"]) == (user, workspace, item)]
    return len(matches) == 1 and bool(target) and matches[0]["workspace"] == target


def key(site_id, user, workspace, item):
    return hashlib.sha256("\x1f".join(["muster-inbox-task", site_id, user, workspace, item]).encode()).hexdigest()


def clean_title(value):
    if not isinstance(value, str) or UNSAFE.search(value) or re.search(r"[\x00-\x08\x0b-\x1f\x7f]", value):
        frappe.throw("Enter a plain-text task title of up to 115 characters.")
    text = re.sub(r"\s+", " ", value).strip()
    if not text or len(text) > LIMIT:
        frappe.throw("Enter a task title of up to 115 characters.")
    return text


def _row(state, title="", target="", task="", conversation="", stage="", result="", updated="", origin=""):
    return {k: "" if v is None else str(v) for k, v in dict(
        state=state, title=title, target=target, task=task, conversation=conversation,
        stage=stage, result=result, updated=updated, origin=origin).items()}


def _source(workspace, item):
    site, user, row = api.access(workspace, "Inbox")
    found = next((r for r in inbox.list_items(workspace).get("rows", []) if r.get("id") == item), None)
    if not found or found.get("source") != "Agent" or found.get("origin") not in ORIGINS:
        api.deny()
    service = ORIGINS[found["origin"]]
    if service in ("gmail", "gchat"):
        from muster_enterprise import google_events
        if not google_events.eligible(user, workspace, service):
            api.deny()
    elif service == "whatsapp":
        from muster_enterprise import whatsapp_events
        if not whatsapp_events.eligible(user, workspace, service):
            api.deny()
    elif not getattr(row, "allow_mattermost", 0):
        api.deny()
    return site, user, row, found


def _task_readable(name, project):
    return bool(name and project and frappe.has_permission("Task", "read", doc=name)
                and frappe.get_list("Task", filters={"name": name, "project": project}, pluck="name",
                                    limit_page_length=1))


def _role(site):
    client = getattr(site, "oauth_client", None)
    if not client or not frappe.get_doc("OAuth Client", client).user_has_allowed_role():
        api.deny()


def _destination(site, user, target):
    from muster_enterprise import agent
    from muster_enterprise.projects import assigned
    if not enabled():
        api.deny()
    _role(site)
    dest = next((r for r in api.workspaces(user) if r.name == target), None)
    if not dest or not (dest.allow_agent and dest.allow_projects and dest.allow_records):
        api.deny()
    if getattr(dest, "chat_access", None) == "read-only" or getattr(dest, "read_only", 0):
        api.deny()
    budget = dest.daily_budget or 0
    if not api.agent_available(dest) or budget - agent.consumed_units(user, dest.name) < MIN_UNITS:
        api.deny()
    match = assigned(dest)
    project = match.get("name") if isinstance(match, dict) else getattr(match, "name", None)
    if not (project and project == dest.erp_project and "Task" in panels.allowed(dest)):
        api.deny()
    if not (frappe.has_permission("Project", "read", doc=project) and frappe.has_permission("Task", "create")):
        api.deny()
    return dest, project


def _existing(site, name, user, lock=False):
    doc = frappe.db.get_value(DOCTYPE, {"name": name, "employee": user}, FIELDS, as_dict=True, for_update=lock)
    if not doc:
        return None
    _dest, project = _destination(site, user, doc.workspace)
    if doc.task and not _task_readable(doc.task, project):
        api.deny()
    return _row(doc.state, doc.title, doc.workspace, doc.task, doc.conversation, doc.stage, doc.result,
                doc.modified, doc.origin)


def _create(site, user, workspace, item, found, dest, project, title, name):
    frappe.db.savepoint("muster_inbox_task")
    try:
        task = frappe.get_doc(dict(doctype="Task", subject=title, project=project, status="Open"))
        task.insert()
        conversation = str(uuid.uuid4())
        staff = getattr(dest, "agent_name", None) or "Agent"
        body = f"Task {task.name}: {title}\nAssigned to {staff}. Goal: plan and progress this task in project {project}."
        thread = api._thread(site, user, dest.name, conversation)
        api._insert(dest.name, "Agent", body, name, conversation=thread)
        api._touch_chat(site, user, dest, conversation, thread, body, api._avatar(dest))
        frappe.get_doc(dict(doctype=DOCTYPE, source_key=name, employee=user, source_workspace=workspace,
                            source_item=item, workspace=dest.name, task=task.name, conversation=conversation,
                            origin=found["origin"], title=title, state="queued", stage="confirmed",
                            result="")).insert(ignore_permissions=True)
    except frappe.DuplicateEntryError:
        frappe.db.rollback(save_point="muster_inbox_task")
        return None
    except Exception:
        frappe.db.rollback(save_point="muster_inbox_task")
        raise
    return name


def run(workspace, item, target="", title="", start="0"):
    if start not in ("0", "1") or not all(isinstance(v, str) for v in (workspace, item, target, title)):
        api.deny()
    site, user, _, found = _source(workspace, item)
    name = key(site.site_id, user, workspace, item)
    current = _existing(site, name, user)
    if current:
        return dict(site_id=site.site_id, rows=[current])
    if not enabled():
        return dict(site_id=site.site_id, rows=[_row("blocked", origin=found["origin"], result="Inbox task execution is unavailable.")])
    if not target and start == "0":
        return dict(site_id=site.site_id, rows=[])
    if not _routed(user, workspace, item, target):
        return dict(site_id=site.site_id, rows=[_row("blocked", origin=found["origin"], result=ROUTE_BLOCKED)])
    if start == "0":
        title = clean_title(title) if title.strip() else DEFAULT_TITLE[found["origin"]]
        dest, _project = _destination(site, user, target)
        return dict(site_id=site.site_id, rows=[_row("proposal", title, dest.name, origin=found["origin"])])
    title = clean_title(title)
    _destination(site, user, target)
    with frappe.cache.lock("muster-inbox-task:" + name, timeout=60, blocking_timeout=10):
        frappe.db.rollback()
        site, user, _, found = _source(workspace, item)
        if name != key(site.site_id, user, workspace, item):
            api.deny()
        if not _existing(site, name, user, lock=True):
            if not enabled() or not _routed(user, workspace, item, target):
                return dict(site_id=site.site_id, rows=[_row("blocked", origin=found["origin"], result=ROUTE_BLOCKED)])
            dest, project = _destination(site, user, target)
            _create(site, user, workspace, item, found, dest, project, title, name)
        current = _existing(site, name, user)
    if not current:
        api.deny()
    return dict(site_id=site.site_id, rows=[current])

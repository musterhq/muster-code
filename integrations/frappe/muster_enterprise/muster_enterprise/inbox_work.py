"""Background progress for inbox tasks confirmed through ``api.inbox_task``.

``inbox_task.run`` creates the native Task, private chat and queue row in one transaction. This module
never creates a Task: ``claim`` only starts that existing Task, and ``progress`` records stages in the
private Agent chat. Both are background-only, run as the employee and recheck the live user, site, role,
source eligibility, destination chat access, project flag, budget and Task permissions before writing.
Tasks are never reopened, closed or approved. Nothing is sent outside Muster.
"""
import re
import unicodedata

import frappe
from muster_enterprise.config import get as setting

from muster_enterprise import agent, api, inbox_task, policy, records

DOCTYPE = "Muster Inbox Task"
STATES = ("queued", "running", "review", "failed", "blocked")
PROGRESS_STATES = ("running", "review", "failed", "blocked")
FINAL = ("review", "failed", "blocked")
FIELDS = ["name", "employee", "source_workspace", "source_item", "workspace", "task", "conversation",
          "origin", "title", "state", "stage", "result", "modified"]
ROW_KEYS = ("state", "title", "target", "task", "conversation", "stage", "result", "updated", "origin")
STAGE_LIMIT, RESULT_LIMIT = 280, 4000
MIN_UNITS = 1
ACTORS = ("Lead", "Engineering", "QA", "Evidence", "Site quality", "Reviewer")
PHASES = ("Assigned", "Running", "Checked", "Returned", "Blocked", "Ready for review")
HEADING = re.compile(r"Agensh · (%s) · (%s)" % ("|".join(ACTORS), "|".join(PHASES)))


def _enabled():
    conf = setting("muster_inbox_task_execution")
    return isinstance(conf, dict) and conf.get("enabled") is True


def _web():
    return getattr(frappe.local, "request", None) is not None


def _refuse():
    raise frappe.PermissionError("Not permitted")


def _plain(value, limit):
    if not isinstance(value, str):
        return None
    if any(unicodedata.category(ch) in ("Cc", "Cf", "Co", "Cs") and ch not in "\n\t" for ch in value):
        return None
    text = " ".join(value.split())
    return text if len(text) <= limit else None


def _event_origins():
    from muster_enterprise import inbox
    return {origin for _, origin in inbox.EVENT_ORIGINS}


def _eligible(user, src, origin):
    """The source connection is still eligible for this origin, per the event services."""
    service = inbox_task.ORIGINS.get(origin)
    if service in ("gmail", "gchat"):
        from muster_enterprise import google_events
        return bool(google_events.eligible(user, src.name, service))
    if service == "whatsapp":
        from muster_enterprise import whatsapp_events
        return bool(whatsapp_events.eligible(user, src.name, service))
    return service == "mattermost" and bool(getattr(src, "allow_mattermost", 0))


def _rows(user, source, target):
    """(site, source row, target row) from the user's live grants, or None. Run as that user."""
    if not user or user in ("Guest", "Administrator") or getattr(frappe.session, "user", None) != user:
        return None
    if not _enabled() or not frappe.db.get_value("User", user, "enabled"):
        return None
    site = frappe.get_single("Muster Settings")
    if not (site and site.enabled and site.allow_agents):
        return None
    if not frappe.get_doc("OAuth Client", site.oauth_client).user_has_allowed_role():
        return None
    rows = {row.name: row for row in api.workspaces(user)}
    src, dst = rows.get(source), rows.get(target)
    if not (src and src.allow_inbox and api.agent_available(src)):
        return None
    if not (dst and api._granted_row(dst) and api.agent_available(dst) and dst.erp_project
            and dst.allow_projects and getattr(dst, "chat_access", None) != "read-only"
            and not getattr(dst, "read_only", 0)
            and "Task" in set(records.allowed(dst)).intersection(records.KINDS)):
        return None
    if (dst.daily_budget or 0) - agent.consumed_units(user, target) < MIN_UNITS:
        return None
    return site, src, dst


def _receipt(site, user, src, item):
    """The user's own agent-authored inbox item from their event watch, or None."""
    from muster_enterprise import inbox
    allowed = set(records.allowed(src)).intersection(records.KINDS) if src.erp_project else set()

    def resolve(kind, name):
        if kind not in allowed or not name:
            return None
        try:
            return records.get(src, kind, name)
        except (frappe.PermissionError, frappe.DoesNotExistError):
            frappe.clear_last_message()
            return None

    origins = _event_origins()
    for entry in inbox._replies(site, user, src, resolve):
        if entry.get("id") == item and entry.get("origin") in origins:
            return entry
    return None


def _task(dst, user, name, title=None, status=None):
    """The live Task when it is the user's own, in the target project, readable and writable by them."""
    if not name:
        return None
    try:
        current = frappe.get_doc("Task", name)
        if (current.project != dst.erp_project or current.owner != user
                or (title is not None and current.subject != title)
                or (status is not None and current.status != status)
                or not frappe.has_permission("Task", "read", doc=current, user=user)
                or not frappe.has_permission("Task", "write", doc=current, user=user)
                or not records.get(dst, "Task", name)):
            return None
        return current
    except (frappe.PermissionError, frappe.DoesNotExistError):
        frappe.clear_last_message()
        return None


def _row(doc, origin=""):
    values = dict(state=doc.get("state"), title=doc.get("title"), target=doc.get("workspace"),
                  task=doc.get("task"), conversation=doc.get("conversation"), stage=doc.get("stage"),
                  result=(doc.get("result") or "")[:RESULT_LIMIT], updated=doc.get("modified"),
                  origin=doc.get("origin") or origin)
    return {key: "" if values[key] is None else str(values[key]) for key in ROW_KEYS}


def _current(name, user, lock=False):
    return frappe.db.get_value(DOCTYPE, {"name": name, "employee": user}, FIELDS, as_dict=True, for_update=lock)


def _guard(name):
    if _web():
        _refuse()
    user = getattr(frappe.session, "user", None)
    if not user or user in ("Guest", "Administrator"):
        _refuse()
    doc = _current(name, user, lock=True)
    if not doc:
        _refuse()
    return user, doc


def _update(doc, **values):
    frappe.db.set_value(DOCTYPE, doc["name"], values)
    doc.update(values)


def _author(stage, dst):
    match = HEADING.fullmatch(stage)
    return match.group(1) if match else (dst.agent_name or "Agent")


def _say(site, user, dst, doc, body, author, final=False):
    thread = api._thread(site, user, dst.name, doc["conversation"])
    key = policy.request_key(site.site_id, user, dst.name, "InboxTaskProgress", [doc["name"], doc["state"], body])
    if frappe.db.exists("Muster Message", {"request_key": key}):
        return
    sources = {"record_type": "Task", "record_id": doc["task"]} if final and doc.get("task") else None
    api._insert(dst.name, "Agent", body, key, author, 0, sources, conversation=thread)
    api._touch_chat(site, user, dst, doc["conversation"], thread, doc["title"], None)


def _live(user, doc):
    live = _rows(user, doc["source_workspace"], doc["workspace"])
    if not live or not _eligible(user, live[1], doc["origin"]):
        return None
    if not _receipt(live[0], user, live[1], doc["source_item"]):
        return None
    return live


def claim(name):
    """Start the Task that inbox_task.run already created, once. Never creates or reopens a Task."""
    user, doc = _guard(name)
    if doc["state"] != "queued":
        return _row(doc)
    live = _live(user, doc)
    if not live:
        _update(doc, state="blocked", stage="Access changed before start")
        return _row(doc)
    site, _, dst = live
    task = _task(dst, user, doc.get("task"), title=doc["title"], status="Open")
    if not task:
        _update(doc, state="blocked", stage="Task is missing, changed or not accessible")
        return _row(doc)
    try:
        frappe.db.savepoint("inbox_task_status")
        task.status = "Working"
        task.save()
    except Exception:
        frappe.db.rollback(save_point="inbox_task_status")
        frappe.clear_last_message()
        _update(doc, state="blocked", stage="Task could not be moved to Working")
        return _row(doc)
    stage = "Agensh · Lead · Running"
    _update(doc, state="running", stage=stage)
    _say(site, user, dst, doc, f"{stage}\n\nStarted work on \u201c{doc['title']}\u201d. Task {task.name} is Working.",
         _author(stage, dst))
    return _row(doc)


def progress(name, stage, result="", state="running"):
    """Record progress on a running task. Background only, as its employee. Never closes the Task."""
    user, doc = _guard(name)
    clean = _plain(stage, STAGE_LIMIT)
    if state not in PROGRESS_STATES or not clean or not isinstance(result, str) or len(result) > RESULT_LIMIT:
        _refuse()
    if doc["state"] != "running":
        return _row(doc)
    live = _live(user, doc)
    dst = live[2] if live else None
    if not live or not _task(dst, user, doc["task"]):
        _update(doc, state="blocked", stage="Access changed during work")
        return _row(doc)
    _update(doc, state=state, stage=clean, result=result)
    body = clean + ("\n\n" + result.strip() if result.strip() else "")
    _say(live[0], user, dst, doc, body, _author(clean, dst), final=state in FINAL)
    return _row(doc)

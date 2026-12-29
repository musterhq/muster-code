"""Read-only progress for a project Task confirmed through ``api.inbox_task``.

``run`` returns ``{site_id, rows: []}`` for ordinary Tasks and for any queue row whose live grants no
longer hold, so a revoked source never reveals that a Task was agent-run. Steps come only from the
employee's own private Agent chat messages written by ``inbox_work`` progress: the heading must match,
the author must be that actor and the request key must re-derive from the queue row. Nothing is written.
"""
import json

import frappe

from muster_enterprise import api, inbox_work, policy, projects, records

STEP_LIMIT, DETAIL_LIMIT, MESSAGE_LIMIT = 50, 1000, 500
ROW_KEYS = ("state", "stage", "result", "task", "title", "origin", "conversation", "updated", "steps")


def _text(value):
    return "" if value is None else str(value)


def _task(row, task):
    if not isinstance(task, str) or not task or len(task) > 140 or not projects.assigned(row):
        api.deny()
    try:
        records.load(row, "Task", task)
    except (frappe.PermissionError, frappe.DoesNotExistError):
        frappe.clear_last_message()
        api.deny()


def _authentic(site, user, workspace, doc, message, body):
    if not message.get("request_key"):
        return False
    return any(message["request_key"] == policy.request_key(
        site.site_id, user, workspace, "InboxTaskProgress", [doc["name"], state, body])
        for state in inbox_work.PROGRESS_STATES)


def _steps(site, user, workspace, doc):
    thread = api._thread(site, user, workspace, doc.get("conversation") or "")
    if not thread:
        return []
    steps = []
    for message in api._agent_messages(user, workspace, thread, ["body", "author", "request_key", "creation"],
                                       MESSAGE_LIMIT, oldest=True):
        body = message.get("body") or ""
        heading, _, detail = body.partition("\n")
        match = inbox_work.HEADING.fullmatch(heading)
        if not match or message.get("author") != match.group(1):
            continue
        if detail and not detail.startswith("\n"):
            continue
        if not _authentic(site, user, workspace, doc, message, body):
            continue
        steps.append(dict(at=_text(message.get("creation")), actor=match.group(1), phase=match.group(2),
                          detail=detail.strip()[:DETAIL_LIMIT]))
    return steps[-STEP_LIMIT:]


def run(workspace, task, project=""):
    site, user, row = api.access(workspace, "Agent")
    if project:
        row = projects.select(row, user, project)
    empty = dict(site_id=site.site_id, rows=[])
    if getattr(row, "muster_project", None):
        if not projects.assigned(row) or not isinstance(task, str):
            api.deny()
        projects.native_task(row, task)
        return empty
    _task(row, task)
    doc = frappe.db.get_value(inbox_work.DOCTYPE, {"employee": user, "workspace": workspace, "task": task},
                              inbox_work.FIELDS, as_dict=True)
    if not doc and frappe.db.table_exists("Muster Work Order") is True:
        from muster_enterprise.automatic_orders import project_result
        order = project_result(user, workspace, task)
        if order:
            return dict(site_id=site.site_id, rows=[order])
    if not doc or doc.get("state") not in inbox_work.STATES or doc.get("employee") != user:
        return empty
    live = inbox_work._live(user, doc)
    if not live or live[2].name != workspace:
        return empty
    values = dict(state=doc["state"], stage=doc.get("stage"), result=(doc.get("result") or "")[:inbox_work.RESULT_LIMIT],
                  task=doc.get("task"), title=doc.get("title"), origin=doc.get("origin"),
                  conversation=doc.get("conversation"), updated=doc.get("modified"),
                  steps=json.dumps(_steps(site, user, workspace, doc), ensure_ascii=False))
    return dict(site_id=site.site_id, rows=[{key: _text(values[key]) for key in ROW_KEYS}])


def review_steps(steps, delegated, roles):
    """A returned assignment can be corrected in the team room after the Inbox step was logged."""
    present = {(s["actor"], s["detail"]) for s in steps}
    result = list(steps)
    for event in delegated:
        role = roles.get(event["actor"])
        body = event.get("body", "").strip()[:DETAIL_LIMIT]
        if (not role or not body or event["phase"] not in ("Approved", "Changes requested", "Handed back")
                or (role, body) in present):
            continue
        present.add((role, body))
        result.append(dict(at=_text(event["at"]), actor=role, phase=event["phase"], detail=body))
    return sorted(result, key=lambda step: step["at"])[-STEP_LIMIT:]


def dashboard(workspace, task, project=""):
    routed = (project,) if project else ()
    from muster_enterprise import project_delegation, project_room
    data = run(workspace, task, *routed)
    if data["rows"] and project_delegation.enabled():
        team = project_room.roster(workspace)
        roles = {m["id"]: m["role"] for m in team if m["state"] == "enabled"}
        events = project_delegation.feed(workspace, frappe.session.user, [task], team, *routed)
        row = data["rows"][0]
        row["steps"] = json.dumps(review_steps(json.loads(row["steps"]), events, roles), ensure_ascii=False)
    return data

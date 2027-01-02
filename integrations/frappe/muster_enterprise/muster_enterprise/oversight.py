"""People-facing controls and oversight for delegated project work.

The delegation engine only runs from the trusted background boundary. This module is the one gated path
a person takes into it: retry, resume, cancel, approve or send back one item. Each action is checked here,
writes one ledger event under the same workspace and row locks as the engine, and logs ids only.

Who may act:
- the work's owner (the employee it runs for), from the desktop app with their Muster sign-in;
- a project lead: a member of the workspace's reviewer group;
- a System Manager.

Admin reports read the same ledger as metadata only. Message bodies and results are never returned here,
and the Desk forms hide them with a field permission level that no role holds.
"""
import datetime
import re

import frappe

from muster_enterprise import project_delegation as work

MANAGER_ROLE = "System Manager"
LEAD_ROLE = "Muster Project Lead"
ACTIONS = ("retry", "resume", "cancel", "approve", "return")
NAME = re.compile("[0-9a-f]{64}")
NOTE_LIMIT = 500
# An automatic review normally finishes in seconds. After this, a child review also waits for a person.
REVIEW_GRACE = 600
LIST_LIMIT, ACTIVITY_LIMIT = 500, 1000
LOG = "muster_enterprise.delegation"
OUTCOMES = dict(open="Queued", claimed="Working", waiting="Waiting on parts", paused="Stuck",
                review="Waiting for review", changes_requested="Sent back", done="Approved",
                handed_back="Finished", cancelled="Cancelled")
KINDS = dict(needs_you="Needs you", stuck="Stuck", retrying="Retrying")


def _refuse(message="Not permitted"):
    raise frappe.PermissionError(message)


def log(**ids):
    """One structured line with ids and states only. Never a body, result, reason text or prompt."""
    frappe.logger(LOG).info(ids)


def manager(user):
    return bool(user) and user != "Guest" and MANAGER_ROLE in frappe.get_roles(user)


def lead_workspaces(user):
    """Workspaces whose reviewer group holds this person."""
    if not user or user == "Guest":
        return []
    groups = frappe.get_all("User Group Member", filters={"user": user, "parenttype": "User Group",
                                                          "parentfield": "user_group_members"}, pluck="parent")
    if not groups:
        return []
    return frappe.get_all("Muster Workspace", filters={"reviewer_group": ["in", groups]}, pluck="name")


def scope(user):
    """None means every workspace (System Manager); otherwise the list this person leads."""
    if manager(user):
        return None
    return lead_workspaces(user) if LEAD_ROLE in frappe.get_roles(user) else []


def may_act(user, row, desk):
    """Owner (desktop only), project lead or System Manager. A Desk cookie never acts as the owner."""
    if not isinstance(user, str) or not user or user == "Guest" or not frappe.db.get_value("User", user, "enabled"):
        return False
    if manager(user) or row["workspace"] in lead_workspaces(user):
        return True
    return not desk and row["employee"] == user


# Desk permission hooks for the two ledger doctypes. Hooks can only narrow role permissions.
def has_access(doc, ptype=None, user=None, **kwargs):
    user = user or frappe.session.user
    if ptype not in ("read", "report", "select"):
        return False
    if manager(user):
        return True
    workspace = doc.get("workspace") if hasattr(doc, "get") else getattr(doc, "workspace", None)
    allowed = scope(user)
    return bool(workspace) and allowed is not None and workspace in allowed


def visible_rows(user=None, doctype=None, **kwargs):
    allowed = scope(user or frappe.session.user)
    if allowed is None:
        return ""
    if not allowed:
        return "1=0"
    table = "`tab%s`" % (doctype or work.WORK)
    return "%s.workspace in (%s)" % (table, ", ".join(frappe.db.escape(name) for name in allowed))


def _expired(doc, now):
    expires = doc.get("lease_expires")
    return not expires or frappe.utils.get_datetime(expires) <= now


def act(name, action, note="", desk=True, workspace=None):
    """Retry, resume, cancel, approve or send back one delegated item as the signed-in person."""
    user = frappe.session.user
    if not isinstance(name, str) or not NAME.fullmatch(name) or action not in ACTIONS:
        raise frappe.ValidationError("Choose a valid action.")
    if action != "cancel" and not work.enabled():
        _refuse("Delegated work is not enabled on this site.")
    found = frappe.db.get_value(work.WORK, name, ["workspace", "employee"], as_dict=True)
    if not found or (workspace is not None and found["workspace"] != workspace) or not may_act(user, found, desk):
        _refuse()
    work._policy(found["workspace"])  # The same lock order as the engine: workspace policy, then the row.
    doc = frappe.db.get_value(work.WORK, {"name": name}, work.FIELDS, as_dict=True, for_update=True)
    if not doc:
        _refuse()
    owner, before, now = doc["employee"], doc["state"], work._now()
    text = work._plain(note or "", work.BODY_LIMIT if action == "return" else NOTE_LIMIT,
                       required=action == "return")
    wake = []
    if action in ("retry", "resume"):
        stuck = doc["state"] == "claimed" and _expired(doc, now)
        waiting_retry = doc["state"] == "open" and bool(doc.get("retry_at"))
        if not (doc["state"] == "paused" or (action == "retry" and (stuck or waiting_retry))):
            _refuse("This work is not stopped.")
        values = dict(state="open", lease_holder="", lease_expires=None, **work.calm())
        if stuck:
            values["lease_no"] = int(doc.get("lease_no") or 0) + 1  # Fence out the worker that stopped.
        work._update(doc, **values)
        work._event(doc, "retried" if action == "retry" else "resumed", user, doc["assignee"], text)
        wake.append(name)
    elif action == "cancel":
        if doc["state"] in work.SETTLED:
            return dict(work._public(doc), reason="")
        for item_name in [name] + work._descendants(owner, name):
            item = doc if item_name == name else frappe.db.get_value(
                work.WORK, {"name": item_name}, work.FIELDS, as_dict=True, for_update=True)
            work._update(item, state="cancelled", active_key=None, lease_no=int(item.get("lease_no") or 0) + 1,
                         lease_holder="", lease_expires=None, **work.calm())
            work._event(item, "cancelled", user, item["assignee"], text)
        wake.append(work.release_parent(owner, doc, user))
    elif doc["state"] != "review":
        _refuse("This work is not waiting for review.")
    elif action == "approve":
        work._update(doc, state="done", verifier=user)
        work._event(doc, "approved", user, doc["assignee"], text)
        recipient = doc["manager"] if doc["manager"] != doc["assignee"] else ""
        work._update(doc, state="handed_back", active_key=None, **work.calm())
        work._event(doc, "handed_back", doc["assignee"], recipient, doc.get("result") or "")
        wake.append(work.release_parent(owner, doc, user))
    else:
        author = doc.get("author") or doc["assignee"]
        work._update(doc, state="changes_requested", verifier=user, assignee=author, **work.calm())
        work._event(doc, "changes_requested", user, author, text)
        wake.append(name)
    from muster_enterprise import project_worker
    for item in filter(None, wake):
        project_worker.submit(item)  # Enqueued only after this request commits.
    log(event="delegation.person_action", work=name, action=action, state_from=before, state_to=doc["state"],
        lease_no=int(doc.get("lease_no") or 0), by=user, woke=[w for w in wake if w and w != name])
    return dict(work._public(doc), reason=work.reason(doc))


def _age(seconds):
    minutes = max(0, int(seconds // 60))
    if minutes < 60:
        return "%d min" % minutes
    if minutes < 48 * 60:
        return "%d h" % (minutes // 60)
    return "%d days" % (minutes // 1440)


ITEM_FIELDS = ["name", "employee", "workspace", "project", "task", "parent_work", "assignee", "role", "state",
               "lease_expires", "attention", "attention_kind", "attention_since", "retries", "retry_at", "modified"]


def items(filters=None, allowed=None, limit=LIST_LIMIT):
    """Stuck, retrying and held work, oldest first, with a plain reason and age. Metadata only."""
    now = work._now()
    base = dict(filters or {})
    if allowed is not None:
        if not allowed:
            return []
        base["workspace"] = ["in", list(allowed)]
    found = []
    for extra in ({"state": ["in", ["paused", "review"]]}, {"state": "claimed", "lease_expires": ["<", now]},
                  {"state": "open", "retries": [">", 0]}):
        found += frappe.get_all(work.WORK, filters=dict(base, **extra), fields=ITEM_FIELDS,
                                order_by="modified asc", limit_page_length=limit)
    result = []
    for doc in found:
        since = doc.get("attention_since") or doc.get("modified") or now
        age = (now - frappe.utils.get_datetime(since)).total_seconds()
        if doc["state"] == "review":
            kind = "needs_you"
            if doc.get("parent_work") and doc.get("attention_kind") != "review" and age < REVIEW_GRACE:
                continue  # The automatic reviewer is still on it.
        elif doc["state"] == "open":
            kind = "retrying"
        else:
            kind = "stuck"
        result.append(dict(doc, kind=kind, reason=work.reason(doc), since=since, age=_age(age), age_seconds=int(age)))
    result.sort(key=lambda r: -r["age_seconds"])
    return result[:limit]


def _plain_project(project):
    project = project or ""
    return project.split("/", 1)[1] if project.startswith(("Muster/", "Flow/")) else project


def room_rows(workspace, user, tasks, team, titles, project=""):
    """Orchestrator rows for the signed-in owner's own stuck and held work on Tasks they can see."""
    if not tasks or not isinstance(user, str) or not user or user == "Guest" or not work.enabled():
        return []
    if user == "Administrator" and not work.admin_allowed(workspace, "Muster/" + project):
        return []
    filters = {"employee": user, "workspace": workspace, "task": ["in", list(tasks)]}
    if project:
        filters["project"] = "Muster/" + project
    members = {m["id"] for m in team if m["state"] == "enabled"}
    return [dict(kind="work", id=item["name"], task=item["task"], name=titles.get(item["task"]) or item["task"],
                 state=item["kind"], phase=KINDS[item["kind"]], body=item["reason"],
                 actor=item["assignee"] if item["assignee"] in members else "",
                 at=str(item["since"]).replace(" ", "T")[:64])
            for item in items(filters)]


def _names(workspace, cache):
    if workspace not in cache:
        try:
            from muster_enterprise import project_room
            cache[workspace] = {m["id"]: m for m in project_room.roster(workspace)}
        except (frappe.ValidationError, frappe.PermissionError, ValueError):
            frappe.clear_last_message()
            cache[workspace] = {}
    return cache[workspace]


def _who(actor, team):
    if not actor:
        return "Project"
    if actor in team:
        member = team[actor]
        return member["name"] + (" (" + member["role"] + ")" if member.get("role") else "")
    return "Person: " + actor if "@" in actor or actor == "Administrator" else actor


def attention_report(filters, user):
    """Rows for the "Needs attention" Desk report."""
    allowed = scope(user)
    query = {}
    if filters.get("owner"):
        query["employee"] = filters["owner"]
    if filters.get("workspace"):
        query["workspace"] = filters["workspace"]
    rows, rosters = [], {}
    for item in items(query, allowed):
        if filters.get("project") and filters["project"] not in (item["project"], _plain_project(item["project"])):
            continue
        team = _names(item["workspace"], rosters)
        rows.append(dict(work=item["name"], status=KINDS[item["kind"]], reason=item["reason"], age=item["age"],
                         since=item["since"], owner=item["employee"], agent=_who(item["assignee"], team),
                         task=item["task"], project=_plain_project(item["project"]), workspace=item["workspace"],
                         retries=int(item.get("retries") or 0), kind=item["kind"]))
    return rows


def activity_report(filters, user):
    """Rows for the "Agent activity" Desk report: who did what, when, and how the work stands now."""
    allowed = scope(user)
    query = {}
    if allowed is not None:
        if not allowed:
            return []
        query["workspace"] = ["in", list(allowed)]
    if filters.get("person"):
        query["employee"] = filters["person"]
    start, end = filters.get("from_date"), filters.get("to_date")
    if start or end:
        low = frappe.utils.get_datetime(start or "2000-01-01")
        high = frappe.utils.get_datetime(end or "2999-12-31") + datetime.timedelta(days=1)
        query["at"] = ["between", [low, high - datetime.timedelta(microseconds=1)]]
    events = frappe.get_all(work.EVENT, filters=query, fields=["work", "employee", "workspace", "project", "task",
                                                              "seq", "kind", "actor", "lease_no", "at"],
                            order_by="at desc", limit_page_length=ACTIVITY_LIMIT)
    if filters.get("project"):
        events = [e for e in events if filters["project"] in (e["project"], _plain_project(e["project"]))]
    states = {}
    names = list({e["work"] for e in events})
    if names:
        states = {r["name"]: r["state"] for r in frappe.get_all(work.WORK, filters={"name": ["in", names]},
                                                                  fields=["name", "state"])}
    rosters = {}
    return [dict(at=e["at"], person=e["employee"], project=_plain_project(e["project"]), task=e["task"],
                 agent=_who(e["actor"], _names(e["workspace"], rosters)), what=work.PHASES.get(e["kind"], e["kind"]),
                 outcome=OUTCOMES.get(states.get(e["work"]), ""), work=e["work"], step=int(e.get("seq") or 0))
            for e in events]

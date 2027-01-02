"""Durable delegated project work, driven only from a trusted background boundary.

A project-bound Task that the employee may write opens one active root assignment. Untagged work goes
to the project's eligible lead (the single enabled roster member without a manager). A leading
``@member`` names an enabled member inside the delegator's reporting line. Each child links to its
parent, root, project, the real delegating member and the intended recipient, within bounded depth and
fanout. Claims take a numbered, expiring lease, so independent siblings run in parallel and a stale
worker is refused. Completion is idempotent per lease. A verifier other than the author approves or
returns the work to its owner for another review, and finished work is handed back to its manager.

Every mutation runs as the signed-in employee outside any web request, re-reads the live workspace
grant, project, Task permission, roster membership, assignment and daily budget, locks the assignment
row and appends one immutable event. Actors come from the lease and the roster, never from text.
Nothing is sent, dispatched or remembered elsewhere: no chat messages, no memory writes.

Site config ``muster_project_delegation``::

    {"enabled": true, "max_depth": 3, "max_fanout": 6, "lease_seconds": 900,
     "role_tools": {"Lead": ["delegate", "review"], "QA": ["review", "records"]}}
"""
import datetime
import hashlib
import json
import re
import unicodedata

import frappe

from muster_enterprise import agent, api, projects, records

WORK = "Muster Delegated Work"
EVENT = "Muster Delegated Event"
CONFIG = "muster_project_delegation"
STATES = ("open", "claimed", "paused", "review", "changes_requested", "done", "cancelled", "handed_back", "waiting")
# ``waiting``: a parent that handed out parts. It is not claimable, so it never crowds the reconcile tick.
ACTIVE = ("open", "claimed", "paused", "review", "changes_requested", "done", "waiting")
CLAIMABLE = ("open", "changes_requested")
SETTLED = ("handed_back", "cancelled")
PHASES = dict(opened="Assigned", delegated="Delegated", claimed="Claimed", paused="Paused",
              resumed="Resumed", cancelled="Cancelled", tool="Used tool", completed="Ready for review",
              approved="Approved", changes_requested="Changes requested", handed_back="Handed back",
              waiting="Waiting on parts", retry="Retrying", retried="Retried", held="Needs your review")
FIELDS = ["name", "employee", "workspace", "project", "task", "root", "parent_work", "depth", "manager",
          "recipient", "assignee", "role", "tools", "depends_on", "body", "state", "active_key", "lease_no",
          "lease_holder", "lease_expires", "author", "verifier", "result", "completion_key", "events",
          "attention", "attention_kind", "attention_since", "retries", "retry_at"]
PUBLIC = ("name", "root", "parent_work", "task", "depth", "manager", "recipient", "assignee", "role", "state",
          "lease_no", "author", "verifier")
TAG = re.compile(r"@([a-z0-9][a-z0-9_-]{0,63})(?:\s+|$)")
TOOL = re.compile(r"[a-z][a-z0-9_.-]{0,63}")
BODY_LIMIT, RESULT_LIMIT, FEED_LIMIT, DEPENDENCY_LIMIT = 2000, 4000, 500, 20
DEFAULT_DEPTH, DEFAULT_FANOUT, DEFAULT_LEASE, DEPTH_CEILING = 3, 6, 900, 8
MIN_UNITS = 1
# Temporary provider errors are retried automatically this many times, after these waits, before a person is asked.
MAX_RETRIES, BACKOFF = 3, (60, 300, 900)
# Plain reasons shown to a manager. They never hold model or message text.
REASONS = dict(provider="The model provider was unavailable", review="Waiting for your review",
               stopped="Stopped while working", error="Stopped after an error")
DETAIL_LIMIT = 160


def _refuse(message="Not permitted"):
    raise frappe.PermissionError(message)


def _invalid(message):
    raise frappe.ValidationError(message)


def _config():
    conf = (frappe.conf or {}).get(CONFIG)
    if conf is None:
        from muster_enterprise.implementation_room import configuration
        conf = configuration()
    if not (isinstance(conf, dict) and conf.get("enabled") is True):
        return None
    limits = {}
    for key, default, ceiling in (("max_depth", DEFAULT_DEPTH, DEPTH_CEILING), ("max_fanout", DEFAULT_FANOUT, 50),
                                  ("lease_seconds", DEFAULT_LEASE, 86400)):
        value = conf.get(key, default)
        if not isinstance(value, int) or isinstance(value, bool) or not 1 <= value <= ceiling:
            _invalid("The delegation configuration is invalid. Ask an administrator to fix it.")
        limits[key] = value
    role_tools = conf.get("role_tools") or {}
    if not isinstance(role_tools, dict) or not all(
            isinstance(tools, list) and all(isinstance(t, str) and TOOL.fullmatch(t) for t in tools)
            for tools in role_tools.values()):
        _invalid("The delegation configuration is invalid. Ask an administrator to fix it.")
    limits["role_tools"] = {str(role).lower(): set(tools) for role, tools in role_tools.items()}
    return limits


def enabled():
    try:
        return _config() is not None
    except frappe.ValidationError:
        return False


def admin_allowed(workspace, project):
    """Administrator can only run the native team in an explicitly enabled workspace."""
    if not workspace or not isinstance(project, str) or not project.startswith("Muster/") or not project[7:]:
        return False
    fields = ["enabled", "allow_projects", "team_configured", "team_assignments",
              "team_background", "allow_admin_delegation"]
    flags = frappe.db.get_value("Muster Workspace", workspace, fields, as_dict=True)
    return bool(flags and all(flags.get(k) == 1 for k in fields))


def _boundary(work=None):
    """Trusted background boundary: never a web request, always a real signed-in employee."""
    if getattr(frappe.local, "request", None) is not None:
        _refuse()
    user = getattr(frappe.session, "user", None)
    if not isinstance(user, str) or not user or user == "Guest" or (user == "Administrator" and not work):
        _refuse()
    conf = _config()
    if not conf:
        _refuse("Delegated work is not enabled on this site.")
    return user, conf


def _plain(value, limit, required=True):
    if not isinstance(value, str):
        _invalid("Text is invalid.")
    if any(unicodedata.category(ch) in ("Cc", "Cf", "Co", "Cs") and ch not in "\n\t" for ch in value):
        _invalid("Text is invalid.")
    text = "\n".join(" ".join(line.split()) for line in value.strip().splitlines()).strip()
    if len(text) > limit or (required and not text) or "@" in text:
        _invalid("Text is invalid.")
    return text


def _key(*parts):
    return hashlib.sha256("\x1f".join(str(p) for p in parts).encode()).hexdigest()


def _now():
    return frappe.utils.now_datetime()


def selected(doc):
    """The catalog project a work item was opened for, or "" for the linked project."""
    project = doc.get("project") or ""
    return project[7:] if project.startswith("Muster/") else ""


def _live(user, workspace, project=""):
    """The employee's live, project-enabled workspace row with budget left, or a refusal."""
    if user == "Administrator" and (user != frappe.session.user or not admin_allowed(workspace, "Muster/" + (project or ""))):
        _refuse()
    if not frappe.db.get_value("User", user, "enabled"):
        _refuse()
    site = frappe.get_single("Muster Settings")
    if not (site and site.enabled and site.allow_agents):
        _refuse()
    if not frappe.get_doc("OAuth Client", site.oauth_client).user_has_allowed_role():
        _refuse()
    row = next((r for r in api.workspaces(user) if r.name == workspace), None)
    if row and getattr(row, "allow_project_orchestration", None) in (0, False):
        _refuse()
    if project and not (row and project == getattr(row, "muster_project", None)):
        if not row:
            _refuse()
        row = projects.select(row, user, project)
    if row and getattr(row, "muster_project", None):
        if (not row.enabled or not projects.assigned(row) or not api.agent_available(row)
                or row.chat_access == "read-only" or getattr(row, "read_only", 0)):
            _refuse()
        row.erp_project = "Muster/" + row.muster_project
    elif row and not row.erp_project and getattr(row, "flow_enabled", False):
        from muster_enterprise import implementation_room as impl
        row = impl.context(workspace)[2]
        if (not row.enabled or row.chat_access == "read-only" or not row.allow_inbox
                or getattr(row, "read_only", 0) or not row.flow_allow_changes):
            _refuse()
        # This is an identity for the delegation ledger only, never an ERPNext project.
        row.erp_project = "Flow/" + row.flow_project
        row.implementation_task = True
    elif not (row and row.enabled and row.allow_projects and row.erp_project and api.agent_available(row)
            and getattr(row, "chat_access", None) != "read-only" and not getattr(row, "read_only", 0)
            and "Task" in set(records.allowed(row)).intersection(records.KINDS)
            and projects.assigned(row)):
        _refuse()
    if (row.daily_budget or 0) - agent.consumed_units(user, workspace) < MIN_UNITS:
        _refuse("The daily budget for this workspace is used up.")
    return row


def _task(row, user, task):
    """The Task is still in the assigned project and the employee may read and write it."""
    if not isinstance(task, str) or not task or len(task) > 140:
        _refuse()
    if getattr(row, "muster_project", None):
        if projects.native_task(row, task)["status"] in ("Completed", "Cancelled"):
            _refuse()
        return
    if getattr(row, "implementation_task", False) is True:
        from muster_enterprise import implementation_room as impl
        impl.task(row, task)
        if not frappe.has_permission("HI Task","write",doc=task,user=user):
            _refuse()
        return
    try:
        doc = frappe.get_doc("Task", task)
        if (doc.project != row.erp_project
                or not frappe.has_permission("Task", "read", doc=doc, user=user)
                or not frappe.has_permission("Task", "write", doc=doc, user=user)
                or not records.get(row, "Task", task)):
            _refuse()
    except frappe.DoesNotExistError:
        frappe.clear_last_message()
        _refuse()


def _team(workspace):
    from muster_enterprise import project_room
    return {m["id"]: m for m in project_room.roster(workspace)}


def _member(team, ident):
    entry = team.get(ident) if isinstance(ident, str) else None
    if not entry or entry["state"] != "enabled":
        _refuse("This team member is not available.")
    return entry


def _lead(team):
    leads = [m for m in team.values() if m["state"] == "enabled" and not m["manager"]]
    if len(leads) != 1:
        _refuse("This project has no eligible lead.")
    return leads[0]


def _reports_to(team, ident, manager):
    node = team[ident]["manager"]
    while node:
        if node == manager:
            return True
        node = team[node]["manager"]
    return False


def _route(team, delegator, body):
    """(recipient, body) from a leading @member tag, else the eligible lead. Never inferred elsewhere."""
    if not isinstance(body, str):
        _invalid("Text is invalid.")
    text = body.strip()
    match = TAG.match(text)
    if not match:
        lead = _lead(team)
        if delegator and lead["id"] == delegator:
            _invalid("Name a team member for this work.")
        return lead, _plain(text, BODY_LIMIT)
    target = _member(team, match.group(1))
    if delegator and (target["id"] == delegator or not (
            _reports_to(team, target["id"], delegator) or _lead(team)["id"] == delegator)):
        _refuse("This team member cannot receive work from you.")
    return target, _plain(text[match.end():], BODY_LIMIT)


def _role_tools(conf, member):
    return set(conf["role_tools"].get(member["role"].lower(), ()))


def _tools(conf, member, doc):
    allowed = _role_tools(conf, member)
    limited = json.loads(doc.get("tools") or "[]")
    return allowed.intersection(limited) if limited else allowed


def _load(user, name, lock=True):
    if not isinstance(name, str) or not name or len(name) > 140:
        _refuse()
    if lock:
        # All writers acquire the workspace lock before a ticket or sibling lease.
        match = frappe.db.get_value(WORK, {"name": name, "employee": user}, ["workspace"], as_dict=True)
        if not match:
            _refuse()
        _policy(match["workspace"])
    doc = frappe.db.get_value(WORK, {"name": name, "employee": user}, FIELDS, as_dict=True, for_update=lock)
    if not doc or (user == "Administrator" and not admin_allowed(doc["workspace"], doc["project"])):
        _refuse()
    return doc


def _configured(workspace):
    from muster_enterprise import team_config
    return team_config.members(workspace) is not None


def _policy(workspace):
    """Row-locked admin policy; None (inherit site policy) when no team is configured."""
    from muster_enterprise import team_config
    return team_config.policy(workspace, lock=True) if _configured(workspace) else None


def _role_on(policy, role):
    roles = policy.get("roles")
    return roles is None or (role or "").strip().lower() in roles


def _roster(policy, team):
    if policy.get("roster") and sum(m["state"] == "enabled" for m in team.values()) > policy["roster"]:
        _refuse("This team has more members than the workspace allows.")


def _cap(site, workspace):
    return min(site, workspace) if workspace else site


def _assignable(workspace, team, recipient):
    """Workspace policy for a new assignment; enabling a role never grants tools."""
    policy = _policy(workspace)
    if policy is None:
        return {}
    if not _role_on(policy, recipient["role"]):
        _refuse("This role is not enabled for team work.")
    _roster(policy, team)
    return policy


def _capacity(doc, team, policy):
    """Counts live leases in the workspace (row-locked policy read first) including this job."""
    _roster(policy, team)
    if policy.get("depth") and int(doc.get("depth") or 0) > policy["depth"]:
        _refuse("This work is delegated deeper than the workspace allows.")
    role, holder = (doc.get("role") or "").strip().lower(), doc["assignee"]
    rows = frappe.db.get_values(WORK, filters={"workspace": doc["workspace"], "state": "claimed", "lease_expires": [">", _now()]},
                          fieldname=["name", "role", "lease_holder"], as_dict=True, for_update=True)
    rows = [r for r in rows if r["name"] != doc["name"]]
    for limit, counted in ((policy.get("concurrent"), rows),
                           ((policy.get("roles") or {}).get(role), [r for r in rows if (r.get("role") or "").strip().lower() == role]),
                           ((policy.get("members") or {}).get(holder), [r for r in rows if r.get("lease_holder") == holder])):
        if limit and len(counted) + 1 > limit:
            _refuse("The workspace is already running as many jobs as allowed.")


def _revalidate(user, conf, doc, member, running=False):
    """Live grant, Task, roster entry and assignment role before any change."""
    row = _live(user, doc["workspace"], selected(doc))
    if row.erp_project != doc["project"]:
        _refuse()
    _task(row, user, doc["task"])
    team = _team(doc["workspace"])
    actor = _member(team, member)
    assignee = team.get(doc["assignee"])
    if not assignee or assignee["state"] != "enabled" or assignee["role"] != doc["role"]:
        _refuse("This assignment changed. Ask the manager to reassign it.")
    policy = _policy(doc["workspace"])
    if policy is not None:
        if not _role_on(policy, doc["role"]) or not _role_on(policy, actor["role"]):
            _refuse("This role is not enabled for team work.")
        if running:
            _capacity(doc, team, policy)
    return team, actor


def _ancestors_open(user, doc):
    parent, depth = doc.get("parent_work"), 0
    while parent:
        if depth > DEPTH_CEILING:
            _refuse("The parent work is paused or closed.")
        found = frappe.db.get_value(WORK, {"name": parent, "employee": user}, ["state", "parent_work"],
                                    as_dict=True)
        state, parent = (found["state"], found["parent_work"]) if found else (None, None)
        if state not in ACTIVE or state == "paused":
            _refuse("The parent work is paused or closed.")
        depth += 1


def _event(doc, kind, actor, recipient="", body=""):
    seq = int(doc.get("events") or 0) + 1
    key = _key(doc["name"], seq)
    frappe.get_doc(dict(doctype=EVENT, event_key=key, work=doc["name"], root=doc.get("root") or doc["name"],
                        employee=doc["employee"], workspace=doc["workspace"], project=doc["project"],
                        task=doc["task"], seq=seq, kind=kind, actor=actor or "", recipient=recipient or "",
                        lease_no=int(doc.get("lease_no") or 0), body=body or "", at=_now()
                        )).insert(ignore_permissions=True)
    _update(doc, events=seq)
    return key


def _update(doc, **values):
    frappe.db.set_value(WORK, doc["name"], values)
    doc.update(values)


def _public(doc):
    return {key: "" if doc.get(key) is None else str(doc.get(key)) for key in PUBLIC}


def _insert(values):
    frappe.db.savepoint("muster_delegated_work")
    try:
        frappe.get_doc(dict(doctype=WORK, **values)).insert(ignore_permissions=True)
    except frappe.DuplicateEntryError:
        frappe.db.rollback(save_point="muster_delegated_work")
        frappe.clear_last_message()
        return False
    return True


def _leased(doc, member, lease_no):
    expires = doc.get("lease_expires")
    if (doc["state"] != "claimed" or doc.get("lease_holder") != member
            or not isinstance(lease_no, int) or lease_no != int(doc.get("lease_no") or 0)
            or not expires or frappe.utils.get_datetime(expires) <= _now()):
        _refuse("This lease is no longer current.")


def open_root(workspace, task, body):
    """The one active root for an employee-authorized project Task, assigned to the lead or @member."""
    user, conf = _boundary()
    return _open(user, workspace, task, body)


def _open(user, workspace, task, body, request_id=None, project=""):
    """Only called after authenticating at the worker or project request boundary."""
    if not isinstance(workspace, str) or not workspace or len(workspace) > 140:
        _refuse()
    row = _live(user, workspace, project)
    _task(row, user, task)
    team = _team(workspace)
    lead = _lead(team)
    recipient, text = _route(team, None, body)
    _assignable(workspace, team, recipient)
    active = _key("root", workspace, row.erp_project, task)
    name = _key("request", user, workspace, request_id) if request_id else _key("work", active, user, _now().isoformat())
    if request_id:
        prior = frappe.db.get_value(WORK, {"name": name, "employee": user}, FIELDS, as_dict=True, for_update=True)
        if prior:
            if (prior["task"], prior["project"], prior["recipient"], prior["body"]) != (task, row.erp_project, recipient["id"], text):
                _invalid("That request was already used for another assignment.")
            return _public(prior)
    existing = frappe.db.get_value(WORK, {"active_key": active}, FIELDS, as_dict=True, for_update=True)
    if existing:
        if request_id or existing["employee"] != user:
            _refuse("This Task already has active delegated work.")
        return _public(existing)
    values = dict(work_key=name, employee=user, workspace=workspace, project=row.erp_project, task=task,
                  root="", parent_work="", depth=0, manager=lead["id"], recipient=recipient["id"],
                  assignee=recipient["id"], role=recipient["role"], tools="", depends_on="[]", body=text,
                  state="open", active_key=active, lease_no=0, lease_holder="", author="", verifier="",
                  result="", completion_key="", events=0)
    if not _insert(values):
        existing = frappe.db.get_value(WORK, {"active_key": active}, FIELDS, as_dict=True)
        if request_id or not existing or existing["employee"] != user:
            _refuse("This Task already has active delegated work.")
        return _public(existing)
    doc = dict(values, name=name)
    _event(doc, "opened", "" if request_id else lead["id"], recipient["id"], text)
    return _public(doc)


def delegate(work, member, lease_no, body, depends_on=None, tools=None):
    """A child of leased work, from its holder to the lead or a tagged member in their line."""
    user, conf = _boundary(work)
    parent = _load(user, work)
    team, actor = _revalidate(user, conf, parent, member)
    _leased(parent, member, lease_no)
    _ancestors_open(user, parent)
    if "delegate" not in _tools(conf, actor, parent):
        _refuse("Your role cannot delegate work.")
    recipient, text = _route(team, member, body)
    policy = _assignable(parent["workspace"], team, recipient)
    depth = int(parent.get("depth") or 0) + 1
    if depth > _cap(conf["max_depth"], policy.get("depth")):
        _refuse("This work is already delegated as deep as allowed.")
    root = parent.get("root") or parent["name"]
    dependencies = list(dict.fromkeys(depends_on or []))
    if len(dependencies) > DEPENDENCY_LIMIT or not all(isinstance(d, str) and d for d in dependencies):
        _invalid("Dependencies are invalid.")
    for dependency in dependencies:
        found = frappe.db.get_value(WORK, {"name": dependency, "employee": user}, ["root", "state"], as_dict=True)
        if not found or found["root"] != root or found["state"] == "cancelled":
            _invalid("A dependency is not eligible.")
    requested = list(dict.fromkeys(tools or []))
    if not all(isinstance(t, str) and TOOL.fullmatch(t) for t in requested) or not set(requested) <= _role_tools(conf, recipient):
        _refuse("The recipient's role cannot use these tools.")
    name = _key("child", parent["name"], lease_no, recipient["id"], text, json.dumps(dependencies),
                json.dumps(sorted(requested)))
    existing = frappe.db.get_value(WORK, {"name": name, "employee": user}, FIELDS, as_dict=True)
    if existing:
        return _public(existing)
    siblings = frappe.get_all(WORK, filters={"parent_work": parent["name"], "employee": user,
                                             "state": ["!=", "cancelled"]}, pluck="name")
    if len(siblings) >= _cap(conf["max_fanout"], policy.get("children")):
        _refuse("This work already has as many delegated parts as allowed.")
    values = dict(work_key=name, employee=user, workspace=parent["workspace"], project=parent["project"],
                  task=parent["task"], root=root, parent_work=parent["name"], depth=depth, manager=member,
                  recipient=recipient["id"], assignee=recipient["id"], role=recipient["role"],
                  tools=json.dumps(sorted(requested)) if requested else "", depends_on=json.dumps(dependencies),
                  body=text, state="open", lease_no=0, lease_holder="", author="", verifier="", result="",
                  completion_key="", events=0)
    if not _insert(values):
        return _public(frappe.db.get_value(WORK, {"name": name, "employee": user}, FIELDS, as_dict=True))
    child = dict(values, name=name)
    _event(child, "delegated", member, recipient["id"], text)
    _event(parent, "delegated", member, recipient["id"], text)
    return _public(child)


def claim(work, member):
    """A fresh numbered lease for the owner once dependencies are done; replaces only an expired lease."""
    user, conf = _boundary(work)
    doc = _load(user, work)
    _revalidate(user, conf, doc, member, running=True)
    if member != doc["assignee"]:
        _refuse("Only the assignee can claim this work.")
    expired = doc["state"] == "claimed" and (
        not doc.get("lease_expires") or frappe.utils.get_datetime(doc["lease_expires"]) <= _now())
    if doc["state"] not in CLAIMABLE and not expired:
        _refuse("This work cannot be claimed now.")
    _ancestors_open(user, doc)
    for dependency in json.loads(doc.get("depends_on") or "[]"):
        state = frappe.db.get_value(WORK, {"name": dependency, "employee": user}, "state")
        if state not in ("done", "handed_back"):
            _refuse("This work is waiting for another part to finish.")
    lease = int(doc.get("lease_no") or 0) + 1
    _update(doc, state="claimed", lease_no=lease, lease_holder=member,
            lease_expires=_now() + datetime.timedelta(seconds=conf["lease_seconds"]))
    _event(doc, "claimed", member)
    return _public(doc)


def heartbeat(work, member, lease_no):
    user, conf = _boundary(work)
    doc = _load(user, work)
    _revalidate(user, conf, doc, member, running=True)
    _leased(doc, member, lease_no)
    _ancestors_open(user, doc)
    _update(doc, lease_expires=_now() + datetime.timedelta(seconds=conf["lease_seconds"]))
    return _public(doc)


def use_tool(work, member, lease_no, tool):
    """Authorize one tool use for the current lease holder by role and assignment."""
    user, conf = _boundary()
    doc = _load(user, work)
    team, actor = _revalidate(user, conf, doc, member)
    _leased(doc, member, lease_no)
    _ancestors_open(user, doc)
    if not isinstance(tool, str) or tool not in _tools(conf, actor, doc):
        _refuse("This tool is not allowed for this work.")
    _event(doc, "tool", member, "", tool)
    return _public(doc)


def _may_manage(team, doc, member):
    return member == doc["manager"] or member == _lead(team)["id"]


def pause(work, member):
    user, conf = _boundary(work)
    doc = _load(user, work)
    team, _ = _revalidate(user, conf, doc, member)
    if not _may_manage(team, doc, member):
        _refuse("Only the manager can pause this work.")
    if doc["state"] == "paused":
        return _public(doc)
    if doc["state"] not in ("open", "claimed", "changes_requested"):
        _refuse("This work cannot be paused now.")
    _update(doc, state="paused", lease_no=int(doc.get("lease_no") or 0) + 1, lease_holder="",
            lease_expires=None)
    _event(doc, "paused", member, doc["assignee"])
    return _public(doc)


def resume(work, member):
    user, conf = _boundary(work)
    doc = _load(user, work)
    team, _ = _revalidate(user, conf, doc, member)
    if not _may_manage(team, doc, member):
        _refuse("Only the manager can resume this work.")
    if doc["state"] != "paused":
        return _public(doc)
    _update(doc, state="open")
    _event(doc, "resumed", member, doc["assignee"])
    return _public(doc)


def _descendants(user, name):
    found, frontier = [], [name]
    while frontier:
        children = frappe.get_all(WORK, filters={"parent_work": ["in", frontier], "employee": user,
                                                 "state": ["in", list(ACTIVE)]}, pluck="name")
        found.extend(children)
        frontier = children
    return found


def cancel(work, member):
    """Cancel work and its open descendants. Leases are revoked and the root slot is freed."""
    user, conf = _boundary(work)
    doc = _load(user, work)
    team, _ = _revalidate(user, conf, doc, member)
    if not _may_manage(team, doc, member):
        _refuse("Only the manager can cancel this work.")
    if doc["state"] in SETTLED:
        return _public(doc)
    for name in [doc["name"]] + _descendants(user, doc["name"]):
        item = doc if name == doc["name"] else _load(user, name)
        _update(item, state="cancelled", active_key=None, lease_no=int(item.get("lease_no") or 0) + 1,
                lease_holder="", lease_expires=None, **calm())
        _event(item, "cancelled", member, item["assignee"])
    release_parent(user, doc, member)
    return _public(doc)


def complete(work, member, lease_no, result):
    """Submit leased work for review once; a repeat with the same lease and result changes nothing."""
    user, conf = _boundary(work)
    doc = _load(user, work)
    _revalidate(user, conf, doc, member, running=True)
    text = _plain(result, RESULT_LIMIT)
    key = _key("complete", doc["name"], lease_no, member, text)
    if doc.get("completion_key") == key and doc["state"] in ("review", "done", "handed_back"):
        return _public(doc)
    _leased(doc, member, lease_no)
    _ancestors_open(user, doc)
    open_children = frappe.get_all(WORK, filters={"parent_work": doc["name"], "employee": user,
                                                  "state": ["not in", list(SETTLED)]}, pluck="name")
    if open_children:
        _refuse("Delegated parts must be handed back or cancelled first.")
    _update(doc, state="review", author=member, verifier="", result=text, completion_key=key,
            lease_holder="", lease_expires=None, **calm())
    _event(doc, "completed", member, doc["manager"], text)
    return _public(doc)


def review(work, member, verdict, note=""):
    """Approve, or request changes and return the work to its owner for another review."""
    user, conf = _boundary(work)
    doc = _load(user, work)
    team, actor = _revalidate(user, conf, doc, member)
    if verdict not in ("approve", "changes"):
        _invalid("Choose approve or changes.")
    if doc["state"] != "review":
        _refuse("This work is not waiting for review.")
    if member == doc.get("author"):
        _refuse("The author cannot verify their own work.")
    if "review" not in _role_tools(conf, actor):
        _refuse("Your role cannot review work.")
    _ancestors_open(user, doc)
    text = _plain(note, BODY_LIMIT, required=verdict == "changes")
    if verdict == "approve":
        _update(doc, state="done", verifier=member)
        _event(doc, "approved", member, doc["assignee"], text)
    else:
        _update(doc, state="changes_requested", verifier=member, assignee=doc["author"])
        _event(doc, "changes_requested", member, doc["author"], text)
    return _public(doc)


def hand_back(work, member):
    """Return approved work to its manager. Handing back the root frees the Task for a new root."""
    user, conf = _boundary(work)
    doc = _load(user, work)
    _revalidate(user, conf, doc, member)
    if member != doc["assignee"]:
        _refuse("Only the assignee can hand back this work.")
    if doc["state"] == "handed_back":
        return _public(doc)
    if doc["state"] != "done":
        _refuse("This work has not been approved.")
    recipient = doc["manager"] if doc["manager"] != member else ""
    _update(doc, state="handed_back", active_key=None, **calm())
    _event(doc, "handed_back", member, recipient, doc.get("result") or "")
    release_parent(user, doc, member)
    return _public(doc)


def calm():
    """Field values for work that no longer needs a person or an automatic retry."""
    return dict(attention="", attention_kind="", attention_since=None, retries=0, retry_at=None)


def flag(doc, kind, detail=""):
    """Record why work needs a person. ``detail`` is plain system text, never model or message text."""
    detail = " ".join(str(detail or "").split())[:DETAIL_LIMIT]
    _update(doc, attention=detail, attention_kind=kind,
            attention_since=doc.get("attention_since") if doc.get("attention_kind") == kind else _now())


def reason(doc):
    """One plain sentence for a manager: why this work is not moving, or "" when it is moving."""
    state, kind, detail = doc.get("state"), doc.get("attention_kind") or "", doc.get("attention") or ""
    if state == "review":
        return REASONS["review"] + (": " + detail if detail else "")
    if state == "open" and int(doc.get("retries") or 0):
        return "%s. Trying again automatically (try %d of %d)" % (
            REASONS["provider"], int(doc["retries"]) + 1, MAX_RETRIES + 1)
    if state == "claimed" and doc.get("lease_expires") and frappe.utils.get_datetime(doc["lease_expires"]) <= _now():
        return REASONS["stopped"] + ". Retry to run it again"
    if state != "paused":
        return ""
    if kind == "provider":
        return REASONS["provider"] + (". " + detail if detail else "")
    if kind == "error":
        return REASONS["error"] + ": " + (detail or "an unexpected problem")
    if kind == "stopped":
        return REASONS["stopped"] + ". Retry to run it again"
    return "Paused" + (": " + detail if detail else "")


def wait(user, name):
    """A parent that handed out parts waits outside the claimable states until every part settles."""
    doc = _load(user, name)
    _update(doc, state="waiting", lease_holder="", lease_expires=None, **calm())
    _event(doc, "waiting", doc["assignee"])
    release_parent(user, None, doc["assignee"], doc)
    return _public(doc)


def settled(children):
    """Handed-back and cancelled parts no longer hold their parent."""
    return all(row["state"] in SETTLED for row in children)


def release_parent(user, doc, actor, parent=None):
    """Reopen a waiting parent once every part is handed back or cancelled. Returns the parent name or None."""
    if parent is None:
        name = (doc or {}).get("parent_work")
        if not name:
            return None
        parent = frappe.db.get_value(WORK, {"name": name, "employee": user}, FIELDS, as_dict=True, for_update=True)
    if not parent or parent["state"] != "waiting":
        return None
    children = frappe.get_all(WORK, filters={"parent_work": parent["name"], "employee": user}, fields=["state"])
    if not settled(children):
        return None
    _update(parent, state="open")
    _event(parent, "resumed", actor, parent["assignee"])
    return parent["name"]


def stop(user, name, member, lease_no, temporary, detail=""):
    """After a failed turn: retry a temporary provider error with backoff, else pause for a person."""
    doc = _load(user, name)
    if doc["state"] != "claimed" or doc.get("lease_holder") != member or int(doc.get("lease_no") or 0) != lease_no:
        return None
    tries = int(doc.get("retries") or 0)
    revoked = dict(lease_holder="", lease_expires=None, lease_no=lease_no + 1)
    if temporary and tries < MAX_RETRIES:
        _update(doc, state="open", retries=tries + 1,
                retry_at=_now() + datetime.timedelta(seconds=BACKOFF[tries]), **revoked)
        _event(doc, "retry", member)
        return "retry"
    _update(doc, state="paused", **revoked)
    if temporary:
        flag(doc, "provider", "Tried %d times" % (tries + 1))
    else:
        flag(doc, "error", detail)
    _event(doc, "paused", member, body=reason(doc))
    return "paused"


def hold(user, name, detail=""):
    """Mark a held review so it shows as waiting for a person."""
    doc = _load(user, name)
    if doc["state"] != "review" or doc.get("verifier"):
        return None
    already = doc.get("attention_kind") == "review"
    flag(doc, "review", detail)
    if not already:
        _event(doc, "held", "", "", reason(doc))
    return _public(doc)


def feed(workspace, user, tasks, team, project=""):
    """Read-only events of the employee's own delegated work for Tasks they can already see."""
    if (not tasks or not isinstance(user, str) or not user or user == "Guest"
            or (user == "Administrator" and (user != frappe.session.user or not admin_allowed(workspace, "Muster/" + project)))
            or not enabled()):
        return []
    members = {m["id"] for m in team if m["state"] == "enabled"}
    filters = {"employee": user, "workspace": workspace, "task": ["in", list(tasks)]}
    if project:
        filters["project"] = "Muster/" + project
    # The newest events, shown oldest first. A busy project keeps showing current handoffs.
    rows = frappe.get_all(EVENT, filters=filters,
                          fields=["event_key", "root", "task", "kind", "actor", "recipient", "body", "at"],
                          order_by="creation desc", limit_page_length=FEED_LIMIT)[::-1]
    return [dict(id="D:" + row["event_key"][:24], root=row.get("root"), task=row["task"], phase=PHASES.get(row["kind"], ""),
                 actor=row["actor"] if row["actor"] in members else "",
                 recipient=row["recipient"] if row["recipient"] in members else "",
                 body=row["body"] if row["kind"] != "tool" else "Used " + row["body"], at=row["at"])
            for row in rows if row["kind"] in PHASES]

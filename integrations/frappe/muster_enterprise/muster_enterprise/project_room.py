"""Read-only project room: the configured team, the project's native Tasks and their authentic run steps.

``room`` returns ``{site_id, rows}`` where every row has the same string fields (``FIELDS``), empty as ''.

* ``member`` rows come only from the admin site config ``muster_project_teams`` (workspace id ->
  ``{"members": [...]}``). Ids must be unique slugs, managers must name another member and the manager
  chain must not loop. A missing entry is an empty roster. Nothing is inferred from the UI or records.
* ``task`` rows come from ``projects.board``, so the live OAuth grant, workspace membership, assigned
  project and per-Task read permission all apply. Owner e-mails and comments are never serialized.
* ``event`` rows come only from ``project_runs.run``, which re-checks Agent access and returns steps of
  the signed-in employee's own queue row whose request keys re-derive. A Task whose run check is
  refused mid-read is dropped. Status changes never become events and ``recipient`` stays '' because run steps carry no directed message.
* Delegated-work ``event`` rows come only from ``project_delegation.feed``: the signed-in employee's own
  append-only assignment events for Tasks already listed above. Only these rows fill ``recipient``, and
  only with an enabled roster member. A refused or misconfigured feed adds nothing.
"""
import json
import re

import frappe

from muster_enterprise import api, project_delegation, project_runs, projects

FIELDS = ("kind", "id", "name", "role", "manager", "avatar", "state", "task", "actor", "recipient",
          "phase", "body", "at", "conversation")
SLUG = re.compile(r"[a-z0-9][a-z0-9_-]{0,63}")
MEMBER_LIMIT, NAME_LIMIT, ROLE_LIMIT = 200, 140, 80
CONFIG = "muster_project_teams"


def _invalid():
    raise frappe.ValidationError("The project team configuration is invalid. Ask an administrator to fix it.")


def _label(value, limit, required):
    if not isinstance(value, str) or len(value) > limit or "@" in value or (required and not value.strip()):
        _invalid()
    return value.strip()


def roster(workspace):
    teams = frappe.conf.get(CONFIG) or {}
    if not isinstance(teams, dict):
        _invalid()
    from muster_enterprise import team_config
    configured = team_config.members(workspace)
    team = {"members": configured} if configured is not None else teams.get(workspace)
    if team is None:
        return []
    members = team.get("members") if isinstance(team, dict) else None
    if not isinstance(members, list) or len(members) > MEMBER_LIMIT:
        _invalid()
    result, seen = [], set()
    for entry in members:
        if not isinstance(entry, dict):
            _invalid()
        ident, manager = entry.get("id"), entry.get("manager", "")
        if not isinstance(ident, str) or not SLUG.fullmatch(ident) or ident in seen:
            _invalid()
        if not isinstance(manager, str) or manager == ident or (manager and not SLUG.fullmatch(manager)):
            _invalid()
        enabled = entry.get("enabled", True)
        if not isinstance(enabled, bool):
            _invalid()
        avatar = entry.get("avatar", "")
        if not isinstance(avatar, str):
            _invalid()
        seen.add(ident)
        result.append(dict(id=ident, name=_label(entry.get("name"), NAME_LIMIT, True),
                           role=_label(entry.get("role", ""), ROLE_LIMIT, False), manager=manager,
                           avatar=avatar if avatar in api.AVATARS else "",
                           state="enabled" if enabled else "disabled"))
    parents = {m["id"]: m["manager"] for m in result}
    for ident in parents:
        chain, node = set(), ident
        while node:
            if node not in parents or node in chain:
                _invalid()
            chain.add(node)
            node = parents[node]
    return result


def _row(**values):
    return {key: "" if values.get(key) is None else str(values.get(key)) for key in FIELDS}


def _actor(team, name):
    matches = [m["id"] for m in team if m["state"] == "enabled" and m["role"].lower() == str(name or "").lower()]
    return matches[0] if len(matches) == 1 else ""


def _owner(team, owner):
    ids = {m["id"] for m in team if m["state"] == "enabled"}
    owners = [o.strip() for o in str(owner or "").split(",") if o.strip()]
    return owners[0] if len(owners) == 1 and owners[0] in ids else ""


def room(workspace, project=""):
    if (not isinstance(workspace, str) or not workspace or len(workspace) > 140
            or not isinstance(project, str) or len(project) > 140):
        api.deny()
    from muster_enterprise import implementation_room as impl
    with impl.selected(workspace):
        return _room(workspace, project)


def _room(workspace, project=""):
    implementation = False
    routed = (project,) if project else ()
    try:
        site, row, _ = projects.scope(workspace, *routed)
    except frappe.PermissionError:
        from muster_enterprise import implementation_room as impl
        if project or not impl.bound(workspace):
            raise
        api.member()
        frappe.clear_last_message()
        site, _, row, _, _ = impl.context(workspace)
        implementation = True
    team = roster(workspace)
    rows = [_row(kind="member", **m) for m in team]
    tasks = impl.tasks(workspace) if implementation else projects.board(workspace, **dict(project=project) if project else {})["rows"][1:]
    runs = api.agent_available(row)
    events = []
    for task in tasks:
        try:
            run = project_runs.run(workspace, task["id"], *routed)["rows"] if runs and not implementation else []
        except frappe.PermissionError:
            frappe.clear_last_message()
            continue
        run = run[0] if run and run[0].get("task") == task["id"] else None
        conversation = run["conversation"] if run else ""
        rows.append(_row(kind="task", id=task["id"], name=task.get("title"), state=task.get("status"),
                         task=task["id"], actor=_owner(team, task.get("owner")), conversation=conversation))
        for index, step in enumerate(json.loads(run["steps"] or "[]") if run else []):
            events.append(_row(kind="event", id="%s:%d" % (task["id"], index), task=task["id"],
                               actor=_actor(team, step.get("actor")), phase=step.get("phase"),
                               body=step.get("detail"), at=step.get("at"), conversation=conversation))
    visible = [r["task"] for r in rows if r["kind"] == "task"]
    if runs and visible:
        try:
            delegated = project_delegation.feed(workspace, getattr(frappe.session, "user", None), visible, team, *routed)
        except (frappe.PermissionError, frappe.ValidationError):
            frappe.clear_last_message()
            delegated = []
        # Parent and child keep separate audit events. Show a single handoff in the conversation.
        links = {}
        if any(isinstance(item.get("root"), str) and re.fullmatch("[a-f0-9]{64}",item["root"]) for item in delegated):
            from muster_enterprise.project_worker import _conversation
            links = {item["root"]: _conversation(item) for item in delegated
                     if isinstance(item.get("root"), str) and re.fullmatch("[a-f0-9]{64}", item["root"])}
            visible_chats = set(frappe.get_all("Muster Chat", filters=dict(
                owner=frappe.session.user, site_id=site.site_id, workspace=workspace,
                conversation=["in", list(links.values())]), pluck="conversation"))
            links = {root:chat for root,chat in links.items() if chat in visible_chats}
        previous = None
        for item in delegated:
            chat = links.get(item.pop("root", None))
            if chat:
                item["conversation"] = chat
            key = tuple(item.get(k) for k in ("task", "phase", "actor", "recipient", "body"))
            if item.get("phase") != "Delegated" or key != previous:
                events.append(_row(kind="event", **item))
            previous = key
    if runs and visible:
        # Stuck and held work, each with a plain reason, so the owner can retry, cancel or approve it.
        from muster_enterprise import oversight
        titles = {r["task"]: r["name"] for r in rows if r["kind"] == "task"}
        try:
            rows += [_row(**item) for item in oversight.room_rows(
                workspace, getattr(frappe.session, "user", None), visible, team, titles, *routed)]
        except (frappe.PermissionError, frappe.ValidationError):
            frappe.clear_last_message()
    if runs and visible and project_delegation.enabled() and frappe.session.user != "Guest":
        from muster_enterprise.project_requests import available
        if available(workspace, team, visible, *routed):
            rows.append(_row(kind="capability", id="assignment", state="enabled"))
    return dict(site_id=site.site_id, rows=rows + events)

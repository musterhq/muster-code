"""Opt-in workspace team, configured only by a System Manager on Muster Workspace › Team.

``members(workspace)`` returns ``None`` when the team is not configured, otherwise a list of
``{id, name, role, manager, avatar, enabled}`` dicts in the ``muster_project_teams`` member shape read by
``project_room.roster``. Instructions, skills and limits are admin-only and are never returned.
"""
import re

import frappe

SLUG = re.compile(r"[a-z0-9][a-z0-9_-]{0,63}")
MEMBER_LIMIT, NAME_LIMIT, ROLE_LIMIT, CONCURRENCY_LIMIT, INSTRUCTIONS_LIMIT = 200, 140, 80, 10, 4000
ROLE_JOB_LIMIT, JOBS_LIMIT, CHILDREN_LIMIT, DEPTH_LIMIT = 1000, 1000, 50, 8
LIMIT_FIELDS = (("team_max_roster", MEMBER_LIMIT), ("team_max_concurrent", JOBS_LIMIT),
                ("team_max_children", CHILDREN_LIMIT), ("team_max_depth", DEPTH_LIMIT))
JOB_COUNT = re.compile(r"[0-9]{1,4}")
AVATARS = frozenset(("axolotl", "bear", "cat", "dog", "frog", "monster", "mushroom", "panda",
                     "penguin", "robot", "sun", "whale"))


def _text(value):
    return value.strip() if isinstance(value, str) else ""


def enabled_roles(text):
    """None (every role) or {lower role title: active job limit, 0 = inherit} from admin lines ``Role`` / ``Role: N``."""
    if not _text(text):
        return None
    roles = {}
    for line in text.splitlines():
        if not line.strip():
            continue
        name, sep, count = (part.strip() for part in line.partition(":"))
        if not name or len(name) > ROLE_LIMIT or "@" in line:
            frappe.throw(frappe._("Enabled role {0} is invalid.").format(name or "''"))
        if sep and (not JOB_COUNT.fullmatch(count) or int(count) > ROLE_JOB_LIMIT):
            frappe.throw(frappe._("Role {0} needs a job limit from 0 to {1}.").format(name, ROLE_JOB_LIMIT))
        if name.lower() in roles:
            frappe.throw(frappe._("Role {0} is listed more than once.").format(name))
        roles[name.lower()] = int(count) if sep else 0
    return roles


def limits(doc):
    """{field: value} for workspace limits; 0 or empty inherits the site policy."""
    found = {}
    for field, ceiling in LIMIT_FIELDS:
        value = doc.get(field)
        value = 0 if value in (None, "") else value
        if isinstance(value, bool) or not isinstance(value, int) or not 0 <= value <= ceiling:
            frappe.throw(frappe._("{0} must be a whole number from 0 to {1}.").format(field, ceiling))
        found[field] = value
    return found


def validate(doc):
    rows = list(doc.get("team_agents") or [])
    enabled_roles(doc.get("team_enabled_roles"))
    bounds = limits(doc)
    if not doc.get("team_configured"):
        if doc.get("team_assignments"):
            frappe.throw(frappe._("Turn on the team before allowing team assignments."))
        if not rows:
            return
    if len(rows) > MEMBER_LIMIT:
        frappe.throw(frappe._("A team can have at most {0} members.").format(MEMBER_LIMIT))
    parents, active = {}, {}
    for row in rows:
        ident = _text(row.get("member_id"))
        if not SLUG.fullmatch(ident):
            frappe.throw(frappe._("Member ID {0} must use lowercase letters, numbers, - or _.").format(ident or "''"))
        if ident in parents:
            frappe.throw(frappe._("Member ID {0} is used more than once.").format(ident))
        name, role = _text(row.get("display_name")), _text(row.get("role_title"))
        if not name or len(name) > NAME_LIMIT or "@" in name:
            frappe.throw(frappe._("Member {0} needs a display name without an e-mail address.").format(ident))
        if len(role) > ROLE_LIMIT or "@" in role:
            frappe.throw(frappe._("Member {0} has an invalid role title.").format(ident))
        if row.get("avatar") and row.get("avatar") not in AVATARS:
            frappe.throw(frappe._("Member {0} has an unsupported avatar.").format(ident))
        limit = row.get("concurrency_limit") or 0
        if not isinstance(limit, int) or not 0 <= limit <= CONCURRENCY_LIMIT:
            frappe.throw(frappe._("Member {0} can run at most {1} tasks at once.").format(ident, CONCURRENCY_LIMIT))
        if len(row.get("instructions") or "") > INSTRUCTIONS_LIMIT:
            frappe.throw(frappe._("Instructions for {0} are too long.").format(ident))
        parents[ident], active[ident] = _text(row.get("manager_id")), bool(row.get("active"))
    for ident, manager in parents.items():
        if manager == ident:
            frappe.throw(frappe._("Member {0} cannot manage itself.").format(ident))
        if manager and manager not in parents:
            frappe.throw(frappe._("Manager {0} of {1} is not a team member.").format(manager, ident))
        if manager and active[ident] and not active[manager]:
            frappe.throw(frappe._("Active member {0} needs an active manager.").format(ident))
        chain, node = set(), ident
        while node:
            if node in chain:
                frappe.throw(frappe._("The reporting line of {0} loops.").format(ident))
            chain.add(node)
            node = parents[node]
    if bounds["team_max_roster"] and sum(active.values()) > bounds["team_max_roster"]:
        frappe.throw(frappe._("The team has more active members than its roster limit."))
    if doc.get("team_assignments"):
        roots = [ident for ident, manager in parents.items() if active[ident] and not manager]
        if len(roots) != 1:
            frappe.throw(frappe._("Team assignments need exactly one active member without a manager."))


def members(workspace):
    doc = frappe.get_doc("Muster Workspace", workspace)
    if not doc.get("team_configured"):
        return None
    return [dict(id=_text(row.get("member_id")), name=_text(row.get("display_name")),
                 role=_text(row.get("role_title")), manager=_text(row.get("manager_id")),
                 avatar=row.get("avatar") if row.get("avatar") in AVATARS else "",
                 enabled=bool(row.get("active"))) for row in doc.get("team_agents") or []]


def policy(workspace, lock=False):
    """Admin limits for delegated work, or None when the team is not configured.

    ``lock`` reads the workspace row ``FOR UPDATE`` so concurrent starts in one workspace serialize."""
    head = None
    if lock:
        head = frappe.db.get_value("Muster Workspace", workspace,
                                   ["team_configured", "team_assignments", "team_enabled_roles"] + [f for f, _ in LIMIT_FIELDS],
                                   as_dict=True, for_update=True)
        if not head or not head.get("team_configured"):
            return None
    doc = frappe.get_doc("Muster Workspace", workspace)
    head = head or doc
    if not head.get("team_configured"):
        return None
    if not head.get("team_assignments"):
        raise frappe.PermissionError("Team assignments are disabled for this workspace.")
    bounds = limits(head)
    return dict(roles=enabled_roles(head.get("team_enabled_roles")), roster=bounds["team_max_roster"],
                concurrent=bounds["team_max_concurrent"], children=bounds["team_max_children"],
                depth=bounds["team_max_depth"],
                members={_text(row.get("member_id")): row.get("concurrency_limit")
                         for row in doc.get("team_agents") or []
                         if row.get("active") and isinstance(row.get("concurrency_limit"), int)
                         and not isinstance(row.get("concurrency_limit"), bool) and row.get("concurrency_limit") > 0})

"""Content-only skills and distinct workspace grants bound to the current bearer and membership."""
import re

import frappe

from muster_enterprise import api

MAX_SKILLS = 100
UNSAFE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u202a-\u202e\u2066-\u2069]")


def _text(value, limit):
    return (isinstance(value, str) and bool(value.strip()) and len(value) <= limit
            and not UNSAFE.search(value))


def _link(value):
    return _text(value, 140) and value == value.strip()


def _checked(value):
    return value is True or (type(value) is int and value == 1)


def valid_content(doc):
    return (_text(doc.get("skill_title"), 140) and _text(doc.get("instructions"), 3000)
            and (doc.get("description") in (None, "") or _text(doc.get("description"), 500)))


def valid_assignment(doc):
    audience, group, user = doc.get("audience"), doc.get("user_group"), doc.get("user")
    skill = doc.get("skill")
    if not _link(doc.get("workspace")) or (skill not in (None, "") and not _link(skill)):
        return False
    if not (skill or any(_checked(doc.get(flag)) for flag in
                         ("allow_personal_skills", "allow_personal_plugins", "allow_computer_use", "allow_public_web"))):
        return False
    no_group, no_user = group in (None, ""), user in (None, "")
    return ((audience == "Workspace" and no_group and no_user)
            or (audience == "User Group" and _link(group) and no_user)
            or (audience == "User" and no_group and _link(user) and user != "Guest"))


def catalog(workspace):
    return authorized(workspace)[3]


def authorized(workspace):
    if not _link(workspace):
        api.deny()
    site, user, row = api.access(workspace, "Agent")
    # Only the internal assignment tables are privileged. The assignment cannot grant
    # workspace access, and a second group can only narrow the existing workspace grant.
    groups = set(frappe.get_all("User Group Member", filters={
        "user": user, "parenttype": "User Group", "parentfield": "user_group_members",
    }, pluck="parent", limit_page_length=0))
    if row.user_group not in groups:
        api.deny()
    grants = frappe.get_all("Muster Skill Assignment",
        filters={"workspace": row.name, "enabled": 1},
        or_filters={"audience": "Workspace", "user": user, "user_group": ["in", sorted(groups)]},
        fields=["workspace", "enabled", "audience", "user_group", "user", "skill",
                "allow_personal_skills", "allow_personal_plugins", "allow_computer_use", "allow_public_web"], limit_page_length=0)
    applicable = [g for g in grants if g.get("workspace") == row.name and _checked(g.get("enabled"))
                  and valid_assignment(g) and (g.get("audience") == "Workspace"
                  or g.get("user") == user or g.get("user_group") in groups)]
    ids = {g.get("skill") for g in applicable if g.get("skill")}
    visible = {}
    if ids:
        skills = frappe.get_all("Muster Skill", filters={"enabled": 1, "name": ["in", sorted(ids)]},
            fields=["name", "enabled", "skill_title", "description", "instructions"],
            limit_page_length=MAX_SKILLS + 1)
        if len(skills) > MAX_SKILLS:
            frappe.throw("Ask your administrator to assign at most 100 active skills per workspace member.")
        for skill in skills:
            key = skill.get("name")
            if key in ids and _checked(skill.get("enabled")) and valid_content(skill):
                visible[key] = dict(id=key, name=skill.get("skill_title"), description=skill.get("description") or "",
                                    instructions=skill.get("instructions"))
    # A disabled, deleted or invalid skill must not leave personal permissions behind.
    active = [grant for grant in applicable if not grant.get("skill") or grant.get("skill") in visible]
    def granted(flag):
        return any(_checked(g.get(flag)) for g in active)

    result = dict(
        site_id=site.site_id,
        rows=sorted(visible.values(), key=lambda item: (item["name"].casefold(), item["id"])),
        personal_skills=granted("allow_personal_skills"),
        personal_plugins=granted("allow_personal_plugins"),
        public_web=bool(site.allow_browser and row.allow_browser and granted("allow_public_web")),
        computer_use=bool(row.chat_access == "full" and row.agent_profile and granted("allow_computer_use")),
    )
    return site, user, row, result

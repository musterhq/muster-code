"""Content-only workspace skills. The current site, bearer and group memberships determine access."""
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
    if not (skill or _checked(doc.get("allow_personal_skills")) or _checked(doc.get("allow_personal_plugins"))):
        return False
    no_group, no_user = group in (None, ""), user in (None, "")
    return ((audience == "Workspace" and no_group and no_user)
            or (audience == "User Group" and _link(group) and no_user)
            or (audience == "User" and no_group and _link(user) and user != "Guest"))


def catalog(workspace):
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
                "allow_personal_skills", "allow_personal_plugins"], limit_page_length=0)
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
    return dict(site_id=site.site_id, rows=sorted(visible.values(), key=lambda item: (item["name"].casefold(), item["id"])),
                personal_skills=any(_checked(g.get("allow_personal_skills")) for g in active),
                personal_plugins=any(_checked(g.get("allow_personal_plugins")) for g in active))

"""Resolve only an employee's exact assignment after normal workspace filtering."""
import frappe

from muster_enterprise import assigned_models


def apply_model(user, row):
    if not row.allow_agent or not row.daily_budget or row.daily_budget <= 0 or not user or user == "Guest":
        return row
    # This internal mapping is read without Desk permissions. A composite unique
    # constraint on (workspace, user) ensures there is exactly one possible match.
    grant = frappe.db.get_value("Muster Model Assignment",
        {"workspace": row.name, "user": user, "enabled": 1},
        ["workspace", "user", "model", "enabled"], as_dict=True)
    if (not isinstance(grant, dict) or grant.get("workspace") != row.name
            or grant.get("user") != user or grant.get("enabled") != 1):
        if user==frappe.session.user and hasattr(frappe,"defaults"):
            from muster_enterprise import workspace_catalog
            preferred=frappe.defaults.get_user_default(workspace_catalog.preference_key(row.name),user=user)
            if isinstance(preferred,str) and preferred and "/" in preferred and assigned_models.resolve(preferred,row.name) and preferred in workspace_catalog.choices(row.name):
                row.agent_profile=preferred
        return row
    row.agent_profile = grant.get("model")
    # Flow checks the current employee's permissions, not the assigning manager's.
    # An unavailable assignment must not fall through to another provider or a skill.
    if (frappe.session.user != user or not isinstance(row.agent_profile, str) or not row.agent_profile.strip()
            or not assigned_models.resolve(row.agent_profile,row.name)):
        row.allow_agent = False
    return row

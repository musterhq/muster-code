"""Same-site refresh relay. Only an opaque per-user cursor is cached, never message data."""
import hashlib
import uuid

import frappe

from muster_enterprise import compat


def _key(user):
    return "muster:device:" + hashlib.sha256(user.encode()).hexdigest()


def enabled():
    return frappe.db.get_single_value("Muster Settings", "disable_device_sync", cache=True) not in (1, "1")


def marker(user):
    if not user or user == "Guest" or not enabled():
        return ""
    value = compat.shared_value(_key(user))
    return value if isinstance(value, str) else ""


def _team(workspace):
    group = frappe.db.get_value("Muster Workspace", dict(name=workspace, enabled=1, team_messages=1), "user_group")
    if not group or frappe.db.get_single_value("Muster Settings", "block_team", cache=True) in (1, "1"):
        return set()
    users = frappe.get_all("User Group Member", filters=dict(parent=group, parenttype="User Group",
                           parentfield="user_group_members"), pluck="user")
    restrictions = frappe.get_all("Muster Restriction", filters={"workspace":workspace},
                                  fields=["employee","disabled","deny_team"])
    return set(users) - {r["employee"] for r in restrictions if r.get("disabled") or r.get("deny_team")}


def change(doc, method=None):
    if not enabled():
        return
    team = doc.doctype == "Muster Message" and doc.visibility == "Team"
    owner = doc.owner
    workspace = doc.workspace if team else None
    if not team and (not owner or owner == "Guest"):
        return

    def publish():
        try:
            recipients = _team(workspace) if team else {owner}
            for user in recipients:
                if user and user != "Guest":
                    frappe.cache.set_value(_key(user), uuid.uuid4().hex, expires_in_sec=86400)
        except Exception:
            # Clients also refresh periodically. A failed hint must never fail a committed send.
            frappe.log_error(title="Muster device refresh unavailable")

    frappe.db.after_commit.add(publish)

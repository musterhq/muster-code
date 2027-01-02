"""Opt-in, read-only summaries of a newly assigned task, delivered to the assignee's private inbox.

The job carries identifiers only. Task descriptions, assigner text and messages are never sent to
the model; it receives a constant request plus the permission-filtered record excerpt as untrusted
data. Nothing is emailed, posted or written to ERP records. Each grant is checked before and after
the model call, and one summary at most is stored for each assignment and workspace.
"""
import frappe

from muster_enterprise import agent, api, budget, policy, records

DOCTYPE = "Muster Task Wake"
CONVERSATION = "task-wake"
PROMPT = ("Summarise the attached assigned record for me in under 120 words: what it is, its status and "
          "any due date. Read only. Do not suggest that anything was sent, approved or changed.")
MIN_UNITS = 32
TODO_FIELDS = ["name", "allocated_to", "status", "reference_type", "reference_name", "creation"]


def _site_allows(site):
    return bool(site.enabled and site.allow_agents and getattr(site, "allow_task_wake", 0))


def queue(doc):
    """Called from the ToDo after_insert hook. Never enqueue a prompt or record payload."""
    user = doc.allocated_to
    if (not user or user in ("Guest", "Administrator") or doc.status not in (None, "", "Open")
            or doc.reference_type not in records.KINDS or not doc.reference_name):
        return
    if not _site_allows(frappe.get_single("Muster Settings")):
        return
    frappe.enqueue("muster_enterprise.task_wake.run", todo=doc.name, user=user,
                   job_id="muster-task-wake-" + doc.name, deduplicate=True, enqueue_after_commit=True)


def _todo(todo, user):
    if not frappe.has_permission("ToDo", "read", doc=todo, user=user):
        return None
    current = frappe.db.get_value("ToDo", todo, TODO_FIELDS, as_dict=True)
    if (not current or current.get("allocated_to") != user or current.get("status") != "Open"
            or current.get("reference_type") not in records.KINDS or not current.get("reference_name")):
        return None
    return current


def eligible(site, user, workspace, units=MIN_UNITS):
    """The assignee's current effective row, or None. Run as the assignee."""
    if user in ("Guest", "Administrator") or frappe.session.user != user:
        return None
    if not frappe.db.get_value("User", user, "enabled") or not _site_allows(site):
        return None
    if not frappe.get_doc("OAuth Client", site.oauth_client).user_has_allowed_role():
        return None
    row = next((r for r in api.workspaces(user) if r.name == workspace), None)
    if not (row and row.allow_task_wake and row.allow_inbox and row.allow_agent and row.erp_project
            and row.agent_profile and agent.profile(row)):
        return None
    if not frappe.db.get_value(DOCTYPE, {"employee": user, "workspace": workspace, "enabled": 1}, "name"):
        return None
    # Advisory only. budget.reserve decides under the budget lock before the model call.
    if units and (row.daily_budget or 0) - agent.consumed_units(user, workspace, budget.BACKGROUND) < units:
        return None
    return row


def _readable(row, kind, name):
    if kind not in set(records.allowed(row)).intersection(records.KINDS):
        return False
    try:
        return bool(records.get(row, kind, name))
    except (frappe.PermissionError, frappe.DoesNotExistError):
        frappe.clear_last_message()
        return False


def _key(site, user, workspace, todo):
    return policy.request_key(site.site_id, user, workspace, "TaskWake",
                              [todo["name"], todo["reference_type"], todo["reference_name"], str(todo["creation"])])


def run(todo, user):
    actor = frappe.session.user
    try:
        frappe.set_user(user)
        before = _todo(todo, user)
        if not before:
            return
        kind, name = before["reference_type"], before["reference_name"]
        site = frappe.get_single("Muster Settings")
        names = [r.name for r in api.workspaces(user)] if _site_allows(site) else []
        for workspace in names:
            row = eligible(site, user, workspace)
            if not row or not _readable(row, kind, name):
                continue
            key = _key(site, user, workspace, before)
            if frappe.db.exists("Muster Message", {"request_key": key}):
                continue
            try:
                body, units, _ = agent.answer(user, row, PROMPT, attachments=api._record_excerpt(row, kind, name),
                                              lane=budget.BACKGROUND)
            except budget.Exhausted:
                continue
            except Exception:
                frappe.clear_last_message()
                continue
            # End the snapshot taken before the model call, then repeat every access check. The spend was
            # reserved and settled under the budget lock, so it is not checked a second time here.
            frappe.db.rollback()
            site = frappe.get_single("Muster Settings")
            if _todo(todo, user) != before:
                return
            fresh = eligible(site, user, workspace, 0)
            if (not fresh or not _readable(fresh, kind, name)
                    or frappe.db.exists("Muster Message", {"request_key": key})):
                continue
            api._insert(workspace, "Agent", body, key, fresh.agent_name or "Agent", units,
                        {"record_type": kind, "record_id": name}, conversation=CONVERSATION)
            frappe.db.commit()
    finally:
        frappe.set_user(actor)

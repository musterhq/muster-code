"""Site scheduler for employee-only ERP updates. No bearer tokens or provider keys."""
from datetime import timedelta
import json
import frappe
from muster_enterprise import api, policy

DOCTYPE = "Muster Routine"
MIN_HOURS, MAX_HOURS = 1, 168


def eligible(job):
    hours = getattr(job, "interval_hours", None)
    if not isinstance(hours, int) or isinstance(hours, bool) or not MIN_HOURS <= hours <= MAX_HOURS:
        return None
    if job.employee in ("Guest","Administrator") or frappe.session.user != job.employee:
        return None
    if not frappe.db.get_value("User",job.employee,"enabled"):
        return None
    site = frappe.get_single("Muster Settings")
    if not (site.enabled and site.allow_routines and site.allow_agents):
        return None
    if not frappe.get_doc("OAuth Client", site.oauth_client).user_has_allowed_role():
        return None
    row = next((r for r in api.workspaces(job.employee) if r.name == job.workspace), None)
    if (row and row.allow_routines and row.order_skill and api.agent_available(row)
            and api.can_read_orders(row)):
        return row
    return None


def dispatch():
    """Only the site scheduler calls this. Never enqueue a prompt or ERP payload."""
    site = frappe.get_single("Muster Settings")
    if not site.enabled or not site.allow_routines:
        return
    due = frappe.get_all(DOCTYPE, filters={"enabled":1,"next_check":["<=",frappe.utils.now_datetime()]},
                         pluck="name", order_by="next_check asc", limit_page_length=100)
    for name in due:
        frappe.enqueue("muster_enterprise.routines.run", name=name, job_id="muster-order-"+name,
                       deduplicate=True, enqueue_after_commit=True)


def run(name):
    now = frappe.utils.now_datetime()
    actor = frappe.session.user
    job = frappe.get_doc(DOCTYPE, name)
    if not job.enabled or job.next_check > now:
        return
    original = (job.employee, job.workspace, job.next_check)
    try:
        frappe.set_user(job.employee)
        row = eligible(job)
        # End the read snapshot, lock the schedule and repeat both policy and ERP
        # checks. A second worker must observe the completed interval.
        frappe.db.rollback()
        current = frappe.get_doc(DOCTYPE, name, for_update=True)
        if not current.enabled or original != (current.employee, current.workspace, current.next_check):
            return
        fresh = eligible(current)
        if not fresh or not row:
            frappe.db.set_value(DOCTYPE,name,dict(enabled=0,last_check=now,last_status="Access removed"))
            return
        records = api._visible_orders(fresh)
        key = policy.request_key(api.settings().site_id, job.employee, job.workspace, "Routine", [name,str(job.next_check)])
        if not frappe.db.exists("Muster Message", {"request_key": key}):
            body = "Purchase order check\n" + ("\n".join(
                f"{o['name']} · {o['status']} · {o['transaction_date']}" for o in records)
                or "There are no visible orders for this project.")
            api._insert(job.workspace,"Agent",body,key,fresh.agent_name or "Mira",0,
                        {"orders_used":json.dumps([o["name"] for o in records])}, conversation="routine")
        frappe.db.set_value(DOCTYPE,name,dict(last_check=now,last_status="Delivered",
            next_check=now+timedelta(hours=current.interval_hours)))
    finally:
        frappe.set_user(actor)

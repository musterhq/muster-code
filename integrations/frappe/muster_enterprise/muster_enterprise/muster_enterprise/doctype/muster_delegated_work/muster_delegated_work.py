import frappe
from frappe.model.document import Document

STATES = ("open", "claimed", "paused", "review", "changes_requested", "done", "cancelled", "handed_back")


class MusterDelegatedWork(Document):
    def validate(self):
        if self.employee in ("Administrator", "Guest") or not frappe.db.get_value("User", self.employee, "enabled"):
            frappe.throw("Select an active employee.")
        if not self.work_key or len(self.work_key) > 64:
            frappe.throw("Invalid work key.")
        if self.state not in STATES:
            frappe.throw("Invalid state.")
        if self.active_key and self.state in ("cancelled", "handed_back"):
            frappe.throw("Closed work cannot hold the active slot.")
        if int(self.depth or 0) < 0 or int(self.lease_no or 0) < 0:
            frappe.throw("Invalid delegation counters.")

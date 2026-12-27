import frappe
from frappe.model.document import Document


class MusterRoutine(Document):
    def validate(self):
        if self.employee in ("Administrator", "Guest") or not frappe.db.get_value("User", self.employee, "enabled"):
            frappe.throw("Select an active employee.")
        from muster_enterprise.routines import MAX_HOURS, MIN_HOURS
        if not MIN_HOURS <= (self.interval_hours or 0) <= MAX_HOURS:
            frappe.throw("Choose a repeat interval of 1 to 168 hours.")
        if self.enabled:
            from muster_enterprise.routines import eligible
            actor = frappe.session.user
            try:
                frappe.set_user(self.employee)
                if not eligible(self):
                    frappe.throw("Check the employee’s workspace, agent, scheduled updates and order access.")
            finally:
                frappe.set_user(actor)

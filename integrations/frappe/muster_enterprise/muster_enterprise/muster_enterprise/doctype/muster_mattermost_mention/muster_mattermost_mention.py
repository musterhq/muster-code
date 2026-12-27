import frappe
from frappe.model.document import Document


class MusterMattermostMention(Document):
    def validate(self):
        if self.employee in ("Administrator", "Guest") or not frappe.db.get_value("User", self.employee, "enabled"):
            frappe.throw("Select an active employee.")

import frappe
from frappe.model.document import Document


class MusterInboxTask(Document):
    def validate(self):
        if self.employee in ("Administrator", "Guest") or not frappe.db.get_value("User", self.employee, "enabled"):
            frappe.throw("Select an active employee.")
        if not self.source_key or len(self.source_key) > 64:
            frappe.throw("Invalid source key.")
        if len(self.title or "") > 115:
            frappe.throw("Title is too long.")

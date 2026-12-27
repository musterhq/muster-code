import frappe
from frappe.model.document import Document


class MusterDelegatedEvent(Document):
    def validate(self):
        if not self.is_new():
            frappe.throw("Delegation events cannot be changed.", frappe.PermissionError)
        if not self.event_key or len(self.event_key) > 64 or int(self.seq or 0) < 1:
            frappe.throw("Invalid delegation event.")

    def on_trash(self):
        frappe.throw("Delegation events cannot be deleted.", frappe.PermissionError)

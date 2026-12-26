import frappe
from frappe.model.document import Document


class MusterDraftRevision(Document):
    def validate(self):
        if not self.is_new():
            frappe.throw("Save changes as a new draft revision.", frappe.PermissionError)

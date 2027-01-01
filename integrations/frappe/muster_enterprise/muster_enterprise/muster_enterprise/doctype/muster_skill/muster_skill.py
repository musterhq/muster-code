import frappe
from frappe.model.document import Document

from muster_enterprise import policy, skills


class MusterSkill(Document):
    def validate(self):
        frappe.only_for("System Manager")
        if not skills.valid_content(self):
            frappe.throw("Enter a title of up to 140 characters, an optional description of up to 500 "
                         "and instructions of up to 3,000. Remove hidden control characters.")

    def on_update(self):
        policy.invalidate(self)

    def on_trash(self):
        frappe.only_for("System Manager")
        policy.invalidate(self)

import frappe
from frappe.model.document import Document

from muster_enterprise import policy, skills


class MusterSkillAssignment(Document):
    def validate(self):
        frappe.only_for("System Manager")
        if not skills.valid_assignment(self):
            frappe.throw("Choose a workspace and one audience. Select a skill or allow a personal option. "
                         "Only fill in the user or group for the selected audience.")

    def on_update(self):
        policy.invalidate(self)

    def on_trash(self):
        frappe.only_for("System Manager")
        policy.invalidate(self)

import frappe
from frappe.model.document import Document

from muster_enterprise import assigned_models, compat, policy


def on_doctype_update():
    # A concurrent save must never leave two different active models for the same person.
    compat.add_unique("Muster Model Assignment", ["workspace", "user"], "unique_muster_workspace_model_user")


class MusterModelAssignment(Document):
    def validate(self):
        frappe.only_for("System Manager")
        if not self.workspace or not self.user or self.user == "Guest":
            frappe.throw("Choose a workspace and a user.")
        if not isinstance(self.model, str) or not self.model.strip() or len(self.model) > 140:
            frappe.throw("Choose a model.")
        # Always allow disabling a stale assignment, including after provider removal.
        if self.enabled and (self.model not in assigned_models.available(self.workspace) or not assigned_models.resolve(self.model,self.workspace)):
            frappe.throw("Choose an available model or disable this assignment.")

    def on_update(self):
        policy.invalidate(self)

    def on_trash(self):
        frappe.only_for("System Manager")
        policy.invalidate(self)

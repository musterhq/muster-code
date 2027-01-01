import frappe
from frappe.model.document import Document


class MusterProject(Document):
    def validate(self):
        if self.is_new():
            tasks = self.starters()
            if len(tasks) > 100 or any(len(title) > 140 for title in tasks):
                frappe.throw("Use up to 100 tasks with at most 140 characters per title.")
            if len({title.casefold() for title in tasks}) != len(tasks):
                frappe.throw("Each starting task needs a distinct title.")

    def starters(self):
        return [line.strip() for line in (self.initial_tasks or "").splitlines() if line.strip()]

    def after_insert(self):
        for title in self.starters():
            frappe.get_doc(dict(doctype="Muster Task", project=self.name, subject=title, status="Open")).insert(ignore_permissions=bool(self.flags.ignore_permissions))

import frappe
from frappe.model.document import Document


class MusterSettings(Document):
    def validate(self):
        from muster_enterprise import agent_tools, branding, memory_config as config
        branding.validate(self)
        agent_tools.validate(self)
        selected = self.memory_profile or config.DEFAULT
        if config.publish_enabled(self) and selected not in config.profiles():
            frappe.throw("Choose an approved Hindsight destination or select Review only.")
        current = frappe.db.get_single_value("Muster Settings", "memory_profile") or config.DEFAULT
        if current != selected and frappe.db.exists("Muster Publication", {}):
            frappe.throw("This site already has memory history. Migrate it before changing the destination.")
        if (self.daily_limit or 0) < 0:
            frappe.throw("Use a daily budget of zero or more.")

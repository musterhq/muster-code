import frappe
from frappe.model.document import Document


class MusterWorkspace(Document):
    def validate(self):
        if self.allow_records:
            from muster_enterprise.records import KINDS
            from muster_enterprise.site_records import eligible
            for kind in (self.record_kinds or "").splitlines():
                if kind.strip() and kind.strip() not in {*KINDS, "Daily brief"} and not eligible(kind.strip()):
                    frappe.throw("Select a supported record type. See the workspace setup guide.")
            from muster_enterprise.records import KINDS as PROJECT_KINDS
            from muster_enterprise.site_records import self_eligible, self_kinds
            for kind, key in self_kinds(self).items():
                if kind in PROJECT_KINDS or kind == "Daily brief" or not self_eligible(kind, key):
                    frappe.throw(frappe._("{0} needs exactly one Employee link, or name it as "
                                          "'DocType: employee field'.").format(kind))
        if self.allow_learning and not self.reviewer_group:
            frappe.throw("Choose a reviewer group for shared knowledge.")
        if (self.allow_orders or self.allow_projects) and (not self.erp_project or "erpnext" not in frappe.get_installed_apps()
                                  or not frappe.db.exists("Project", self.erp_project)):
            frappe.throw("Choose an existing ERPNext project for Projects or purchase orders.")
        if self.erp_company and ("erpnext" not in frappe.get_installed_apps()
                                 or not frappe.db.exists("Company", self.erp_company)):
            frappe.throw("Choose an existing ERPNext company.")
        if self.agent_profile and self.agent_profile not in (frappe.conf.get("muster_models") or {}):
            frappe.throw("Select a model provisioned on this site.")
        if self.allow_agent and not self.agent_profile and not (
                (self.order_skill and self.allow_orders) or (self.recall_lessons and self.allow_learning)):
            frappe.throw("Select a model or enable a workspace skill before allowing agent access.")

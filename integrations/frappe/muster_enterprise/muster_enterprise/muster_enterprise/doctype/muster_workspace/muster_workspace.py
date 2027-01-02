import frappe
from frappe.model.document import Document


class MusterWorkspace(Document):
    def validate(self):
        if self.get("model_catalog") and (self.is_new() or self.has_value_changed("model_catalog")):
            frappe.throw("Use the workspace catalog action to approve models.")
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
        if self.get("muster_project") and self.allow_projects:
            if self.erp_project or self.flow_project:
                frappe.throw("Choose one board source. Clear the external project before linking a Muster project.")
            if not frappe.db.exists("Muster Project", self.muster_project):
                frappe.throw("Choose an existing Muster project.")
            linked = frappe.db.get_value("Muster Project", self.muster_project, ["workspace", "audience"], as_dict=True)
            if linked and (linked.get("audience") == "private" or linked.get("workspace") not in (None, "", self.name)):
                frappe.throw("Choose a workspace project visible to everyone in this workspace.")
        if (self.allow_orders or (self.allow_projects and self.erp_project)) and (not self.erp_project or "erpnext" not in frappe.get_installed_apps()
                                  or not frappe.db.exists("Project", self.erp_project)):
            frappe.throw("Choose an existing ERPNext project for Projects or purchase orders.")
        if self.erp_company and ("erpnext" not in frappe.get_installed_apps()
                                 or not frappe.db.exists("Company", self.erp_company)):
            frappe.throw("Choose an existing ERPNext company.")
        from muster_enterprise.assigned_models import resolve
        if self.agent_profile and resolve(self.agent_profile,self.name) is None:
            frappe.throw("Select a model provisioned on this site.")
        if self.allow_agent and not self.agent_profile and not (
                (self.order_skill and self.allow_orders) or (self.recall_lessons and self.allow_learning)):
            frappe.throw("Select a model or enable a workspace skill before allowing agent access.")
        if self.get("flow_enabled"):
            from muster_enterprise import compat
            if not compat.flow_installed():
                frappe.throw("Frappe Flow isn’t installed on this site. Turn off “Use Frappe Flow in this workspace”. " + compat.FLOW_NOTE)
            if not self.allow_agent or not self.allow_records or not self.get("flow_agent"):
                frappe.throw("Select a Flow agent and enable records and agent access.")
            if self.get("flow_allow_changes") and not self.allow_inbox:
                frappe.throw("Enable Inbox before allowing Flow changes.")
            if self.get("flow_native"):
                if not 0 < (self.get("flow_native_budget") or 0) <= (self.daily_budget or 0):
                    frappe.throw("Set a positive Flow turn allowance within the daily workspace budget.")
                for target in (self.get("flow_secret_fields") or "").splitlines():
                    if not target.strip():
                        continue
                    kind, _, field = target.strip().rpartition(".")
                    meta = frappe.get_meta(kind) if kind and frappe.db.exists("DocType", kind) else None
                    if not meta or meta.istable or not meta.get_field(field) or meta.get_field(field).fieldtype != "Password":
                        frappe.throw("Choose a Password field on a parent record, using DocType.fieldname.")
            if self.get("flow_project") and not (frappe.db.exists("DocType", "HI Project")
                    and frappe.db.exists("HI Project", self.flow_project)):
                frappe.throw("Choose an existing implementation project.")
            agent = frappe.get_doc("Flow Agent", self.flow_agent)
            if not agent.enabled:
                frappe.throw("Choose an enabled Flow agent.")
            for slug in ([] if self.get("flow_follow_agent") else (self.get("flow_allowed_tools") or "").splitlines()):
                if slug.strip() and not agent.has_tool(slug.strip()):
                    frappe.throw("Each allowed tool must be part of the selected Flow agent.")
        from muster_enterprise import team_config
        team_config.validate(self)

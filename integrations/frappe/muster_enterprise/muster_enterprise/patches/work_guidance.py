"""One-time move of the former built-in prompt into editable site configuration."""
import json

import frappe

LEGACY_MATCH = "construction"
LEGACY_TEXT = ("Help the site team with quantities, materials, delivery, handover and project progress."
               " Distinguish ordered from received quantities and planned work from completed work."
               " Name the source order when available. Ask for missing drawings, units or revisions"
               " before calculating. Never certify a delivery, design or safety inspection.")


def execute():
    site = frappe.get_single("Muster Settings")
    if (getattr(site, "work_guidance", "") or "").strip():
        return
    labels = [site.default_industry or ""]
    labels += frappe.get_all("Muster Workspace", filters={"industry": ["is", "set"]}, pluck="industry")
    if "erpnext" in frappe.get_installed_apps():
        labels += frappe.get_all("Company", filters={"domain": ["is", "set"]}, pluck="domain")
    matched = sorted({label.strip() for label in labels if LEGACY_MATCH in (label or "").casefold()})
    if matched:
        site.work_guidance = json.dumps({"industries": {label: LEGACY_TEXT for label in matched}}, indent=1)
        site.save()

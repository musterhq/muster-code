"""Copy integration settings from site_config into Muster Settings on bench migrate.

MUS-SPEC-13-1338F. Idempotent: only empty fields are filled, so a value an administrator saved is
never overwritten. Nothing is removed from site_config; it stays as a fallback. Model profiles with
an address and model move into the Models table, their keys into the encrypted API key field.
"""
import frappe


def execute():
    from muster_enterprise import setup
    frappe.reload_doc("muster_enterprise", "doctype", "muster_model")
    frappe.reload_doc("muster_enterprise", "doctype", "muster_settings")
    setup.copy_all()

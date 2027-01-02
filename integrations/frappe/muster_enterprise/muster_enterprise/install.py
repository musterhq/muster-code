import uuid
import frappe

REDIRECT = "http://127.0.0.1:41879/muster/callback"


def _register(name, redirect):
    return frappe.get_doc({
        "doctype": "OAuth Client", "app_name": name,
        "grant_type": "Authorization Code", "response_type": "Code",
        "token_endpoint_auth_method": "None", "scopes": "openid",
        "redirect_uris": redirect, "default_redirect_uri": redirect,
        "skip_authorization": 0,
    }).insert().name


def _oversight_role():
    """Desk access to the admin reports for project leads; rows are still limited to their workspaces."""
    from muster_enterprise.oversight import LEAD_ROLE
    if not frappe.db.exists("Role", LEAD_ROLE):
        frappe.get_doc({"doctype": "Role", "role_name": LEAD_ROLE, "desk_access": 1}).insert(ignore_permissions=True)


def setup():
    _oversight_role()
    settings = frappe.get_single("Muster Settings")
    if settings.site_id and settings.oauth_client and settings.mobile_client:
        return
    if not settings.site_id:
        settings.site_id = str(uuid.uuid4())
        settings.organisation_name = frappe.local.site
        settings.enabled = 1
    if not settings.oauth_client:
        settings.oauth_client = _register("Muster Desktop", REDIRECT)
    if not settings.mobile_client:
        settings.mobile_client = _register("Muster Mobile", "muster://enterprise/callback")
    settings.save()

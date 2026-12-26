import uuid
import frappe

REDIRECT = "http://127.0.0.1:41879/muster/callback"


def setup():
    settings = frappe.get_single("Muster Settings")
    if settings.oauth_client:
        return
    client = frappe.get_doc({
        "doctype": "OAuth Client", "app_name": "Muster Desktop",
        "grant_type": "Authorization Code", "response_type": "Code",
        "token_endpoint_auth_method": "None", "scopes": "openid",
        "redirect_uris": REDIRECT, "default_redirect_uri": REDIRECT,
        "skip_authorization": 0,
    }).insert()
    settings.site_id = str(uuid.uuid4())
    settings.oauth_client = client.name
    settings.organisation_name = frappe.local.site
    settings.enabled = 1
    settings.save()

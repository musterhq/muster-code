"""Frappe owns identity, group membership and every ERP permission decision."""

import frappe


def no_direct_access(doc, user=None, permission_type=None, **kwargs):
    return False


def no_direct_rows(user=None, **kwargs):
    return "1=0"


def deny():
    frappe.throw("This workspace is unavailable for your account.", frappe.PermissionError)


def settings():
    site = frappe.get_single("Muster Settings")
    if not (site.enabled and site.oauth_client and site.site_id):
        deny()
    return site


@frappe.whitelist(allow_guest=True, methods=["GET"])
def discover():
    site = settings()
    client = frappe.get_doc("OAuth Client", site.oauth_client)
    if not client.is_public_client() or client.skip_authorization:
        deny()
    mcp = bool(frappe.get_system_settings("enable_mcp") and not frappe.conf.get("disable_mcp_server"))
    return dict(version=1, mcp=mcp, site_id=site.site_id, client_id=client.client_id, name=site.organisation_name)


def member():
    # Frappe validates OAuth before dispatch. A Desk cookie or API key alone
    # must not grant access to Muster, even if the user belongs to the group.
    header = frappe.get_request_header("Authorization", "").split()
    if len(header) != 2 or header[0].lower() != "bearer":
        deny()
    site = settings()
    user = frappe.session.user
    if not user or user == "Guest" or not frappe.db.get_value("User", user, "enabled"):
        deny()
    # Match the live grant to this user too. Some sites also resume a Desk
    # session before resolving the Authorization header.
    grant = frappe.db.get_value("OAuth Bearer Token", header[1], ["user", "status", "expiration_time"], as_dict=True)
    if (not grant or grant.user != user or grant.status != "Active" or
            not grant.expiration_time or grant.expiration_time <= frappe.utils.now_datetime()):
        deny()
    client = frappe.get_doc("OAuth Client", site.oauth_client)
    if not client.is_public_client() or client.skip_authorization or not client.user_has_allowed_role():
        deny()
    return site, user


def workspaces(user):
    # Only the internal mapping is privileged. Never use get_all for ERP records.
    groups = frappe.get_all("User Group Member", filters={
        "user": user, "parenttype": "User Group", "parentfield": "user_group_members",
    }, pluck="parent")
    if not groups:
        return []
    return frappe.get_all("Muster Workspace", filters={"enabled": 1, "user_group": ["in", groups]},
                          fields=["name", "workspace_title", "private_notes", "team_messages",
                                  "allow_orders", "erp_project"], order_by="workspace_title asc")


def can_read_orders(row):
    return bool(row.allow_orders and row.erp_project and "erpnext" in frappe.get_installed_apps()
                and frappe.has_permission("Purchase Order", "read")
                and frappe.has_permission("Project", "read")
                and frappe.get_list("Project", filters={"name": row.erp_project}, limit_page_length=1))


@frappe.whitelist(methods=["GET", "POST"])
def home():
    site, user = member()
    return dict(site_id=site.site_id, name=site.organisation_name, user=user, workspaces=[
        dict(id=row.name, name=row.workspace_title, private=bool(row.private_notes),
             team=bool(row.team_messages), orders=can_read_orders(row))
        for row in workspaces(user)
    ])


def access(workspace, visibility):
    site, user = member()
    row = next((w for w in workspaces(user) if w.name == workspace), None)
    if not row or visibility not in ("Private", "Team", "Orders"):
        deny()
    if visibility == "Private" and not row.private_notes:
        deny()
    if visibility == "Team" and not row.team_messages:
        deny()
    if visibility == "Orders" and not can_read_orders(row):
        deny()
    return site, user, row


@frappe.whitelist(methods=["POST"])
def messages(workspace: str, visibility: str):
    site, user, row = access(workspace, visibility)
    if visibility == "Orders":
        deny()
    filters = {"workspace": row.name, "visibility": visibility}
    if visibility == "Private":
        filters["owner"] = user
    rows = frappe.get_all("Muster Message", filters=filters, fields=["owner", "body", "creation"],
                          order_by="creation desc, name desc", limit_page_length=50)
    return dict(site_id=site.site_id, rows=rows[::-1])


@frappe.whitelist(methods=["POST"])
def post(workspace: str, visibility: str, body: str):
    _, _, row = access(workspace, visibility)
    if visibility == "Orders" or not body.strip() or len(body) > 4000:
        frappe.throw("Write between 1 and 4,000 characters.")
    # No direct document permissions. The author is always the active Frappe user.
    frappe.get_doc(dict(doctype="Muster Message", workspace=row.name, visibility=visibility,
                        body=body.strip())).insert(ignore_permissions=True)
    return messages(workspace, visibility)


@frappe.whitelist(methods=["POST"])
def orders(workspace: str):
    site, _, row = access(workspace, "Orders")
    rows = frappe.get_list("Purchase Order", filters={"project": row.erp_project},
                           fields=["name", "status", "transaction_date"],
                           order_by="transaction_date desc", limit_page_length=50)
    return dict(site_id=site.site_id, rows=rows)

"""Only show the signed-in member's eligible workspaces. Never cache this page."""
import frappe
from muster_enterprise import api, workspace_catalog as catalog

no_cache = 1

def get_context(context):
    user=frappe.session.user
    if not user or user=="Guest":
        frappe.local.flags.redirect_location="/login?redirect-to=/muster-models"
        raise frappe.Redirect
    context.no_cache=1
    context.title="Choose your model"
    context.catalogs=[]
    for row in api.workspaces(user):
        if not row.allow_agent or not row.daily_budget or not catalog.stored(row.name):
            continue
        locked=frappe.db.exists("Muster Model Assignment",dict(workspace=row.name,user=user,enabled=1))
        options=[] if locked else catalog.choices(row.name)
        context.catalogs.append(dict(id=row.name,title=row.workspace_title,options=options,
            locked=bool(locked),current=row.agent_profile if row.agent_profile in options else "",
            display=row.agent_profile if api.settings().show_model else "Assigned by your organisation"))

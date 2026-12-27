"""Only identified work orders can use the private project chat projection."""
import frappe

from muster_enterprise import api, records


def index(site,user,workspace):
    if not getattr(frappe, "db", None) or frappe.db.table_exists("Muster Work Order") is not True:
        return {}
    events=frappe.get_all("Muster Work Order",filters={"employee":user,"workspace":workspace},
                          fields=["task","conversation","channel","rule","phase","result"],limit_page_length=0)
    if not events:return {}
    if not user or user!=frappe.session.user:api.deny()
    spaces={r.name:r for r in api.workspaces(user)}
    dst=spaces.get(workspace)
    result={}
    for order in events:
        key=api._thread(site,user,workspace,order.conversation)
        result[key]=None
        if not (dst and dst.allow_agent and dst.allow_records and dst.allow_projects):continue
        rule=frappe.db.get_value("Muster Work Rule",dict(name=order.rule,employee=user,workspace=workspace,
               channel=order.channel),"source_workspace")
        source=spaces.get(rule)
        grant={"Gmail":"allow_gmail","Mattermost":"allow_mattermost_mentions","WhatsApp":"allow_whatsapp_event"}.get(order.channel)
        if not (grant and source and source.allow_inbox and source.get(grant)):continue
        try:
            task=records.load(dst,"Task",order.task)
        except (frappe.PermissionError,frappe.DoesNotExistError):
            frappe.clear_last_message()
            continue
        if task.project==dst.erp_project:
            result[key]=order
    return result


def project(site,user,workspace,found):
    if not found:return found
    orders=index(site,user,workspace)
    for chat in found:
        order=orders.get(chat.get("chat_key"))
        if order and chat.get("conversation")==order.conversation and chat.get("owner")==user:
            chat.chat_title=order.task+" · "+order.channel+" · "+order.phase
    return [chat for chat in found if chat.get("chat_key") not in orders or orders[chat.get("chat_key")] is not None]

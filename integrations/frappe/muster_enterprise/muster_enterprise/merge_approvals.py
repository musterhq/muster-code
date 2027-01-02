"""Merge approvals for automatic orders, shown on the existing Inbox approval card.

A "Deliver module" order opens its pull request, passes the model review (the first gate), then waits here
for the rule owner. Approval binds to the pull request head. Only an administrator's "Merge without asking a
person (not recommended)" setting skips this step. Kept apart from automatic_orders so the Inbox reads it
without loading the order machinery.
"""
import json

import frappe

from muster_enterprise import api

RULE = "Muster Work Rule"
ORDER = "Muster Work Order"
AWAITING = "Awaiting approval"
MERGE_TOOL = "muster__merge_pull_request"


def _approval(user,workspace,request_id=None):
    """(order, rule, state) for each pending merge approval the signed-in rule owner may decide."""
    if not user or user in ("Guest","Administrator") or user!=frappe.session.user:
        return []
    row=next((r for r in api.workspaces(user) if r.name==workspace),None)
    if not row or not row.allow_inbox:
        return []
    found=[]
    now=frappe.utils.now_datetime()
    for name in frappe.get_all(ORDER,filters=dict(employee=user,workspace=workspace,phase=AWAITING),
                               pluck="name",order_by="modified asc",limit_page_length=50):
        doc=frappe.get_doc(ORDER,name,for_update=request_id is not None)
        state=json.loads(doc.journal or "{}")
        ask=state.get("approval") or {}
        if ask.get("decision")!="pending" or (request_id and ask.get("id")!=request_id):
            continue
        rule=frappe.get_doc(RULE,doc.rule)
        if (rule.employee!=user or rule.workspace!=workspace or not rule.enabled
                or not frappe.utils.get_datetime(rule.begins)<=now<frappe.utils.get_datetime(rule.ends)):
            continue
        found.append((doc,rule,state,row))
    return found


def _card(doc,rule,state,status):
    ask=state.get("approval") or {}
    details=dict(pull_request=state.get("pr_url",""),repository=rule.repository,task=doc.task,
                 checks=f"{state.get('tests',0)} passed in an isolated container",
                 model_review=(state.get("review") or "")[:400])
    return dict(request_id=ask.get("id",""),tool=MERGE_TOOL,title=f"Merge pull request #{state.get('pr')} into main",
                details=json.dumps(details,indent=2,ensure_ascii=False),created=str(ask.get("requested",""))[:64],
                status=status)


def approvals(user,workspace):
    """Pending merge approvals, shaped for the existing Inbox approval card."""
    return [_card(doc,rule,state,"pending") for doc,rule,state,_ in _approval(user,workspace)]


def decide(user,workspace,request_id,approve):
    """The rule owner's decision. Approval binds to the pull request head; a decline stops the order."""
    found=_approval(user,workspace,request_id)
    if len(found)!=1:api.deny()
    doc,rule,state,row=found[0]
    state["approval"].update(decision="approved" if approve else "declined",by=user,
                             at=str(frappe.utils.now_datetime()))
    body=(f"Merge approved. Pull request #{state['pr']} will be merged into main." if approve else
          f"Merge declined. Pull request #{state['pr']} stays open and nothing was merged.")
    state.setdefault("history",[]).append(dict(at=str(frappe.utils.now_datetime()),actor="person",recipient="",
                                               phase="Merge approved" if approve else "Merge declined",body=body,
                                               role="Person"))
    from muster_enterprise import automatic_orders as orders
    orders._store(doc,journal=json.dumps(state,default=str,ensure_ascii=False),
                  phase="Approved" if approve else "Stopped",next_try=None)
    orders._post(doc,row,body,"Muster","merge-"+state["approval"]["id"])
    frappe.db.commit()
    if approve:orders.enqueue(rule.name)
    return _card(doc,rule,state,"applied" if approve else "denied")

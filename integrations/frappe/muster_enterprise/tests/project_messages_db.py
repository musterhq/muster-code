"""Disposable-site integration checks. Auth fixtures are isolated, storage and controllers are real."""
import uuid
from unittest.mock import patch
import frappe
from muster_enterprise import api,projects

for site in ("muster.localhost","operations.localhost"):
    frappe.init(site=site)
    try:
        frappe.connect()
        assert (frappe.conf.db_host=="127.0.0.1" and frappe.conf.db_port==55468) or str(frappe.conf.db_socket).endswith("/pg-bench/run/maria.sock")
        workspace=frappe.db.get_value("Muster Workspace",{},"name")
        assert workspace
        row=frappe._dict(name=workspace,allow_projects=1,allow_project_creation=1)
        user=frappe.session.user
        fixture=frappe._dict(site_id="fixture")
        nonce=str(uuid.uuid4())
        with patch.object(api,"workspaces",return_value=[row]),patch.object(api,"member",return_value=(fixture,user)):
            def make(audience):
                return projects.create(workspace,"Synthetic "+audience,audience,nonce+audience,'["Inspect", "Verify"]')["rows"][0]["id"]
            own=make("private")
            shared=make("workspace")
            from muster_enterprise import agent
            row.update(allow_project_discussion=1,allow_agent=1,agent_name="Mira",agent_profile="fixture",daily_budget=1000000)
            with patch.object(frappe.db,'commit',return_value=None),patch.object(frappe.db,'rollback',return_value=None),patch.object(agent,'profile',return_value={'model':'fixture'}),patch.object(api,'agent_available',return_value=True),patch.object(agent,'complete',return_value='Confirmed') as reply:
                before=agent.consumed_units(user,workspace)
                def post():
                    return api.project_message(workspace,own,'@Mira check the budget',nonce)['rows']
                assert len(post())==2
                assert post()[0]['delivery']=='sent' and reply.call_count==1
                assert agent.consumed_units(user,workspace)>before
                assert api.project_messages(workspace,shared)['rows']==[]
                assert api.project_messages(workspace,own)['rows'][-1]['body']=='Confirmed'
                assert not frappe.db.exists('Muster Message',{'workspace':workspace,'body':'@Mira check the budget'})
                with patch.object(api,'member',return_value=(fixture,'other@example.invalid')):
                    try:api.project_messages(workspace,own)
                    except frappe.PermissionError:pass
                    else:raise AssertionError('foreign user read private history')
                row.allow_project_discussion=0
                try:post()
                except frappe.PermissionError:pass
                else:raise AssertionError('revoked access')
                print(site,'PASS isolation, saved reply, retries, budget, revocation')
    finally:
        if frappe.db:frappe.db.rollback()
        frappe.destroy()

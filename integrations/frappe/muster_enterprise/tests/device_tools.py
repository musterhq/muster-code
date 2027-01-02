"""Private agent post, opt-in device tools and one correlated screen step. No real device or account."""
import json
import uuid
from pathlib import Path
from datetime import datetime
from types import SimpleNamespace
from unittest.mock import patch
import unittest

import enterprise_skills as fixture
from muster_enterprise import agent, api, policy
from muster_enterprise import budget
import budget_fixture


frappe = fixture.frappe
ROOT = Path(__file__).resolve().parents[1] / "muster_enterprise"
SCREEN = '[12] Button "Review sample"\n  [14] TextField "Label"'
PLAN = dict(action="click",element=12,summary="Open the review panel")
DEVICE = dict(action="computer",target="Notes",task="Review the sample label")


class DeviceTools(unittest.TestCase):
    def setUp(self):
        self.spend = budget_fixture.stub(self, budget)
        self.scope = fixture.EnterpriseSkills()
        self.scope.setUp()
        self.scope.workspace.update(chat_access="full",workspace_title="Studio",industry="General",
                                    agent_name="Mira",allow_browser=1,browser_hosts="studio.example")
        frappe.get_single.return_value.update(allow_browser=1,browser_hosts="studio.example")
        self.scope.grants = [self.scope.assignment(allow_computer_use=1)]
        self.ledger = {}
        self.history = []
        self.cid,self.rid = str(uuid.uuid4()),str(uuid.uuid4())
        self.clock=datetime(2026,12,1)
        frappe.local.mcp_request = None
        frappe.local.form_dict = {}
        frappe.utils.today.return_value = "2026-12-01"
        def lookup(kind, name, field, **kw):
            if kind=="OAuth Bearer Token":
                return self.scope.token.client if field=="client" else self.scope.token
            if kind=="Muster Computer Usage":
                return self.ledger.get(name)
            if kind=="Muster Message":
                return next((r.body for r in self.history if r.request_key==name["request_key"]),None)
            return 1
        frappe.db.get_value.side_effect=lookup
        def update(kind,key,field,value,**kw):
            self.assertEqual(kind,"Muster Computer Usage")
            self.ledger[key][field]=value
        frappe.db.set_value.side_effect=update
        def doc(kind, *args, **kw):
            if kind=="OAuth Client":
                return SimpleNamespace(is_public_client=lambda:True,skip_authorization=False,user_has_allowed_role=lambda:True)
            def insert(**options):
                if kind["doctype"]=="Muster Message":
                    self.history.append(fixture.Row(kind))
                else:
                    self.assertEqual(kind["doctype"], "Muster Computer Usage")
                    self.assertNotIn(kind["request_key"],self.ledger)
                    self.ledger[kind["request_key"]]=fixture.Row(kind,creation=self.clock,owner="maya")
            return SimpleNamespace(insert=insert)
        frappe.get_doc.side_effect=doc
        self.addCleanup(setattr,frappe.get_doc,"side_effect",None)
        self.used=40
        patch.object(api,"_is_bridge_thread",return_value=False).start()
        patch.object(api,"_bridge_chats",return_value=[]).start()
        patch.object(api,"_touch_chat").start()
        patch.object(api,"_agent_messages",side_effect=lambda *args:self.history[::-1]).start()
        self.consumed=patch.object(agent,"consumed_units",side_effect=lambda user,workspace,*lane:self.used).start()
        self.original=agent.complete
        self.model=patch.object(agent,"complete",side_effect=self.choose).start()
        self.choice=DEVICE
        self.addCleanup(patch.stopall)

    def choose(self, config, rules, prompt, limit, **kw):
        if not kw.get("tools"):
            return json.dumps(PLAN)
        self.assertEqual(len(kw["tools"]),1)
        return dict(name=kw["tools"][0]["function"]["name"],args=self.choice)

    def submit(self,**fields):
        args=dict(workspace="north",visibility="Agent",body="Review the attached quote",
                  conversation=self.cid,request_id=self.rid,access_mode="full",device_tools="computer")
        return api.post(**{**args,**fields})

    def step(self,**fields):
        args=dict(workspace="north",prompt=DEVICE["task"],screen=SCREEN,request_id=self.rid,conversation=self.cid)
        frappe.local.form_dict={**args,**fields}
        return api.computer_step(**frappe.local.form_dict)

    # Spec: MUS-SPEC-02-1162U (docs/spec/clauses/02-device-tools.md#mus-spec-02-1162u)
    def test_scoped_opt_in(self):
        schema=json.loads((ROOT/"muster_enterprise/doctype/muster_skill_assignment/muster_skill_assignment.json").read_text())
        flags={f["fieldname"]:f for f in schema["fields"]}
        self.assertEqual(flags["allow_computer_use"]["default"],"0")
        self.assertTrue(self.scope.list()["computer_use"])
        self.assertFalse(self.scope.list()["public_web"])
        for audience,group,user in (("User Group","buyers",""),("User","","maya")):
            self.scope.grants[0].update(audience=audience,user_group=group,user=user)
            self.assertTrue(self.scope.list()["computer_use"])
            frappe.session.user=self.scope.token.user="lee"
            self.assertFalse(self.scope.list()["computer_use"])
            frappe.session.user=self.scope.token.user="maya"
        self.scope.workspace.chat_access="workspace"
        self.assertFalse(self.scope.list()["computer_use"])
        self.scope.workspace.chat_access="full"
        self.scope.grants=[self.scope.assignment(allow_personal_plugins=1,allow_public_web=1)]
        self.assertFalse(self.scope.list()["computer_use"])
        self.assertTrue(self.scope.list()["public_web"])
        for target in (frappe.get_single.return_value,self.scope.workspace):
            target.allow_browser=False
            self.assertFalse(self.scope.list()["public_web"])
            target.allow_browser=True
        with self.assertRaises(PermissionError): self.submit()
        self.model.assert_not_called()

    # Spec: MUS-SPEC-02-1162V (docs/spec/clauses/02-device-tools.md#mus-spec-02-1162v)
    def test_private_post_and_replay(self):
        frappe.local.mcp_request={"id":"test"}
        self.history.append(fixture.Row(body="Previous work",author="Mira"))
        result=self.submit()
        self.assertEqual(result["device_tool"],DEVICE)
        self.assertIn("Previous work",self.model.call_args.args[2])
        self.assertEqual(self.model.call_args.args[0],{"kind":"test"})
        self.assertGreater(self.history[-1].units,0)
        self.assertIn("approval",self.history[-1].body.lower())
        self.assertNotIn("device_tool",self.submit())
        self.assertNotIn("device_tool",api.messages("north","Agent",self.cid))
        self.model.assert_called_once()
        self.assertNotIn(DEVICE["task"],str(self.history)+str(self.ledger))

    # Spec: MUS-SPEC-02-1162V
    def test_browser_hosts(self):
        for action,target in (("open_url","https://studio.example/docs"),("read_page","")):
            self.choice=dict(action=action,target=target,task="Review the sample")
            self.assertEqual(self.submit(device_tools="browser",request_id=str(uuid.uuid4()))["device_tool"],self.choice)
        self.choice=dict(action="open_url",target="https://other.example",task="Review it")
        with self.assertRaises(PermissionError): self.submit(device_tools="browser")
        self.scope.grants.append(self.scope.assignment(allow_public_web=1))
        for target in ("http://localhost/", "https://127.0.0.1", "file:///private", "https://a:b@studio.example"):
            self.choice=dict(action="open_url",target=target,task="Review")
            with self.assertRaises(PermissionError): self.submit(device_tools="browser")
        self.choice=dict(action="search",target="Weather tomorrow",task="Find forecast")
        self.assertEqual(self.submit(device_tools="browser")["device_tool"],self.choice)

    # Spec: MUS-SPEC-02-1162W (docs/spec/clauses/02-device-tools.md#mus-spec-02-1162w)
    def test_one_correlated_step(self):
        with self.assertRaises(PermissionError): self.step()
        self.submit()
        for fields in (dict(prompt="Other"),dict(conversation=str(uuid.uuid4())),dict(request_id=str(uuid.uuid4())),
                       dict(screen="x"*3001),dict(screen="[1] App Notes"),dict(screen="password=fixture-only")):
            with self.assertRaises(PermissionError): self.step(**fields)
        self.model.assert_called_once()
        self.assertEqual(self.step(),dict(site_id="studio",**PLAN))
        self.assertNotIn("screen",frappe.local.form_dict)
        self.assertNotIn("prompt",frappe.local.form_dict)
        self.assertNotIn(SCREEN,str(self.history)+str(self.ledger))
        with self.assertRaises(PermissionError): self.step()
        self.assertEqual(self.model.call_count,2)
        self.assertNotIn("tools",self.model.call_args.kwargs)
        self.assertIn(policy.request_key("studio","maya","north","Agent","budget"),self.spend.locks)

    # Spec: MUS-SPEC-02-1162V
    def test_actual_tool_choice_and_no_implicit_device(self):
        self.model.side_effect = None
        with patch("requests.Session") as client:
            post = client.return_value.__enter__.return_value.post
            post.return_value.status_code = 200
            post.return_value.json.return_value = {"choices":[{"message":{"tool_calls":[{"type":"function",
                "function":{"name":"muster_computer","arguments":json.dumps(DEVICE)}}]}}]}
            self.model.side_effect = lambda *a,**k: self.original(*a,**k)
            frappe.conf["muster_models"]["internal"] = {"model":"studio", "url":"https://provider.example/chat"}
            self.assertEqual(self.submit()["device_tool"],DEVICE)
            body=post.call_args.kwargs["json"]
            self.assertEqual([tool["function"]["name"] for tool in body["tools"]],["muster_computer"])
            self.assertFalse(body["parallel_tool_calls"])
            self.assertEqual(post.call_count,1)
            post.return_value.json.return_value = {"choices":[{"message":{"content":"Please clarify."}}]}
            result=self.submit(request_id=str(uuid.uuid4()),device_tools="browser")
            self.assertNotIn("device_tool",result)
            self.assertEqual(result["rows"][-1].body,"Please clarify.")

    # Spec: MUS-SPEC-02-1162W
    def test_control_type_and_live_grant(self):
        self.submit()
        self.model.side_effect = None
        self.model.return_value = json.dumps(dict(action="set_value", element=12,value="unsafe",summary="Edit"))
        with self.assertRaises(PermissionError):
            self.step()
        self.rid=str(uuid.uuid4())
        self.model.side_effect=self.choose
        self.submit()
        self.model.side_effect=None
        valid=dict(action="set_value",element=14,value="Sample",summary="Update label")
        self.model.return_value=json.dumps(valid)
        self.assertEqual(self.step(),dict(site_id="studio",**valid))
        self.rid=str(uuid.uuid4())
        def revoke(*args,**kwargs):
            self.scope.grants.clear()
            return self.choose(*args,**kwargs)
        self.model.side_effect=revoke
        with self.assertRaises(PermissionError):
            self.submit()

    # Spec: MUS-SPEC-02-1162W
    def test_revoke_budget_and_bad_output(self):
        for bad in (dict(visibility="Team"),dict(device_tools="other"),dict(access_mode="read-only"),dict(files="[]")):
            with self.assertRaises(PermissionError): self.submit(**bad)
        self.model.assert_not_called()
        self.submit()
        self.used=5000
        with self.assertRaises(PermissionError): self.step()
        self.used=10
        self.scope.grants.clear()
        with self.assertRaises(PermissionError): self.step()
        self.scope.grants=[self.scope.assignment(allow_computer_use=1)]
        self.model.side_effect=None
        self.model.return_value=json.dumps(dict(PLAN,element=78))
        with self.assertRaises(PermissionError): self.step()
        with self.assertRaises(PermissionError): self.step()
        self.assertEqual(self.model.call_count,2)


if __name__=="__main__":
    unittest.main()

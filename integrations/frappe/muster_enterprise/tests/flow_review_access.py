"""An administrator can have read access without being an eligible private reviewer."""
import sys
import unittest
from types import SimpleNamespace as Obj
from unittest.mock import MagicMock,patch
# Bench-only libraries. The desktop CI runs this suite with a plain python3; every network call is patched.
for _name in ("requests", "urllib3"):
    try:
        __import__(_name)
    except ImportError:
        sys.modules[_name] = MagicMock()
import enterprise_skills as fixture

frappe=fixture.frappe
sys.modules["frappe.utils"]=frappe.utils
for module in ("frappe.flow","frappe.flow.tools","frappe.flow.lib","frappe.flow.tools.builtins","frappe.flow.lib.tool"):
    sys.modules[module]=MagicMock()
sys.modules["frappe.flow.tools.builtins"].tool_call_name=lambda slug:slug.replace("/","__")
sys.modules["frappe.flow.lib.tool"].Tool=Obj
from muster_enterprise import api,flow_bridge as bridge,flow_decisions


class ReviewAccess(unittest.TestCase):
    def setUp(self):
        self.actor=fixture.EnterpriseSkills()
        self.actor.setUp()
        self.actor.groups["Administrator"]=["staff"]
        self.actor.workspace.update(agent_name="Mira")
        self.actor.token.user=frappe.session.user="Administrator"
        frappe.local.mcp_request=None
        frappe.db.get_value.side_effect=lambda dt,key,field,**kw: (
            self.actor.token.client if field=="client" else self.actor.token if dt=="OAuth Bearer Token" else 1)
        frappe.get_installed_apps.return_value=[bridge.APP,"dispatch"]
        frappe.has_permission.return_value=True
        row=Obj(allow_inbox=True,flow_project="P",flow_allow_changes=True,chat_access="workspace")
        def scope(workspace):
            site,user=api.member()
            return site,user,row,Obj(name="Reviewer"),[bridge.APP+"/get_tasks",bridge.APP+"/save_update","dispatch/change"]
        patch.object(bridge,"_scope",side_effect=scope).start()
        self.addCleanup(patch.stopall)
        def registered(): pass
        self.change=Obj(name="change",func=registered,parameters={"properties":{}},needs_user=True,
                        background=False,requires_confirmation=True)
        frappe.get_attr.side_effect=lambda path: self.change if path.startswith("dispatch.") else registered
        def doc(agent,slug):
            name=slug.replace("/","__")
            path,write=bridge.TOOLS.get(name,("dispatch.tools.change",True))
            tool=Obj(name=name,func=registered,parameters={"properties":{}} if slug=="dispatch/change" else {"properties":{"project":{}}},
                     requires_confirmation=write,needs_user=write,background=False,description="Fixture")
            return Obj(type="Imported",is_system_generated=True,import_path=path,get=lambda key:None,to_tool=lambda:tool)
        patch.object(bridge.flow,"_tool_doc",side_effect=doc).start()

    # Spec: MUS-SPEC-02-1162AD (docs/spec/clauses/02-frontend-approval.md#mus-spec-02-1162ad)
    def test_approval_capability(self):
        with self.assertRaises(PermissionError):
            api.flow_pending("north")
        self.assertEqual([t["name"] for t in api.flow_catalog("north")["tools"]],[bridge.APP+"__get_tasks"])
        self.assertFalse(api.home()["can_review_flow"])
        with self.assertRaises(PermissionError):
            api.flow_decide("north","invalid","approve")
        self.actor.token.user=frappe.session.user="maya"
        self.assertTrue(api.home()["can_review_flow"])
        self.assertEqual(len(api.flow_catalog("north")["tools"]),3)
        with patch.object(flow_decisions,"list_pending",return_value=[]) as pending:
            self.assertEqual(api.flow_pending("north"),dict(site_id="studio",rows=[]))
            pending.assert_called_once_with("maya","north")
            frappe.local.mcp_request={"id":"model"}
            with self.assertRaises(PermissionError):
                api.flow_pending("north")
            frappe.local.mcp_request=None
            self.actor.token.client=frappe.get_single.return_value.mobile_client="mobile"
            with self.assertRaises(PermissionError):
                api.flow_pending("north")
            pending.assert_called_once()


if __name__=="__main__":
    unittest.main()

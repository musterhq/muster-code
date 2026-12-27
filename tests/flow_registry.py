# Spec: 12.Flow-tools
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace as Obj
from unittest.mock import MagicMock, patch
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
frappe=sys.modules["frappe"]=MagicMock()
frappe.whitelist=lambda **kwargs:lambda fn:fn
frappe.ValidationError=ValueError
frappe.PermissionError=PermissionError
frappe.throw.side_effect=PermissionError
for module in ("frappe.flow","frappe.flow.tools","frappe.flow.lib","frappe.flow.tools.builtins","frappe.flow.lib.tool"):
    sys.modules[module]=MagicMock()
sys.modules["frappe.flow.tools.builtins"].tool_call_name=lambda slug:slug.removeprefix("frappe/").replace("/","__")
sys.modules["frappe.flow.lib.tool"].Tool=Obj
from muster_enterprise import flow_registry as registry, flow_bridge as bridge, flow_chat

class Register(unittest.TestCase):
    def setUp(self):
        self.name="dispatch__count_open"
        self.user="employee"
        self.row=Obj(allow_inbox=True,flow_project=None,chat_access="workspace",flow_allow_changes=True)
        self.context=(None,self.user,self.row,Obj(name="Dispatch"),["dispatch/count_open"])
        self.source=Obj(name='count_open',func=lambda n:n,parameters={'properties':{'n':{'type':'integer'}}},
                        needs_user=False,requires_confirmation=False,background=False)
        self.tool=Obj(**{**vars(self.source),"name":self.name,"description":"Open count"})
        self.doc=Obj(import_path="dispatch.tools.count_open",type="Imported",is_system_generated=1,
                     get=lambda field:None,to_tool=lambda:self.tool)
        frappe.get_installed_apps.return_value=["dispatch"]
        frappe.get_attr.return_value=self.source
        p=patch.object(registry.flow,'_tool_doc',return_value=self.doc)
        p.start()
        self.addCleanup(p.stop)

    def test_newly_linked_python_function_and_revocation(self):
        with patch.object(bridge,'_scope',return_value=(Obj(site_id="test"),*self.context[1:])):
            entries=bridge.catalog('dispatch')['tools']
            self.assertEqual([item['name'] for item in entries],[self.name])
            self.assertEqual(entries[0]["inputSchema"]["properties"],{"n":{"type":"integer"}})
            self.context[4].clear()
            self.assertEqual(bridge.catalog("dispatch")['tools'],[])
            with self.assertRaises(registry.flow.Denied):
                registry.approved(self.context,self.name)

    def test_server_identity_not_model_input(self):
        self.tool.parameters["properties"]["employee"]={"type":"string"}
        with self.assertRaises(registry.flow.Denied):registry.approved(self.context,self.name)

    def test_never_downgrade_confirmation(self):
        self.source.needs_user=True
        self.assertTrue(registry.approved(self.context,self.name)[0]["requires_confirmation"])
        self.row.chat_access="read-only"
        with self.assertRaises(registry.flow.Denied):registry.approved(self.context,self.name)

    def test_not_arbitrary_imports(self):
        frappe.get_attr.reset_mock()
        self.doc.import_path="unrelated_module.arbitrary"
        with self.assertRaises(registry.flow.Denied):registry.approved(self.context,self.name)
        frappe.get_attr.assert_not_called()

    def test_typed_model_choice_only(self):
        call=dict(type="function",function=dict(name=self.name,arguments='{"n":3}'))
        offered=[dict(function=dict(name=self.name))]
        self.assertEqual(flow_chat.parse(dict(tool_calls=[call]),offered)["args"],{"n":3})
        with self.assertRaises(ValueError):flow_chat.parse(dict(tool_calls=[call]),[])
        with self.assertRaises(ValueError):flow_chat.parse(dict(tool_calls=[call,call]),offered)
if __name__=='__main__':unittest.main()

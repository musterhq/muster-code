# Spec: 12.Enterprise-team
import unittest, sys
from pathlib import Path
from unittest.mock import MagicMock
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
frappe=sys.modules["frappe"]=MagicMock()
frappe.PermissionError=PermissionError
frappe.throw.side_effect=PermissionError
frappe.whitelist=lambda **kw:lambda f:f
from muster_enterprise import flow_bridge as bridge
from muster_enterprise import compat
compat.flow_installed = lambda: True  # A site with Frappe Flow (v16). tests/flow_absent.py covers a v15 site.

class Flow(unittest.TestCase):
    def test_implementation_names(self):
        self.assertEqual(len(bridge.TOOLS),7)
        self.assertEqual(sum(1 for v in bridge.TOOLS.values() if v[1]),3)
        self.assertIn("hybrowlabs_implementation__get_tasks",bridge.TOOLS)
    def test_model_cannot_choose_project_or_identity(self):
        schema={"properties":{"requirements":{"type":"array","items":{"type":"string"}}},"required":["requirements"]}
        bridge.validate(schema,{"requirements":["REQ-1"]})
        for args in ({"requirements":[]},{"project":"other"},{"user":"boss"},{"requirements":[3]},
                     {"requirements":{"$gt":0}},{"requirements":["REQ-1"],"confirmed":True}):
            with self.assertRaises(PermissionError):bridge.validate(schema,args)
    def test_pair_specific_binding(self):
        from muster_enterprise import thread_flow
        frappe.conf={'muster_thread_flow':dict(enabled=True,bindings=[dict(employee='me',workspace=x,agent=x,tools=['x']) for x in ['A','B']])}
        self.assertEqual(thread_flow._binding('me','B')[0],'B')
        with self.assertRaises(thread_flow.Denied):thread_flow._binding('other','B')
if __name__=='__main__':unittest.main()

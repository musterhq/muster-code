# Spec: MUS-SPEC-03-1171A
from unittest.mock import MagicMock,patch
from pathlib import Path
from types import SimpleNamespace as Row
import sys,unittest
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
frappe=sys.modules["frappe"]=MagicMock()
frappe.PermissionError=PermissionError
frappe.whitelist=lambda **kw:lambda fn:fn
from muster_enterprise import implementation_room as impl,api
class Room(unittest.TestCase):
    def setUp(self):
        frappe.session.user="employee"
        api.deny=MagicMock(side_effect=PermissionError)
        self.row=Row(name="mine",flow_project="demo",allow_projects=True,flow_enabled=True,allow_agent=True,team_configured=True)
        self.ctx=(Row(site_id="a"),"employee",self.row,"agent",[])
        self.payload={"tasks":[{"name":"HI-TSK-1","title":"Private intake","status":"Planned","internal_notes":"secret"}]}
    def test_employee_board(self):
        with patch.object(impl,"context",return_value=self.ctx),patch.object(impl.flow_bridge,"_execute",return_value=self.payload):
            self.assertEqual(impl.tasks("mine"),[dict(id="HI-TSK-1",title="Private intake",status="Planned")])
            self.assertEqual(impl.task(self.row,"HI-TSK-1")["subject"],"Private intake")
            with self.assertRaises(PermissionError): impl.task(self.row,"HI-TSK-2")
            self.payload["tasks"].clear()
            with self.assertRaises(PermissionError): impl.task(self.row,"HI-TSK-1")
    def test_disabled(self):
        with patch.object(impl.flow_bridge,"_authorized",return_value=self.ctx),patch.object(api,"settings"),patch.object(api,"agent_available",return_value=True):
            self.row.allow_projects=False
            with self.assertRaises(PermissionError):impl.context("mine")
            self.row.allow_projects=True;self.row.flow_project=""
            with self.assertRaises(PermissionError):impl.context("mine")
if __name__=="__main__":unittest.main()

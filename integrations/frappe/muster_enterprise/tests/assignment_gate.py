# Spec: 12.Enterprise-team
import sys, unittest
from pathlib import Path
from unittest.mock import MagicMock,patch
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
frappe=sys.modules["frappe"]=MagicMock()
frappe.whitelist=lambda **kw:lambda fn:fn
frappe.PermissionError=PermissionError
frappe.throw.side_effect=PermissionError
frappe.ValidationError=ValueError
from muster_enterprise import api,project_room,project_delegation as flow

class Assignment(unittest.TestCase):
    def test_disabled_roster_overrides_old_site_config(self):
        frappe.conf={"muster_project_teams":{"test":{"members":[dict(id="old",name="Legacy")]}}}
        with patch('muster_enterprise.team_config.members',return_value=[]):
            self.assertEqual(project_room.roster('test'),[])
    def test_no_direct_approval_or_unscoped_request(self):
        with self.assertRaises((PermissionError, ValueError)):
            api.project_direct('north','','check','123e4567-e89b-42d3-a456-426614174000')
        with self.assertRaises(PermissionError):
            flow.open_root('north','TASK-001','check')
if __name__=='__main__': unittest.main()

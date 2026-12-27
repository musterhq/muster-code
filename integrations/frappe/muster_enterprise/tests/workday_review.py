# Spec: 12.Enterprise-team
from pathlib import Path
import sys,unittest
from unittest.mock import MagicMock
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
frappe=sys.modules['frappe']=MagicMock()
frappe.whitelist=lambda **kwargs:lambda fun:fun
from muster_enterprise import project_runs as runs

class TestReview(unittest.TestCase):
 def test_return_is_preserved_but_later_review_wins(self):
  first=dict(at="2026-12-27 10:00",actor="Reviewer",phase="Checked",detail="RETURN wrong source")
  final=dict(at="2026-12-27 10:20",actor="Lead",phase="Ready for review",detail="Hold")
  approved=dict(at="2026-12-27 10:15",actor="sam",phase="Approved",body="Corrected IDs")
  result=runs.review_steps([first,final],[approved,approved,dict(approved,actor='gone')],{'sam':'Reviewer'})
  self.assertEqual([x['phase'] for x in result],['Checked','Approved','Ready for review'])
  self.assertEqual(result[1]['actor'],'Reviewer')
  self.assertEqual(result[0],first)
if __name__=='__main__':unittest.main()

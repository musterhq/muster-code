# Spec: 12.Unattended
from pathlib import Path
from types import SimpleNamespace as Row
from unittest.mock import MagicMock
import sys,unittest
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
frappe=sys.modules['frappe']=MagicMock()
frappe.whitelist=lambda **kw:lambda fn:fn
frappe.PermissionError=PermissionError
sys.modules["frappe.utils"]=frappe.utils
sys.modules["frappe.utils.password"]=frappe.utils.password
sys.modules["frappe.model"]=frappe.model
sys.modules["frappe.model.workflow"]=frappe.model.workflow
from muster_enterprise import automatic_orders as orders, private_delivery as delivery
class Tests(unittest.TestCase):
 def test_exact_command_only(self):
  self.assertTrue(orders.matches("Mattermost","@muster FieldKit: please build", "FieldKit"))
  for msg in ("FW: @muster FieldKit: work","@muster FieldKit-More: work","@muster FieldKit:","@muster @someone FieldKit: ok"):
   self.assertFalse(orders.matches("Mattermost",msg,"FieldKit"))
  self.assertTrue(orders.matches("Gmail","Muster Survey: check this","Survey"))
 def test_repository_identity(self):
  actual=dict(private=True,id=41,full_name='owner/tool',default_branch='main',fork=False,archived=False)
  self.assertTrue(delivery.matches_repo(actual,'owner/tool',41))
  for patch in (dict(private=False),dict(id=42),dict(archived=True),dict(full_name='owner/wrong'),dict(fork=True)):
   self.assertFalse(delivery.matches_repo(dict(actual,**patch),'owner/tool',41))
 def test_one_event_one_order(self):
  self.assertNotEqual(orders.order_key('A','u','Gmail','x'),orders.order_key('B','u','Gmail','x'))
  self.assertNotEqual(orders.order_key('A','u','Gmail','x'),orders.order_key('A','v','Gmail','x'))
 def test_syntax_error_goes_back_to_qa(self):
  error="TAP version 13\n# file:///job/index.test.mjs:98\n# SyntaxError: Unexpected end of input"
  self.assertTrue(delivery.incomplete_suite(error))
  self.assertFalse(delivery.incomplete_suite(error.replace("index.test","index")))
  self.assertFalse(delivery.incomplete_suite("AssertionError: actual and expected differ"))
  self.assertTrue(delivery.repairable({"log":error,"files":{"index.test.mjs":"partial"},"tests":0}))
  for changed in ({"pr":4},{"review":"RETURN"},{"merged":"abc"},{"suite_repairs":2},{"passed":True}):
   self.assertFalse(delivery.repairable(dict({"log":error,"files":{"index.test.mjs":"partial"},"tests":0},**changed)))
 def test_review_gate(self):
  self.assertFalse(delivery.approved('APPROVE',0,True))
  self.assertFalse(delivery.approved('REJECT this',10,True))
  self.assertFalse(delivery.approved('APPROVE',10,False))
  self.assertTrue(delivery.approved('APPROVE All checks verified',4,True))
if __name__=='__main__':unittest.main()

import sys,unittest
from unittest.mock import Mock
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
frappe=sys.modules["frappe"]=Mock()
frappe.whitelist=lambda **kw:lambda f:f
from muster_enterprise import records
from types import SimpleNamespace as Row


class Records(unittest.TestCase):
    # Spec: MUS-SPEC-13-1107C
    def test_grants(self):
        row=Row(name="w", erp_project="A", erp_company="Example",allow_orders=True, allow_records=True,
                record_kinds="Project\nPurchase Order\nTask\nUser\nSupplier")
        frappe.has_permission.return_value=True
        frappe.get_installed_apps.return_value=["erpnext"]
        frappe.get_meta.return_value.has_field.side_effect=lambda key:key=="project"
        frappe.get_list.return_value=[dict(name="A")]
        frappe.get_all.return_value=[]
        self.assertEqual(records.allowed(row),["Project","Purchase Order","Task"])
        row.record_kinds+="\nDaily brief"
        self.assertIn("Daily brief",records.allowed(row))
        self.assertIsNone(records.intent("Do not export a handover"))
        row.allow_orders=False
        self.assertNotIn("Purchase Order",records.allowed(row))
        row.allow_records=False
        self.assertEqual(records.allowed(row),[])
        self.assertEqual(records.intent('Please prepare an Excel handover checklist'),'handover')
        self.assertEqual(records.intent('Draft a site report for this order as a PDF'),'site')
        self.assertIsNone(records.intent('How do I create a PDF?'))
        self.assertIsNone(records.intent('Do not create an order PDF'))
        self.assertEqual(records.intent('Make a purchase order spreadsheet'),'order')


if __name__=='__main__':
    unittest.main()

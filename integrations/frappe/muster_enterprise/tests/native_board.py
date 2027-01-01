# Spec: MUS-SPEC-13-1178
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace as Row
from unittest.mock import MagicMock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
frappe = sys.modules["frappe"] = MagicMock()
frappe.whitelist = lambda **kw: lambda fn: fn
from muster_enterprise import api, projects


class Board(unittest.TestCase):
    def setUp(self):
        self.row = Row(name="w", allow_projects=True, muster_project="P", erp_project="", chat_access="workspace")
        api.member = lambda: (Row(site_id="site"), "staff")
        api.workspaces = lambda user: [self.row]
        api.deny = MagicMock(side_effect=PermissionError)
        frappe.db.get_value.return_value = {"name":"P","project_name":"Delivery"}
        frappe.utils.strip_html.side_effect = str
        frappe.get_all.return_value = [dict(name="T",subject="Check",priority="High",status="Working",modified="1")]
        frappe.get_installed_apps.return_value = ["frappe","muster_enterprise"]

    def test_board(self):
        rows = projects.board("w")["rows"]
        self.assertEqual([x["id"] for x in rows], ["P","T"])
        self.assertEqual(frappe.get_all.call_args.args[0],"Muster Task")
        self.assertEqual(frappe.get_all.call_args.kwargs["filters"], {"project":"P"})
        self.assertEqual(rows[1]["status"], "Working")
        with self.assertRaises(PermissionError):
            projects.board("other")
        self.row.allow_projects = False
        with self.assertRaises(PermissionError):
            projects.board("w")

    def test_archived(self):
        frappe.db.get_value.return_value = None
        with self.assertRaises(PermissionError):
            projects.board("w")

    def test_foreign_task(self):
        frappe.db.get_value.return_value = None
        with self.assertRaises(PermissionError):
            projects.native_task(self.row,"T")
        self.assertEqual(frappe.db.get_value.call_args.args[1], {"name":"T","project":"P"})


if __name__ == "__main__":
    unittest.main()

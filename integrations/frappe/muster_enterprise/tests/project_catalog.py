# Spec: MUS-SPEC-13-1200 (docs/spec/clauses/13-1200-project-frappe-1200.md)
import json
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace as Row
from unittest.mock import MagicMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
frappe = sys.modules["frappe"] = MagicMock()
frappe.whitelist = lambda **kw: lambda fn: fn
frappe.throw.side_effect = ValueError
frappe.PermissionError = PermissionError
from muster_enterprise import api, projects, discussion

PROJECTS = [
    dict(name="LINK", project_name="Linked", workspace="", audience="", owner="admin"),
    dict(name="A", project_name="Alpha", workspace="w", audience="workspace", owner="other"),
    dict(name="MINE", project_name="Mine", workspace="w", audience="private", owner="staff"),
    dict(name="THEIRS", project_name="Theirs", workspace="w", audience="private", owner="other"),
    dict(name="X", project_name="Elsewhere", workspace="w2", audience="workspace", owner="staff"),
]


def store_get_all(doctype, filters=None, fields=None, **kw):
    if doctype == "Muster Project":
        rows = [p for p in PROJECTS if p["workspace"] == filters.get("workspace")]
        return rows
    if doctype == "Muster Task":
        return [dict(name="T-" + filters["project"], subject="t", status="Open", priority="",
                     modified="1", description="", due_date=None, evidence="")]
    return []


def store_get_value(doctype, filters, fields=None, as_dict=False):
    if doctype == "Muster Project":
        name = filters.get("name") if isinstance(filters, dict) else filters
        match = next((p for p in PROJECTS if p["name"] == name), None)
        return match and dict(match)
    return None


class Catalog(unittest.TestCase):
    def setUp(self):
        frappe.reset_mock()
        frappe.throw.side_effect = ValueError
        self.row = Row(name="w", allow_projects=True, muster_project="LINK", erp_project="", erp_company="",
                       allow_project_creation=True, allow_project_discussion=True,
                       allow_project_orchestration=True, allow_document_assistance=True, team_configured=True)
        self.other = Row(name="w2", allow_projects=True, muster_project="", erp_project="", erp_company="",
                         allow_project_creation=False)
        api.member = lambda: (Row(site_id="site"), "staff")
        api.workspaces = lambda user: [self.row, self.other]
        api.deny = MagicMock(side_effect=PermissionError)
        frappe.get_all.side_effect = store_get_all
        frappe.db.get_value.side_effect = store_get_value
        frappe.db.exists.return_value = None
        frappe.utils.strip_html.side_effect = str
        frappe.get_installed_apps.return_value = ["frappe", "muster_enterprise"]

    def test_catalog_lists_only_accessible_projects_in_this_workspace(self):
        rows = api.project_catalog("w")["rows"]
        self.assertEqual([r["id"] for r in rows], ["LINK", "A", "MINE"])
        self.assertEqual(rows[0]["linked"], "1")
        for call in frappe.get_all.call_args_list:
            self.assertNotIn(call.args[0], ("Project", "Task"))
        with self.assertRaises(PermissionError):
            api.project_catalog("nope")

    def test_catalog_needs_projects_grant(self):
        self.row.allow_projects = False
        with self.assertRaises(PermissionError):
            api.project_catalog("w")

    def test_create_is_off_unless_workspace_opts_in(self):
        with self.assertRaises(PermissionError):
            api.project_create("w2", "New", "workspace", "r1")
        frappe.get_doc.assert_not_called()

    def test_create_requires_explicit_audience_and_valid_tasks(self):
        for audience in ["", "everyone", None]:
            with self.assertRaises(PermissionError):
                api.project_create("w", "New", audience, "r1")
        with self.assertRaises(PermissionError):
            api.project_create("w", "New", "workspace", "r1", json.dumps(["a", "A"]))
        with self.assertRaises(PermissionError):
            api.project_create("w", "", "workspace", "r1")
        with self.assertRaises(PermissionError):
            api.project_create("w", "New", "workspace", "")
        frappe.get_doc.assert_not_called()

    def test_create_project_with_initial_tasks_is_idempotent(self):
        doc = MagicMock()
        doc.name = "NEW"
        frappe.get_doc.return_value = doc
        result = api.project_create("w", " Launch ", "private", "r1", json.dumps(["Plan", "Ship"]))
        spec = frappe.get_doc.call_args.args[0]
        self.assertEqual(spec["doctype"], "Muster Project")
        self.assertEqual((spec["workspace"], spec["audience"], spec["project_name"]), ("w", "private", "Launch"))
        self.assertEqual(spec["initial_tasks"], "Plan\nShip")
        self.assertTrue(spec["request_key"])
        self.assertEqual(result["rows"][0]["id"], "NEW")
        self.assertEqual(result["rows"][0]["tasks"], "2")
        frappe.get_doc.reset_mock()
        frappe.db.exists.return_value = None
        frappe.db.get_value.side_effect = lambda d, f, *a, **k: (
            dict(name="NEW", project_name="Launch", workspace="w", audience="private", owner="staff", initial_tasks="Plan\nShip")
            if isinstance(f, dict) and f.get("request_key") == spec["request_key"] else store_get_value(d, f))
        again = api.project_create("w", " Launch ", "private", "r1", json.dumps(["Plan", "Ship"]))
        frappe.get_doc.assert_not_called()
        self.assertEqual(again["rows"][0]["id"], "NEW")

    def test_explicit_selection_reads_selected_project_only(self):
        rows = projects.board("w", project="A")["rows"]
        self.assertEqual([r["id"] for r in rows], ["A", "T-A"])
        self.assertEqual(self.row.muster_project, "LINK")
        self.assertEqual(projects.board("w")["rows"][0]["id"], "LINK")
        for foreign in ["X", "THEIRS", "missing"]:
            with self.assertRaises(PermissionError):
                projects.board("w", project=foreign)
        with self.assertRaises(PermissionError):
            projects.board("w2", project="A")

    def test_home_flags_and_server_limits(self):
        flags = projects.flags(self.row)
        self.assertEqual(flags, dict(project_creation=True, project_discussion=True,
                                     project_orchestration=True, document_assistance=True))
        legacy = Row(allow_projects=True)
        self.assertEqual(projects.flags(legacy), dict(project_creation=False, project_discussion=True,
                                                      project_orchestration=True, document_assistance=True))
        self.row.allow_project_orchestration = False
        for call in [lambda: api.project_run("w", "T"), lambda: api.project_room("w"),
                     lambda: api.project_direct("w", "T", "hi", "r")]:
            with self.assertRaises(PermissionError):
                call()
        self.row.allow_document_assistance = False
        with self.assertRaises(PermissionError):
            api.flow_prepare_document("w", "f", "s")
        self.row.allow_project_discussion = False
        self.assertIsNone(discussion.directed(self.row, "@Mira hello"))


if __name__ == "__main__":
    unittest.main()

"""Issue #1123: opt-in own-record types. Synthetic tenants only; no database."""
import sys, json, unittest
from pathlib import Path
from types import SimpleNamespace as Row
from unittest.mock import Mock, patch
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
frappe = sys.modules["frappe"] = Mock()
frappe.whitelist = lambda **kw: lambda f: f
frappe.PermissionError = PermissionError
sys.modules["frappe.model"] = frappe.model
sys.modules["frappe.model.workflow"] = frappe.model.workflow
from muster_enterprise import records, site_records


class Doc(dict):
    __getattr__ = dict.get


def field(name, kind="Data", options=None):
    return Doc(fieldname=name, fieldtype=kind, options=options, is_virtual=0, hidden=0, mask=0)


class SelfService(unittest.TestCase):
    def setUp(self):
        frappe.reset_mock(return_value=True, side_effect=True)
        frappe.throw.side_effect = PermissionError("Denied")
        frappe.session.user = "pat@example.test"
        frappe.get_installed_apps.return_value = ["erpnext"]
        frappe.db.exists.return_value = True
        frappe.db.get_single_value.return_value = None
        self.perms = {"Employee", "Time Off", "Project"}
        frappe.model.get_permitted_fields.return_value = ["name", "status", "employee", "company"]
        frappe.has_permission.side_effect = lambda kind, *a, **k: kind in self.perms
        self.employees = [Doc(name="EMP-1", company="Alpha Test")]
        self.rows = [Doc(name="TO-1", modified="t1", status="Open")]
        self.calls = []

        def get_list(kind, filters=None, **kw):
            self.calls.append((kind, dict(filters or {}), kw.get("or_filters")))
            if kind == "Employee":
                return self.employees[:kw.get("limit_page_length", 50)]
            if kind == "Project":
                return []
            return [r for r in self.rows if filters.get("name") in (None, r.name)]
        frappe.get_list.side_effect = get_list
        meta = Mock(istable=0, issingle=0, is_virtual=0, title_field=None,
                    fields=[field("employee", "Link", "Employee"), field("approver", "Link", "User"),
                            field("company", "Link", "Company"), field("project", "Link", "Project")])
        meta.has_field.side_effect = lambda key: key in ("employee", "company", "project")
        frappe.get_meta.return_value = meta
        self.row = Row(name="w", workspace_title="W", allow_records=True, erp_project=None,
                       erp_company="Alpha Test", allow_orders=False, record_kinds="",
                       self_service_kinds="Time Off", native_edits="{}", chat_access="full")

    def scope(self):
        return [c for c in self.calls if c[0] == "Time Off"]

    # Spec: MUS-SPEC-13-1123F
    def test_listing_and_search_stay_inside_own_employee_and_company(self):
        self.assertEqual(records.allowed(self.row), ["Time Off"])
        records.listing(self.row, "Time Off", "TO")
        kind, filters, search = self.scope()[-1]
        self.assertEqual(filters, {"employee": "EMP-1", "company": "Alpha Test"})
        self.assertNotIn("project", filters)
        self.assertEqual(search["name"], ["like", "%TO%"])
        self.assertFalse(frappe.get_all.called)
        self.assertFalse(frappe.db.sql.called)

    # Spec: MUS-SPEC-13-1123G
    def test_default_deny_and_fail_closed_identity(self):
        cases = [("self_service_kinds", ""), ("allow_records", False), ("erp_company", "Beta Test")]
        for key, value in cases:
            with self.subTest(key=key):
                row = Row(**{**vars(self.row), key: value})
                self.assertEqual(records.allowed(row), [])
                self.assertRaises(PermissionError, records.listing, row, "Time Off")
        for employees in ([], [Doc(name="EMP-1", company="Alpha Test"), Doc(name="EMP-2", company="Alpha Test")],
                          [Doc(name="EMP-1", company=None)]):
            self.employees = employees
            self.assertRaises(PermissionError, records.listing, self.row, "Time Off")
        self.employees = [Doc(name="EMP-1", company="Alpha Test")]
        frappe.session.user = "Guest"
        self.assertRaises(PermissionError, records.listing, self.row, "Time Off")
        frappe.session.user = "pat@example.test"
        for missing in ("Employee", "Time Off"):
            self.perms.discard(missing)
            self.assertRaises(PermissionError, records.listing, self.row, "Time Off")
            self.perms.add(missing)

    # Spec: MUS-SPEC-13-1123G
    def test_ambiguous_or_wrong_employee_mapping_is_refused(self):
        meta = frappe.get_meta.return_value
        meta.fields.append(field("reviewer", "Link", "Employee"))
        self.assertEqual(records.allowed(self.row), [])
        self.row.self_service_kinds = "Time Off: approver"
        self.assertEqual(records.allowed(self.row), [])
        self.row.self_service_kinds = "Time Off: employee"
        self.assertEqual(records.allowed(self.row), ["Time Off"])
        records.listing(self.row, "Time Off")
        self.assertEqual(self.scope()[-1][1]["employee"], "EMP-1")

    # Spec: MUS-SPEC-13-1123H
    def test_direct_lookup_and_prompt_targets_cannot_reach_another_employee(self):
        doc = Mock(modified="t1", docstatus=0, doctype="Time Off")
        doc.get.side_effect = {"employee": "EMP-1", "company": "Alpha Test"}.get
        frappe.get_doc.return_value = doc
        self.assertIs(records.load(self.row, "Time Off", "TO-1"), doc)
        self.assertRaises(PermissionError, records.load, self.row, "Time Off", "TO-9")
        doc.get.side_effect = {"employee": "EMP-2", "company": "Alpha Test"}.get
        self.assertRaises(PermissionError, records.load, self.row, "Time Off", "TO-1")
        doc.get.side_effect = {"employee": "EMP-1", "company": "Alpha Test"}.get
        doc.check_permission.side_effect = PermissionError("no doc access")
        self.assertRaises(PermissionError, records.get, self.row, "Time Off", "TO-1")
        self.assertRaises(PermissionError, records.get, self.row, "Ledger Entry", "X")

    # Spec: MUS-SPEC-13-1123I
    def test_project_scope_is_unchanged_and_never_widened(self):
        self.row.erp_project, self.row.record_kinds, self.row.self_service_kinds = "P-1", "Task", "Task"
        self.perms.add("Task")
        frappe.get_list.side_effect = lambda kind, filters=None, **kw: (
            [Doc(name="P-1")] if kind == "Project" else self.calls.append((kind, dict(filters))) or [])
        self.assertEqual(records.allowed(self.row), ["Task"])
        records.listing(self.row, "Task")
        self.assertEqual(self.calls[-1], ("Task", {"project": "P-1", "company": "Alpha Test"}))

    # Spec: MUS-SPEC-13-1123J
    def test_stale_or_revoked_updates_never_save_or_submit(self):
        frappe.local.mcp_request = True
        doc = Mock(modified="t1", docstatus=0, doctype="Time Off")
        doc.get.side_effect = {"employee": "EMP-1", "company": "Alpha Test"}.get
        frappe.get_doc.return_value = doc
        with patch.object(site_records, "form", return_value=[dict(key="reason", required=False, limit=140,
                                                                   type="Data", options=[])]):
            out = site_records.update(self.row, "Time Off", "TO-1", "old", json.dumps({"reason": "x"}))
            self.assertEqual(out["outcome"], "stale")
            self.assertRaises(PermissionError, site_records.update, self.row, "Time Off", "TO-1", "t1",
                              json.dumps({"docstatus": "1"}))
            self.employees = []
            self.assertRaises(PermissionError, site_records.update, self.row, "Time Off", "TO-1", "t1",
                              json.dumps({"reason": "x"}))
        doc.save.assert_not_called()
        doc.submit.assert_not_called()


if __name__ == "__main__":
    unittest.main()

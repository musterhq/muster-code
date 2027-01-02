import sys
import unittest
from pathlib import Path
from types import SimpleNamespace as Row
from unittest.mock import MagicMock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
frappe = sys.modules["frappe"] = MagicMock()
frappe.whitelist = lambda **kw: lambda fn: fn
frappe.PermissionError = PermissionError
frappe.DuplicateEntryError = type("DuplicateEntryError", (Exception,), {})
from muster_enterprise import inbox_task as flow

ITEM = dict(id="item-1", source="Agent", origin="Gmail", title="raw mail subject", detail="secret body")


class InboxTask(unittest.TestCase):
    def setUp(self):
        frappe.reset_mock()
        # Each test owns its lock, including any simulated revocation on entry.
        frappe.cache.lock.return_value = MagicMock()
        frappe.session.user = "buyer"
        frappe.conf = {"muster_inbox_task_execution": {"enabled": True}}
        frappe.throw.side_effect = ValueError
        self.site = Row(site_id="S1", oauth_client="oc")
        self.used = 0
        self.oauth = MagicMock()
        self.oauth.user_has_allowed_role.return_value = True
        self.rows, self.tasks, self.inserted = {}, [], []
        self.api = flow.api = MagicMock()
        self.api.deny.side_effect = PermissionError
        self.api.access.side_effect = lambda w, v: (self.site, frappe.session.user, Row(name=w))
        self.api.agent_available.return_value = True
        self.api._thread.return_value = "thread-key"
        self.dest = Row(name="dest", allow_agent=1, allow_projects=1, allow_records=1, daily_budget=100, chat_access="workspace", agent_name="Ops Staff",
                        erp_project="P1", read_only=0, agent_avatar="robot")
        self.api.workspaces.side_effect = lambda user: [self.dest]
        flow.inbox = MagicMock()
        flow.inbox.list_items.side_effect = lambda w: dict(rows=[dict(ITEM)])
        flow.panels = MagicMock()
        flow.panels.allowed.return_value = ["Task"]
        self.project = {"name": "P1"}
        sys.modules["muster_enterprise.projects"] = MagicMock(assigned=lambda row: self.project)
        sys.modules["muster_enterprise.agent"] = MagicMock(consumed_units=lambda user, ws, *lane: self.used)
        import muster_enterprise
        muster_enterprise.agent = sys.modules["muster_enterprise.agent"]
        sys.modules["muster_enterprise.google_events"] = self.google = MagicMock()
        self.google.eligible.return_value = True
        frappe.has_permission.return_value = True
        frappe.get_list.side_effect = lambda dt, filters, **kw: (
            [filters["name"]] if filters["name"] in self.tasks and filters.get("project") == "P1" else [])
        frappe.db.get_value.side_effect = self.lookup
        frappe.get_doc.side_effect = self.doc

    def lookup(self, dt, filters, fields, as_dict=False, for_update=False):
        row = self.rows.get(filters["name"])
        return row if row and row.employee == filters["employee"] else None

    def doc(self, data, name=None):
        if data == "OAuth Client":
            return self.oauth
        doc = MagicMock()
        def insert(**kw):
            self.inserted.append((data, kw))
            if data["doctype"] == "Task":
                doc.name = "TASK-1"
                self.tasks.append("TASK-1")
            else:
                self.rows[data["source_key"]] = Row(modified="now", **data)
        doc.insert.side_effect = insert
        return doc

    def call(self, start="1", title="Follow up supplier", target="dest"):
        return flow.run("north", "item-1", target, title, start)

    def test_preview_has_no_writes(self):
        out = self.call("0")
        self.assertEqual(out["rows"][0]["state"], "proposal")
        self.assertEqual(self.inserted, [])
        frappe.cache.lock.assert_not_called()

    def test_confirm_creates_task_once_and_retry_is_idempotent(self):
        out = self.call()
        again = self.call(title="Other title")
        self.assertEqual(out, again)
        self.assertEqual(out["rows"][0]["state"], "queued")
        task = [d for d, kw in self.inserted if d["doctype"] == "Task"]
        self.assertEqual(task, [dict(doctype="Task", subject="Follow up supplier", project="P1", status="Open")])
        self.assertEqual(self.inserted[0][1], {})
        self.assertNotIn("secret", str(self.api._insert.call_args))
        self.assertIn("TASK-1", self.api._insert.call_args[0][2])
        self.assertTrue(all(isinstance(v, str) for v in out["rows"][0].values()))
        key = flow.key("S1", "buyer", "north", "item-1")
        self.assertEqual(len(key), 64)
        self.assertEqual(list(self.rows), [key])

    def test_key_ignores_target_and_title(self):
        self.call()
        self.assertEqual(self.call(target="other", title="New")["rows"][0]["target"], "dest")
        self.dest.name = "other"
        with self.assertRaises(PermissionError):
            self.call(target="other")

    def test_duplicate_race_rolls_back(self):
        frappe.get_doc.side_effect = lambda d, *a: self.oauth if d == "OAuth Client" else (_ for _ in ()).throw(frappe.DuplicateEntryError())
        with self.assertRaises(PermissionError):
            self.call()
        frappe.db.rollback.assert_called_with(save_point="muster_inbox_task")

    def test_disabled_flag_blocks(self):
        frappe.conf = {"muster_inbox_task_execution": {"enabled": "true"}}
        self.assertEqual(self.call()["rows"][0]["state"], "blocked")
        self.assertEqual(self.inserted, [])

    def test_stale_item_or_grant_denied(self):
        self.google.eligible.return_value = False
        with self.assertRaises(PermissionError):
            self.call()
        self.google.eligible.return_value = True
        flow.inbox.list_items.side_effect = lambda w: dict(rows=[])
        with self.assertRaises(PermissionError):
            self.call("0")

    def test_non_agent_origin_denied(self):
        flow.inbox.list_items.side_effect = lambda w: dict(rows=[dict(ITEM, origin="Notification")])
        with self.assertRaises(PermissionError):
            self.call("0")

    def test_destination_requirements(self):
        self.dest.allow_records = 0
        with self.assertRaises(PermissionError):
            self.call("0")
        self.dest.allow_records, self.dest.daily_budget = 1, 0
        with self.assertRaises(PermissionError):
            self.call("0")
        self.dest.daily_budget = 100
        for attr, value in (("chat_access", "read-only"), ("erp_project", "P2")):
            old = getattr(self.dest, attr)
            setattr(self.dest, attr, value)
            with self.assertRaises(PermissionError):
                self.call("0")
            setattr(self.dest, attr, old)

    def test_budget_needs_32_units_for_destination(self):
        self.used = 68
        self.assertEqual(self.call("0")["rows"][0]["state"], "proposal")
        self.used = 69
        with self.assertRaises(PermissionError):
            self.call("0")
        with self.assertRaises(PermissionError):
            self.call()
        self.assertEqual(self.inserted, [])

    def test_empty_title_preview_uses_safe_generic_title(self):
        row = self.call("0", title="  ")["rows"][0]
        self.assertEqual((row["state"], row["title"], row["target"]), ("proposal", "Follow up on Gmail request", "dest"))
        self.assertNotIn("raw mail", str(row))
        self.assertEqual(self.inserted, [])

    def test_confirm_requires_explicit_title(self):
        with self.assertRaises(ValueError):
            self.call(title="")
        self.assertEqual(self.inserted, [])

    def test_unsafe_html_rejected(self):
        for bad in ("<b>x</b>", "a &amp; b", "javascript:alert(1)", "x\x00y"):
            with self.assertRaises(ValueError):
                self.call("0", title=bad)
        self.assertEqual(self.inserted, [])

    def test_staff_title_in_chat_and_real_project(self):
        self.call()
        self.assertIn("Ops Staff", self.api._insert.call_args[0][2])
        self.project = None
        with self.assertRaises(PermissionError):
            self.call("0")

    def test_existing_row_rechecks_destination(self):
        self.call()
        self.api.workspaces.side_effect = lambda user: []
        with self.assertRaises(PermissionError):
            self.call("0", title="", target="")
        self.api.workspaces.side_effect = lambda user: [self.dest]
        frappe.has_permission.side_effect = lambda dt, *a, **kw: dt != "Project"
        with self.assertRaises(PermissionError):
            self.call("0", title="", target="")
        frappe.has_permission.side_effect = None
        self.oauth.user_has_allowed_role.return_value = False
        with self.assertRaises(PermissionError):
            self.call("0", title="", target="")
        self.oauth.user_has_allowed_role.return_value = True
        frappe.conf = {}
        with self.assertRaises(PermissionError):
            self.call("0", title="", target="")
        frappe.conf = {"muster_inbox_task_execution": {"enabled": True}}
        self.dest.erp_project = self.project["name"] = "P2"
        with self.assertRaises(PermissionError):
            self.call("0", title="", target="")
        self.dest.erp_project = self.project["name"] = "P1"
        self.google.eligible.return_value = False
        with self.assertRaises(PermissionError):
            self.call("0", title="", target="")

    def test_lock_refreshes_snapshot_and_rechecks(self):
        events = []
        frappe.db.rollback.side_effect = lambda **kw: events.append(("rollback", kw))
        lock = MagicMock()
        def enter(*a):
            events.append(("lock",))
            self.used = 90
        lock.__enter__.side_effect = enter
        frappe.cache.lock.return_value = lock
        with self.assertRaises(PermissionError):
            self.call()
        self.assertEqual(self.inserted, [])
        self.assertEqual(events[:2], [("lock",), ("rollback", {})])
        self.used = 0
        lock.__enter__.side_effect = lambda *a: self.google.eligible.configure_mock(return_value=False)
        with self.assertRaises(PermissionError):
            self.call()
        self.assertEqual(self.inserted, [])

    def test_failure_rolls_back_and_repeat_confirms_same_task(self):
        self.api._touch_chat.side_effect = RuntimeError("boom")
        with self.assertRaises(RuntimeError):
            self.call()
        frappe.db.rollback.assert_called_with(save_point="muster_inbox_task")
        self.assertEqual(self.rows, {})
        self.api._touch_chat.side_effect = None
        self.tasks.clear()
        first = self.call()
        second = self.call()
        self.assertEqual(first, second)
        self.assertEqual(first["rows"][0]["task"], "TASK-1")
        self.assertEqual(len(self.rows), 1)

    def test_noop_poll_and_bad_input(self):
        self.assertEqual(self.call("0", title="", target="")["rows"], [])
        with self.assertRaises(PermissionError):
            self.call("yes")
        with self.assertRaises(ValueError):
            self.call(title="x" * 116)

    def test_cross_user_and_unreadable_task(self):
        self.call()
        frappe.session.user = "other"
        self.assertEqual(self.call("0", title="", target="")["rows"], [])
        frappe.session.user = "buyer"
        self.tasks.clear()
        with self.assertRaises(PermissionError):
            self.call("0")

    def routes(self, routes):
        frappe.conf = {"muster_inbox_task_execution": {"enabled": True, "routes": routes}}

    def assertBlocked(self, out):
        self.assertEqual(out["rows"][0]["state"], "blocked")
        self.assertEqual(out["rows"][0]["task"], "")
        self.assertEqual(self.inserted, [])
        frappe.cache.lock.assert_not_called()

    APPROVED = dict(employee="buyer", source_workspace="north", source_item="item-1", workspace="dest")

    def test_route_approved_binding_creates_and_is_idempotent(self):
        self.routes([dict(self.APPROVED)])
        self.assertEqual(self.call("0")["rows"][0]["state"], "proposal")
        first = self.call()
        self.assertEqual(first["rows"][0]["task"], "TASK-1")
        self.assertEqual(self.call(), first)
        self.routes([])
        self.assertEqual(self.call("0", title="", target="")["rows"][0]["task"], "TASK-1")
        self.assertEqual(len(self.rows), 1)

    def test_route_private_item_mismatch_blocked(self):
        for other in (dict(source_item="item-2"), dict(source_workspace="south"), dict(employee="other")):
            frappe.cache.lock.reset_mock()
            self.routes([dict(self.APPROVED, **other)])
            self.assertBlocked(self.call("0"))
            self.assertBlocked(self.call())

    def test_route_target_mismatch_blocked_not_redirected(self):
        self.routes([dict(self.APPROVED, workspace="elsewhere")])
        out = self.call("0")
        self.assertBlocked(out)
        self.assertNotEqual(out["rows"][0]["target"], "elsewhere")
        self.assertBlocked(self.call())

    def test_route_ambiguous_empty_or_malformed_blocked(self):
        for routes in ([dict(self.APPROVED), dict(self.APPROVED, workspace="other")],
                       [dict(self.APPROVED), dict(self.APPROVED)], [], None, "dest", {"buyer": "dest"},
                       [dict(self.APPROVED), "junk"], [dict(self.APPROVED, workspace=None)]):
            self.routes(routes)
            self.assertBlocked(self.call("0"))
            self.assertBlocked(self.call())

    def test_route_disabled_blocked(self):
        frappe.conf = {"muster_inbox_task_execution": {"enabled": False, "routes": [dict(self.APPROVED)]}}
        self.assertBlocked(self.call("0"))
        self.assertBlocked(self.call())

    def test_route_rechecked_inside_lock(self):
        self.routes([dict(self.APPROVED)])
        lock = MagicMock()
        lock.__enter__.side_effect = lambda *a: self.routes([dict(self.APPROVED, workspace="elsewhere")])
        frappe.cache.lock.return_value = lock
        out = self.call()
        self.assertEqual(out["rows"][0]["state"], "blocked")
        self.assertEqual(self.inserted, [])


if __name__ == "__main__":
    unittest.main()

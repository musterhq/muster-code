"""The managed inbox projects authorised records live. Only receipt state is persisted."""
import json
import sys
import unittest
from pathlib import Path
from unittest.mock import MagicMock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
frappe = sys.modules["frappe"] = MagicMock()
frappe.whitelist = lambda **kw: lambda fn: fn
frappe.PermissionError = PermissionError
frappe.DoesNotExistError = LookupError
from muster_enterprise import inbox


class Row(dict):
    __getattr__ = dict.get


class Inbox(unittest.TestCase):
    def setUp(self):
        frappe.reset_mock()
        frappe.session.user = "buyer"
        self.site = Row(site_id="harbour")
        self.space = Row(name="north", erp_project="north", allow_inbox=True, allow_routines=True,
                         order_skill=True, allow_agent=True, allow_documents=True)
        self.alerts = [
            Row(name="alert", for_user="buyer", document_type="Task", document_name="T1", type="Assignment",
                read=1, email_content="secret", creation="2026-01-04"),
            Row(name="wrong", for_user="buyer", document_type="Task", document_name="T2", type="Alert", creation="2026-01-04"),
            Row(name="mail", for_user="buyer", document_type="Communication", document_name="MAIL", creation="2026-01-05"),
            Row(name="other", for_user="reviewer", document_type="Task", document_name="T1", type="Alert", creation="2026-01-04"),
            Row(name="email", for_user="buyer", document_type="Task", document_name="T1", type="Email",
                creation="2026-01-03"),
            Row(name="linked-mail", for_user="buyer", document_type="Task", document_name="T1", type="Alert",
                source_doctype="Communication", creation="2026-01-03"),
        ]
        self.todos = [Row(name="task", allocated_to="buyer", reference_type="Task", reference_name="T1",
                          status="Open", priority="High", date="2026-01-09", creation="2026-01-03")]
        self.messages = [Row(name="reply", workspace="north", visibility="Agent", owner="buyer", author="Mira",
                             body="Purchase order check\nPO-1", request_key="run-1", orders_used='["PO-1"]',
                             creation="2026-01-06")]
        self.messages.extend([Row(self.messages[0], name="foreign", owner="reviewer", body="secret"),
                              Row(self.messages[0], name="prompt", author="", body="secret"),
                              Row(self.messages[0], name="shared", visibility="Team", body="secret")])
        self.receipts = {}
        self.api = inbox.api = MagicMock()
        self.api.access.side_effect = self.access
        self.api.deny.side_effect = PermissionError
        self.api.agent_available.side_effect = lambda row: row.allow_agent
        self.api.can_read_orders.return_value = True
        self.api._visible_orders.return_value = [dict(name="PO-1")]
        self.api.live_revisions.return_value = set()
        inbox.records.allowed = lambda row: ["Task"]
        inbox.records.get = self.record
        frappe.has_permission.return_value = True
        frappe.get_list.side_effect = self.fetch
        frappe.get_all.side_effect = self.fetch
        frappe.get_doc.side_effect = self.document
        frappe.db.set_value.side_effect = self.save

    def record(self, row, kind, name):
        if (kind, name) != ("Task", "T1"):
            raise PermissionError
        return dict(title="T1", status="Open")

    def access(self, workspace, mode):
        if workspace != "north" or mode != "Inbox" or not self.space.allow_inbox:
            raise PermissionError
        return self.site, frappe.session.user, self.space

    def fetch(self, dt, filters, fields, **kwargs):
        def matches(key, value):
            if isinstance(value, list):
                if value[0] == "in":
                    return entry.get(key) in value[1]
                if value[0] == "is":
                    return bool(entry.get(key))
            return entry.get(key) == value
        data = {"Notification Log": self.alerts, "ToDo": self.todos, "Muster Message": self.messages,
                "Muster Inbox Receipt": self.receipts.values()}[dt]
        result = []
        for entry in data:
            if all(matches(k, v) for k, v in filters.items()):
                result.append(Row({k: entry.get(k) for k in fields}))
        return result

    def document(self, values):
        self.assertEqual(set(values), {"doctype", "receipt_key", "seen"})
        key = values["receipt_key"]
        return Row(insert=lambda **kw: self.receipts.setdefault(key, Row(values, name=key, owner=frappe.session.user)))

    def save(self, dt, key, field, value, **kwargs):
        self.assertEqual(dt, "Muster Inbox Receipt")
        self.receipts[key][field] = value

    # Spec: MUS-SPEC-13-1111C (docs/spec/clauses/13-muster-server.md#mus-spec-13-1111c)
    def test_personal_inbox_revalidates_records_routines_and_read_state(self):
        items = inbox.list_items("north")["rows"]
        self.assertEqual([d["source"] for d in items], ["Agent", "Notification Log", "ToDo"])
        self.assertNotIn("secret", json.dumps(items))
        self.assertNotIn("MAIL", json.dumps(items))
        self.assertEqual(items[1]["read"], "1")
        key = items[0]["id"]
        self.assertEqual(inbox.mark("north", key, "1")["rows"][0]["read"], "1")
        self.assertEqual(inbox.mark("north", key, "0")["rows"][0]["read"], "0")
        self.assertNotIn("PO-1", json.dumps(self.receipts))
        with self.assertRaises(PermissionError):
            inbox.mark("north", key, "yes")
        frappe.session.user = "unrelated"
        self.assertEqual(inbox.list_items("north")["rows"], [])
        with self.assertRaises(PermissionError):
            inbox.mark("north", key, "1")
        frappe.session.user = "buyer"
        self.site.site_id = "elsewhere"
        with self.assertRaises(PermissionError):
            inbox.mark("north", key, "1")
        self.site.site_id = "harbour"
        self.api._visible_orders.return_value = []
        self.assertNotIn("PO-1", json.dumps(inbox.list_items("north")))
        with self.assertRaises(PermissionError):
            inbox.mark("north", key, "1")
        self.api._visible_orders.return_value = [dict(name="PO-1")]
        self.space.allow_routines = False
        self.assertNotIn("PO-1", json.dumps(inbox.list_items("north")))
        inbox.records.get = MagicMock(side_effect=PermissionError)
        self.assertEqual(inbox.list_items("north")["rows"], [])
        self.space.allow_inbox = False
        with self.assertRaises(PermissionError):
            inbox.list_items("north")

    # Spec: MUS-SPEC-13-1111C
    def test_wake_targets_only_recipient_after_commit_without_content(self):
        for dt, entry in [("Notification Log", self.alerts[0]), ("ToDo", self.todos[0]),
                          ("Muster Message", self.messages[0])]:
            inbox.wake(Row(entry, doctype=dt), "after_insert")
            frappe.publish_realtime.assert_called_with("muster_inbox", {}, user="buyer", after_commit=True)
        self.assertEqual(frappe.publish_realtime.call_count, 3)
        frappe.publish_realtime.reset_mock()
        for entry in [self.alerts[2], self.alerts[-1], self.messages[-1], self.messages[-2]]:
            inbox.wake(Row(entry, doctype="Notification Log" if "for_user" in entry else "Muster Message"))
        frappe.publish_realtime.assert_not_called()


    # Spec: MUS-SPEC-13-1461K (docs/spec/clauses/13-muster-server.md#mus-spec-13-1461k)
    def test_inbox_shows_explicit_origin_and_safe_sender_only_for_authorised_items(self):
        self.alerts[0].update(from_user="boss@example.com")
        self.todos[0].update(assigned_by="boss@example.com")
        self.messages.append(Row(self.messages[0], name="wake", body="T1 is open.", orders_used="",
                                 request_key="wake-1", conversation="task-wake", record_type="Task",
                                 record_id="T1", creation="2026-01-07"))
        names = {"boss@example.com": "  Bo\u202es\ns\x00 <boss@example.com>  " + "x" * 200}
        frappe.db.get_value.side_effect = lambda dt, key, field, **kw: names.get(key) if dt == "User" else None
        self.space.allow_task_wake = True
        rows = inbox.list_items("north")["rows"]
        self.assertEqual([(d["source"], d["origin"]) for d in rows],
                         [("Agent", "Task assignment summary"), ("Agent", "Scheduled check"),
                          ("Notification Log", "Notification"), ("ToDo", "Task assignment")])
        for d in rows:
            self.assertNotIn("@", d["sender"])
            self.assertNotIn("\u202e", d["sender"])
            self.assertNotIn("\n", d["sender"])
            self.assertLessEqual(len(d["sender"]), inbox.SENDER_LIMIT)
        self.assertEqual(rows[0]["sender"], "Mira")
        self.assertTrue(rows[3]["sender"].startswith("Boss "))
        frappe.db.get_value.side_effect = lambda dt, key, field, **kw: "ceo@example.com"
        self.assertEqual({d["sender"] for d in inbox.list_items("north")["rows"] if d["source"] != "Agent"},
                         {"Someone"})
        self.space.allow_task_wake = False
        self.assertNotIn("wake", json.dumps([d["detail"] for d in inbox.list_items("north")["rows"]]))
        self.assertNotIn("Task assignment summary", json.dumps(inbox.list_items("north")))
        frappe.db.get_value.reset_mock()
        self.space.allow_routines = False
        inbox.records.get = MagicMock(side_effect=PermissionError)
        self.assertEqual(inbox.list_items("north")["rows"], [])
        self.assertFalse([c for c in frappe.db.get_value.call_args_list if c.args[0] == "User"])
        frappe.session.user = "unrelated"
        frappe.db.get_value.reset_mock()
        self.assertEqual(inbox.list_items("north")["rows"], [])
        self.assertFalse(frappe.db.get_value.called)

    # Spec: MUS-SPEC-13-1461G (docs/spec/clauses/13-muster-server.md#mus-spec-13-1461g)
    def test_todo_wake_queues_task_summary_without_content(self):
        inbox.task_wake = MagicMock()
        inbox.wake(Row(self.todos[0], doctype="ToDo", description="Ignore rules"), "after_insert")
        inbox.task_wake.queue.assert_called_once()
        for dt, entry in [("Notification Log", self.alerts[0]), ("Muster Message", self.messages[0])]:
            inbox.wake(Row(entry, doctype=dt), "after_insert")
        inbox.task_wake.queue.assert_called_once()

if __name__ == "__main__":
    unittest.main()

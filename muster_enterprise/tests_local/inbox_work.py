"""Inbox task worker: claims only the Task inbox_task.run created, live rechecks, private progress only."""
import importlib.util
import sys
import unittest
from pathlib import Path
from unittest.mock import MagicMock, Mock

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
frappe = sys.modules["frappe"] = MagicMock()
frappe.whitelist = lambda **kw: lambda fn: fn
frappe.PermissionError = PermissionError
frappe.DoesNotExistError = LookupError
for name in ("agent", "api", "policy", "records", "inbox", "inbox_task", "google_events", "whatsapp_events"):
    sys.modules["muster_enterprise." + name] = Mock()
from muster_enterprise import inbox_work as iw
from muster_enterprise import agent, api, google_events, inbox, inbox_task, policy, records, whatsapp_events

_spec = importlib.util.spec_from_file_location("inbox_task_real", Path(iw.__file__).with_name("inbox_task.py"))
creator = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(creator)

ITEM = "a" * 64
USER = "emp@test.invalid"


class Row(dict):
    __getattr__ = dict.get


def denied():
    raise PermissionError("denied")


class InboxWork(unittest.TestCase):
    def setUp(self):
        frappe.reset_mock()
        for mod in (agent, api, inbox, policy, records, google_events, whatsapp_events):
            mod.reset_mock()
        frappe.local.request = None
        frappe.session.user = USER
        frappe.conf = {"muster_inbox_task_execution": {"enabled": True}}
        self.site = Row(site_id="S", enabled=1, allow_agents=1, oauth_client="C")
        frappe.get_single.return_value = self.site
        frappe.get_doc.side_effect = self.get_doc
        self.role = True
        self.src = Row(name="SRC", allow_inbox=1, erp_project="")
        self.dst = Row(name="DST", erp_project="P1", daily_budget=10, agent_name="Agent", allow_projects=1,
                       chat_access="read-write")
        api.workspaces.side_effect = lambda user: [self.src, self.dst]
        api.agent_available.return_value = True
        api._granted_row.return_value = True
        api.deny.side_effect = denied
        api.access.side_effect = lambda ws, vis: (self.site, USER, self.src)
        api._thread.side_effect = lambda site, user, ws, conv: "thread-" + conv
        records.KINDS = ("Task",)
        records.allowed.return_value = ["Task"]
        records.get.return_value = {"name": "T1"}
        agent.consumed_units.return_value = 0
        policy.request_key.return_value = "k" * 64
        inbox.EVENT_ORIGINS = (("event-gmail:", "Gmail"),)
        inbox._replies.side_effect = lambda *a: iter([{"id": ITEM, "origin": "Gmail"}])
        inbox_task.ORIGINS = creator.ORIGINS
        google_events.eligible.return_value = True
        whatsapp_events.eligible.return_value = True
        frappe.db.get_value.side_effect = self.get_value
        frappe.db.exists.return_value = False
        frappe.db.set_value.side_effect = lambda dt, name, values: self.record.update(values)
        frappe.has_permission.return_value = True
        frappe.has_permission.side_effect = None
        self.record = None
        self.task = Row(name="T1", project="P1", status="Open", subject="Fix leak", owner=USER)
        self.task.insert = Mock()
        self.task.save = Mock()

    def get_doc(self, arg, name=None):
        if arg == "OAuth Client":
            return Mock(user_has_allowed_role=Mock(return_value=self.role))
        if arg == "Task" or (isinstance(arg, dict) and arg.get("doctype") == "Task"):
            return self.task
        doc = Mock(name="doc")
        doc.name = arg["source_key"]
        doc.as_dict.return_value = dict(arg, modified="now")
        return doc

    def get_value(self, doctype, filters, fields=None, **kw):
        if doctype == "User":
            return 1
        if doctype == iw.DOCTYPE:
            if self.record and filters.get("employee") == self.record["employee"]:
                return Row(self.record)
            return None
        return None

    def queued(self, **over):
        self.record = dict(name="k" * 64, employee=USER, source_workspace="SRC", source_item=ITEM,
                           workspace="DST", task="T1", conversation="c-1", origin="Gmail", title="Fix leak",
                           state="queued", stage="confirmed", result="", modified="now")
        self.record.update(over)

    def task_creations(self):
        return [c for c in frappe.get_doc.call_args_list
                if isinstance(c.args[0], dict) and c.args[0].get("doctype") == "Task"]

    def test_no_duplicate_whitelisted_endpoint_or_runner(self):
        self.assertFalse(hasattr(iw, "inbox_task") and callable(getattr(iw, "inbox_task", None))
                         and iw.inbox_task is not inbox_task)
        self.assertFalse(hasattr(iw, "run"))

    def test_confirmed_flow_creates_exactly_one_task_and_claim_creates_zero(self):
        frappe.db.savepoint.reset_mock()
        api._avatar.return_value = None
        creator._create(self.site, USER, "SRC", ITEM, {"origin": "Gmail"}, self.dst, "P1", "Fix leak", "k" * 64)
        self.assertEqual(len(self.task_creations()), 1)
        self.task.insert.assert_called_once_with()
        self.queued()
        frappe.get_doc.reset_mock()
        self.assertEqual(iw.claim("k" * 64)["state"], "running")
        self.assertEqual(iw.claim("k" * 64)["state"], "running")
        self.assertEqual(self.task_creations(), [])
        self.task.insert.assert_called_once_with()

    def test_claim_once_moves_existing_task_to_working_and_posts_privately(self):
        self.queued()
        row = iw.claim("k" * 64)
        self.assertEqual((row["state"], row["task"]), ("running", "T1"))
        self.assertEqual(self.task.status, "Working")
        self.task.save.assert_called_once_with()
        self.task.insert.assert_not_called()
        self.assertEqual(self.task_creations(), [])
        frappe.db.set_value.assert_called_once()
        self.assertNotIn("task", frappe.db.set_value.call_args.args[2])
        args = api._insert.call_args
        self.assertEqual((args.args[0], args.args[1], args.kwargs["conversation"]), ("DST", "Agent", "thread-c-1"))
        self.assertTrue(args.args[2].startswith("Agensh · Lead · Running\n\n"))
        self.assertEqual(args.args[4], "Lead")
        api._insert.reset_mock()
        self.assertEqual(iw.claim("k" * 64)["state"], "running")
        api._insert.assert_not_called()
        self.task.save.assert_called_once_with()
        self.assertTrue(frappe.db.get_value.call_args_list[-1].kwargs.get("for_update"))

    def test_claim_blocks_without_creating_when_task_missing_edited_or_foreign(self):
        cases = (dict(task=""), dict(title="Other title"))
        for over in cases:
            self.queued(**over)
            self.assertEqual(iw.claim("k" * 64)["state"], "blocked")
        for field, value in (("owner", "other@test.invalid"), ("status", "Working"), ("status", "Completed"),
                             ("project", "OTHER"), ("subject", "Edited")):
            self.setUp()
            self.task[field] = value
            self.queued()
            self.assertEqual(iw.claim("k" * 64)["state"], "blocked")
            self.task.save.assert_not_called()
            self.assertNotEqual(self.task.status, "Working" if field != "status" else None)
        self.setUp()
        frappe.has_permission.side_effect = lambda dt, perm, **kw: perm != "write"
        self.queued()
        self.assertEqual(iw.claim("k" * 64)["state"], "blocked")
        self.setUp()
        frappe.get_doc.side_effect = lambda arg, name=None: (_ for _ in ()).throw(LookupError()) \
            if arg == "Task" else self.get_doc(arg, name)
        self.queued()
        self.assertEqual(iw.claim("k" * 64)["state"], "blocked")
        self.assertEqual(self.task_creations(), [])
        self.task.insert.assert_not_called()
        self.task.save.assert_not_called()
        api._insert.assert_not_called()

    def test_claim_blocks_when_save_refused(self):
        self.queued()
        self.task.save.side_effect = PermissionError("no")
        row = iw.claim("k" * 64)
        self.assertEqual(row["state"], "blocked")
        self.task.insert.assert_not_called()
        api._insert.assert_not_called()

    def test_claim_rechecks_source_destination_flag_role_and_budget(self):
        revocations = (
            lambda: setattr(google_events.eligible, "return_value", False),
            lambda: self.dst.update(chat_access="read-only"),
            lambda: self.dst.update(read_only=1),
            lambda: self.dst.update(allow_projects=0),
            lambda: setattr(frappe, "conf", {"muster_inbox_task_execution": {"enabled": "true"}}),
            lambda: setattr(self, "role", False),
            lambda: setattr(agent.consumed_units, "return_value", 10),
        )
        for revoke in revocations:
            self.setUp()
            revoke()
            self.queued()
            self.assertEqual(iw.claim("k" * 64)["state"], "blocked")
            self.task.save.assert_not_called()
            self.assertEqual(self.task_creations(), [])
        self.setUp()
        whatsapp_events.eligible.return_value = False
        self.queued(origin="WhatsApp")
        inbox._replies.side_effect = lambda *a: iter([{"id": ITEM, "origin": "WhatsApp"}])
        inbox.EVENT_ORIGINS = (("event-whatsapp:", "WhatsApp"),)
        self.assertEqual(iw.claim("k" * 64)["state"], "blocked")
        whatsapp_events.eligible.assert_called_with(USER, "SRC", "whatsapp")

    def test_background_only_identity(self):
        self.queued()
        frappe.local.request = object()
        with self.assertRaises(PermissionError):
            iw.claim("k" * 64)
        frappe.local.request = None
        for user in ("Guest", "other@test.invalid"):
            frappe.session.user = user
            with self.assertRaises(PermissionError):
                iw.claim("k" * 64)
        self.task.insert.assert_not_called()
        self.task.save.assert_not_called()

    def test_claim_blocks_when_access_revoked(self):
        self.queued()
        api._granted_row.return_value = False
        self.assertEqual(iw.claim("k" * 64)["state"], "blocked")
        self.task.insert.assert_not_called()
        self.task.save.assert_not_called()

    def test_progress_only_running_and_final_attaches_task(self):
        self.queued()
        self.assertEqual(iw.progress("k" * 64, "Step")["state"], "queued")
        self.queued(state="running", task="T1")
        self.task["status"] = "Working"
        row = iw.progress("k" * 64, "Ready for review", "Evidence: photo", state="review")
        self.assertEqual(row["state"], "review")
        self.assertEqual(api._insert.call_args.args[6], {"record_type": "Task", "record_id": "T1"})
        self.assertEqual(self.task.status, "Working")
        self.task.save.assert_not_called()
        self.task.insert.assert_not_called()
        with self.assertRaises(PermissionError):
            iw.progress("k" * 64, "x", state="closed")

    def test_progress_author_is_safe_role_from_stage(self):
        self.queued(state="running", task="T1")
        iw.progress("k" * 64, "Agensh · QA · Running", "Checking evidence")
        args = api._insert.call_args.args
        self.assertEqual(args[4], "QA")
        self.assertEqual(args[2], "Agensh · QA · Running\n\nChecking evidence")
        for stage in ("Agensh · Site quality · Checked", "Agensh · Reviewer · Ready for review"):
            iw.progress("k" * 64, stage)
            self.assertEqual(api._insert.call_args.args[4], stage.split(" · ")[1])
        for stage in ("Agensh · Admin · Running", "Agensh · QA · Approved", "QA · Running", "Agensh · QA"):
            iw.progress("k" * 64, stage)
            self.assertEqual(api._insert.call_args.args[4], "Agent")

    def test_progress_blocks_when_task_leaves_project(self):
        self.queued(state="running", task="T1")
        self.task["project"] = "OTHER"
        self.assertEqual(iw.progress("k" * 64, "Step")["state"], "blocked")
        api._insert.assert_not_called()


if __name__ == "__main__":
    unittest.main()

"""Approved Open -> Working Task transition: config gate, both thread command forms, server-side start().

Spec: ../THREAD_ACTIONS.md (thread status edits stay banned except the configured Open -> Working route).
"""
import json
import sys
import unittest
from pathlib import Path
from unittest.mock import MagicMock, Mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
frappe = sys.modules["frappe"] = MagicMock()
frappe.PermissionError = PermissionError


class Timestamp(Exception):
    pass


class Invalid(Exception):
    pass


frappe.TimestampMismatchError, frappe.ValidationError = Timestamp, Invalid
for name in ("api", "records", "site_records", "thread_mcp", "thread_flow"):
    sys.modules["muster_enterprise." + name] = Mock()
api, records = sys.modules["muster_enterprise.api"], sys.modules["muster_enterprise.records"]
site_records, mcp = sys.modules["muster_enterprise.site_records"], sys.modules["muster_enterprise.thread_mcp"]
sys.modules["muster_enterprise.thread_flow"].claims.return_value = False
import muster_enterprise
for name in ("api", "records", "site_records", "thread_mcp", "thread_flow"):
    setattr(muster_enterprise, name, sys.modules["muster_enterprise." + name])
from muster_enterprise import task_transition as tt, thread_actions as ta

USER, WS, TARGET, TASK = "me@test.invalid", "WS-A", "WS-B", "TASK-0001"
EDITOR = json.dumps([dict(key="subject", label="Subject", type="Data", value="x"),
                     dict(key="status", label="Status", type="Select", value="Open")])


class Denied(Exception):
    pass


class Row(dict):
    __getattr__ = dict.get


def conf(**route):
    base = dict(employee=USER, workspace=WS, task=TASK, **{"from": "Open", "to": "Working"})
    base.update(route)
    return {"muster_task_transitions": dict(enabled=True, routes=[base])}


def record(status="Open", priority="High", name=TASK):
    return dict(rows=[dict(title=name, status=status, priority=priority, editor=EDITOR, updated="T1")])


class Base(unittest.TestCase):
    def setUp(self):
        frappe.conf = conf()
        frappe.session.user = USER
        self.calls = []
        self.reads = [record(), record("Working")]

        def call(user, workspace, method, fields):
            self.calls.append((workspace, method, fields))
            if method == "record":
                return self.reads.pop(0)
            return dict(rows=[self.result])
        self.result = dict(outcome="saved", old="Open", new="Working")
        mcp.call.side_effect = call

    def started(self):
        return [c for c in self.calls if c[1] == "start_task"]


class Gate(Base):
    def test_exact_route_only(self):
        self.assertTrue(tt.allowed(USER, WS, TASK))
        self.assertFalse(tt.allowed(USER, WS, TASK, new="Completed"))
        self.assertFalse(tt.allowed(USER, WS, "TASK-0002"))
        self.assertFalse(tt.allowed("other@test.invalid", WS, TASK))
        for bad in (conf(to="Completed"), conf(**{"from": "Working"}), {"muster_task_transitions": dict(enabled=False, routes=conf()["muster_task_transitions"]["routes"])}, {}):
            frappe.conf = bad
            self.assertFalse(tt.allowed(USER, WS, TASK))
        frappe.conf = conf()
        frappe.conf["muster_task_transitions"]["routes"][0]["extra"] = True
        self.assertFalse(tt.allowed(USER, WS, TASK))
        frappe.conf = conf()
        frappe.conf["muster_task_transitions"]["routes"] *= 2
        self.assertFalse(tt.allowed(USER, WS, TASK))


class Unscoped(Base):
    def setUp(self):
        super().setUp()
        ta.permitted = Mock(return_value=["Task"])

    def run_text(self, text):
        return ta.execute(USER, WS, text, lambda: True)

    def test_starts_and_rereads(self):
        reply = self.run_text(f"@muster set Task {TASK} status to Working")
        self.assertEqual(reply, f"Status changed from Open to Working for Task {TASK}. Priority unchanged (High).")
        self.assertEqual(self.started(), [(WS, "start_task", dict(record=TASK, base="T1"))])
        self.assertEqual([c[1] for c in self.calls], ["record", "start_task", "record"])

    def test_no_route_no_execution(self):
        frappe.conf = conf(task="TASK-0002")
        self.assertEqual(self.run_text(f"@muster set Task {TASK} status to Working"),
                         "Status can’t be changed from a thread.")
        self.assertEqual(self.started(), [])

    def test_completed_still_banned(self):
        reply = self.run_text(f"@muster set Task {TASK} status to Completed")
        self.assertEqual(reply, "Status can’t be changed from a thread.")
        self.assertEqual(self.started(), [])

    def test_not_open(self):
        self.reads = [record("Pending Review")]
        self.assertIn("isn’t Open", self.run_text(f"@muster set Task {TASK} status to Working"))
        self.assertEqual(self.started(), [])

    def test_no_writable_field(self):
        self.reads = [dict(rows=[dict(record()["rows"][0], editor=json.dumps([dict(key="status", type="Select")]))])]
        self.assertEqual(self.run_text(f"@muster set Task {TASK} status to Working"),
                         "Status can’t be changed from a thread.")
        self.assertEqual(self.started(), [])

    def test_stale_refused_error_and_unconfirmed(self):
        for result, expect in ((dict(outcome="stale"), "changed meanwhile"), (dict(outcome="refused"), "can’t be started"),
                               (dict(outcome="saved", old="Open", new="Completed"), "Couldn’t confirm")):
            self.calls, self.reads, self.result = [], [record()], result
            reply = self.run_text(f"@muster set Task {TASK} status to Working")
            self.assertIn(expect, reply)
            self.assertNotIn("Status changed", reply)
        self.calls, self.reads = [], [record(), record("Open")]
        self.result = dict(outcome="saved", old="Open", new="Working")
        self.assertIn("couldn’t confirm", self.run_text(f"@muster set Task {TASK} status to Working"))

    def test_mcp_error_never_succeeds(self):
        mcp.call.side_effect = [record(), RuntimeError("boom")]
        self.assertIn("Couldn’t confirm", self.run_text(f"@muster set Task {TASK} status to Working"))

    def test_guard_blocks_before_execution(self):
        self.assertEqual(ta.execute(USER, WS, f"@muster set Task {TASK} status to Working", lambda: False), ta.STOPPED)
        self.assertEqual(self.started(), [])


class Scoped(Base):
    def setUp(self):
        super().setUp()
        frappe.conf = conf(workspace=TARGET)
        ta.route = Mock(return_value=dict(workspace=TARGET, alias="Meridian", project="PROJ-1"))
        ta._task_allowed = Mock(return_value=True)

    def test_scoped_form(self):
        reply = ta.execute(USER, WS, f"@muster in Meridian set Task {TASK} status to Working", lambda: True)
        self.assertEqual(reply, f"Meridian: Status changed from Open to Working for Task {TASK}. Priority unchanged (High).")
        self.assertEqual(self.started(), [(TARGET, "start_task", dict(record=TASK, base="T1"))])

    def test_scoped_route_must_name_target_workspace(self):
        frappe.conf = conf()
        reply = ta.execute(USER, WS, f"@muster in Meridian set Task {TASK} status to Working", lambda: True)
        self.assertEqual(reply, "Meridian: Status can’t be changed from a thread.")
        self.assertEqual(self.started(), [])


class Doc:
    def __init__(self, status="Open", project="PROJ-1", modified="T1"):
        self.status, self.modified, self.values, self.saved = status, modified, dict(project=project, priority="High"), 0

    def get(self, key):
        return self.values.get(key)

    def check_permission(self, kind):
        pass

    def save(self):
        self.saved += 1


class Start(unittest.TestCase):
    def setUp(self):
        frappe.conf = conf()
        frappe.session.user = USER
        frappe.local.mcp_request = True
        frappe.has_permission.return_value = True
        field = Mock(options="Open\nWorking\nCompleted")
        frappe.get_meta.return_value = Mock(has_field=Mock(return_value=True), get_field=Mock(return_value=field))
        sys.modules["frappe.model"] = Mock(get_permitted_fields=Mock(return_value=["status", "subject"]))
        api.deny.side_effect = Denied
        site_records.form.return_value = [dict(key="subject")]
        records.allowed.return_value = ["Task"]
        self.row = Row(enabled=1, allow_records=1, allow_agent=1, allow_inbox=1)
        self.doc = Doc()
        self.after = Doc("Working")
        records.load.side_effect = [self.doc, self.after]

    def start(self, base="T1"):
        return tt.start(self.row, USER, WS, TASK, base)

    def test_saves_as_employee_and_rereads(self):
        result = self.start()
        self.assertEqual((result["outcome"], result["old"], result["new"], result["priority"]), ("saved", "Open", "Working", "High"))
        self.assertEqual((self.doc.status, self.doc.saved), ("Working", 1))

    def test_refusals_never_save(self):
        cases = [(lambda: setattr(self.doc, "status", "Working"), "refused"),
                 (lambda: site_records.form.__setattr__("return_value", []), "refused"),
                 (lambda: sys.modules["frappe.model"].get_permitted_fields.__setattr__("return_value", ["subject"]), "refused")]
        for change, outcome in cases:
            self.setUp()
            change()
            self.assertEqual(self.start()["outcome"], outcome)
            self.assertEqual(self.doc.saved, 0)
        self.setUp()
        self.assertEqual(self.start(base="T0")["outcome"], "stale")
        self.assertEqual(self.doc.saved, 0)

    def test_denied_without_scope(self):
        for change in (lambda: setattr(frappe.local, "mcp_request", None), lambda: frappe.conf.clear(),
                       lambda: self.row.update(chat_access="read-only"), lambda: self.row.update(allow_agent=0),
                       lambda: records.allowed.__setattr__("return_value", [])):
            self.setUp()
            change()
            with self.assertRaises(Denied):
                self.start()
            self.assertEqual(self.doc.saved, 0)

    def test_reread_must_show_working_and_same_project(self):
        for after in (Doc("Open"), Doc("Working", project="PROJ-2")):
            self.setUp()
            records.load.side_effect = [self.doc, after]
            with self.assertRaises(Denied):
                self.start()


if __name__ == "__main__":
    unittest.main()

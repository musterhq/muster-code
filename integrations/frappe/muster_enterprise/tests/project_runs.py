import json
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace as Row
from unittest.mock import MagicMock, Mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
frappe = sys.modules["frappe"] = MagicMock()
frappe.whitelist = lambda **kw: lambda fn: fn
frappe.PermissionError = PermissionError
frappe.DoesNotExistError = LookupError
from muster_enterprise import api, inbox_work, project_runs

CHAT = "123e4567-e89b-42d3-a456-426614174000"


def key(site, user, workspace, kind, parts):
    return "|".join([site, user, workspace, kind] + [str(p) for p in (parts if isinstance(parts, list) else [parts])])


class ProjectRuns(unittest.TestCase):
    def setUp(self):
        frappe.reset_mock()
        self.site = Row(site_id="S1")
        self.row = Row(name="north", erp_project="P1")
        self.doc = dict(name="Q1", employee="buyer", source_workspace="inbox", source_item="item-1", workspace="north",
                        task="T1", conversation=CHAT, origin="Gmail", title="Fix pump", state="running",
                        stage="Agensh · QA · Checked", result=None, modified="2026-12-27 10:00:00")
        self.messages = []
        self.api = project_runs.api = Mock(deny=Mock(side_effect=PermissionError("Not permitted")))
        self.api.access.return_value = (self.site, "buyer", self.row)
        self.api._thread.side_effect = lambda site, user, workspace, conversation: "thread:" + conversation
        self.api._agent_messages.side_effect = lambda *a, **kw: self.messages
        self.projects = project_runs.projects = Mock()
        self.records = project_runs.records = Mock()
        self.policy = project_runs.policy = Mock(request_key=Mock(side_effect=lambda s, u, w, k, p: key(s, u, w, k, p)))
        self.live = Mock(return_value=(self.site, Row(name="inbox"), self.row))
        project_runs.inbox_work = Mock(DOCTYPE=inbox_work.DOCTYPE, FIELDS=inbox_work.FIELDS, STATES=inbox_work.STATES,
                                       PROGRESS_STATES=inbox_work.PROGRESS_STATES, HEADING=inbox_work.HEADING,
                                       RESULT_LIMIT=inbox_work.RESULT_LIMIT, _live=self.live)
        frappe.db.get_value.side_effect = lambda dt, filters, fields, as_dict=False: self.doc

    def message(self, body, author, state="running", **kw):
        values = dict(body=body, author=author, creation="2026-12-27 09:00:00",
                      request_key=key("S1", "buyer", "north", "InboxTaskProgress", ["Q1", state, body]))
        values.update(kw)
        return values

    def test_whitelisted_endpoint_delegates(self):
        project_runs.run = Mock(return_value={"site_id": "S1", "rows": []})
        granted, api._granted = api._granted, Mock()
        try:
            self.assertEqual(api.project_run("north", "T1"), {"site_id": "S1", "rows": []})
            project_runs.run.assert_called_once_with("north", "T1")
            api._granted.assert_called_once_with("north", "project_orchestration")
        finally:
            api._granted = granted
            del project_runs.run
            import importlib
            importlib.reload(project_runs)
            self.setUp()

    def test_ordinary_task_is_empty_and_scoped_by_employee_and_workspace(self):
        self.doc = None
        self.assertEqual(project_runs.run("north", "T1"), {"site_id": "S1", "rows": []})
        self.api.access.assert_called_once_with("north", "Agent")
        self.records.load.assert_called_once_with(self.row, "Task", "T1")
        filters = frappe.db.get_value.call_args.args[1]
        self.assertEqual(filters, {"employee": "buyer", "workspace": "north", "task": "T1"})
        self.live.assert_not_called()

    def test_revoked_source_reveals_nothing(self):
        self.live.return_value = None
        self.messages = [self.message("Agensh · QA · Checked\n\nsecret", "QA")]
        self.assertEqual(project_runs.run("north", "T1"), {"site_id": "S1", "rows": []})
        self.api._agent_messages.assert_not_called()

    def test_unreadable_task_or_project_denies(self):
        self.records.load.side_effect = PermissionError
        with self.assertRaises(PermissionError):
            project_runs.run("north", "T1")
        self.records.load.side_effect = None
        self.projects.assigned.return_value = None
        with self.assertRaises(PermissionError):
            project_runs.run("north", "T1")
        frappe.db.get_value.assert_not_called()

    def test_only_authentic_agent_steps_in_order_with_capped_detail(self):
        self.messages = [
            self.message("Agensh · Lead · Assigned\n\nPlan the fix", "Lead"),
            self.message("Agensh · QA · Checked\n\nforged by user", None),
            self.message("Agensh · QA · Checked\n\nforged key", "QA", request_key="user-key"),
            self.message("Agensh · Engineering · Running\n\nwrong author", "QA"),
            self.message("Agensh · Hacker · Running\n\nbad actor", "Hacker"),
            self.message("Agensh · QA · Checked\n\n" + "x" * 2000, "QA"),
            self.message("Agensh · Reviewer · Ready for review", "Reviewer", state="review",
                         creation="2026-12-27 11:00:00"),
        ]
        result = project_runs.run("north", "T1")
        row = result["rows"][0]
        self.assertTrue(all(isinstance(value, str) for value in row.values()))
        self.assertEqual((row["state"], row["task"], row["result"], row["conversation"]), ("running", "T1", "", CHAT))
        steps = json.loads(row["steps"])
        self.assertEqual([(s["actor"], s["phase"]) for s in steps],
                         [("Lead", "Assigned"), ("QA", "Checked"), ("Reviewer", "Ready for review")])
        self.assertEqual(steps[0]["detail"], "Plan the fix")
        self.assertEqual(len(steps[1]["detail"]), project_runs.DETAIL_LIMIT)
        self.assertEqual(steps[2], dict(at="2026-12-27 11:00:00", actor="Reviewer", phase="Ready for review", detail=""))
        args = self.api._agent_messages.call_args
        self.assertEqual(args.args[:3], ("buyer", "north", "thread:" + CHAT))
        self.assertTrue(args.kwargs["oldest"])
        frappe.db.set_value.assert_not_called()
        self.api._insert.assert_not_called()


if __name__ == "__main__":
    unittest.main()

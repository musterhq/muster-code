"""Acceptance tests for ``api.project_room``.

No dedicated clause exists yet; these cover the access rules of
docs/spec/clauses/13-muster-server.md#mus-spec-13-1232g (another project's task reads are refused) and
docs/spec/clauses/13-muster-server.md#mus-spec-13-1238c (removal stops the project at once), plus
docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-462b (handoffs are only what was posted).
"""
import json
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace as Row
from unittest.mock import MagicMock, Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
frappe = sys.modules["frappe"] = MagicMock()
frappe.whitelist = lambda **kw: lambda fn: fn
frappe.PermissionError = PermissionError
frappe.ValidationError = ValueError
from muster_enterprise import api, project_room

CHAT = "123e4567-e89b-42d3-a456-426614174000"


def member(ident, name, role="", manager="", **kw):
    return dict(id=ident, name=name, role=role, manager=manager, avatar=kw.pop("avatar", "bear"), enabled=True, **kw)


class ProjectRoom(unittest.TestCase):
    def setUp(self):
        frappe.reset_mock()
        frappe.get_doc.return_value.get.return_value = None
        self.site, self.row = Row(site_id="S1"), Row(name="north", erp_project="P1")
        self.team = [member("asha", "Asha", "Lead"), member("ravi", "Ravi", "QA", "asha", avatar="cat")]
        frappe.conf = {"muster_project_teams": {"north": {"members": self.team}}}
        self.api = project_room.api = Mock(deny=Mock(side_effect=PermissionError("Not permitted")),
                                           AVATARS=api.AVATARS, agent_available=Mock(return_value=True))
        self.projects = project_room.projects = Mock()
        self.projects.scope.return_value = (self.site, self.row, {"name": "P1"})
        self.projects.board.return_value = {"site_id": "S1", "rows": [
            dict(id="P1", title="Pump"),
            dict(id="T1", title="Fix pump", status="Working", owner="asha", evidence="private note"),
            dict(id="T2", title="Order seals", status="Open", owner="buyer@example.com"),
        ]}
        steps = [dict(at="2026-12-27 09:00:00", actor="Lead", phase="Assigned", detail="Plan the fix"),
                 dict(at="2026-12-27 10:00:00", actor="QA", phase="Checked", detail="")]
        self.runs = {"T1": [dict(task="T1", conversation=CHAT, steps=json.dumps(steps))], "T2": []}
        self.project_runs = project_room.project_runs = Mock()
        self.project_runs.run.side_effect = lambda w, t: {"site_id": "S1", "rows": self.runs[t]}

    def kinds(self, rows, kind):
        return [r for r in rows if r["kind"] == kind]

    def test_endpoint_delegates_read_only(self):
        original, project_room.room = project_room.room, Mock(return_value={"site_id": "S1", "rows": []})
        try:
            self.assertEqual(api.project_room("north"), {"site_id": "S1", "rows": []})
            project_room.room.assert_called_once_with("north")
        finally:
            project_room.room = original

    def test_room_serializes_roster_tasks_and_authentic_steps_as_strings(self):
        rows = project_room.room("north")["rows"]
        for row in rows:
            self.assertEqual(tuple(row), project_room.FIELDS)
            self.assertTrue(all(isinstance(v, str) for v in row.values()))
        members = self.kinds(rows, "member")
        self.assertEqual([(m["id"], m["role"], m["manager"], m["avatar"], m["state"]) for m in members],
                         [("asha", "Lead", "", "bear", "enabled"), ("ravi", "QA", "asha", "cat", "enabled")])
        tasks = self.kinds(rows, "task")
        self.assertEqual([(t["id"], t["name"], t["state"], t["actor"], t["conversation"]) for t in tasks],
                         [("T1", "Fix pump", "Working", "asha", CHAT), ("T2", "Order seals", "Open", "", "")])
        events = self.kinds(rows, "event")
        self.assertEqual([(e["task"], e["actor"], e["phase"], e["body"], e["recipient"]) for e in events],
                         [("T1", "asha", "Assigned", "Plan the fix", ""), ("T1", "ravi", "Checked", "", "")])
        text = json.dumps(rows)
        self.assertNotIn("@", text)
        self.assertNotIn("private note", text)
        frappe.db.set_value.assert_not_called()

    def test_status_alone_never_becomes_conversation_or_handoff(self):
        self.runs["T1"] = []
        rows = project_room.room("north")["rows"]
        self.assertEqual(self.kinds(rows, "event"), [])
        self.assertTrue(all(r["recipient"] == "" and r["conversation"] == "" for r in rows))

    def test_empty_roster_is_allowed(self):
        frappe.conf = {}
        rows = project_room.room("north")["rows"]
        self.assertEqual(self.kinds(rows, "member"), [])
        self.assertTrue(all(e["actor"] == "" for e in self.kinds(rows, "event")))

    def test_invalid_roster_is_refused(self):
        bad = [
            [member("asha", "Asha"), member("asha", "Other")],
            [member("asha", "Asha", manager="ghost")],
            [member("asha", "Asha", manager="ravi"), member("ravi", "Ravi", manager="asha")],
            [member("asha", "Asha", manager="asha")],
            [member("Asha Lead", "Asha")],
            [member("asha", "asha@example.com")],
            [dict(member("asha", "Asha"), enabled="yes")],
        ]
        for members in bad:
            frappe.conf = {"muster_project_teams": {"north": {"members": members}}}
            with self.assertRaises(ValueError):
                project_room.room("north")

    def test_denied_or_revoked_workspace_reads_nothing(self):
        self.projects.scope.side_effect = PermissionError
        with self.assertRaises(PermissionError):
            project_room.room("south")
        self.projects.board.assert_not_called()
        self.project_runs.run.assert_not_called()
        with self.assertRaises(PermissionError):
            project_room.room("")

    def test_task_revoked_mid_read_is_dropped(self):
        def run(workspace, task):
            if task == "T1":
                raise PermissionError
            return {"site_id": "S1", "rows": []}
        self.project_runs.run.side_effect = run
        rows = project_room.room("north")["rows"]
        self.assertEqual([t["id"] for t in self.kinds(rows, "task")], ["T2"])
        self.assertEqual(self.kinds(rows, "event"), [])

    def test_without_agent_access_no_run_steps_are_read(self):
        self.api.agent_available.return_value = False
        rows = project_room.room("north")["rows"]
        self.project_runs.run.assert_not_called()
        self.assertEqual(self.kinds(rows, "event"), [])
        self.assertEqual(len(self.kinds(rows, "task")), 2)

    def test_run_row_for_another_task_is_ignored(self):
        self.runs["T2"] = [dict(task="T1", conversation=CHAT, steps=self.runs["T1"][0]["steps"])]
        rows = project_room.room("north")["rows"]
        self.assertEqual([e["task"] for e in self.kinds(rows, "event")], ["T1", "T1"])

    def test_disabled_member_is_listed_but_never_attributed(self):
        self.team[0]["enabled"] = False
        rows = project_room.room("north")["rows"]
        self.assertEqual(self.kinds(rows, "member")[0]["state"], "disabled")
        self.assertEqual(self.kinds(rows, "task")[0]["actor"], "")
        self.assertEqual(self.kinds(rows, "event")[0]["actor"], "")

    def test_delegated_events_come_only_from_the_feed(self):
        item = dict(id="D:abc", task="T1", phase="Delegated", actor="asha", recipient="ravi",
                    body="Part A", at="2026-12-27 11:00:00")
        with patch.object(project_room.project_delegation, "feed", Mock(return_value=[item])) as feed:
            rows = project_room.room("north")["rows"]
        feed.assert_called_once_with("north", frappe.session.user, ["T1", "T2"], project_room.roster("north"))
        events = self.kinds(rows, "event")
        self.assertEqual(len(events), 3)
        self.assertEqual((events[-1]["id"], events[-1]["actor"], events[-1]["recipient"]), ("D:abc", "asha", "ravi"))
        self.assertEqual([e["recipient"] for e in events[:2]], ["", ""])

    def test_refused_feed_adds_nothing(self):
        for error in (PermissionError("Not permitted"), ValueError("Invalid")):
            with patch.object(project_room.project_delegation, "feed", Mock(side_effect=error)):
                rows = project_room.room("north")["rows"]
            self.assertEqual([e["id"] for e in self.kinds(rows, "event")], ["T1:0", "T1:1"])

    def test_feed_is_skipped_without_agent_access(self):
        self.api.agent_available.return_value = False
        with patch.object(project_room.project_delegation, "feed", Mock()) as feed:
            project_room.room("north")
        feed.assert_not_called()


if __name__ == "__main__":
    unittest.main()

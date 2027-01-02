# Spec: MUS-SPEC-13-1200R (docs/spec/clauses/13-1200-routed-work-1200.md)
import contextlib
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace as Row
from unittest.mock import MagicMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
frappe = sys.modules["frappe"] = MagicMock()
frappe.whitelist = lambda **kw: lambda fn: fn
frappe.PermissionError = PermissionError
frappe.ValidationError = ValueError
from muster_enterprise import api, projects, project_delegation as work, project_runs, project_room, project_requests

PROJECTS = [
    dict(name="LINK", project_name="Linked", workspace="", audience="", owner="admin"),
    dict(name="A", project_name="Alpha", workspace="w", audience="workspace", owner="other"),
    dict(name="MINE", project_name="Mine", workspace="w", audience="private", owner="staff"),
    dict(name="THEIRS", project_name="Theirs", workspace="w", audience="private", owner="other"),
    dict(name="X", project_name="Elsewhere", workspace="w2", audience="workspace", owner="staff"),
]


def get_all(doctype, filters=None, fields=None, **kw):
    if doctype == "Muster Project":
        return [p for p in PROJECTS if p["workspace"] == filters.get("workspace")]
    return []


def get_value(doctype, filters, fields=None, as_dict=False, **kw):
    if doctype == "User":
        return 1
    if doctype == "Muster Project":
        name = filters.get("name") if isinstance(filters, dict) else filters
        return next((dict(p) for p in PROJECTS if p["name"] == name), None)
    if doctype == "Muster Task":
        if filters["name"] == "T-" + filters["project"]:
            return dict(name=filters["name"], subject="t", status="Open", priority="")
    return None


class Routed(unittest.TestCase):
    def setUp(self):
        frappe.reset_mock()
        frappe.get_all.side_effect = get_all
        frappe.db.get_value.side_effect = get_value
        frappe.session.user = "staff"
        frappe.get_single.return_value = Row(enabled=1, allow_agents=1, oauth_client="c")
        self.row = Row(name="w", enabled=1, allow_projects=True, muster_project="LINK", erp_project="",
                       chat_access="full", read_only=0, daily_budget=100, flow_enabled=False)
        self.other = Row(name="w2", enabled=1, allow_projects=True, muster_project="", erp_project="")
        api.member = lambda: (Row(site_id="site"), "staff")
        api.workspaces = lambda user: [self.row, self.other]
        api.access = lambda workspace, kind: (Row(site_id="site"), "staff", self.row)
        api.deny = MagicMock(side_effect=PermissionError)
        api.agent_available = lambda row: True
        work.agent.consumed_units = lambda user, workspace, *lane: 0

    def test_selected_projects_route_to_their_own_tasks(self):
        for project in ("A", "MINE"):
            row = work._live("staff", "w", project)
            self.assertEqual(row.erp_project, "Muster/" + project)
            work._task(row, "staff", "T-" + project)
            with self.assertRaises(PermissionError):
                work._task(row, "staff", "T-" + ("MINE" if project == "A" else "A"))
            self.assertEqual(project_runs.run("w", "T-" + project, project)["rows"], [])
            with self.assertRaises(PermissionError):
                project_runs.run("w", "T-LINK", project)
        self.assertEqual(self.row.muster_project, "LINK")

    def test_unauthorized_selection_is_refused_everywhere(self):
        for project in ("THEIRS", "X", "missing"):
            with self.assertRaises(PermissionError):
                work._live("staff", "w", project)
            with self.assertRaises(PermissionError):
                project_runs.run("w", "T-" + project, project)
            with self.assertRaises(PermissionError):
                work._open("staff", "w", "T-" + project, "go", project=project)

    def test_omitted_project_keeps_linked_project(self):
        self.assertEqual(work._live("staff", "w").erp_project, "Muster/LINK")
        self.assertEqual(project_runs.run("w", "T-LINK")["rows"], [])
        with self.assertRaises(PermissionError):
            project_runs.run("w", "T-A")

    def test_execution_revalidates_selected_project(self):
        doc = dict(workspace="w", project="Muster/MINE", task="T-MINE", assignee="lead", role="lead")
        self.assertEqual(work.selected(doc), "MINE")
        self.assertEqual(work.selected(dict(project="Muster/LINK")), "LINK")
        self.assertEqual(work._live("staff", "w", work.selected(doc)).erp_project, "Muster/MINE")
        PROJECTS[2]["owner"] = "other"
        try:
            with self.assertRaises(PermissionError):
                work._revalidate("staff", {}, doc, "lead")
        finally:
            PROJECTS[2]["owner"] = "staff"

    def test_feed_is_scoped_to_selected_project(self):
        work.enabled = lambda: True
        work.feed("w", "staff", ["T-A"], [], "A")
        self.assertEqual(frappe.get_all.call_args.kwargs["filters"]["project"], "Muster/A")
        work.feed("w", "staff", ["T-A"], [])
        self.assertNotIn("project", frappe.get_all.call_args.kwargs["filters"])

    def test_room_and_direct_do_not_fall_back_to_flow(self):
        impl = MagicMock()
        impl.selected.return_value = contextlib.nullcontext()
        impl.bound.return_value = True
        with patch.dict(sys.modules, {"muster_enterprise.implementation_room": impl}):
            with self.assertRaises(PermissionError):
                project_room.room("w", "THEIRS")
            with self.assertRaises(PermissionError):
                project_requests.submit("w", "T-THEIRS", "go", "12345678-1234-4123-8123-123456789abc", "", "THEIRS")
        impl.context.assert_not_called()

    def test_routes_pass_project_after_policy_gate(self):
        calls = []
        api._granted = lambda workspace, flag: calls.append(flag)
        with patch.object(project_runs, "dashboard", lambda *a: a), \
                patch.object(project_room, "room", lambda *a: a), \
                patch.object(project_requests, "submit", lambda *a: a):
            self.assertEqual(api.project_run("w", "T-A", project="A"), ("w", "T-A", "A"))
            self.assertEqual(api.project_room("w", project="A"), ("w", "A"))
            self.assertEqual(api.project_direct("w", "T-A", "b", "r", project="A")[-1], "A")
        self.assertEqual(calls, ["project_orchestration"] * 3 + ["project_discussion"])


if __name__ == "__main__":
    unittest.main()

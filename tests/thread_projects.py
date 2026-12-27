"""Offline tests for project-scoped thread commands: `@muster in <Alias> set|show|verify Task <ID> ...`.

No site, credentials, network or GUI: Frappe, MCP and computer use are fakes.
"""
import json
import sys
import unittest
from pathlib import Path
from types import ModuleType
from unittest.mock import MagicMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
frappe = sys.modules["frappe"] = MagicMock()
frappe.whitelist = lambda **kw: lambda fn: fn
frappe.PermissionError = PermissionError
frappe.DoesNotExistError = LookupError
sys.modules["frappe.model"] = frappe.model
sys.modules["frappe.model.workflow"] = frappe.model.workflow
from muster_enterprise import api, records, thread_actions

USER, WS, TARGET, ID = "buyer@example.com", "north", "meridian", "TASK-2026-00001"
SET = "@muster in Meridian set Task TASK-2026-00001 priority to Urgent"
SHOW = "@muster in Meridian show Task TASK-2026-00001"
VERIFY = "@muster in Meridian verify Task TASK-2026-00001 on screen"
NO_PROJECT = "That project isn’t available from this thread. Nothing was run."
STOPPED = "Stopped: this thread action is no longer allowed."


class Row(dict):
    __getattr__ = dict.get


class Site:
    def __init__(self):
        self.priority, self.updated, self.calls = "Medium", "2026-12-27 10:00:00", []

    def call(self, user, workspace, method, fields):
        self.calls.append((user, workspace, method, dict(fields)))
        if method == "record":
            items = [dict(key="priority", label="Priority", value=self.priority, type="Select",
                          options=["Low", "Medium", "High", "Urgent"]),
                     dict(key="status", label="Status", value="Open", type="Select", options=["Open"])]
            return dict(rows=[dict(title=fields["record"], status="Open", updated=self.updated,
                                   editor=json.dumps(items))])
        self.priority = json.loads(fields["edits"])["priority"]
        self.updated = "2026-12-27 10:05:00"
        return dict(rows=[dict(outcome="saved", updated=self.updated)])


class ThreadProjects(unittest.TestCase):
    def setUp(self):
        self.site, self.guards, self.seen = Site(), [], []
        frappe.session.user = USER
        frappe.local.request = None
        frappe.conf = {
            "muster_thread_tools": {"enabled": True, "bindings": [
                {"employee": USER, "workspace": WS, "computer": True},
                {"employee": USER, "workspace": TARGET, "computer": True}]},
            "muster_thread_projects": {"enabled": True, "routes": [
                {"employee": USER, "from_workspace": WS, "workspace": TARGET, "alias": "Meridian"}]}}
        flags = dict(enabled=1, allow_records=1, allow_agent=1, allow_inbox=1)
        self.spaces = {WS: Row(name=WS, user_group="North Team", **flags),
                       TARGET: Row(name=TARGET, user_group="Meridian Solo", erp_project="PROJ-MER", **flags)}
        self.members = {"Meridian Solo": [USER], "North Team": [USER, "other@example.com"]}
        self.task = dict(name=ID, status="Open", project="PROJ-MER")
        self.rights = {"read": True, "write": True}
        frappe.get_all = lambda doctype, filters=None, pluck=None, **kw: list(self.members.get(filters["parent"], []))
        frappe.get_list = lambda doctype, filters=None, **kw: (
            [dict(self.task)] if self.task and filters == {"name": self.task["name"]} else [])
        frappe.has_permission = lambda doctype, ptype, doc=None, user=None: (
            self.rights.get(ptype, False) if doctype == "Task" and user == USER else False)
        mcp, computer = ModuleType("muster_enterprise.thread_mcp"), ModuleType("muster_enterprise.thread_computer")
        mcp.call = self.site.call
        computer.verify = lambda user, workspace, kind, name, guard: (
            self.seen.append((user, workspace, kind, name)) or "Priority shows Urgent.")
        for target in (patch.dict(sys.modules, {"muster_enterprise.thread_mcp": mcp,
                                                "muster_enterprise.thread_computer": computer}),
                       patch.object(api, "workspaces", lambda user: list(self.spaces.values()) if user == USER else []),
                       patch.object(records, "allowed", lambda row: ["Task"])):
            target.start()
            self.addCleanup(target.stop)

    def guard(self):
        self.guards.append(len(self.site.calls))
        return True

    def run_text(self, text, guard=None, workspace=WS):
        return thread_actions.execute(USER, workspace, text, guard or self.guard)

    def assert_refused(self, text, reply=NO_PROJECT):
        self.guards, self.site.calls[:] = [], []
        self.assertEqual(self.run_text(text), reply)
        self.assertEqual(self.site.calls, [])
        self.assertTrue(self.guards, "guard must run before a refusal")

    def test_set_routes_to_target_workspace(self):
        reply = self.run_text(SET)
        self.assertEqual(reply, "Meridian: Updated Task TASK-2026-00001: Priority changed from Medium to Urgent.")
        self.assertEqual([c[2] for c in self.site.calls], ["record", "update_record", "record"])
        self.assertTrue(all(c[:2] == (USER, TARGET) for c in self.site.calls))

    def test_show_and_verify_case_insensitive_alias(self):
        self.assertEqual(self.run_text(SHOW.replace("Meridian", "MERIDIAN")),
                         "Meridian: Task TASK-2026-00001: status Open, priority Medium.")
        self.assertEqual(self.run_text(VERIFY.replace("Meridian", "meridian")),
                         "Meridian: Checked Task TASK-2026-00001 on screen: Priority shows Urgent.")
        self.assertEqual(self.seen, [(USER, TARGET, "Task", ID)])

    def test_unqualified_commands_still_use_thread_workspace(self):
        self.assertEqual(self.run_text("@muster show Task TASK-2026-00001"),
                         "Task TASK-2026-00001: status Open, priority Medium.")
        self.assertTrue(all(c[1] == WS for c in self.site.calls))
        self.assertIsNone(self.run_text("in Meridian show Task TASK-2026-00001"))

    def test_wrong_alias_or_bad_alias_never_falls_back(self):
        for alias in ("Other", "Meri", "Meridian2", "Mer-idian", "Meridian!"):
            self.assert_refused(SHOW.replace("Meridian", alias))

    def test_route_config_must_be_exact(self):
        routes = frappe.conf["muster_thread_projects"]["routes"]
        good = dict(routes[0])
        cases = [dict(good, enabled=None), dict(good, alias="Meridian Project"), dict(good, alias="Meri-dian"),
                 dict(good, employee="other@example.com"), dict(good, from_workspace="south"),
                 dict(good, workspace=WS), dict(good, workspace="missing")]
        for case in cases:
            if case.pop("enabled", True) is None:
                frappe.conf["muster_thread_projects"]["enabled"] = "yes"
            routes[:] = [case]
            self.assert_refused(SHOW)
            frappe.conf["muster_thread_projects"]["enabled"] = True
        routes[:] = [good, dict(good, workspace="south", alias="Meridian")]
        self.assert_refused(SHOW)
        routes[:] = [good, dict(good, alias="Other")]
        self.assert_refused(SHOW)
        frappe.conf.pop("muster_thread_projects")
        self.assert_refused(SHOW)

    def test_from_workspace_and_origin_checks(self):
        self.assertEqual(self.run_text(SHOW, workspace=TARGET), NO_PROJECT)
        frappe.conf["muster_thread_tools"]["bindings"] = [{"employee": USER, "workspace": TARGET}]
        self.assert_refused(SHOW)
        frappe.conf["muster_thread_tools"]["bindings"] = [{"employee": USER, "workspace": WS},
                                                          {"employee": USER, "workspace": WS}]
        self.assert_refused(SHOW)

    def test_both_workspace_rows_must_be_enabled_and_approved(self):
        for name in (WS, TARGET):
            for flag in ("enabled", "allow_records", "allow_agent", "allow_inbox"):
                self.spaces[name][flag] = 0
                self.assert_refused(SHOW)
                self.spaces[name][flag] = 1
        del self.spaces[TARGET]
        self.assert_refused(SHOW)

    def test_target_group_must_be_dedicated_to_employee(self):
        for members in ([USER, "other@example.com"], [], ["other@example.com"]):
            self.members["Meridian Solo"] = members
            self.assert_refused(SHOW)
        self.members["Meridian Solo"] = [USER]
        self.spaces[TARGET]["user_group"] = None
        self.assert_refused(SHOW)

    def test_only_active_authorized_tasks_in_project(self):
        refused = "Task TASK-2026-00001 isn’t an active task you can {} in Meridian. Nothing was run."
        for status in ("Completed", "Cancelled", "Template"):
            self.task["status"] = status
            self.assert_refused(SHOW, refused.format("open"))
        self.task.update(status="Open", project="PROJ-OTHER")
        self.assert_refused(SHOW, refused.format("open"))
        self.task["project"] = "PROJ-MER"
        self.rights["write"] = False
        self.assert_refused(SET, refused.format("edit"))
        self.rights["read"] = False
        self.assert_refused(SHOW, refused.format("open"))
        self.task = None
        self.rights.update(read=True, write=True)
        self.assert_refused(SHOW, refused.format("open"))

    def test_rejects_flow_other_kinds_and_unsupported_text(self):
        unsupported = "That command isn’t supported in Meridian. Use set, show or verify with a Task. Nothing was run."
        for text in ("@muster in Meridian flow get tasks", "@muster in Meridian flow tools",
                     "@muster in Meridian summarise everything", "@muster in Meridian",
                     "@muster in Meridian set Task TASK-2026-00001 priority to not Urgent"):
            self.assert_refused(text, unsupported)
        self.assert_refused("@muster in Meridian show Project PROJ-MER",
                            "Only Tasks are available in Meridian. Nothing was run.")

    def test_verify_needs_computer_on_origin_binding(self):
        frappe.conf["muster_thread_tools"]["bindings"][0]["computer"] = False
        self.assert_refused(VERIFY, "Screen checks aren’t available in Meridian. Nothing was run.")
        self.assertEqual(self.seen, [])

    def test_guard_runs_and_stops_refusals_and_actions(self):
        self.assertEqual(self.run_text(SHOW.replace("Meridian", "Other"), lambda: False), STOPPED)
        self.assertEqual(self.run_text(SET, lambda: False), STOPPED)
        self.assertEqual(self.site.calls, [])
        answers = iter([True, True, False])
        self.assertEqual(self.run_text(SET, lambda: next(answers, False)), STOPPED)
        self.assertEqual([c[2] for c in self.site.calls], ["record"])

    def test_route_rechecked_before_each_call(self):
        def flip():
            if len(self.site.calls) == 1:
                self.task["status"] = "Completed"
            return True
        self.assertEqual(self.run_text(SET, flip), STOPPED)
        self.assertEqual([c[2] for c in self.site.calls], ["record"])

    def test_thread_tools_binding_matches_employee_and_workspace(self):
        frappe.conf["muster_thread_tools"]["bindings"].append({"employee": USER, "workspace": "south"})
        self.assertIsNotNone(thread_actions.permitted(USER, WS))
        self.assertIsNone(thread_actions.permitted(USER, "south"))
        self.assertIsNone(thread_actions.permitted("other@example.com", WS))


if __name__ == "__main__":
    unittest.main()

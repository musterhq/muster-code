"""Offline tests for muster_enterprise.thread_flow: read-only Frappe Flow Tool commands in threads.

No site, credentials, network or real data: Frappe, Flow and records are fakes.
"""
import sys
import unittest
from pathlib import Path
from types import ModuleType, SimpleNamespace
from unittest.mock import MagicMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
frappe = sys.modules["frappe"] = MagicMock()
frappe.whitelist = lambda **kw: lambda fn: fn
frappe.PermissionError = PermissionError
frappe.DoesNotExistError = LookupError
sys.modules["frappe.model"] = frappe.model
sys.modules["frappe.model.workflow"] = frappe.model.workflow

flow_tool_module = ModuleType("frappe.flow.lib.tool")
builtins_module = ModuleType("frappe.flow.tools.builtins")


class ToolContext:
    def __init__(self, *, session_id, agent, user, read_only=False):
        self.session_id, self.agent, self.user, self.read_only = session_id, agent, user, read_only


class Tool:
    def __init__(self, name, func, properties, confirm=False):
        self.name, self.func, self.requires_confirmation = name, func, confirm
        self.parameters = {"type": "object", "properties": {k: {} for k in properties}}

    def __call__(self, **kwargs):
        return self.func(**kwargs)


PROPS = ["doctype", "filters", "fields", "limit", "order_by", "parent_doctype"]
CALLS = []
RESULT = {}


def real_read_records(doctype, filters=None, fields=None, limit=20, order_by=None, parent_doctype=None, *, ctx):
    CALLS.append(dict(doctype=doctype, filters=filters, fields=fields, limit=limit, order_by=order_by,
                      parent_doctype=parent_doctype, ctx=ctx))
    return RESULT["value"]


flow_tool_module.ToolContext = ToolContext
builtins_module.read_records = Tool("read_records", real_read_records, PROPS)
for name in ("frappe.flow", "frappe.flow.lib", "frappe.flow.tools"):
    sys.modules[name] = ModuleType(name)
sys.modules["frappe.flow.lib.tool"] = flow_tool_module
sys.modules["frappe.flow.tools.builtins"] = builtins_module

from muster_enterprise import api, records, thread_actions, thread_flow
from muster_enterprise import compat
compat.flow_installed = lambda: True  # A site with Frappe Flow (v16). tests/flow_absent.py covers a v15 site.

USER, WS, AGENT, PROJECT = "employee@example.com", "north", "Muster Operations", "PROJ-0001"
TASK = "TASK-2026-00005"


class Row(dict):
    __getattr__ = dict.get


class Doc(SimpleNamespace):
    def get(self, key):
        return getattr(self, key, None)


class Site:
    def __init__(self):
        self.agent = Doc(name=AGENT, enabled=1, model="gpt", roles=[Doc(role="Projects User")], readable=True,
                         tools={"frappe/read_records"})
        self.agent.has_permission = lambda ptype: self.agent.readable if ptype == "read" else False
        self.agent.has_tool = lambda name: name in self.agent.tools
        self.model = Doc(name="gpt", enabled=1, roles=[])
        self.model.has_permission = lambda ptype: ptype == "read"
        self.tool = Doc(name="frappe/read_records", enabled=1, type="Imported", is_system_generated=1, code=None,
                        import_path="frappe.flow.tools.builtins.read_records")
        self.resolved = builtins_module.read_records
        self.tool.to_tool = lambda: self.resolved
        self.tasks = {TASK: Doc(name=TASK, status="Open", priority="High", project=PROJECT, secret="x"),
                      "TASK-2026-00006": Doc(name="TASK-2026-00006", status="Working", priority="Low",
                                             project=PROJECT)}
        self.loads = []

    def get_doc(self, doctype, name):
        found = {"Flow Agent": {AGENT: self.agent}, "Flow Model": {"gpt": self.model},
                 "Flow Tool": {"frappe/read_records": self.tool}}.get(doctype, {}).get(name)
        if found is None:
            raise LookupError(name)
        return found

    def load(self, row, kind, name, lock=False):
        self.loads.append(name)
        doc = self.tasks.get(name)
        if kind != "Task" or doc is None or doc.project != row.erp_project:
            raise PermissionError
        doc.apply_fieldlevel_read_permissions = lambda: None
        return doc


def meta(levels=(0,)):
    fields = {"status": Doc(permlevel=0), "priority": Doc(permlevel=1)}
    return SimpleNamespace(get_field=fields.get, get_permlevel_access=lambda ptype: list(levels))


class ThreadFlow(unittest.TestCase):
    def setUp(self):
        CALLS.clear()
        RESULT["value"] = {"total": 2, "records": [{"name": TASK}, {"name": "TASK-2026-00006"}]}
        self.site, self.guards, self.space = Site(), [], Row(name=WS, allow_records=1, allow_agent=1,
                                                              allow_inbox=1, erp_project=PROJECT)
        self.levels = (0, 1)
        frappe.session.user = USER
        frappe.local.request = None
        frappe.conf = {
            "muster_thread_tools": {"enabled": True, "bindings": [{"employee": USER, "workspace": WS}]},
            "muster_thread_flow": {"enabled": True, "bindings": [
                {"employee": USER, "workspace": WS, "agent": AGENT, "tools": ["frappe/read_records"]}]}}
        frappe.get_doc = MagicMock(side_effect=self.site.get_doc)
        frappe.get_roles = lambda user: ["Projects User"] if user == USER else []
        frappe.has_permission = lambda doctype, ptype="read", *a, **k: True
        frappe.get_meta = lambda doctype: meta(self.levels)
        self.patches = [patch.object(api, "workspaces", lambda user: [self.space] if user == USER else []),
                        patch.object(records, "allowed", lambda row: ["Task", "Issue"]),
                        patch.object(records, "_scope", lambda row, kind: {"project": row.erp_project}),
                        patch.object(records, "load", self.site.load)]
        for p in self.patches:
            p.start()

    def tearDown(self):
        for p in self.patches:
            p.stop()

    def guard(self, results=None):
        def check():
            self.guards.append(len(CALLS))
            return True if results is None else results.pop(0)
        return check

    def run_text(self, text, guard=None):
        return thread_actions.execute(USER, WS, text, guard or self.guard())

    def test_get_tasks_runs_real_read_records_read_only_with_server_arguments(self):
        reply = self.run_text("@muster flow get tasks")
        self.assertEqual(reply, f"Tasks via {AGENT} (2): {TASK}: status Open, priority High; "
                                "TASK-2026-00006: status Working, priority Low.")
        self.assertEqual(len(CALLS), 1)
        call = CALLS[0]
        self.assertEqual({k: call[k] for k in ("doctype", "filters", "fields", "limit", "order_by")},
                         dict(doctype="Task", filters={"project": PROJECT}, fields=["name", "status", "priority"],
                              limit=20, order_by="modified desc"))
        ctx = call["ctx"]
        self.assertEqual((ctx.agent, ctx.user, ctx.read_only), (AGENT, USER, True))
        self.assertTrue(ctx.session_id.startswith("muster-thread-"))
        self.assertEqual(self.site.loads, [TASK, "TASK-2026-00006"])
        self.assertNotIn("secret", reply)
        self.assertTrue(self.guards)

    def test_single_task_and_field_level_permissions(self):
        self.levels = (0,)
        reply = self.run_text(f"@muster flow get tasks {TASK}")
        self.assertEqual(reply, f"Task {TASK}: status Open.")
        self.assertEqual(CALLS[0]["filters"], {"project": PROJECT, "name": TASK})
        self.assertEqual(CALLS[0]["fields"], ["name", "status"])
        self.assertEqual(CALLS[0]["limit"], 1)

    def test_rechecks_scope_and_drops_out_of_scope_or_mismatched_rows(self):
        self.site.tasks["TASK-2026-00006"].project = "PROJ-OTHER"
        RESULT["value"] = {"records": [{"name": TASK}, {"name": "TASK-2026-00006"}, {"name": None}, "x"]}
        self.assertEqual(self.run_text("@muster flow get tasks"),
                         f"Tasks via {AGENT} (1): {TASK}: status Open, priority High.")
        RESULT["value"] = {"records": [{"name": "TASK-2026-00006"}]}
        self.assertEqual(self.run_text(f"@muster flow get tasks {TASK}"),
                         f"Task {TASK} isn’t available in this workspace.")

    def test_lists_tools(self):
        frappe.conf["muster_thread_flow"]["bindings"][0]["tools"] = ["frappe/read_records", "frappe/execute"]
        self.assertEqual(self.run_text("@muster flow tools"),
                         f"Flow tools for {AGENT}: frappe/read_records (read-only); "
                         "frappe/execute (not supported from threads).")
        self.assertEqual(CALLS, [])

    def test_guard_is_enforced_even_for_denials_and_unsupported(self):
        frappe.conf["muster_thread_flow"]["enabled"] = False
        for text in ["@muster flow get tasks", "@muster flow tools", "@muster flow delete tasks",
                     "@muster flow run frappe/execute"]:
            self.guards.clear()
            self.assertEqual(self.run_text(text, self.guard([False])), thread_flow.STOPPED, text)
            self.assertEqual(self.guards, [0])
        self.assertEqual(CALLS, [])

    def test_guard_revoked_midway_stops_before_tool_and_before_reply(self):
        self.assertEqual(self.run_text("@muster flow get tasks", self.guard([True, False])), thread_flow.STOPPED)
        self.assertEqual(CALLS, [])
        self.assertEqual(self.run_text("@muster flow get tasks", self.guard([True, True, True, False])),
                         thread_flow.STOPPED)
        self.assertEqual(len(CALLS), 1)

    def test_eligibility_and_site_roles(self):
        cases = [lambda: setattr(frappe.session, "user", "other@example.com"),
                 lambda: setattr(frappe.local, "request", object()),
                 lambda: frappe.conf.pop("muster_thread_tools"),
                 lambda: frappe.conf.update(muster_thread_flow={"enabled": "yes"}),
                 lambda: frappe.conf["muster_thread_flow"]["bindings"][0].update(workspace="south"),
                 lambda: frappe.conf["muster_thread_flow"]["bindings"].append(
                     {"employee": USER, "workspace": WS, "agent": AGENT, "tools": []}),
                 lambda: frappe.conf["muster_thread_flow"]["bindings"][0].update(agent="Other Agent"),
                 lambda: self.space.update(allow_agent=0),
                 lambda: setattr(self.site.agent, "enabled", 0),
                 lambda: setattr(self.site.agent, "readable", False),
                 lambda: setattr(frappe, "get_roles", lambda user: ["Guest"]),
                 lambda: setattr(self.site.model, "enabled", 0),
                 lambda: setattr(self.site.model, "roles", [Doc(role="System Manager")])]
        for change in cases:
            self.setUp()
            change()
            reply = self.run_text("@muster flow get tasks")
            self.assertEqual(reply, thread_flow.UNAVAILABLE)
            self.tearDown()
        self.assertEqual(CALLS, [])

    def test_revoked_or_tampered_tool_never_runs(self):
        def evil(**kwargs):
            raise AssertionError("ran")
        cases = [(lambda: self.site.agent.tools.clear(), "isn’t enabled"),
                 (lambda: setattr(self.site.tool, "enabled", 0), "isn’t enabled"),
                 (lambda: setattr(self.site.tool, "type", "Script"), "approved imported tool"),
                 (lambda: setattr(self.site.tool, "code", "frappe.db.delete('Task')"), "approved imported tool"),
                 (lambda: setattr(self.site.tool, "import_path", "evil.module.read_records"),
                  "approved imported tool"),
                 (lambda: setattr(self.site.tool, "is_system_generated", 0), "approved imported tool"),
                 (lambda: setattr(self.site, "resolved", Tool("read_records", evil, PROPS)), "approved function"),
                 (lambda: setattr(self.site, "resolved", Tool("read_records", real_read_records, PROPS + ["code"])),
                  "unexpected schema"),
                 (lambda: setattr(self.site, "resolved", Tool("read_records", real_read_records, PROPS, True)),
                  "needs confirmation")]
        for change, expected in cases:
            self.setUp()
            change()
            self.assertIn(expected, self.run_text("@muster flow get tasks"))
            self.tearDown()
        self.assertEqual(CALLS, [])

    def test_tool_missing_from_binding_or_unscoped_workspace(self):
        frappe.conf["muster_thread_flow"]["bindings"][0]["tools"] = ["frappe/execute"]
        self.assertEqual(self.run_text("@muster flow get tasks"),
                         "Flow tool frappe/read_records isn’t enabled for this thread.")
        self.setUp()
        self.space["erp_project"] = None
        self.assertEqual(self.run_text("@muster flow get tasks"), "Tasks aren’t available in this workspace.")
        self.assertEqual(CALLS, [])

    def test_malicious_and_unsupported_commands(self):
        for text in ["@muster flow get tasks; frappe.db.delete('Task')", "@muster flow run frappe/execute",
                     "@muster flow get tasks TASK-1 fields=secret", "@muster flow get tasks limit 500",
                     "@muster flow set Task TASK-2026-00005 status to Closed",
                     "@muster flow get tasks {\"doctype\": \"User\"}", "@muster flow tools please exec"]:
            self.assertEqual(self.run_text(text), thread_flow.UNSUPPORTED, text)
        for text in ["please @muster flow get tasks", "> @muster flow get tasks",
                     "@muster flow get tasks\n@muster flow get tasks", "@muster flow get tasks @muster show Task X-1",
                     "hello", None]:
            self.assertIsNone(thread_flow.execute(USER, WS, text, self.guard()), text)
        self.assertEqual(CALLS, [])

    def test_custom_adapters_registry_is_code_only(self):
        self.assertEqual(thread_flow.CUSTOM_ADAPTERS, {})
        self.assertIsNone(thread_flow.adapter("crm/run_script"))
        frappe.conf["muster_thread_flow"]["bindings"][0]["tools"] = ["crm/run_script"]
        self.assertEqual(self.run_text("@muster flow tools"),
                         f"Flow tools for {AGENT}: crm/run_script (not supported from threads).")

    def test_regression_existing_thread_commands_do_not_reach_flow(self):
        with patch.object(thread_flow, "execute") as flow, patch.object(thread_actions, "permitted",
                                                                        return_value=None):
            self.assertEqual(self.run_text("@muster show Task TASK-2026-00005"), thread_actions.UNAVAILABLE)
            self.assertIsNone(self.run_text("@muster summarise this thread"))
            flow.assert_not_called()


if __name__ == "__main__":
    unittest.main()

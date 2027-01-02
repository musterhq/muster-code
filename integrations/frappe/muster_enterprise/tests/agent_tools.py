"""Muster Settings › What agents may do: per-tool switches and allowed roles, with or without Frappe Flow."""
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))


class Thrown(Exception):
    pass


def thrown(message, *args, **kwargs):
    raise Thrown(message)


frappe = sys.modules["frappe"] = MagicMock()
frappe.whitelist = lambda *a, **k: (lambda f: f)
frappe.throw = thrown
from muster_enterprise import agent_tools, compat  # noqa: E402


class Row(dict):
    __setattr__ = dict.__setitem__

    def __getattr__(self, name):
        if name.startswith("__"):
            raise AttributeError(name)
        return self.get(name)


class Settings(Row):
    def append(self, field, value):
        self.setdefault(field, []).append(Row(value))


def workspace():
    return Row(name="WS-1", allow_records=1, allow_drawings=1, allow_drafts=1, allow_documents=1, allow_annotations=1,
               allow_inbox=1, allow_email=1, allow_gmail=1, allow_routines=1, resident_limit=3,
               native_edits='{"Task": ["status"]}', self_service_kinds="Leave Application")


def rules(**changes):
    rows = [Row(tool=name, enabled=1, roles="") for name in agent_tools.NAMES]
    for row in rows:
        row.update(changes.get(row.tool, {}))
    return Settings(agent_tools=rows)


class AgentTools(unittest.TestCase):
    def setUp(self):
        frappe.get_roles = MagicMock(return_value=["Employee"])

    # Spec: MUS-SPEC-13-1338E
    def test_all_tools_on_keeps_todays_access(self):
        row = workspace()
        agent_tools.restrict(row, rules(), "employee@example.test")
        self.assertEqual(row, workspace())
        agent_tools.restrict(row, Settings(), "employee@example.test")  # a site not yet migrated has no rows
        self.assertEqual(row, workspace())
        frappe.get_roles.assert_not_called()  # no role rule, no role lookup

    # Spec: MUS-SPEC-13-1338E
    def test_a_switched_off_tool_is_taken_away(self):
        row = workspace()
        agent_tools.restrict(row, rules(**{"Propose record updates": {"enabled": 0}, "Scheduled work": {"enabled": 0}}),
                             "employee@example.test")
        self.assertEqual((row.native_edits, row.self_service_kinds), ("", ""))
        self.assertEqual((row.allow_routines, row.resident_limit), (0, 0))
        self.assertEqual((row.allow_records, row.allow_drafts, row.allow_inbox), (1, 1, 1))

    # Spec: MUS-SPEC-13-1338E
    def test_allowed_roles_only_narrow(self):
        row = workspace()
        settings = rules(**{"Mail": {"roles": "Accounts User\nSystem Manager"}, "Read ERP records": {"roles": "Employee"}})
        agent_tools.restrict(row, settings, "employee@example.test")
        self.assertEqual((row.allow_email, row.allow_gmail), (0, 0))
        self.assertEqual((row.allow_records, row.allow_drawings), (1, 1))
        frappe.get_roles.assert_called_once_with("employee@example.test")
        row = Row(name="WS-1", allow_email=0)
        agent_tools.restrict(row, rules(**{"Mail": {"roles": "Employee"}}), "employee@example.test")
        self.assertEqual(row.allow_email, 0)  # a matching role never grants what the workspace withholds

    # Spec: MUS-SPEC-13-1338E
    def test_settings_name_each_tool_once_with_real_roles(self):
        settings = rules()
        frappe.db.exists = MagicMock(return_value=True)
        agent_tools.validate(settings)
        self.assertEqual(settings["agent_tools"][1].what, agent_tools.TOOLS[1][1])
        settings["agent_tools"].append(Row(tool="Mail", idx=20, enabled=1))
        with self.assertRaisesRegex(Thrown, "once"):
            agent_tools.validate(settings)
        settings = rules(Mail={"roles": "No Such Role", "idx": 6})
        frappe.db.exists = MagicMock(side_effect=lambda doctype, name: name != "No Such Role")
        with self.assertRaisesRegex(Thrown, "No Such Role"):
            agent_tools.validate(settings)

    # Spec: MUS-SPEC-13-1338E
    def test_migrate_adds_only_missing_rows(self):
        inserted = []
        frappe.get_all = MagicMock(return_value=[Row(tool="Read ERP records", idx=1), Row(tool="Mail", idx=2)])
        frappe.get_doc = MagicMock(side_effect=lambda d: SimpleNamespace(db_insert=lambda: inserted.append(d)))
        agent_tools.seed()
        self.assertEqual([d["tool"] for d in inserted], [n for n in agent_tools.NAMES if n not in ("Read ERP records", "Mail")])
        self.assertEqual([d["idx"] for d in inserted], list(range(3, 3 + len(inserted))))
        self.assertTrue(all(d["enabled"] == 1 and d["parent"] == "Muster Settings" for d in inserted))

    # Spec: MUS-SPEC-13-1338E
    def test_flow_tools_listed_only_with_flow(self):
        frappe.only_for = MagicMock()
        compat.flow_installed = lambda: False
        self.assertEqual(agent_tools.flow_tools(), dict(installed=False, note=compat.FLOW_NOTE, tools=[]))
        compat.flow_installed = lambda: True
        frappe.get_all = MagicMock(return_value=["frappe/read_records"])
        self.assertEqual(agent_tools.flow_tools()["tools"], ["frappe/read_records"])
        frappe.get_all.assert_called_once()
        self.assertEqual(frappe.get_all.call_args.args[0], "Flow Tool")


if __name__ == "__main__":
    unittest.main()

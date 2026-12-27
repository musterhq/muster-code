"""Opt-in workspace team: validated admin configuration and the safe employee member list."""
import json
import sys
import unittest
from pathlib import Path
from unittest.mock import MagicMock

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT.parent))
frappe = sys.modules["frappe"] = MagicMock()
frappe._ = lambda text: text


class Invalid(Exception):
    pass


def throw(message):
    raise Invalid(message)


frappe.throw = throw
from muster_enterprise import team_config  # noqa: E402


class Row(dict):
    __getattr__ = dict.get


def agent(ident, manager="", **over):
    row = Row(member_id=ident, display_name=ident.title(), role_title="Lead", manager_id=manager,
              avatar="bear", active=1, instructions="Be brief.", skill="orders", concurrency_limit=2)
    row.update(over)
    return row


def workspace(*agents, configured=1, assignments=1):
    return Row(team_configured=configured, team_assignments=assignments, team_agents=list(agents))


class TeamConfig(unittest.TestCase):
    def rejects(self, doc, text):
        with self.assertRaises(Invalid) as caught:
            team_config.validate(doc)
        self.assertIn(text, str(caught.exception))

    def test_valid_team(self):
        team_config.validate(workspace(agent("lead"), agent("site-a", "lead"), agent("site_b", "site-a")))
        team_config.validate(workspace(configured=0, assignments=0))

    def test_ids(self):
        self.rejects(workspace(agent("Lead")), "lowercase")
        self.rejects(workspace(agent("")), "lowercase")
        self.rejects(workspace(agent("lead"), agent("lead")), "more than once")

    def test_managers(self):
        self.rejects(workspace(agent("lead", "lead")), "itself")
        self.rejects(workspace(agent("lead"), agent("a", "ghost")), "not a team member")
        self.rejects(workspace(agent("lead"), agent("a", "b"), agent("b", "a")), "loops")
        self.rejects(workspace(agent("lead", active=0), agent("a", "lead"), agent("b")), "active manager")
        team_config.validate(workspace(agent("lead"), agent("old", "lead", active=0)))

    def test_single_root_for_assignments(self):
        self.rejects(workspace(agent("a"), agent("b")), "exactly one")
        self.rejects(workspace(agent("a", active=0), assignments=1), "exactly one")
        team_config.validate(workspace(agent("a"), agent("b"), assignments=0))
        team_config.validate(workspace(agent("a"), agent("b", active=0)))
        self.rejects(workspace(configured=0, assignments=1), "Turn on the team")

    def test_limits(self):
        self.rejects(workspace(agent("a", concurrency_limit=11)), "at most")
        self.rejects(workspace(agent("a", concurrency_limit=-1)), "at most")
        self.rejects(workspace(*[agent(f"m{i}", "" if i == 0 else "m0") for i in range(201)]), "at most 200")
        self.rejects(workspace(agent("a", instructions="x" * 4001)), "too long")
        self.rejects(workspace(agent("a", display_name="a@b.c")), "display name")
        self.rejects(workspace(agent("a", avatar="ghost")), "avatar")

    def test_members(self):
        frappe.get_doc.return_value = workspace(agent("lead"), agent("a", "lead", active=0, avatar="nope"),
                                                configured=0)
        self.assertIsNone(team_config.members("WS"))
        frappe.get_doc.return_value["team_configured"] = 1
        found = team_config.members("WS")
        frappe.get_doc.assert_called_with("Muster Workspace", "WS")
        self.assertEqual(found, [
            dict(id="lead", name="Lead", role="Lead", manager="", avatar="bear", enabled=True),
            dict(id="a", name="A", role="Lead", manager="lead", avatar="", enabled=False)])
        self.assertNotIn("Be brief.", json.dumps(found))

    def test_doctype_schema(self):
        base = ROOT / "muster_enterprise" / "doctype"
        ws = json.loads((base / "muster_workspace" / "muster_workspace.json").read_text())
        fields = {f["fieldname"]: f for f in ws["fields"]}
        for name in ("team_tab", "team_configured", "team_assignments", "team_agents"):
            self.assertEqual(fields[name]["permlevel"], 1)
            self.assertIn(name, ws["field_order"])
        self.assertEqual(fields["team_configured"]["default"], "0")
        self.assertEqual(fields["team_agents"]["options"], "Muster Workspace Agent")
        level = [p for p in ws["permissions"] if p.get("permlevel") == 1]
        self.assertEqual([p["role"] for p in level], ["System Manager"])
        child = json.loads((base / "muster_workspace_agent" / "muster_workspace_agent.json").read_text())
        self.assertEqual(child["istable"], 1)
        self.assertEqual(set(child["field_order"]), {"member_id", "display_name", "role_title", "manager_id",
                                                     "avatar", "active", "instructions", "skill",
                                                     "concurrency_limit"})
        text = json.dumps([[fields[n] for n in fields if n.startswith("team")], child]).lower()
        for engine in ("claude", "codex", "openai", "anthropic"):
            self.assertNotIn(engine, text)


def limited(**over):
    doc = workspace(agent("lead"), agent("a", "lead", role_title="QA"), agent("b", "lead", active=0))
    doc.update(over)
    return doc


class Limits(unittest.TestCase):
    def test_policy_saves_with_zero_inherited_and_explicit_roles(self):
        team_config.validate(limited())
        team_config.validate(limited(team_enabled_roles="Lead\n  qa :2\n", team_max_roster=2,
                                     team_max_concurrent=5, team_max_children=3, team_max_depth=2))

    def test_policy_rejects_bad_values(self):
        for over in (dict(team_enabled_roles="Lead\nlead"), dict(team_enabled_roles="QA: x"),
                     dict(team_enabled_roles="QA: -1"), dict(team_enabled_roles="a@b"),
                     dict(team_enabled_roles=": 2"), dict(team_enabled_roles="QA: 1001"),
                     dict(team_max_depth=9), dict(team_max_children=-1), dict(team_max_concurrent=True),
                     dict(team_max_roster=1)):
            with self.subTest(over), self.assertRaises(Invalid):
                team_config.validate(limited(**over))

    def test_policy_reads_fresh_locked_values(self):
        frappe.get_doc.side_effect = None
        frappe.get_doc.return_value = limited(team_enabled_roles="stale")
        frappe.db.get_value.reset_mock()
        frappe.db.get_value.return_value = Row(team_configured=1, team_assignments=1, team_enabled_roles="Lead\nQA: 2", team_max_roster=0,
                                               team_max_concurrent=4, team_max_children=0, team_max_depth=1)
        found = team_config.policy("WS", lock=True)
        self.assertEqual(found, dict(roles={"lead": 0, "qa": 2}, roster=0, concurrent=4, children=0, depth=1,
                                     members={"lead": 2, "a": 2}))
        self.assertTrue(frappe.db.get_value.call_args.kwargs["for_update"])
        frappe.db.get_value.return_value = Row(team_configured=0)
        self.assertIsNone(team_config.policy("WS", lock=True))
        frappe.get_doc.return_value = limited(team_configured=0)
        self.assertIsNone(team_config.policy("WS"))
        frappe.get_doc.return_value = limited()
        self.assertEqual(team_config.policy("WS")["roles"], None)
        frappe.get_doc.return_value = limited(team_enabled_roles="Lead: nope")
        with self.assertRaises(Invalid):
            team_config.policy("WS")

    def test_policy_schema_is_admin_only(self):
        ws = json.loads((ROOT / "muster_enterprise" / "doctype" / "muster_workspace" / "muster_workspace.json").read_text())
        fields = {f["fieldname"]: f for f in ws["fields"]}
        for name in ("team_enabled_roles", "team_max_roster", "team_max_concurrent", "team_max_children",
                     "team_max_depth"):
            self.assertEqual(fields[name]["permlevel"], 1)
            self.assertIn(name, ws["field_order"])
        for name in ("team_max_roster", "team_max_concurrent", "team_max_children", "team_max_depth"):
            self.assertEqual((fields[name]["fieldtype"], fields[name]["default"]), ("Int", "0"))


if __name__ == "__main__":
    unittest.main()

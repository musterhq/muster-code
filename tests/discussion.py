# Spec: MUS-SPEC-13-1178 (muster-code/docs/spec/clauses/13-muster-server.md)
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace as Row
from unittest.mock import MagicMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
frappe = sys.modules["frappe"] = MagicMock()
frappe.whitelist = lambda **kw: lambda fn: fn
frappe.throw.side_effect = ValueError
frappe.PermissionError = PermissionError
from muster_enterprise import api, agent


class Discussion(unittest.TestCase):
    def setUp(self):
        self.row = Row(name="demo", agent_name="Mira", allow_agent=True, agent_profile="model", daily_budget=6000)
        self.scope = (Row(site_id="site"), "employee", self.row)
        for module, name, value in [(api, "access", self.scope), (api, "_thread", ""),
                                     (api, "_insert", None), (api, "_duplicate", False),
                                     (api, "messages", {"rows":[{"body":"Shared brief"}]}),
                                     (agent, "consumed_units", 0), (agent, "profile", {"model":"allowed"}),
                                     (agent, "complete", "Review ready")]:
            hook = patch.object(module, name, return_value=value)
            hook.start()
            self.addCleanup(hook.stop)

    def test_shared(self):
        api.post("demo","Team","Please @Mira review", "r")
        self.assertEqual(api._insert.call_count, 2)
        self.assertEqual(api._insert.call_args.args[:5], ("demo","Team","Review ready",None,"Mira"))
        self.assertGreater(api._insert.call_args.args[5], 0)
        self.assertIn("Shared brief", agent.complete.call_args.args[2])
        self.assertTrue(all(c.args[:2] == ("demo","Team") for c in api.messages.call_args_list))
        api._duplicate.return_value = True
        api.post("demo","Team","Please @Mira review","r")
        agent.complete.assert_called_once()

    def test_specialist(self):
        self.row.allow_projects = self.row.team_configured = True
        doc = {"team_assignments":1, "team_agents":[dict(active=1,member_id="qa", display_name="Asha", role_title="Review", instructions="Check missing evidence")]}
        frappe.get_doc.return_value = doc
        api.post("demo","Team","@qa check","ask")
        self.assertEqual(api._insert.call_args.args[4],"Asha")
        self.assertIn("Check missing evidence",agent.complete.call_args.args[1])
        doc["team_enabled_roles"] = "Lead"
        with self.assertRaises(PermissionError):
            api.post("demo","Team","@qa check","deny")
        agent.complete.assert_called_once()

    def test_plain(self):
        for body in ["hi", "user@Mira.com", "@Miranda", "@Mira@example.org"]:
            api.post("demo","Team",body,"plain")
        agent.complete.assert_not_called()

    def test_revoked(self):
        api.access.side_effect = [self.scope,self.scope,PermissionError()]
        with self.assertRaises(PermissionError):
            api.post("demo","Team","@Mira check","r")
        api._insert.assert_not_called()

    def test_exhausted(self):
        agent.consumed_units.return_value = 6000
        with self.assertRaises(ValueError):
            api.post("demo","Team","@Mira check","r")
        agent.complete.assert_not_called()
        api._insert.assert_not_called()


if __name__ == "__main__":
    unittest.main()

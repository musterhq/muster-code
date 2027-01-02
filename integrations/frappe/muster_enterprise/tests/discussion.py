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
from muster_enterprise import budget
import budget_fixture



class Delivery(unittest.TestCase):
    # Spec: MUS-SPEC-13-1197A
    def test_only_my_exact_post_is_acknowledged(self):
        scope = Row(site_id="site"), "employee", Row(name="demo", agent_name="Mira", allow_agent=True)
        key = api.policy.request_key("site", "employee", "demo", "Team", "abc")
        with patch.object(api, "access", return_value=scope):
            for replied in [False, True]:
                frappe.db.exists.return_value = replied
                frappe.get_all.return_value = [
                    dict(owner="employee", body="@Mira check", request_key=key),
                    dict(owner="employee", body="@Mira check", request_key="earlier"),
                    dict(owner="other", body="@Mira check", request_key="other")]
                rows = api.messages("demo", "Team", receipt="abc")["rows"]
                self.assertEqual([r.get("delivery") for r in rows], [None, None, "sent" if replied else "waiting"])
                self.assertTrue(all("request_key" not in r for r in rows))


class Discussion(unittest.TestCase):
    def setUp(self):
        self.spend = budget_fixture.stub(self, budget)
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
        frappe.db.exists.return_value = None
        frappe.db.exists.side_effect = None
        frappe.throw.reset_mock()

    def test_shared(self):
        api.post("demo","Team","Please @Mira review", "r")
        self.assertEqual(api._insert.call_count, 2)
        self.assertEqual(api._insert.call_args.args[:3], ("demo","Team","Review ready"))
        self.assertEqual(api._insert.call_args.args[4], "Mira")
        self.assertGreater(api._insert.call_args.args[5], 0)
        self.assertIn("Shared brief", agent.complete.call_args.args[2])
        self.assertTrue(all(c.args[:2] == ("demo","Team") for c in api.messages.call_args_list))
        api._duplicate.return_value = True
        frappe.db.exists.return_value = "M2"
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
        api._insert.assert_called_once()
        self.assertIsNone(api._insert.call_args.args[4] if len(api._insert.call_args.args) > 4 else None)
        agent.complete.assert_not_called()

    def test_exhausted(self):
        agent.consumed_units.return_value = 6000
        with self.assertRaises(ValueError):
            api.post("demo","Team","@Mira check","r")
        agent.complete.assert_not_called()
        self.assertEqual(api._insert.call_args.args[:3], ("demo","Team","@Mira check"))
        api._insert.assert_called_once()
        self.assertIn("daily chat tokens", frappe.throw.call_args.args[0])

    def test_model_failure_keeps_message_and_retry_replies_once(self):
        agent.complete.side_effect = RuntimeError("quota")
        with self.assertRaises(ValueError):
            api.post("demo","Team","@Mira check","r")
        api._insert.assert_called_once()
        self.assertEqual(api._insert.call_args.args[:4][2], "@Mira check")
        self.assertIn("posted", frappe.throw.call_args.args[0])
        key = api._insert.call_args.args[3]
        agent.complete.side_effect = None
        api._duplicate.return_value = True
        api.post("demo","Team","@Mira check","r")
        self.assertEqual(api._insert.call_count, 2)
        reply = api._insert.call_args.args
        self.assertEqual((reply[2], reply[4]), ("Review ready", "Mira"))
        self.assertNotEqual(reply[3], key)
        self.assertNotIn("@Mira check", json_question_history(agent.complete.call_args.args[2]))

    def test_retry_after_reply_is_a_no_op(self):
        api.post("demo","Team","@Mira check","r")
        api._duplicate.return_value = True
        frappe.db.exists.return_value = "M1"
        api.post("demo","Team","@Mira check","r")
        agent.complete.assert_called_once()
        self.assertEqual(api._insert.call_count, 2)

    def test_send_returns_refreshed_room(self):
        result = api.post("demo","Team","@Mira check","r")
        self.assertEqual(result["rows"], [{"body":"Shared brief"}])


def json_question_history(prompt):
    import json
    return [m["text"] for m in json.loads(prompt)["discussion"]]


if __name__ == "__main__":
    unittest.main()

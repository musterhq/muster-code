# Spec: MUS-SPEC-13-1207 (docs/spec/clauses/13-1207-private-room-1207.md)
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
from muster_enterprise import api, agent, projects
from muster_enterprise import budget
import budget_fixture


KIND = "Muster Project Message"
CATALOG = [dict(id="P1", title="Alpha"), dict(id="P2", title="Beta")]


class Store:
    def __init__(self):
        self.rows = []

    def get_all(self, doctype, filters=None, fields=None, **kw):
        if doctype != KIND:
            return []
        found = [dict(r) for r in self.rows if all(r.get(k) == v for k, v in filters.items())]
        found.sort(key=lambda r: r["creation"], reverse=True)
        return [{f: r.get(f) for f in fields} for r in found][:kw.get("limit_page_length") or None]

    def get_value(self, doctype, filters, field=None, **kw):
        match = next((r for r in self.rows if doctype == KIND
                      and all(r.get(k) == v for k, v in filters.items())), None)
        return match and match.get(field)

    def exists(self, doctype, filters):
        return bool(self.get_value(doctype, filters, "name"))

    def get_doc(self, values):
        store = self

        class Doc:
            def insert(self, **kw):
                assert values["doctype"] == KIND
                store.rows.append(dict(values, name="M%d" % len(store.rows), owner="staff",
                                       creation="2026-12-30 10:00:%02d" % len(store.rows)))
        return Doc()


class ProjectMessages(unittest.TestCase):
    def setUp(self):
        self.spend = budget_fixture.stub(self, budget)
        frappe.reset_mock()
        frappe.throw.side_effect = ValueError
        self.store = Store()
        frappe.get_all.side_effect = self.store.get_all
        frappe.db.get_value.side_effect = self.store.get_value
        frappe.db.exists.side_effect = self.store.exists
        frappe.get_doc.side_effect = self.store.get_doc
        frappe.utils.today.return_value = "2026-12-30"
        self.row = Row(name="w", allow_projects=True, allow_project_discussion=True, allow_agent=True,
                       agent_name="Mira", agent_profile="model", daily_budget=6000, team_configured=False)
        api.member = lambda: (Row(site_id="site"), "staff")
        api.workspaces = lambda user: [self.row]
        api.deny = MagicMock(side_effect=PermissionError)
        api.agent_available = lambda row: True
        for module, name, value in [(projects, "catalog_rows", CATALOG), (agent, "consumed_units", 0),
                                     (agent, "profile", {"model": "allowed"}), (agent, "complete", "Plan ready")]:
            hook = patch.object(module, name, return_value=value)
            hook.start()
            self.addCleanup(hook.stop)
        api.messages = MagicMock()
        api._insert = MagicMock()

    # Spec: MUS-SPEC-13-1207A
    def test_messages_are_separate_per_project_and_chronological(self):
        api.project_message("w", "P1", "First alpha", "a1")
        api.project_message("w", "P2", "Beta note", "b1")
        api.project_message("w", "P1", "Second alpha", "a2")
        result = api.project_messages("w", "P1")
        self.assertEqual(result["site_id"], "site")
        self.assertEqual([r["body"] for r in result["rows"]], ["First alpha", "Second alpha"])
        self.assertEqual(set(result["rows"][0]), {"id", "owner", "body", "creation", "author"})
        self.assertEqual(result["rows"][0]["author"], "")
        self.assertTrue(all(r["doctype"] == KIND for r in self.store.rows))
        api._insert.assert_not_called()
        api.messages.assert_not_called()

    # Spec: MUS-SPEC-13-1207B
    def test_requires_catalog_project_grant_and_discussion(self):
        with self.assertRaises(PermissionError):
            api.project_messages("w", "OTHER")
        with self.assertRaises(PermissionError):
            api.project_message("w", "OTHER", "hi", "x")
        self.row.allow_project_discussion = False
        for call in (lambda: api.project_messages("w", "P1"), lambda: api.project_message("w", "P1", "hi", "y")):
            with self.assertRaises(PermissionError):
                call()
        self.row.allow_project_discussion, self.row.allow_projects = True, False
        with self.assertRaises(PermissionError):
            api.project_messages("w", "P1")
        self.row.allow_projects = True
        for body, rid in [("", "z"), (" ", "z"), ("x" * 4001, "z"), ("ok", ""), ("ok", "r" * 141)]:
            with self.assertRaises(PermissionError):
                api.project_message("w", "P1", body, rid)
        self.assertEqual(self.store.rows, [])

    # Spec: MUS-SPEC-13-1207C
    def test_retry_is_idempotent_and_receipt_only_marks_own_message(self):
        api.project_message("w", "P1", "Hello", "r1")
        api.project_message("w", "P1", "Hello", "r1")
        self.assertEqual(len(self.store.rows), 1)
        with self.assertRaises(PermissionError):
            api.project_message("w", "P1", "Changed", "r1")
        with self.assertRaises(PermissionError):
            api.project_message("w", "P2", "Hello", "r1")
        self.store.rows.append(dict(doctype=KIND, workspace="w", project="P1", body="Hello", owner="other",
                                    author="", request_key="theirs", name="X", creation="2026-12-30 11:00:00"))
        rows = api.project_messages("w", "P1", receipt="r1")["rows"]
        self.assertEqual([r.get("delivery") for r in rows], ["sent", None])
        self.assertTrue(all("request_key" not in r for r in rows))
        self.assertNotIn("delivery", api.project_messages("w", "P1")["rows"][0])
        with self.assertRaises(PermissionError):
            api.project_messages("w", "P1", receipt="r" * 101)

    # Spec: MUS-SPEC-13-1207D
    def test_directed_agent_answers_in_project_only(self):
        api.project_message("w", "P1", "Context only", "c0")
        api.project_message("w", "P2", "Secret beta", "c1")
        result = api.project_message("w", "P1", "@Mira summarise", "q1")
        rows = result["rows"]
        self.assertEqual([r["author"] for r in rows], ["", "", "Mira"])
        self.assertEqual(rows[-1]["body"], "Plan ready")
        prompt = agent.complete.call_args.args[2]
        self.assertIn("Context only", prompt)
        self.assertNotIn("Secret beta", prompt)
        reply = self.store.rows[-1]
        self.assertEqual((reply["project"], reply["author"]), ("P1", "Mira"))
        self.assertGreater(reply["units"], 0)
        api.project_message("w", "P1", "@Mira summarise", "q1")
        agent.complete.assert_called_once()
        self.assertEqual(rows[1].get("delivery"), "sent")
        api._insert.assert_not_called()

    # Spec: MUS-SPEC-13-1207C
    def test_waiting_until_agent_replies_and_plain_never_calls_model(self):
        agent.complete.side_effect = RuntimeError
        with self.assertRaises(ValueError):
            api.project_message("w", "P1", "@Mira help", "q2")
        self.assertEqual(len(self.store.rows), 1)
        self.assertEqual(api.project_messages("w", "P1", receipt="q2")["rows"][0]["delivery"], "waiting")
        agent.complete.side_effect = None
        agent.complete.return_value = "Done"
        api.project_message("w", "P1", "@Mira help", "q2")
        self.assertEqual(len(self.store.rows), 2)
        self.assertEqual(api.project_messages("w", "P1", receipt="q2")["rows"][0]["delivery"], "sent")
        agent.complete.reset_mock()
        for body in ["hi", "user@Mira.com", "@Miranda"]:
            api.project_message("w", "P1", body, body)
        agent.complete.assert_not_called()

    # Spec: MUS-SPEC-13-1207E
    def test_grants_rechecked_before_model_and_before_posting(self):
        agent.complete.side_effect = lambda *a, **k: setattr(self.row, "allow_project_discussion", False) or "Late"
        with self.assertRaises(PermissionError):
            api.project_message("w", "P1", "@Mira late", "g1")
        self.assertEqual([r["author"] or "" for r in self.store.rows], [""])
        self.row.allow_project_discussion = True
        agent.complete.side_effect = None
        self.row.allow_agent = False
        api.project_message("w", "P1", "@Mira off", "g2")
        self.assertEqual(agent.complete.call_count, 1)
        self.row.allow_agent = True
        with patch.object(agent, "consumed_units", return_value=6000):
            with self.assertRaises(ValueError):
                api.project_message("w", "P1", "@Mira broke", "g3")
        self.assertEqual(agent.complete.call_count, 1)

    # Spec: MUS-SPEC-13-1207F
    def test_budget_ledger_counts_project_replies_and_no_tools_or_tasks(self):
        # Project replies reserve and settle on the shared token ledger (#1338).
        source = (Path(__file__).resolve().parents[1] / "muster_enterprise" / "project_messages.py").read_text()
        self.assertIn("budget.reserve(user, row, budget.CHAT", source)
        self.assertIn("budget.settle(ticket, usage)", source)
        api.project_message("w", "P1", "@Mira create a task", "t1")
        self.assertEqual(agent.complete.call_args.args[3] <= 512, True)
        self.assertNotIn("tools", agent.complete.call_args.kwargs)
        frappe.get_doc.assert_called()
        self.assertTrue(all(c.args[0]["doctype"] == KIND for c in frappe.get_doc.call_args_list))


if __name__ == "__main__":
    unittest.main()

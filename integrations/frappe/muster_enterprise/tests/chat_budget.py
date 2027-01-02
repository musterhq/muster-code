"""Private agent workflow with a scripted provider. No credentials or external requests."""
import sys
import unittest
from contextlib import ExitStack
from pathlib import Path
from types import SimpleNamespace as Row
from unittest.mock import MagicMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
frappe = sys.modules["frappe"] = MagicMock()
frappe.whitelist = lambda **kw: lambda fn: fn
frappe.PermissionError = PermissionError
try:
    import requests  # noqa: F401  Ships with Frappe on a bench; a bare Python has none, and the calls are patched below.
except ImportError:
    sys.modules["requests"] = MagicMock()
from muster_enterprise import agent, api, flow_chat

USER = "staff@example.test"
THREAD = "512fa200-2df0-4022-b689-a36774bb6d68"
USAGE = {"prompt_tokens": 142, "completion_tokens": 8, "total_tokens": 150}


class ChatBudget(unittest.TestCase):
    def setUp(self):
        stack = ExitStack()
        self.addCleanup(stack.close)
        stub = lambda obj, key, **kw: stack.enter_context(patch.object(obj, key, **kw))
        frappe.reset_mock()
        def deny(msg, *args):
            raise PermissionError(msg)
        frappe.throw.side_effect = deny
        frappe.utils.today.return_value = "2026-12-28"
        frappe.get_single.return_value = Row(work_guidance="")
        frappe.get_all.return_value = []
        self.row = Row(name="design", workspace_title="Design", industry="", work_function="",
                       allow_agent=True, allow_records=True, allow_learning=False, order_skill=False,
                       agent_profile="studio", agent_name="Mira", agent_instructions="", daily_budget=5000,
                       chat_access="workspace", allow_documents=False)
        self.access = stub(api, "access", return_value=(Row(site_id="site"), USER, self.row))
        self.profile = stub(agent, "profile", return_value={"url": "https://fixture.example/chat", "model": "model"})
        self.tools = stub(flow_chat, "tools_for", return_value=[{"type":"function", "function":{
            "name":"tasks", "description":"a" * 2400, "parameters":{"type":"object"}}}])
        self.used = 50
        self.ledger = stub(agent, "consumed_units", side_effect=lambda user, workspace, *lane: self.used)
        self.post = stack.enter_context(patch("requests.Session")).return_value.__enter__.return_value.post
        self.post.return_value.status_code = 200
        self.reply = {"choices":[{"message":{"content":"Hello!"}, "finish_reason":"stop"}], "usage":USAGE}
        self.post.return_value.json.return_value = self.reply
        stub(api, "_duplicate", return_value=False)
        stub(api, "_touch_chat")
        stub(api.panels, "from_chat", return_value=None)
        self.rows = []
        def insert(workspace, visibility, body, key, author=None, units=0, sources=None, conversation=""):
            self.used += units
            self.rows.append(dict(body=body, author=author))
        stub(api, "_insert", side_effect=insert)
        stub(api, "_agent_messages", side_effect=lambda *a: self.rows[::-1] if a[-1] == 50 else [])

    def chat(self, text):
        return agent.answer(USER, self.row, text, conversation=THREAD, flow_mode="workspace")

    # Spec: MUS-SPEC-02-1162A (docs/spec/clauses/02-chat-budget.md#mus-spec-02-1162a)
    def test_greetings_and_requests(self):
        self.row.daily_budget = 1100
        for greeting in ("hi", " Hello! ", "Namaste.", "HI"):
            self.assertEqual(self.chat(greeting)[0], "Hello!")
            self.assertNotIn("tools", self.post.call_args.kwargs["json"])
        self.tools.assert_not_called()
        self.row.daily_budget = 5000
        for request in ("hi, get tasks", "hello\nget tasks", "namaste check orders", "history", "hi?"):
            self.chat(request)
            self.tools.assert_called_with(self.row, "workspace", request)
            self.assertTrue(self.post.call_args.kwargs["json"]["tools"])
        self.post.reset_mock()
        self.used = self.row.daily_budget
        with self.assertRaisesRegex(PermissionError, "daily chat tokens"):
            self.chat("hello")
        self.post.assert_not_called()
        self.used = 0
        self.profile.return_value = None
        with self.assertRaises(PermissionError):
            self.chat("hi")
        self.post.assert_not_called()

    # Spec: MUS-SPEC-02-1162B (docs/spec/clauses/02-chat-budget.md#mus-spec-02-1162b)
    def test_settlement_and_fallback(self):
        def charge():
            return agent.answer(USER, self.row, "Status", conversation=THREAD)[1]
        self.reply.pop("usage")
        full = charge()
        self.assertGreater(full, 512)
        self.assertEqual(self.post.call_args.kwargs["json"]["max_tokens"], 512)
        for raw in (None, [], {}, {"total_tokens":2}, dict(USAGE, total_tokens=151),
                    dict(USAGE, completion_tokens=True, total_tokens=143),
                    dict(USAGE, completion_tokens=513, total_tokens=655),
                    dict(USAGE, prompt_tokens=3 * full, total_tokens=3 * full + 8),
                    dict(USAGE, prompt_tokens=0, total_tokens=8), dict(USAGE, prompt_tokens=142.0)):
            with self.subTest(usage=raw):
                self.reply["usage"] = raw
                self.assertEqual(charge(), full)
        self.reply["usage"] = USAGE
        # Every actor now settles to the provider report, not only direct chat (#1338).
        self.assertEqual(agent.answer(USER, self.row, "Status")[1], 150)
        self.assertEqual(charge(), 150)
        self.used += 150
        self.row.daily_budget = self.used + full - 512 + 40
        self.assertEqual(charge(), 150)
        self.assertEqual(self.post.call_args.kwargs["json"]["max_tokens"], 40)
        self.used += 150
        with self.assertRaisesRegex(PermissionError, "You've used .* of your .* daily chat tokens"):
            charge()

    # Spec: MUS-SPEC-02-1162C (docs/spec/clauses/02-chat-budget.md#mus-spec-02-1162c)
    def test_message_budget(self):
        result = api.post("design", "Agent", "hello", request_id="first", conversation=THREAD)
        self.assertEqual(result["budget"], dict(used=200, limit=5000, day="2026-12-28"))
        self.assertEqual([r["body"] for r in result["rows"]], ["hello","Hello!"])
        self.ledger.assert_called_with(USER, "design", "Chat")
        for self.used in (4800, 5000, 5200):
            for_chat = api.messages("design", "Agent", THREAD)
            self.assertEqual(for_chat["budget"], dict(used=self.used, limit=5000, day="2026-12-28"))
        self.ledger.reset_mock()
        self.assertNotIn("budget", api.messages("design", "Private"))
        self.ledger.assert_not_called()
        self.ledger.side_effect = RuntimeError("private detail")
        self.assertNotIn("budget", api.messages("design", "Agent", THREAD))
        with self.assertRaises(RuntimeError):
            self.chat("hello")
        self.ledger.reset_mock()
        self.access.side_effect = PermissionError("Denied")
        with self.assertRaises(PermissionError):
            api.messages("design", "Agent", THREAD)
        self.ledger.assert_not_called()


if __name__ == "__main__":
    unittest.main()

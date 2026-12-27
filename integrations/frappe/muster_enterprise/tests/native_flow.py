# Spec: 12.Native-Flow
import sys, unittest
from pathlib import Path
from unittest.mock import MagicMock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
f = sys.modules["frappe"] = MagicMock()
f.whitelist = lambda **kwargs: lambda fn: fn
f.PermissionError = PermissionError
from muster_enterprise import native_flow as n


class NativeFlow(unittest.TestCase):
    def test_challenge_disappears_after_result(self):
        event = {
            "seq": 4,
            "type": "approval_required",
            "calls": [{"id": "r", "name": "request_secret", "args": {"fieldname": "api_key"}}],
        }
        self.assertEqual(n.pending([event])[0][0], 4)
        self.assertEqual(n.pending([event, {"type": "tool_result", "tool_call_id": "r"}]), [])

    def test_only_explicit_client_tools(self):
        cfg = dict(
            tools=["read", "grep", "web_fetch"],
            extension_tools=["foo"],
            confirm_tools=["delete"],
            client_tools=[
                {"function": {"name": name}} for name in ["delete", "request_secret", "read_screen"]
            ],
        )
        n.narrow(cfg, {"read", "read_screen"})
        self.assertEqual(cfg["tools"], ["read"])
        self.assertEqual(cfg["extension_tools"], [])
        self.assertEqual(cfg["client_tools"], [{"function": {"name": "read_screen"}}])
        self.assertIn("read", cfg["confirm_tools"])

    def test_no_raw_credential_in_view(self):
        rows = n.history(
            [
                dict(
                    type="assistant_message",
                    content=[
                        dict(type="tool_call", name="request_secret", arguments={"password": "FORBIDDEN"})
                    ],
                ),
                dict(type="tool_result", name="request_secret", content="FORBIDDEN"),
            ]
        )
        self.assertNotIn("FORBIDDEN", str(rows))

    def test_challenge_must_match(self):
        with self.assertRaises(PermissionError):
            n.check_challenge("old", "new")

    def test_deny_overrides_misleading_model_confirmation(self):
        events = [
            dict(type="tool_result", name="request_secret", is_error=True, content='{"status":"denied"}'),
            dict(type="assistant_message", content=[{"type": "text", "text": "Saved the key"}]),
        ]
        rows = n.history(events)
        self.assertEqual(
            rows, [dict(kind="error", name="request_secret", body="Declined. The tool did not run.")]
        )

    def test_password_saved_only_when_the_server_confirms_it(self):
        for raw in ("{}", '{"saved":false}', "success", "not set"):
            self.assertEqual(
                n.history([dict(type="tool_result", name="request_secret", content=raw)])[0]["kind"], "error"
            )
        self.assertEqual(
            n.history([dict(type="tool_result", name="request_secret", content='{"saved":true}')])[0]["kind"],
            "tool",
        )

    def test_challenges_are_bound_to_session_approval_and_call(self):
        call = dict(id="same", name="read")
        first = n._challenge("chat-a", 1, call)
        self.assertNotEqual(first, n._challenge("chat-b", 1, call))
        self.assertNotEqual(first, n._challenge("chat-a", 2, call))
        self.assertNotEqual(first, n._challenge("chat-a", 1, dict(id="same", name="request_secret")))

    def test_only_latest_call_remains_when_an_id_is_reused(self):
        row = dict(type="approval_required", calls=[dict(id="repeat", name="read")])
        pending = n.pending(
            [dict(row, seq=1), dict(type="tool_result", tool_call_id="repeat"), dict(row, seq=4)]
        )
        self.assertEqual([i for i, _ in pending], [4])


if __name__ == "__main__":
    unittest.main()

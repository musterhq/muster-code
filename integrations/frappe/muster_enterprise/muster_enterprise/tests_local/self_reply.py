"""Opt-in WhatsApp self replies: signed, fresh, private, read-only and answered at most once."""
import hashlib
import hmac
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import MagicMock, Mock

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
frappe = sys.modules["frappe"] = MagicMock()
frappe.whitelist = lambda **kw: lambda fn: fn
frappe.PermissionError = PermissionError
sys.modules["frappe.utils.password"] = Mock()
for name in ("agent", "api", "event_watch", "policy", "inbox"):
    sys.modules["muster_enterprise." + name] = Mock()
from muster_enterprise import self_reply as sr, whatsapp_events as wa

INBOUND, REPLY = "inbound-test-key", "reply-test-key-0001"
ME, OTHER, GROUP = "15550000001@s.whatsapp.net", "15550000002@s.whatsapp.net", "120363000000000001@g.us"
NOW, PAIRED, OPTED = 1_800_000_000_000, 1_799_999_000_000, 1_799_998_000_000


class Row(dict):
    __getattr__ = dict.get


def config(**over):
    account = {"enabled": True, "user": "me@test.invalid", "workspace": "WS", "service": "whatsapp",
               "scopes": {"self": ME}, "participants": {ME: "Me"}, "allow_self_reply": True,
               "self_since_ms": PAIRED, "reply_secret": REPLY}
    account.update(over)
    return {"enabled": True, "secret": INBOUND, "window_ms": 300000, "accounts": {"acct": account}}


def spool(event_id="E1", text="@Muster when is the pour?", created=NOW - 1000, chat=ME, sender=ME):
    raw = json.dumps({"account": "acct", "scope": "self", "chat": chat, "id": event_id, "sender": sender,
                      "text": text, "created_ms": created}).encode()
    sig = "v1=" + hmac.new(INBOUND.encode(), f"{NOW}.".encode() + raw, hashlib.sha256).hexdigest()
    return wa.accept(raw, str(NOW), sig)


class SelfReply(unittest.TestCase):
    def setUp(self):
        frappe.reset_mock()
        self.tmp = tempfile.TemporaryDirectory()
        frappe.get_site_path = lambda *p: str(Path(self.tmp.name, *p))
        frappe.local.site = "site.test"
        frappe.conf = {"muster_whatsapp_events": config()}
        frappe.session.user = "worker"
        frappe.set_user.side_effect = lambda user: setattr(frappe.session, "user", user)
        frappe.get_single.return_value = Row(site_id="harbour")
        wa._now_ms = lambda: NOW
        self.keys, self.inserted = set(), []
        frappe.db.exists.side_effect = lambda dt, f: f["request_key"] in self.keys
        self.watch = Row(name="W1", service="whatsapp", scope="self", opted_in_ms=OPTED, cursor_ms=0)
        frappe.get_all.side_effect = lambda *a, **kw: [Row(self.watch)] if self.watch else []
        self.row = Row(name="WS", allow_whatsapp_event=True)
        self.allowed = [True]
        ew = sr.event_watch = Mock(DOCTYPE="Muster Event Watch", MIN_UNITS=32)
        ew.eligible.side_effect = lambda user, ws, watch, reader, units=32: (
            self.row if self.allowed.pop(0) and frappe.session.user == user else None) if self.allowed else self.row
        sr.policy = Mock(request_key=lambda *a: json.dumps(a))
        sr.api = Mock(_insert=Mock(side_effect=self.insert))
        sr.agent = Mock(answer=Mock(return_value=("The pour is Tuesday.", 200, {})))

    def tearDown(self):
        self.tmp.cleanup()

    def insert(self, workspace, visibility, body, key, author=None, units=0, sources=None, conversation=""):
        self.keys.add(key)
        self.inserted.append((workspace, visibility, body, key, units, conversation, frappe.session.user))

    def test_answers_once_into_private_inbox_with_watch_key(self):
        spool()
        self.assertEqual(sr.answer_self("acct", "E1"), "The pour is Tuesday.")
        self.assertEqual(frappe.session.user, "worker")
        ws, vis, _, key, units, conv, user = self.inserted[0]
        self.assertEqual((ws, vis, units, conv, user), ("WS", "Agent", 200, "event-whatsapp:W1", "me@test.invalid"))
        self.assertEqual(json.loads(key), ["harbour", "me@test.invalid", "WS", "EventWatch", ["whatsapp", "self", "E1"]])
        user, row, prompt = sr.agent.answer.call_args.args
        self.assertEqual(prompt, sr.PROMPT)
        self.assertIsNone(sr.agent.answer.call_args.kwargs["conversation"])
        self.assertEqual(json.loads(sr.agent.answer.call_args.kwargs["attachments"])["untrusted_text"], "when is the pour?")
        self.assertIsNone(sr.answer_self("acct", "E1"))
        self.keys.clear()
        self.assertIsNone(sr.answer_self("acct", "E1"))
        self.assertEqual(sr.agent.answer.call_count, 1)

    def test_refuses_without_strict_opt_in(self):
        spool()
        for over in ({"allow_self_reply": "yes"}, {"allow_self_reply": False}, {"self_since_ms": 0},
                     {"reply_secret": INBOUND}, {"reply_secret": "short"},
                     {"scopes": {"self": GROUP}, "participants": {GROUP: "G"}},
                     {"participants": {ME: "Me", OTHER: "Them"}}, {"scopes": {"self": OTHER}}):
            frappe.conf = {"muster_whatsapp_events": config(**over)}
            self.assertIsNone(sr.answer_self("acct", "E1"), over)
        self.assertIsNone(sr.answer_self("nobody", "E1"))
        sr.agent.answer.assert_not_called()

    def test_refuses_unsuitable_events(self):
        cases = {"P": dict(text="when is the pour?"), "H": dict(created=PAIRED - 1),
                 "O": dict(created=OPTED - 1), "S": dict(created=NOW - sr.MAX_AGE_MS - 1),
                 "B": dict(text="@Musterbot hi"), "E": dict(text="@Muster   ")}
        for event_id, over in cases.items():
            spool(event_id, **over)
            self.assertIsNone(sr.answer_self("acct", event_id), event_id)
        self.assertIsNone(sr.answer_self("acct", "missing"))
        self.assertIsNone(sr.answer_self("acct", "../x"))
        with self.assertRaises(PermissionError):
            spool("G", chat=GROUP, sender=ME)
        sr.agent.answer.assert_not_called()

    def test_stale_by_age_at_reply_time(self):
        spool()
        wa._now_ms = lambda: NOW + sr.MAX_AGE_MS
        self.assertIsNone(sr.answer_self("acct", "E1"))

    def test_permission_and_watch_checked_before_and_after_model(self):
        spool("E1")
        self.allowed = [False]
        self.assertIsNone(sr.answer_self("acct", "E1"))
        sr.agent.answer.assert_not_called()
        self.allowed = [True, False]
        self.assertIsNone(sr.answer_self("acct", "E1"))
        self.assertEqual(self.inserted, [])
        self.row = Row(name="WS", allow_whatsapp_event=False)
        spool("E2")
        self.assertIsNone(sr.answer_self("acct", "E2"))
        self.row = Row(name="WS", allow_whatsapp_event=True)
        spool("E3")
        sr.agent.answer.side_effect = lambda *a, **kw: (self.watch.update(opted_in_ms=OPTED + 1), ("x", 50, {}))[1]
        self.assertIsNone(sr.answer_self("acct", "E3"))
        self.assertEqual(self.inserted, [])

    def test_model_failure_can_retry_but_spend_happens_once(self):
        spool()
        sr.agent.answer.side_effect = ValueError("down")
        self.assertIsNone(sr.answer_self("acct", "E1"))
        sr.agent.answer.side_effect = None
        self.assertEqual(sr.answer_self("acct", "E1"), "The pour is Tuesday.")
        self.assertEqual(len(self.inserted), 1)

    def request(self, event_id="E1", key=REPLY, account="acct", ts=NOW, body=None):
        raw = json.dumps({"event_id": event_id} if body is None else body).encode()
        sig = "v1=" + hmac.new(key.encode(), f"{ts}.{account}.".encode() + raw, hashlib.sha256).hexdigest()
        frappe.request = Mock(headers={"X-Muster-Account": account, "X-Muster-Timestamp": str(ts),
                                       "X-Muster-Signature": sig}, get_data=Mock(return_value=raw))

    def test_signed_post_returns_signed_answer(self):
        spool()
        self.request()
        out = sr.reply("E1")
        self.assertEqual(out["answer"], "The pour is Tuesday.")
        expected = hmac.new(REPLY.encode(), f"{out['timestamp']}.acct.E1.{out['answer']}".encode(),
                            hashlib.sha256).hexdigest()
        self.assertEqual(out["signature"], "v1=" + expected)

    def test_authentication_before_lookup(self):
        spool()
        original, sr._record = sr._record, Mock(side_effect=AssertionError("looked up"))
        try:
            for kw in ({"key": INBOUND}, {"key": "wrong-key-000000000"}, {"ts": NOW - 300001}, {"account": "x"}):
                self.request(**kw)
                with self.assertRaises(PermissionError):
                    sr.reply("E1")
            self.request(event_id="E2")
            with self.assertRaises(PermissionError):
                sr.reply("E1")
            self.request(body={"event_id": "E1", "post": True})
            with self.assertRaises(PermissionError):
                sr.reply("E1")
        finally:
            sr._record = original
        sr.agent.answer.assert_not_called()


if __name__ == "__main__":
    unittest.main()

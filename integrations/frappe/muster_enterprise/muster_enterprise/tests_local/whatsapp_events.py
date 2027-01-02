"""WhatsApp selected-chat events: signed gateway push into a site-private spool, read by the mapped user only."""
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
from muster_enterprise import whatsapp_events as wa

SECRET = "test-only-key"
CHAT, OTHER_CHAT = "120363000000000001@g.us", "120363000000000002@g.us"
ALICE_JID, MALLORY_JID = "15550000001@s.whatsapp.net", "15550000009@s.whatsapp.net"
NOW = 1_800_000_000_000


def config(**over):
    base = {"enabled": True, "secret": SECRET, "window_ms": 300000, "accounts": {
        "acct-a": {"enabled": True, "user": "a@test.invalid", "workspace": "WS-A", "service": "whatsapp",
                   "scopes": {"ops": CHAT}, "participants": {ALICE_JID: "Alice"}},
        "acct-b": {"enabled": True, "user": "b@test.invalid", "workspace": "WS-B", "service": "whatsapp",
                   "scopes": {"ops": OTHER_CHAT}, "participants": {ALICE_JID: "Alice"}}}}
    base.update(over)
    return base


def event(**over):
    body = {"account": "acct-a", "scope": "ops", "chat": CHAT, "id": "MSG.1", "sender": ALICE_JID,
            "text": "Please check the pour schedule", "created_ms": NOW - 1000}
    body.update(over)
    return json.dumps(body).encode()


def sign(raw, ts=NOW, key=SECRET):
    return "v1=" + hmac.new(key.encode(), f"{ts}.".encode() + raw, hashlib.sha256).hexdigest()


class WhatsAppEvents(unittest.TestCase):
    def setUp(self):
        frappe.reset_mock()
        self.tmp = tempfile.TemporaryDirectory()
        frappe.get_site_path = lambda *p: str(Path(self.tmp.name, *p))
        frappe.local.site = "site.test"
        frappe.conf = {"muster_whatsapp_events": config()}
        frappe.session.user = "a@test.invalid"
        frappe.db.get_value = lambda doctype, name, field: name in ("a@test.invalid", "b@test.invalid")
        wa._now_ms = lambda: NOW

    def tearDown(self):
        self.tmp.cleanup()

    def push(self, raw=None, ts=NOW, sig=None):
        raw = event() if raw is None else raw
        return wa.accept(raw, str(ts), sign(raw, ts) if sig is None else sig)

    def refused(self, readable=True, **kw):
        with self.assertRaises(PermissionError):
            self.push(**kw)
        if readable:
            self.assertEqual(wa.poll("a@test.invalid", "WS-A", "whatsapp", "ops", 0), [])
        else:
            with self.assertRaises(PermissionError):
                wa.poll("a@test.invalid", "WS-A", "whatsapp", "ops", 0)

    def test_signed_mapped_event_round_trips_with_exact_chat(self):
        self.assertTrue(self.push())
        self.assertTrue(wa.eligible("a@test.invalid", "WS-A", "whatsapp"))
        self.assertEqual(wa.poll("a@test.invalid", "WS-A", "whatsapp", "ops", 0), [
            {"id": "MSG.1", "sender": "Alice", "text": "Please check the pour schedule",
             "created_ms": NOW - 1000, "thread": CHAT}])
        # The cursor is inclusive (event_watch dedupes by request key), so an event in the cursor's
        # millisecond is still returned; anything older is not.
        self.assertEqual(len(wa.poll("a@test.invalid", "WS-A", "whatsapp", "ops", NOW - 1000)), 1)
        self.assertEqual(wa.poll("a@test.invalid", "WS-A", "whatsapp", "ops", NOW - 999), [])

    def test_duplicate_is_stored_once(self):
        self.assertTrue(self.push())
        self.assertFalse(self.push())
        self.assertEqual(len(wa.poll("a@test.invalid", "WS-A", "whatsapp", "ops", 0)), 1)

    def test_push_refusals(self):
        self.refused(sig="")
        self.refused(sig="v1=" + "0" * 64)
        self.refused(sig=sign(event(), key="wrong"))
        self.refused(ts=NOW - 300001)
        self.refused(ts=NOW + 300001)
        self.refused(ts="abc", sig="v1=00")
        self.refused(raw=event(account="nobody"))
        self.refused(raw=event(scope="finance"))
        self.refused(raw=event(chat=OTHER_CHAT))
        self.refused(raw=event(sender=MALLORY_JID))
        self.refused(raw=event(id="../../etc"))
        self.refused(raw=event(text=""))
        self.refused(raw=event(text={"x": 1}))
        self.refused(raw=b"not json")

    def test_disabled_or_absent_config_refuses_everything(self):
        for conf in ({}, {"muster_whatsapp_events": config(enabled=False)},
                     {"muster_whatsapp_events": config(secret="")}):
            frappe.conf = conf
            with self.assertRaises(PermissionError):
                self.push()
            self.assertFalse(wa.eligible("a@test.invalid", "WS-A", "whatsapp"))
        conf = config()
        conf["accounts"]["acct-a"]["enabled"] = False
        frappe.conf = {"muster_whatsapp_events": conf}
        self.refused(readable=False)
        self.assertFalse(wa.eligible("a@test.invalid", "WS-A", "whatsapp"))

    def test_read_refusals_and_isolation(self):
        self.assertTrue(self.push())
        for user in ("Guest", "Administrator", "b@test.invalid"):
            frappe.session.user = user
            self.assertFalse(wa.eligible("a@test.invalid", "WS-A", "whatsapp"))
            with self.assertRaises(PermissionError):
                wa.poll("a@test.invalid", "WS-A", "whatsapp", "ops", 0)
        frappe.session.user = "b@test.invalid"
        self.assertEqual(wa.poll("b@test.invalid", "WS-B", "whatsapp", "ops", 0), [])
        frappe.session.user = "a@test.invalid"
        self.assertFalse(wa.eligible("a@test.invalid", "WS-B", "whatsapp"))
        self.assertFalse(wa.eligible("a@test.invalid", "WS-A", "telegram"))
        for args in (("WS-A", "telegram", "ops"), ("WS-A", "whatsapp", "finance"), ("WS-B", "whatsapp", "ops")):
            with self.assertRaises(PermissionError):
                wa.poll("a@test.invalid", *args, 0)
        frappe.db.get_value = lambda *a: 0
        self.assertFalse(wa.eligible("a@test.invalid", "WS-A", "whatsapp"))

    def test_ambiguous_mapping_is_refused(self):
        conf = config()
        conf["accounts"]["acct-c"] = dict(conf["accounts"]["acct-a"])
        frappe.conf = {"muster_whatsapp_events": conf}
        self.assertFalse(wa.eligible("a@test.invalid", "WS-A", "whatsapp"))
        self.refused(readable=False)

    def test_text_never_logged(self):
        self.push()
        with self.assertRaises(PermissionError):
            self.push(raw=event(sender=MALLORY_JID, text="pour schedule secret"))
        for call in frappe.log_error.call_args_list + frappe.logger.mock_calls:
            self.assertNotIn("pour schedule", repr(call))


if __name__ == "__main__":
    unittest.main()

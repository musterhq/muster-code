"""Scheduled Mattermost worker grant and wake routing: no request Bearer, fresh checks, rotation and revoke."""
import sys
import unittest
from datetime import datetime, timedelta
from pathlib import Path
from unittest.mock import MagicMock, Mock

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
frappe = sys.modules["frappe"] = MagicMock()
frappe.whitelist = lambda **kw: lambda fn: fn
frappe.PermissionError = PermissionError
password = sys.modules["frappe.utils.password"] = Mock()
google = sys.modules["muster_enterprise.google"] = Mock()
google.DOCTYPE, google.FORWARDED = "Muster Connection", ()
google._key = lambda *a: "key"


def require(value):
    if not value:
        raise PermissionError("Connection unavailable")


google._require = require
for name in ("api", "agent", "policy", "mattermost", "mattermost_inbox", "mattermost_threads"):
    sys.modules["muster_enterprise." + name] = Mock()
from muster_enterprise import event_watch as ew
from muster_enterprise import providers as pv

USER, WS, NOW = "me@test.invalid", "WS", datetime(2026, 12, 27, 12, 0)


class Row(dict):
    __getattr__ = dict.get


class WorkerGrant(unittest.TestCase):
    def setUp(self):
        frappe.reset_mock()
        frappe.local.request = None
        frappe.session.user = USER
        frappe.conf = {"muster_providers_enabled": 1, "muster_providers_origin": "https://muster.test.invalid",
                       "muster_mattermost_client_id": "client", "muster_mattermost_client_secret": "secret"}
        frappe.utils.now_datetime.return_value = NOW
        self.site = Row(site_id="site")
        frappe.get_single.return_value = self.site
        self.row = Row(name=WS, allow_mattermost=1)
        self.inbox = sys.modules["muster_enterprise.mattermost_inbox"]
        self.inbox.eligible = Mock(side_effect=lambda site, user, ws, units: self.row if (
            user == frappe.session.user == USER and ws == WS and self.ok) else None)
        self.ok = True
        mm = sys.modules["muster_enterprise.mattermost"]
        mm.origin.return_value = "https://chat.test.invalid"
        mm.channels.side_effect = lambda site, row: ["c" * 26] if row.allow_mattermost else []
        pv.api.settings.return_value = self.site
        self.record = Row(name="CONN", connected=1, client_id="client", expires_at=NOW + timedelta(hours=1),
                          resource_hash=pv.hashlib.sha256(b"https://chat.test.invalid|" + b"c" * 26).hexdigest())
        frappe.db.get_value.side_effect = lambda *a, **k: self.record
        password.get_decrypted_password.side_effect = lambda dt, name, fieldname: fieldname + "-value"
        pv.api.access = Mock(side_effect=AssertionError("request Bearer path"))

    def test_scheduled_grant_needs_no_request_bearer(self):
        site, target, headers, verify = pv._worker_grant(WS)
        self.assertEqual(headers["Authorization"], "Bearer access_token-value")
        self.assertEqual(target, "https://chat.test.invalid|" + "c" * 26)
        self.inbox.eligible.assert_called_with(self.site, USER, WS, 0)
        pv.api.access.assert_not_called()
        verify()

    def test_refuses_inside_web_request_and_old_grant_unchanged(self):
        frappe.local.request = object()
        with self.assertRaises(PermissionError):
            pv._worker_grant(WS)
        with self.assertRaises(AssertionError):
            pv._grant(WS, "mattermost")

    def test_fails_closed_on_eligibility_optin_or_allowed(self):
        for change in ("ineligible", "disallowed", "user", "resource", "client", "disconnected"):
            with self.subTest(change=change):
                self.setUp()
                if change == "ineligible":
                    self.ok = False
                elif change == "disallowed":
                    self.row["allow_mattermost"] = 0
                elif change == "user":
                    frappe.session.user = "other@test.invalid"
                elif change == "resource":
                    self.record["resource_hash"] = "x"
                elif change == "client":
                    self.record["client_id"] = "old"
                else:
                    self.record["connected"] = 0
                with self.assertRaises(PermissionError):
                    pv._worker_grant(WS)

    def test_expiring_token_rotates_and_persists(self):
        self.record["expires_at"] = NOW + timedelta(seconds=30)
        pv._exchange = Mock(return_value={"access_token": "new", "refresh_token": "r2"})
        pv._store = Mock()
        _, _, headers, _ = pv._worker_grant(WS)
        pv._exchange.assert_called_once_with("mattermost", grant_type="refresh_token",
                                             refresh_token="refresh_token-value")
        pv._store.assert_called_once()
        self.assertEqual(headers["Authorization"], "Bearer new")

    def test_verify_rechecks_revocation_and_changes(self):
        _, _, _, verify = pv._worker_grant(WS)
        self.ok = False
        with self.assertRaises(PermissionError):
            verify()
        self.ok = True
        self.record["connected"] = 0
        with self.assertRaises(PermissionError):
            verify()
        self.record = Row(self.record, connected=1, name="OTHER")
        with self.assertRaises(PermissionError):
            verify()


class Wake(unittest.TestCase):
    def setUp(self):
        frappe.reset_mock()
        frappe.session.user = "Administrator"
        frappe.cache.get_value.return_value = None
        self.inbox, self.threads = Mock(), Mock()
        self.inbox.run.return_value = 2
        self.threads.run.return_value = 1
        ew._module = lambda name: {"mattermost_inbox": self.inbox, "mattermost_threads": self.threads}.get(name)

    def test_mattermost_wake_runs_mentions_and_threads(self):
        self.assertEqual(ew.wake("mattermost", USER, WS), 2)
        self.inbox.run.assert_called_once_with(USER, WS, strict=True)
        self.threads.run.assert_called_once_with(USER, WS)
        self.assertEqual(frappe.session.user, "Administrator")

    def test_event_wake_never_sends_threads(self):
        ew._events = Mock(return_value=0)
        ew.wake("event", USER, WS)
        self.threads.run.assert_not_called()

    def test_thread_failure_backs_off_without_raising(self):
        self.threads.run.side_effect = RuntimeError("boom")
        self.assertEqual(ew.wake("mattermost", USER, WS), 0)
        frappe.cache.set_value.assert_called()


if __name__ == "__main__":
    unittest.main()

"""Local Mattermost consent callback stays exact-loopback and identity-bound. No network."""
import unittest
from datetime import datetime
from unittest.mock import Mock
from urllib.parse import parse_qs, urlsplit
import mattermost as base
from providers import Row, frappe, providers, records, api

LOCAL = {"wsgi.url_scheme": "http", "HTTP_HOST": "127.0.0.1:18278", "SERVER_NAME": "127.0.0.1",
         "SERVER_PORT": "18278", "REMOTE_ADDR": "127.0.0.1"}


class MattermostLocalConsent(unittest.TestCase):
    def setUp(self):
        base.Mattermost.setUp(self)
        frappe.conf.update(muster_providers_origin="http://127.0.0.1:18278", muster_mattermost_local_consent=True)
        frappe.request = Row(environ=dict(LOCAL))
        frappe.respond_as_web_page = Mock()
        frappe.utils.now_datetime.return_value = datetime(2026, 12, 1)

    def start(self):
        uri = urlsplit(api.connect("north", "mattermost")["url"])
        self.assertEqual(uri.scheme + "://" + uri.netloc + uri.path, "https://chat.example/oauth/authorize")
        query = parse_qs(uri.query)
        self.assertEqual(query["redirect_uri"], ["http://127.0.0.1:18278" + providers.CALLBACK])
        self.assertEqual(query["code_challenge_method"], ["S256"])
        return query["state"][0]

    def test_exact_opt_in_for_mattermost_only(self):
        self.assertTrue(providers.configured("mattermost"))
        self.assertFalse(providers.configured("github"))
        self.assertFalse(providers.configured("autodesk"))
        for key, value in [("muster_mattermost_local_consent", 1), ("muster_mattermost_local_consent", "true"),
                           ("muster_providers_origin", "http://127.0.0.1:18279"),
                           ("muster_providers_origin", "http://localhost:18278"),
                           ("muster_providers_origin", "http://127.0.0.1:18278/"),
                           ("muster_providers_origin", "http://site.example"),
                           ("muster_mattermost_origin", "http://chat.example")]:
            saved = frappe.conf[key]
            frappe.conf[key] = value
            self.assertFalse(providers.configured("mattermost"), (key, value))
            frappe.conf[key] = saved
        frappe.conf.update(muster_providers_origin="https://site.example", muster_mattermost_local_consent=False)
        self.assertTrue(providers.configured("mattermost") and providers.configured("github"))

    def test_callback_requires_exact_loopback_request_and_employee(self):
        state = self.start()
        for key, value in [("REMOTE_ADDR", "10.0.0.2"), ("HTTP_HOST", "localhost:18278"),
                           ("wsgi.url_scheme", "https"), ("SERVER_NAME", "site.example"), ("SERVER_PORT", "80"),
                           ("HTTP_X_FORWARDED_FOR", "127.0.0.1"), ("HTTP_FORWARDED", "for=127.0.0.1")]:
            frappe.request = Row(environ=dict(LOCAL, **{key: value}))
            with self.assertRaises(PermissionError, msg=key):
                providers.callback(state, "code")
        frappe.request = Row(environ=dict(LOCAL))
        frappe.session.user = "another"
        with self.assertRaises(PermissionError):
            providers.callback(state, "code")
        frappe.session.user = "buyer"
        providers.callback(state, "code")
        exchange = providers._http.call_args.kwargs["data"]
        self.assertEqual(exchange["redirect_uri"], "http://127.0.0.1:18278" + providers.CALLBACK)
        self.assertTrue(exchange["code_verifier"])
        self.assertTrue(records[0].connected)
        with self.assertRaises(PermissionError):
            providers.callback(state, "code")

    def test_expired_request_is_cleared_only_after_identity_checks(self):
        state = self.start()
        frappe.utils.now_datetime.return_value = datetime(2026, 12, 2)
        frappe.session.user = "another"
        with self.assertRaises(PermissionError):
            providers.callback(state, "code")
        self.assertEqual(len(records), 1)
        frappe.session.user = "buyer"
        providers.callback(state, "code")
        self.assertEqual(records, [])
        self.assertEqual(frappe.respond_as_web_page.call_args.args[0], "Not connected")
        self.assertFalse(any(c.args[1].endswith("/oauth/access_token") for c in providers._http.call_args_list))

    def test_mattermost_default_user_scope_only(self):
        reply = dict(access_token="a", refresh_token="r", expires_in=60, scope="user")
        providers._http = Mock(return_value=reply)
        self.assertEqual(providers._exchange("mattermost", code="c")["scope"], "user")
        for bad in (dict(reply, scope="user admin"), dict(reply, expires_in="60"), dict(reply, refresh_token="")):
            providers._http = Mock(return_value=bad)
            with self.assertRaises(PermissionError):
                providers._exchange("mattermost", code="c")
        providers._http = Mock(return_value=reply)
        with self.assertRaises(PermissionError):
            providers._exchange("github", code="c")


if __name__ == "__main__":
    unittest.main()

"""Isolated provider fixture. Never open a network connection."""
import unittest
from unittest.mock import Mock
from urllib.parse import parse_qs, urlsplit
import providers as fixture
from providers import Row, api, providers, frappe

CHANNEL, OTHER, ROOT, REPLY, USER = [c * 26 for c in "abcde"]


class Mattermost(unittest.TestCase):
    def setUp(self):
        fixture.Providers.setUp(self)
        frappe.conf.update(muster_mattermost_origin="https://chat.example",
                           muster_mattermost_client_id="client", muster_mattermost_client_secret="secret")
        self.row.update(allow_mattermost=True, allow_inbox=True, mattermost_channels=CHANNEL)
        self.site.update(allow_mattermost=True, mattermost_channels=CHANNEL)
        self.sent = []
        self.member = USER
        self.post = dict(id=ROOT, channel_id=CHANNEL, user_id=USER, message="Hello", create_at=123)
        self.reply = dict(self.post, id=REPLY, root_id=ROOT, message="Reply", create_at=456)

        def http(method, url, **kwargs):
            self.assertTrue(url.startswith("https://chat.example/"))
            if url.endswith("/oauth/access_token"):
                self.assertEqual(kwargs["data"]["client_secret"], "secret")
                return dict(access_token="private-access", refresh_token="refresh", expires_in=2592000)
            self.assertEqual(kwargs["headers"]["Authorization"], "Bearer private-access")
            if method == "POST" and url.endswith("/posts"):
                self.sent.append(kwargs["json"])
                return self.reply if kwargs["json"].get("root_id") else self.post
            if url.endswith("/users/me"):
                return dict(id=USER)
            if url.endswith("/members/" + USER):
                return dict(user_id=self.member, channel_id=CHANNEL)
            if url.endswith("/channels/" + CHANNEL):
                return dict(id=CHANNEL, type="P", display_name="Purchasing")
            if url.endswith("/posts/" + ROOT):
                return self.post
            if url.endswith(("/posts?per_page=30", "/thread")):
                return dict(posts={ROOT:self.post, REPLY:self.reply, OTHER:dict(self.post, id=OTHER, channel_id=OTHER)})
            if url.endswith("/users/ids"):
                return [dict(id=USER, username="buyer")]
            self.fail(url)
        providers._http = Mock(side_effect=http)

    def connect(self):
        uri = urlsplit(api.connect("north", "mattermost")["url"])
        self.assertEqual(uri.netloc + uri.path, "chat.example/oauth/authorize")
        state = parse_qs(uri.query)["state"][0]
        frappe.session.user = "another"
        with self.assertRaises(PermissionError):
            providers.callback(state, "code")
        frappe.session.user = "buyer"
        providers.callback(state, "code")
        with self.assertRaises(PermissionError):
            providers.callback(state, "code")

    # Spec: MUS-SPEC-13-1119A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1119a)
    def test_channel_thread_and_send(self):
        self.connect()
        self.assertEqual(api.mattermost_read("north")["rows"][0]["id"], CHANNEL)
        self.assertEqual(api.mattermost_read("north", CHANNEL)["rows"][0]["id"], REPLY)
        rows = api.mattermost_read("north", CHANNEL, ROOT)["rows"]
        self.assertEqual([r["body"] for r in rows], ["Hello", "Reply"])
        self.assertEqual(self.sent, [])
        api.mattermost_send("north", CHANNEL, "Hello")
        api.mattermost_send("north", CHANNEL, "Reply", ROOT)
        self.assertEqual(self.sent, [dict(channel_id=CHANNEL, message="Hello"),
                                    dict(channel_id=CHANNEL, message="Reply", root_id=ROOT)])
        self.assertFalse(api.disconnect("north", "mattermost")["revoked"])
        with self.assertRaises(PermissionError):
            api.mattermost_read("north", CHANNEL)

    # Spec: MUS-SPEC-13-1119A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1119a)
    def test_access_changes_and_foreign_roots(self):
        self.connect()
        for mapping, field, value in [(frappe.session,"user","another"), (self.row,"allow_mattermost",False),
                                      (self.row,"mattermost_channels",OTHER), (frappe.conf,"muster_mattermost_origin","https://other.example"),
                                      (self.post,"channel_id",OTHER)]:
            old = getattr(mapping, field) if mapping is frappe.session else mapping[field]
            if mapping is frappe.session:
                mapping.user = value
            else:
                mapping[field] = value
            with self.assertRaises(PermissionError):
                api.mattermost_send("north", CHANNEL, "blocked", ROOT)
            if mapping is frappe.session:
                mapping.user = old
            else:
                mapping[field] = old
        self.member = OTHER
        with self.assertRaises(PermissionError):
            api.mattermost_read("north", CHANNEL)
        with self.assertRaises(PermissionError):
            api.mattermost_send("north", CHANNEL, "blocked")
        self.assertFalse(self.sent)


if __name__ == "__main__":
    unittest.main()

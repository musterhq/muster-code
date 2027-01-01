"""Isolated provider fixture. Never open a network connection."""
import unittest
from unittest.mock import Mock
from urllib.parse import parse_qs, urlsplit
import providers as fixture
from providers import Row, api, providers, frappe

CHANNEL, OTHER, ROOT, REPLY, USER, TEAM, OLDER = [c * 26 for c in "abcdefg"]


class Mattermost(unittest.TestCase):
    def setUp(self):
        fixture.Providers.setUp(self)
        frappe.conf.update(muster_mattermost_origin="https://chat.example",
                           muster_mattermost_client_id="client", muster_mattermost_client_secret="secret")
        self.row.update(allow_mattermost=True, allow_inbox=True, mattermost_channels=CHANNEL)
        self.site.update(allow_mattermost=True, mattermost_channels=CHANNEL)
        self.sent = []
        self.viewed = []
        self.teams = [dict(id=TEAM)]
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
            if method == "POST" and url.endswith("/channels/members/me/view"):
                self.viewed.append(kwargs["json"]["channel_id"])
                return {}
            if url.endswith("/users/me"):
                return dict(id=USER)
            if url.endswith("/users/me/teams"):
                return self.teams
            if url.endswith("/members/" + USER):
                return dict(user_id=self.member, channel_id=CHANNEL, msg_count=7)
            if url.endswith("/channels/" + CHANNEL):
                return dict(id=CHANNEL, type="P", display_name="Purchasing", team_id=TEAM, total_msg_count=10)
            if url.endswith("/posts/" + ROOT):
                return self.post
            if url.endswith("/posts?per_page=30&before=" + ROOT):
                return dict(posts={OLDER: dict(self.post, id=OLDER, message="Older", create_at=50)})
            if url.endswith(("/posts?per_page=30", "/thread")):
                return dict(posts={ROOT:self.post, REPLY:self.reply, OTHER:dict(self.post, id=OTHER, channel_id=OTHER)})
            if url.endswith("/users/ids"):
                return [dict(id=USER, username="buyer")]
            self.fail(url)
        providers._http = Mock(side_effect=http)

    # Spec: MUS-SPEC-03-1171E
    def test_mcp_employee_and_thread(self):
        self.connect()
        frappe.conf["muster_mattermost_mcp_workspaces"]=["north"]
        rest = providers._http.side_effect
        calls=[]
        def http(method,url,**kw):
            if url!="https://chat.example/mcp":
                return rest(method,url,**kw)
            request=kw["json"]
            self.assertEqual(method,"POST")
            self.assertTrue(kw["headers"]["Authorization"].startswith("Bearer "))
            calls.append(request["params"])
            return dict(jsonrpc="2.0",id=request["id"],result=dict(isError=False,
                structuredContent=dict(posts=[self.post,self.reply,dict(self.post,id=OTHER,channel_id=OTHER)])))
        providers._http.side_effect=http
        self.assertEqual([r["body"] for r in api.mattermost_read("north",CHANNEL,ROOT)["rows"]],["Hello","Reply"])
        self.assertEqual(calls[0]["name"],"read_thread")
        self.assertEqual(calls[0]["arguments"]["post_id"],ROOT)
        api.mattermost_read("north",CHANNEL,before=OLDER)
        self.assertEqual(calls[-1],dict(name="read_channel_posts",arguments=dict(channel_id=CHANNEL,per_page=30,before=OLDER)))
        with self.assertRaises(PermissionError):
            api.mattermost_read("north",OTHER)
        self.assertEqual(len(calls),2)
        providers._http.side_effect=lambda m,u,**kw: dict(id="wrong",result={}) if u.endswith("/mcp") else rest(m,u,**kw)
        with self.assertRaises(PermissionError):
            api.mattermost_read("north",CHANNEL)
        self.assertFalse(self.sent)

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

    # Spec: MUS-SPEC-13-1119F (docs/spec/clauses/13-muster-server.md#mus-spec-13-1119f)
    def test_unread_pagination_and_single_keyed_send(self):
        self.connect()
        self.assertEqual(api.mattermost_read("north")["rows"], [dict(id=CHANNEL, title="Purchasing", unread=3)])
        self.assertEqual(self.viewed, [])
        api.mattermost_read("north", CHANNEL)
        self.assertEqual(self.viewed, [CHANNEL])
        older = api.mattermost_read("north", CHANNEL, before=ROOT)["rows"]
        self.assertEqual([r["body"] for r in older], ["Older"])
        self.assertEqual(self.viewed, [CHANNEL])
        for bad in [dict(before="x"), dict(before=ROOT, root=ROOT)]:
            with self.assertRaises(PermissionError):
                api.mattermost_read("north", CHANNEL, **bad)
        with self.assertRaises(PermissionError):
            api.mattermost_send("north", CHANNEL, "Hello", nonce="short")
        api.mattermost_send("north", CHANNEL, "Hello", nonce="draft-nonce-0001")
        self.assertEqual(self.sent, [dict(channel_id=CHANNEL, message="Hello", pending_post_id="draft-nonce-0001")])

    # Spec: MUS-SPEC-13-1119G (docs/spec/clauses/13-muster-server.md#mus-spec-13-1119g)
    def test_simulated_provider_failures_refuse_without_retry(self):
        self.connect()
        http = providers._http.side_effect
        for name, failure in [("auth", OSError("401")), ("timeout", TimeoutError("read timeout"))]:
            calls = []

            def failing(method, url, **kwargs):
                if method == "POST" and url.endswith("/posts"):
                    calls.append(url)
                    raise failure
                return http(method, url, **kwargs)
            providers._http.side_effect = failing
            with self.subTest(name), self.assertRaises(PermissionError):
                api.mattermost_send("north", CHANNEL, "Once", nonce="draft-nonce-0002")
            self.assertEqual(len(calls), 1)

        def unauthorized(method, url, **kwargs):
            raise OSError("401")
        providers._http.side_effect = unauthorized
        with self.assertRaises(PermissionError):
            api.mattermost_read("north")
        providers._http.side_effect = http
        self.teams[:] = [dict(id=TEAM, delete_at=1)]
        self.assertEqual(api.mattermost_read("north")["rows"], [])
        with self.assertRaises(PermissionError):
            api.mattermost_send("north", CHANNEL, "stale")
        self.teams[:] = [dict(id=TEAM)]
        self.assertFalse(api.disconnect("north", "mattermost")["revoked"])
        for action in (lambda: api.mattermost_read("north"), lambda: api.mattermost_send("north", CHANNEL, "gone")):
            with self.assertRaises(PermissionError):
                action()
        self.assertFalse(self.sent)


if __name__ == "__main__":
    unittest.main()

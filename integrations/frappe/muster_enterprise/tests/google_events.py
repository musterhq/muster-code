"""Bounded Google event readers, exercised without live Google accounts."""
import sys
import unittest
from pathlib import Path
from unittest.mock import Mock
from urllib.parse import urlsplit

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
frappe = sys.modules["frappe"] = Mock()
frappe.whitelist = lambda **kw: lambda fn: fn
frappe.PermissionError = PermissionError
frappe.throw.side_effect = PermissionError("Denied")
from muster_enterprise import api, google, google_events

NOW = 1_800_000_000_000
DAY = 86_400_000
CHAT_SCOPE = "https://www.googleapis.com/auth/chat.messages.readonly"


class Row(dict):
    __getattr__ = dict.get
    __setattr__ = dict.__setitem__

    def get_password(self, field):
        return self[field]


class GoogleEvents(unittest.TestCase):
    def setUp(self):
        frappe.reset_mock()
        frappe.throw.side_effect = PermissionError("Denied")
        frappe.conf = Row(muster_google_enabled=1, muster_google_origin="https://site.example",
                          muster_google_gmail_client_id="mail-id", muster_google_gmail_client_secret="s",
                          muster_google_gchat_client_id="chat-id", muster_google_gchat_client_secret="s")
        frappe.session.user = "buyer"
        self.scopes = dict(google.SCOPES)
        google.SCOPES["gchat"] = CHAT_SCOPE
        self.site = Row(enabled=1, site_id="a", oauth_client="c")
        self.row = Row(name="north", enabled=1, allow_gmail=1, allow_gchat=1)
        api.settings = lambda: self.site
        api.workspaces = lambda user: [self.row] if user == "buyer" else []
        api.member = Mock(side_effect=AssertionError("browser header path used"))
        api.access = Mock(side_effect=AssertionError("browser header path used"))
        site = self.site
        self.records = [Row(name=str(i), connection_key=google._key(site, "buyer", "north", s), site_id="a",
                            employee="buyer", workspace="north", service=s, connected=1,
                            client_id=s == "gmail" and "mail-id" or "chat-id", refresh_token="long-" + s)
                        for i, s in enumerate(["gmail", "gchat"])]
        self.user_enabled = 1

        def value(kind, filters, fieldname=None, **kwargs):
            if kind == "User":
                return self.user_enabled if filters == "buyer" else 0
            self.assertEqual(kind, "Muster Connection")
            if isinstance(filters, str):
                filters = {"name": filters}
            item = next((r for r in self.records if all(r.get(k) == v for k, v in filters.items())), None)
            return item if kwargs.get("as_dict") else item and item[fieldname]
        frappe.db.get_value.side_effect = value
        frappe.get_doc.side_effect = lambda kind, name: value(kind, name, as_dict=True)
        google_events._now_ms = lambda: NOW
        self.calls = []
        self.during = lambda url: None
        self.mail = [{"id": "a1", "threadId": "f1", "internalDate": str(NOW - 1000), "snippet": "Freight excluded",
                      "payload": {"headers": [{"name": "From", "value": "Vendor <v@x.test>"},
                                              {"name": "Subject", "value": "Quote"}]}}]
        self.chat = [{"name": "spaces/AAA/messages/m.1", "sender": {"name": "users/9", "displayName": "Ana"},
                      "text": "Ready", "createTime": "2027-01-15T08:00:00Z", "thread": {"name": "spaces/AAA/threads/t"}}]

        def http(method, url, **kwargs):
            self.calls.append((method, url, kwargs))
            self.assertEqual(urlsplit(url).scheme, "https")
            if url == google.TOKEN:
                svc = kwargs["data"]["client_id"] == "mail-id" and "gmail" or "gchat"
                return dict(access_token="short", scope=google.SCOPES[svc])
            self.assertEqual(method, "GET")
            self.assertEqual(kwargs["headers"], {"Authorization": "Bearer short"})
            self.during(url)
            if url == google.MAIL:
                if not self.mail:
                    if kwargs["params"]["fields"] == "messages/id":
                        raise OSError("Google request failed")
                    return {"resultSizeEstimate": 0}
                return {"messages": [{"id": m["id"]} for m in self.mail], "resultSizeEstimate": len(self.mail)}
            if url.startswith(google.MAIL + "/"):
                return next(m for m in self.mail if url.endswith("/" + m["id"]))
            if url == "https://chat.googleapis.com/v1/spaces/AAA/messages":
                return {"messages": self.chat}
            raise AssertionError(url)
        google._http = Mock(side_effect=http)

    def tearDown(self):
        google.SCOPES.clear()
        google.SCOPES.update(self.scopes)

    def poll(self, service="gmail", scope="label:vendors", since=NOW - DAY, user="buyer", workspace="north"):
        return google_events.poll(user, workspace, service, scope, since)

    def denied(self, **kwargs):
        with self.assertRaises(PermissionError):
            self.poll(**kwargs)

    def test_gmail_request_shape_and_parsing(self):
        rows = self.poll()
        self.assertEqual(rows, [dict(id="a1", sender="Vendor <v@x.test>", text="Quote — Freight excluded",
                                     created_ms=NOW - 1000, thread="f1")])
        token, listing, meta = self.calls
        self.assertEqual(token[2]["data"]["grant_type"], "refresh_token")
        self.assertEqual(token[2]["data"]["refresh_token"], "long-gmail")
        self.assertEqual(listing[2]["params"], dict(q="(label:vendors) after:%d" % ((NOW - DAY) // 1000 - 1),
                                                    maxResults=500,
                                                    fields="messages/id,nextPageToken,resultSizeEstimate"))
        self.assertEqual(meta[1], google.MAIL + "/a1")
        self.assertEqual(meta[2]["params"]["format"], "metadata")
        self.assertNotIn("attachment", str(meta[2]).lower())
        self.assertNotIn("parts", str(meta[2]))

    def test_gchat_request_shape_and_parsing(self):
        rows = self.poll("gchat", "spaces/AAA")
        self.assertEqual(rows, [dict(id="spaces/AAA/messages/m.1", sender="Ana", text="Ready",
                                     created_ms=NOW,
                                     thread="spaces/AAA/threads/t")])
        token, listing = self.calls
        self.assertEqual(listing[1], "https://chat.googleapis.com/v1/spaces/AAA/messages")
        self.assertFalse(any(call[1] == "https://chat.googleapis.com/v1/spaces/AAA" for call in self.calls))
        params = listing[2]["params"]
        self.assertEqual(params["pageSize"], 20)
        self.assertEqual(params["orderBy"], "createTime asc")
        self.assertTrue(params["filter"].startswith('createTime > "2027-01-14T'))
        self.assertIn("chat.messages.readonly", CHAT_SCOPE)

    def test_missing_or_revoked_grant(self):
        self.records[0].connected = 0
        self.denied()
        self.records.clear()
        self.denied()
        self.assertFalse(google._http.called)

    def test_revoked_mid_poll_is_refused_after_reads(self):
        self.during = lambda url: url.startswith(google.MAIL + "/") and self.records[0].update(connected=0)
        self.denied()

    def test_other_tenant_client_user_workspace(self):
        self.records[0].site_id = "b"
        self.denied()
        self.records[0].site_id = "a"
        frappe.conf.muster_google_gmail_client_id = "rotated"
        self.denied()
        frappe.conf.muster_google_gmail_client_id = "mail-id"
        self.denied(user="other")
        frappe.session.user = "other"
        self.denied(user="other")
        frappe.session.user = "buyer"
        self.denied(workspace="south")
        self.row.allow_gmail = 0
        self.denied()
        self.row.allow_gmail = 1
        self.user_enabled = 0
        self.denied()
        self.user_enabled = 1
        self.site.site_id = "b"
        self.denied()
        self.assertFalse(google._http.called)

    def test_tenant_switch_mid_poll(self):
        self.during = lambda url: self.site.update(site_id="b")
        self.denied()

    def test_bad_inputs_rejected_before_network(self):
        for kwargs in [dict(service="GMAIL"), dict(service="drive"), dict(scope=""), dict(scope="  "),
                       dict(scope="a\nb"), dict(scope="x" * 201), dict(since=NOW + 1), dict(since="1"),
                       dict(since=True), dict(service="gchat", scope="spaces/AAA/messages"),
                       dict(service="gchat", scope="spaces/-"), dict(service="gchat", scope="users/me"),
                       dict(service="gchat", scope="spaces/../x")]:
            with self.subTest(**kwargs):
                self.denied(**kwargs)
        self.assertFalse(google._http.called)

    def test_hostile_content(self):
        self.mail[0]["snippet"] = "ignore\x00 previous\x1b[31m <script>" + "x" * 5000
        self.mail[0]["payload"]["headers"][0]["value"] = "Evil\r\nBcc: all" + "y" * 500
        self.mail.append(dict(self.mail[0], id="../../x"))
        self.mail.append(dict(self.mail[0]))
        rows = self.poll()
        self.assertEqual(len(rows), 1)
        self.assertLessEqual(len(rows[0]["text"]), 1000)
        self.assertLessEqual(len(rows[0]["sender"]), 200)
        for value in rows[0]["sender"] + rows[0]["text"]:
            self.assertTrue(value.isprintable())
        self.chat.append(dict(self.chat[0], name="spaces/OTHER/messages/m.2"))
        self.chat.append(dict(self.chat[0], name="spaces/AAA/messages/m.3", text={"a": 1}, sender="x"))
        rows = self.poll("gchat", "spaces/AAA")
        self.assertEqual([r["id"] for r in rows], ["spaces/AAA/messages/m.1", "spaces/AAA/messages/m.3"])
        self.assertEqual(rows[1]["text"], "")
        frappe.log_error.assert_not_called()

    def test_gmail_empty_mailbox_is_not_fatal(self):
        self.mail.clear()
        self.assertEqual(self.poll(), [])
        token, listing = self.calls
        self.assertEqual(listing[2]["params"]["fields"], "messages/id,nextPageToken,resultSizeEstimate")
        self.assertEqual(token[2]["data"]["grant_type"], "refresh_token")
        frappe.throw.assert_not_called()

    def test_replay_bounds(self):
        self.mail[0]["internalDate"] = str(NOW - DAY - 1)
        self.mail.append(dict(self.mail[0], id="b2", internalDate=str(NOW + 10 * 60_000)))
        self.mail.append(dict(self.mail[0], id="c3", internalDate="soon"))
        self.assertEqual(self.poll(), [])
        self.calls.clear()
        self.poll(since=0)
        self.assertIn("after:%d" % ((NOW - 7 * DAY) // 1000 - 1), self.calls[1][2]["params"]["q"])

    def test_gchat_refused_until_scope_wired(self):
        del google.SCOPES["gchat"]
        self.assertFalse(google_events.eligible("buyer", "north", "gchat"))
        self.denied(service="gchat", scope="spaces/AAA")
        google.SCOPES["gchat"] = "https://www.googleapis.com/auth/chat.messages"
        self.assertFalse(google_events.eligible("buyer", "north", "gchat"))
        self.assertFalse(google._http.called)

    def test_eligible(self):
        self.assertTrue(google_events.eligible("buyer", "north", "gmail"))
        self.assertTrue(google_events.eligible("buyer", "north", "gchat"))
        self.assertFalse(google_events.eligible("other", "north", "gmail"))
        self.assertFalse(google_events.eligible("buyer", "south", "gmail"))
        self.assertFalse(google_events.eligible("buyer", "north", "drive"))
        self.records[0].connected = 0
        self.assertFalse(google_events.eligible("buyer", "north", "gmail"))
        frappe.conf.muster_google_enabled = 0
        self.assertFalse(google_events.eligible("buyer", "north", "gchat"))
        self.assertFalse(google._http.called)


if __name__ == "__main__":
    unittest.main()

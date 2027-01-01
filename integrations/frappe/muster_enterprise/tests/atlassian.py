"""Atlassian delegated read-only search. No network or live credentials. Run with python3 -B tests/atlassian.py.

Spec: MUS-SPEC-03-1171C
"""
from datetime import datetime, timedelta
from pathlib import Path
import sys
import unittest
from unittest.mock import Mock
from urllib.parse import parse_qs, urlsplit

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
frappe = sys.modules["frappe"] = Mock()
frappe.whitelist = lambda **kwargs: lambda fn: fn
frappe.PermissionError = PermissionError
frappe.throw.side_effect = PermissionError("denied")
frappe.utils.now_datetime.return_value = datetime(2026, 12, 28)
passwords = sys.modules["frappe.utils.password"] = Mock()
from muster_enterprise import api, providers

CLOUD = "11111111-2222-3333-4444-555555555555"
OTHER = "99999999-2222-3333-4444-555555555555"
SCOPES = "offline_access read:jira-work search:confluence"
records = []


class Row(dict):
    __getattr__ = dict.get
    __setattr__ = dict.__setitem__

    def insert(self, **kwargs):
        self.name = "record-" + self.state_hash
        records.append(self)
        return self

    def save(self, **kwargs):
        return self

    def get_password(self, key):
        return self[key]


class Atlassian(unittest.TestCase):
    def setUp(self):
        records.clear()
        frappe.session.user = "buyer"
        frappe.conf = Row(muster_providers_enabled=1, muster_providers_origin="https://site.example",
                          muster_atlassian_client_id="atl-client", muster_atlassian_client_secret="atl-secret",
                          muster_github_client_id="client", muster_github_client_secret="secret")
        self.site = Row(site_id="one")
        self.row = Row(name="north", allow_atlassian=1, atlassian_site="example.atlassian.net",
                       atlassian_project="OPS", atlassian_space="ENG", allow_github=1, github_repository="team/work")
        api.settings = lambda: self.site
        api.workspaces = lambda user: [self.row]
        api.access = lambda workspace, mode: (self.site, frappe.session.user, self.row)

        def get(kind, filters, fieldname=None, **kwargs):
            if kind == "User":
                return 1
            if isinstance(filters, str):
                filters = {"name": filters}
            record = next((r for r in records if all(r[k] == v for k, v in filters.items())), None)
            return record if kwargs.get("as_dict") else record and record.get(fieldname)

        def doc(kind, *args, **kwargs):
            return Row(kind) if isinstance(kind, dict) else get(kind, args[0], as_dict=True)
        frappe.db.get_value.side_effect = get
        frappe.get_doc.side_effect = doc
        frappe.db.set_value.side_effect = lambda kind, name, values: doc(kind, name).update(values)
        frappe.delete_doc.side_effect = lambda kind, name, **kwargs: records.remove(doc(kind, name))
        self.secrets = {}
        passwords.set_encrypted_password.side_effect = lambda dt, name, pwd, fieldname: self.secrets.update({(name, fieldname): pwd})
        passwords.get_decrypted_password.side_effect = lambda dt, name, fieldname: self.secrets[(name, fieldname)]
        providers.set_encrypted_password = passwords.set_encrypted_password
        providers.get_decrypted_password = passwords.get_decrypted_password
        self.scope = SCOPES
        self.refreshes = 0
        self.token_bodies = []
        self.calls = []
        self.on_read = lambda: None
        self.resources = [
            dict(id=OTHER, url="https://first.atlassian.net", scopes=["read:jira-work", "search:confluence"]),
            dict(id=CLOUD, url="https://example.atlassian.net", scopes=["read:jira-work", "search:confluence"])]
        self.issues = [
            dict(key="OPS-12", fields=dict(summary="Quote follow-up", status={"name": "Open"}, project={"key": "OPS"}),
                 self="https://evil.invalid/OPS-12"),
            dict(key="HR-3", fields=dict(summary="Quote salary", project={"key": "HR"})),
            dict(key="OPS-13", fields=dict(summary="Quote leak", project={"key": "HR"}))]
        self.pages = [
            dict(content=dict(id="4242", type="page", title="Quote runbook", space={"key": "ENG"},
                              _links={"webui": "https://evil.invalid"}), excerpt="@@@hl@@@quote@@@endhl@@@ steps"),
            dict(content=dict(id="77", type="page", title="Quote private", space={"key": "HR"})),
            dict(content=dict(id="../x", type="page", title="Quote bad", space={"key": "ENG"}))]

        def http(method, url, **kwargs):
            self.calls.append((method, url, kwargs))
            if url == "https://auth.atlassian.com/oauth/token":
                self.assertEqual(method, "POST")
                self.token_bodies.append(kwargs["json"])
                self.refreshes += 1
                return dict(access_token=f"private-access-{self.refreshes}",
                            refresh_token=f"private-refresh-{self.refreshes}", expires_in=3600, scope=self.scope)
            self.assertEqual(method, "GET")
            self.on_read()
            if url == "https://api.atlassian.com/oauth/token/accessible-resources":
                return self.resources
            if url == f"https://api.atlassian.com/ex/jira/{CLOUD}/rest/api/3/search/jql":
                return {"issues": self.issues}
            if url == f"https://api.atlassian.com/ex/confluence/{CLOUD}/wiki/rest/api/search":
                return {"results": self.pages}
            raise AssertionError("unexpected " + url)
        providers._http = Mock(side_effect=http)

    def begin(self):
        uri = urlsplit(providers.connect("north", "atlassian")["url"])
        self.assertEqual((uri.scheme, uri.hostname, uri.path), ("https", "auth.atlassian.com", "/authorize"))
        qs = parse_qs(uri.query)
        self.assertEqual(qs["audience"], ["api.atlassian.com"])
        self.assertEqual(qs["scope"], [SCOPES])
        self.assertEqual(qs["client_id"], ["atl-client"])
        self.assertEqual(qs["response_type"], ["code"])
        self.assertEqual(qs["redirect_uri"], ["https://site.example/api/method/muster_enterprise.providers.callback"])
        return qs["state"][0]

    def reads(self, suffix):
        return [c for c in self.calls if c[1].endswith(suffix)]

    # Spec: MUS-SPEC-03-1171C
    def test_positive_jira_and_confluence_search_on_exact_site(self):
        providers.callback(self.begin(), code="approved")
        self.assertEqual(self.token_bodies[0], dict(code="approved", redirect_uri=providers._redirect(),
                         client_id="atl-client", grant_type="authorization_code", client_secret="atl-secret"))
        self.assertTrue(providers.status("buyer", self.row)["atlassian"])
        result = providers.search("north", "atlassian", 'Quote" OR project = HR')
        self.assertEqual(result["site_id"], "one")
        self.assertEqual([(r["title"], r["url"]) for r in result["rows"]], [
            ("Quote follow-up", "https://example.atlassian.net/browse/OPS-12"),
            ("Quote runbook", "https://example.atlassian.net/wiki/spaces/ENG/pages/4242")])
        self.assertTrue(all(set(r) >= {"title", "body", "url"} for r in result["rows"]))
        self.assertNotIn("evil", str(result))
        self.assertNotIn("private", str(result))
        jql = self.reads("/search/jql")[-1][2]["params"]["jql"]
        self.assertEqual(jql, 'project = "OPS" AND text ~ "quote or project hr" ORDER BY updated DESC')
        cql = self.reads("/wiki/rest/api/search")[-1][2]["params"]["cql"]
        self.assertTrue(cql.startswith('space = "ENG" AND type = page AND text ~ "quote or project hr"'))
        self.assertTrue(all(c[2]["headers"]["Authorization"] == "Bearer private-access-1"
                            for c in self.calls if c[1].startswith("https://api.atlassian.com")))

    # Spec: MUS-SPEC-03-1171C
    def test_space_optional_skips_confluence(self):
        self.row.atlassian_space = ""
        providers.callback(self.begin(), code="approved")
        rows = providers.search("north", "atlassian", "quote")["rows"]
        self.assertEqual([r["title"] for r in rows], ["Quote follow-up"])
        self.assertFalse(self.reads("/wiki/rest/api/search"))

    # Spec: MUS-SPEC-03-1171C
    def test_callback_rejects_replay_other_user_broad_scope_and_stale_target(self):
        state = self.begin()
        frappe.session.user = "manager"
        with self.assertRaises(PermissionError):
            providers.callback(state, code="stolen")
        frappe.session.user = "buyer"
        self.row.atlassian_project = "HR"
        with self.assertRaises(PermissionError):
            providers.callback(state, code="stale")
        providers._http.assert_not_called()
        self.row.atlassian_project = "OPS"
        state = self.begin()
        providers.callback(state, code="once")
        with self.assertRaises(PermissionError):
            providers.callback(state, code="again")
        providers.disconnect("north", "atlassian")
        for scope in (SCOPES + " write:jira-work", "offline_access read:jira-work", ""):
            self.scope = scope
            with self.assertRaises(PermissionError):
                providers.callback(self.begin(), code="bad-scope")
            self.assertFalse(providers.status("buyer", self.row)["atlassian"])
            records.clear()
        self.scope = SCOPES
        with self.assertRaises(PermissionError):
            providers.callback("x" * 43, code="unknown")

    # Spec: MUS-SPEC-03-1171C
    def test_resources_never_guess_cloud_and_require_scopes(self):
        for resources in ([self.resources[0]],
                          [dict(id=CLOUD, url="https://example.atlassian.net.evil.invalid", scopes=["read:jira-work"])],
                          [dict(id=CLOUD, url="https://example.atlassian.net", scopes=["search:confluence"])],
                          [dict(id=CLOUD, url="https://example.atlassian.net", scopes=["read:jira-work"])],
                          [dict(id="../x", url="https://example.atlassian.net", scopes=["read:jira-work", "search:confluence"])],
                          [dict(id=CLOUD, url="https://example.atlassian.net", scopes=["read:jira-work", "search:confluence"]),
                           dict(id=OTHER, url="https://EXAMPLE.atlassian.net/", scopes=["read:jira-work", "search:confluence"])],
                          {}):
            records.clear()
            self.resources = resources
            with self.assertRaises(PermissionError):
                providers.callback(self.begin(), code="approved")
            self.assertFalse(records[0].connected)
        self.assertFalse(self.reads("/search/jql"))

    # Spec: MUS-SPEC-03-1171C
    def test_refresh_rotates_and_disconnect_and_revocation(self):
        providers.callback(self.begin(), code="approved")
        records[0].expires_at = frappe.utils.now_datetime() + timedelta(seconds=30)
        providers.search("north", "atlassian", "quote")
        self.assertEqual(self.token_bodies[-1], dict(grant_type="refresh_token", refresh_token="private-refresh-1",
                         client_id="atl-client", client_secret="atl-secret"))
        self.assertEqual(self.secrets[(records[0].name, "refresh_token")], "private-refresh-2")
        frappe.session.user = "manager"
        with self.assertRaises(PermissionError):
            providers.search("north", "atlassian", "quote")
        frappe.session.user = "buyer"
        self.row.atlassian_site = "other.atlassian.net"
        with self.assertRaises(PermissionError):
            providers.search("north", "atlassian", "quote")
        self.row.atlassian_site = "example.atlassian.net"
        self.on_read = lambda: self.row.update(allow_atlassian=0)
        with self.assertRaises(PermissionError):
            providers.search("north", "atlassian", "quote")
        self.on_read = lambda: None
        self.row.allow_atlassian = 1
        for bad in ("", "   ", '"*~\\', "x" * 201):
            with self.assertRaises(PermissionError):
                providers.search("north", "atlassian", bad)
        self.assertEqual(providers.disconnect("north", "atlassian")["revoked"], False)
        self.assertFalse(records)
        with self.assertRaises(PermissionError):
            providers.search("north", "atlassian", "quote")

    # Spec: MUS-SPEC-03-1171C
    def test_invalid_configuration_disables_service_and_keeps_others(self):
        for field, value in (("atlassian_site", "example.atlassian.net.evil"), ("atlassian_site", "https://example.atlassian.net"),
                             ("atlassian_project", 'OPS" OR 1'), ("atlassian_space", 'ENG" OR space=HR'),
                             ("allow_atlassian", 0)):
            original = self.row[field]
            self.row[field] = value
            self.assertFalse(providers.allowed(self.row, "atlassian"))
            with self.assertRaises(PermissionError):
                providers.connect("north", "atlassian")
            self.row[field] = original
        del frappe.conf["muster_atlassian_client_secret"]
        self.assertFalse(providers.allowed(self.row, "atlassian"))
        self.assertTrue(providers.allowed(self.row, "github"))
        self.row.allow_atlassian = 0
        self.assertNotIn("atlassian", providers.status("buyer", self.row))


if __name__ == "__main__":
    unittest.main()

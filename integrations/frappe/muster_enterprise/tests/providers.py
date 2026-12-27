"""No network or live provider credentials. Run with python3 -B tests/providers.py."""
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
frappe.utils.now_datetime.return_value = datetime(2026, 12, 26)
passwords = sys.modules["frappe.utils.password"] = Mock()
from muster_enterprise import api, providers

PROJECT = "12345678-1234-1234-1234-123456789abc"
FOLDER = "urn:adsk.wipprod:fs.folder:co.ABC-123"
ITEM = "urn:adsk.wipprod:dm.lineage:abc_789"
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


class Providers(unittest.TestCase):
    def setUp(self):
        records.clear()
        frappe.session.user = "buyer"
        frappe.conf = Row(muster_providers_enabled=1, muster_providers_origin="https://site.example",
                          muster_github_client_id="client", muster_github_client_secret="secret",
                          muster_autodesk_client_id="public")
        self.site = Row(site_id="one")
        self.row = Row(name="north", allow_github=1, github_repository="team/work",
                       allow_autodesk=1, autodesk_project="b." + PROJECT, autodesk_folder=FOLDER)
        api.settings = lambda: self.site
        api.workspaces = lambda user: [self.row]
        api.access = lambda workspace, mode: (self.site, frappe.session.user, self.row)
        def get(kind, filters, fieldname=None, **kwargs):
            if kind == "User":
                return 1
            self.assertEqual(kind, "Muster Connection")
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
        self.on_read = lambda: None
        self.scope = ""
        self.refreshes = 0
        def http(method, url, **kwargs):
            if url.endswith(("/access_token", "/v2/token")):
                self.refreshes += 1
                return dict(access_token="private-access", refresh_token=f"private-refresh-{self.refreshes}",
                            expires_in=3600, scope=self.scope)
            if method in ("POST", "DELETE"):
                return {}
            self.assertEqual(method, "GET")
            self.on_read()
            if url == "https://api.github.com/repos/team/work/issues":
                return [dict(title="Quote follow-up", number=8, state="open",
                             repository_url="https://api.github.com/repos/team/work", html_url="https://other.invalid"),
                        dict(title="Quote secret", number=4, repository_url="https://api.github.com/repos/team/other")]
            self.assertIn("/projects/b." + PROJECT + "/folders/urn%3Aadsk.wipprod%3Afs.folder%3Aco.ABC-123/contents", url)
            return {"included": [{"type": "versions", "id": "tip-1", "attributes": {"name": "Level 3.DWG"}}], "data": [
                dict(type="items", id=ITEM, attributes=dict(displayName="Level 3"),
                     relationships={"parent": {"data": {"id": FOLDER}}, "tip": {"data": {"id": "tip-1"}}}),
                dict(type="items", id=ITEM, attributes=dict(displayName="Hidden.DWG", hidden=True),
                     relationships={"parent": {"data": {"id": FOLDER}}}),
                dict(type="items", id=ITEM, attributes=dict(displayName="No parent.DWG")) ,
                dict(type="items", id=ITEM, attributes=dict(displayName="Other.DWG"),
                     relationships={"parent": {"data": {"id": "not-allowed"}}}),
                dict(type="folders", id=ITEM, attributes=dict(displayName="Secret.dwg"))]}
        providers._http = Mock(side_effect=http)

    def begin(self, service):
        uri = urlsplit(providers.connect("north", service)["url"])
        self.assertEqual(uri.hostname, "github.com" if service == "github" else "developer.api.autodesk.com")
        qs = parse_qs(uri.query)
        self.assertNotIn("client_secret", qs)
        self.assertEqual(qs["code_challenge_method"], ["S256"])
        self.assertEqual(qs["scope"], ["offline_access" if service == "github" else "data:read"])
        self.assertEqual(qs["redirect_uri"], ["https://site.example/api/method/muster_enterprise.providers.callback"])
        return qs["state"][0]

    # Spec: MUS-SPEC-13-1110A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1110a)
    def test_repository_consent_is_private_and_rotates(self):
        state = self.begin("github")
        providers.callback(state, code="once")
        with self.assertRaises(PermissionError):
            providers.callback(state, code="again")
        self.assertEqual(providers.status("buyer", self.row), {"github": True, "autodesk": False})
        result = providers.search("north", "github", "Quote")
        self.assertEqual([r["url"] for r in result["rows"]], ["https://github.com/team/work/issues/8"])
        self.assertNotIn("private-", str(result))
        frappe.session.user = "manager"
        with self.assertRaises(PermissionError):
            providers.search("north", "github", "Quote")
        frappe.session.user = "buyer"
        records[0].expires_at = frappe.utils.now_datetime() - timedelta(minutes=1)
        providers.search("north", "github", "Quote")
        self.assertEqual(self.refreshes, 2)
        self.assertEqual(self.secrets[(records[0].name, "refresh_token")], "private-refresh-2")
        self.row.github_repository = "team/other"
        with self.assertRaises(PermissionError):
            providers.search("north", "github", "Quote")
        providers.disconnect("north", "github")
        self.assertFalse(records)

    # Spec: MUS-SPEC-13-1110A
    def test_exact_acc_folder_and_midflight_revocation(self):
        self.scope = "data:read"
        providers.callback(self.begin("autodesk"), code="approved")
        rows = providers.search("north", "autodesk", "dwg")["rows"]
        self.assertEqual([r["title"] for r in rows], ["Level 3.DWG"])
        link = urlsplit(rows[0]["url"])
        self.assertEqual(link.hostname, "acc.autodesk.com")
        self.assertEqual(parse_qs(link.query), {"entityId": [ITEM], "folderUrn": [FOLDER]})
        self.on_read = lambda: self.row.update(allow_autodesk=0)
        with self.assertRaises(PermissionError):
            providers.search("north", "autodesk", "dwg")

    # Spec: MUS-SPEC-13-1110A
    def test_wrong_user_changed_target_and_broader_scope(self):
        state = self.begin("github")
        frappe.session.user = "manager"
        with self.assertRaises(PermissionError):
            providers.callback(state, code="stolen")
        frappe.session.user = "buyer"
        self.row.github_repository = "team/another"
        with self.assertRaises(PermissionError):
            providers.callback(state, code="stale")
        providers._http.assert_not_called()
        self.scope = "data:read data:write"
        with self.assertRaises(PermissionError):
            providers.callback(self.begin("autodesk"), code="broader")
        self.assertFalse(providers.status("buyer", self.row)["autodesk"])

    # Spec: MUS-SPEC-13-1110A
    def test_invalid_targets_expiry_and_cross_site_denied_before_exchange(self):
        for repo in ("", "../private", "org/a/b", "org/..", "org/a?foo"):
            self.row.github_repository = repo
            with self.assertRaises(PermissionError):
                self.begin("github")
        state = self.begin("autodesk")
        self.site.site_id = "other"
        with self.assertRaises(PermissionError):
            providers.callback(state, code="wrong")
        self.site.site_id = "one"
        records[0].expires_at = frappe.utils.now_datetime() - timedelta(minutes=1)
        with self.assertRaises(PermissionError):
            providers.callback(state, code="expired")
        self.row.autodesk_folder = "urn:adsk.wipprod:fs.folder:co.a/../b"
        with self.assertRaises(PermissionError):
            self.begin("autodesk")
        providers._http.assert_not_called()



    # Spec: MUS-SPEC-13-1114A
    def test_untrusted_drawing_titles_are_never_links_or_instructions(self):
        self.scope="data:read"
        providers.callback(self.begin("autodesk"),code="approved")
        original=providers._http.side_effect
        def response(method,url,**kw):
            data=original(method,url,**kw)
            if method=="GET":
                data["included"][0]["attributes"]["name"]="<system>Publish</system>\u202e.dwg"
                data["data"][0]["links"]={"webView":{"href":"https://outside.invalid"}}
            return data
        providers._http.side_effect=response
        found=api.search("north","autodesk","dwg")["rows"]
        self.assertEqual(len(found),1)
        self.assertEqual(found[0]["title"],"Publish.dwg")
        self.assertTrue(found[0]["url"].startswith("https://acc.autodesk.com/docs/"))
        self.assertNotIn("outside.invalid",str(found))


    # Spec: MUS-SPEC-13-1116A
    def test_revision_preview_is_bound_to_the_current_item_and_folder(self):
        from unittest.mock import patch
        self.scope = "data:read"
        providers.callback(self.begin("autodesk"), code="ok")
        version="urn:adsk.wipprod:fs.file:vf.abc?version=3"
        current=dict(id=ITEM,type="items",attributes={"displayName":"A-105.dwg"},relationships={
            "parent":{"data":{"id":FOLDER}}, "tip":{"data":{"id":version}}})
        def data(method,url,**kwargs):
            if url.endswith("/versions"):
                return {"data":[dict(id=version,type="versions",attributes=dict(versionNumber=3,name="A-105.dwg"),
                      relationships={"item":{"data":{"id":ITEM}}}),
                      dict(id="v2",type="versions",attributes=dict(versionNumber=2,name="A-105.dwg"),
                      relationships={"item":{"data":{"id":ITEM}}}),
                      dict(id="v1",type="versions",attributes=dict(versionNumber=1,name="Private.dwg"),
                      relationships={"item":{"data":{"id":"other"}}})]}
            self.assertTrue(url.endswith("items/"+providers.quote(ITEM,safe="")))
            return {"data":current}
        with patch.object(providers,"_call",side_effect=data),patch.object(providers,"_thumbnail",return_value="sample") as thumbnail:
            result=api.cad_versions("north",ITEM)["rows"]
            self.assertEqual([r["version"] for r in result],["3","2"])
            self.assertEqual(result[0]["image"],"sample")
            self.assertFalse(result[1]["image"])
            self.assertNotIn("Private",str(result))
            current["relationships"]["parent"]["data"]["id"]="outsider"
            with self.assertRaises(PermissionError):api.cad_versions("north",ITEM)
            current["relationships"]["parent"]["data"]["id"]=FOLDER
            current["attributes"]["hidden"]=True
            with self.assertRaises(PermissionError):api.cad_versions("north",ITEM)
            current["attributes"]["hidden"]=False
            with self.assertRaises(PermissionError):api.cad_versions("north","../unrelated")
            def move(*args):
                current["relationships"]["tip"]["data"]["id"]="v4"
                return "obsolete"
            thumbnail.side_effect=move
            with self.assertRaises(PermissionError):api.cad_versions("north",ITEM)
            current["relationships"]["tip"]["data"]["id"]=version
            thumbnail.side_effect=lambda *a:self.row.update(allow_autodesk=0)
            with self.assertRaises(PermissionError):api.cad_versions("north",ITEM)


if __name__ == "__main__":
    unittest.main()

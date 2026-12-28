"""Mailbox access: own verified inbox only, fail closed, isolation and rescission."""
import sys
import types
import unittest
from pathlib import Path
from unittest.mock import Mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
frappe = sys.modules["frappe"] = Mock()
frappe.PermissionError = PermissionError
frappe._dict = type("_dict", (dict,), {"__getattr__": dict.get})
from muster_enterprise import api, mailbox

AUTH = "https://login.microsoftonline.com/tenant/oauth2/v2.0/authorize"
Row = frappe._dict


class Mailbox(unittest.TestCase):
    def setUp(self):
        def throw(message, exc=Exception):
            raise exc(message)
        frappe.throw.side_effect = throw
        frappe.session.user = "ann@x.com"
        self.users = {"ann@x.com": "ann@x.com", "bob@x.com": "bob@x.com"}
        self.links = {"ann@x.com": ["Ann"], "bob@x.com": ["Bob"]}
        self.accounts = {
            "Ann": Row(name="Ann", email_id="ann@x.com", service="", auth_method="OAuth", connected_app="MS",
                       connected_user="ann@x.com", backend_app_flow=0, enable_incoming=1),
            "Bob": Row(name="Bob", email_id="bob@x.com", service="", auth_method="OAuth", connected_app="MS",
                       connected_user="bob@x.com", backend_app_flow=0, enable_incoming=1)}
        self.comms = [Row(name="C1", subject="Invoice", sender="v@y", email_account="Ann"),
                      Row(name="C2", subject="Invoice", sender="v@y", email_account="Bob")]
        self.tokens = {"ann@x.com", "bob@x.com"}
        frappe.db.get_value.side_effect = lambda dt, name, field: (
            self.users.get(name) if dt == "User" else AUTH)

        def get_all(dt, filters=None, pluck=None, fields=None):
            if dt == "User Email":
                return list(self.links.get(filters["parent"], []))
            return [a for n, a in self.accounts.items() if n in filters["name"][1] and a.enable_incoming]
        frappe.get_all.side_effect = get_all
        frappe.get_list.side_effect = lambda dt, filters, **kw: list(self.comms)
        frappe.has_permission.side_effect = lambda *a, **kw: True
        app = Mock(authorization_uri=AUTH, client_id="cid")
        app.initiate_web_application_flow.side_effect = lambda user: AUTH + "?client_id=cid&state=s"
        self.app = app
        frappe.get_doc.side_effect = lambda dt, name: app
        mod = types.ModuleType("connected_app")
        mod.has_token = lambda app_name, user: user in self.tokens
        for name in ("frappe.integrations", "frappe.integrations.doctype",
                     "frappe.integrations.doctype.connected_app"):
            sys.modules[name] = types.ModuleType(name)
        sys.modules["frappe.integrations.doctype.connected_app.connected_app"] = mod
        self.row = Row(allow_email=1, allow_outlook=1)
        api.access = lambda ws, vis: (Row(site_id="S"), frappe.session.user, self.row)

    def test_positive(self):
        self.assertEqual(mailbox.status("ann@x.com", self.row), {"email": False, "outlook": True})
        result = mailbox.search("W", "outlook", "Invoice")
        self.assertEqual([r["url"] for r in result["rows"]], ["/app/communication/C1"])
        connected = mailbox.connect("W", "outlook")
        self.assertTrue(connected["url"].startswith(AUTH))
        self.app.initiate_web_application_flow.assert_called_with(user="ann@x.com")

    def test_isolation(self):
        self.assertEqual(mailbox.status("bob@x.com", self.row), {"email": False, "outlook": False})
        self.links["ann@x.com"] = ["Ann", "Bob"]
        self.assertEqual([r["url"] for r in mailbox.search("W", "outlook", "")["rows"]],
                         ["/app/communication/C1"])
        self.accounts["Ann"]["connected_user"] = "bob@x.com"
        self.assertRaises(PermissionError, mailbox.search, "W", "outlook", "")

    def test_rescission(self):
        self.tokens.discard("ann@x.com")
        self.assertRaises(PermissionError, mailbox.search, "W", "outlook", "")
        self.tokens.add("ann@x.com")
        self.links["ann@x.com"] = []
        self.assertRaises(PermissionError, mailbox.search, "W", "outlook", "")
        self.assertRaises(PermissionError, mailbox.connect, "W", "outlook")
        self.links["ann@x.com"] = ["Ann"]
        self.row["allow_outlook"] = 0
        self.assertEqual(mailbox.status("ann@x.com", self.row), {"email": False})
        self.assertRaises(PermissionError, mailbox.search, "W", "outlook", "")
        self.assertRaises(PermissionError, mailbox.disconnect, "W", "email")


    # Spec: MUS-SPEC-03-1171D
    def test_work_email_uses_verified_frappe_mail_site(self):
        user="ann@x.com"
        site="https://mail.example.test"
        self.accounts["Ann"].update(service="Frappe Mail",frappe_mail_site=site,connected_app="Employee")
        self.app.authorization_uri=auth=site+"/api/method/frappe.integrations.oauth2.authorize"
        self.app.initiate_web_application_flow.side_effect=lambda user: self.app.authorization_uri+"?state=one"
        frappe.db.get_value.side_effect=lambda dt,name,field:self.users.get(name) if dt=="User" else self.app.authorization_uri
        self.assertEqual(mailbox.origin(user,self.row),site)
        self.assertEqual(mailbox.connect("W","email")["url"],auth+"?state=one")
        for other in ["http://mail.example.test","https://mail.example.test.other.test","https://ann@mail.example.test"]:
            self.app.authorization_uri=other+"/api/method/frappe.integrations.oauth2.authorize"
            self.assertRaises(PermissionError,mailbox.connect,"W","email")
        self.accounts["Ann"]["connected_user"]="bob@x.com"
        self.assertEqual(mailbox.origin(user,self.row),"")

if __name__ == "__main__":
    unittest.main()

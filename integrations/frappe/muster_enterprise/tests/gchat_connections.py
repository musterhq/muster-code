"""Google Chat connection exposure, exercised without live Google accounts."""
import sys
import unittest
from pathlib import Path
from unittest.mock import Mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
frappe = sys.modules["frappe"] = Mock()
frappe.whitelist = lambda **kw: lambda fn: fn
frappe.PermissionError = PermissionError
from muster_enterprise import api, google


class Row(dict):
    __getattr__ = dict.get
    __setattr__ = dict.__setitem__


class GChatConnections(unittest.TestCase):
    def setUp(self):
        frappe.reset_mock()
        frappe.throw.side_effect = PermissionError("Denied")
        frappe.conf = Row(muster_google_enabled=1, muster_google_origin="https://site.example",
                          muster_google_gchat_client_id="chat-id", muster_google_gchat_client_secret="s")
        self.site = Row(site_id="a", organisation_name="Org")
        self.row = Row(name="north", workspace_title="North", allow_gchat=1)
        self.connected = True
        api.member = lambda: (self.site, "buyer")
        api.settings = lambda: self.site
        api.workspaces = lambda user: [self.row]
        google._lookup = lambda *args, **kwargs: Row(connected=self.connected, client_id="chat-id")
        self.adapter = google.connect = Mock(return_value=dict(url="consent"))

    def denied(self, fn, *args):
        with self.assertRaises(PermissionError):
            fn(*args)

    def test_chat_only_workspace_reaches_connections(self):
        self.assertEqual(api.access("north", "Connections")[2], self.row)
        self.assertEqual(google.status("buyer", self.row)["gchat"], True)
        self.assertEqual(api.connections("north")["rows"], [dict(service="gchat", connected="yes")])
        self.assertEqual(api.connect("north", "gchat"), dict(url="consent"))
        self.connected = False
        self.assertEqual(api.connections("north")["rows"], [dict(service="gchat", connected="no")])

    def test_requires_effective_flag_and_client(self):
        frappe.conf.pop("muster_google_gchat_client_secret")
        self.denied(api.access, "north", "Connections")
        self.denied(api.connect, "north", "gchat")
        self.assertFalse(google.status("buyer", self.row)["gchat"])
        frappe.conf.muster_google_gchat_client_secret = "s"
        self.row.allow_gchat = 0
        self.denied(api.access, "north", "Connections")
        self.assertFalse(google.status("buyer", self.row)["gchat"])
        self.assertFalse(self.adapter.called)

    def test_no_chat_search(self):
        self.denied(api.search, "north", "gchat", "quote")
        with self.assertRaises(PermissionError):
            google.search("north", "gchat", "quote")

    def test_home_exposes_only_available_chat(self):
        api.can_read_orders = lambda row: False
        api.agent_available = lambda row: False
        api.guidance = Mock()
        sys.modules["muster_enterprise.projects"] = Mock(assigned=lambda row: [])
        sys.modules["muster_enterprise.records"] = Mock()
        api.policy = Mock()
        self.assertTrue(api.home()["workspaces"][0]["gchat"])
        frappe.conf.muster_google_gchat_client_id = ""
        self.assertFalse(api.home()["workspaces"][0]["gchat"])


if __name__ == "__main__":
    unittest.main()

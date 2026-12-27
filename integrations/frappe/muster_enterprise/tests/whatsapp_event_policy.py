"""Linked WhatsApp event watches are policy-gated without depending on ERP group export mapping."""
import sys
import unittest
from collections import defaultdict
from pathlib import Path
from unittest.mock import MagicMock, Mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
frappe = sys.modules["frappe"] = MagicMock()
frappe.whitelist = lambda **kw: lambda fn: fn
frappe.PermissionError = PermissionError
sys.modules["frappe.utils.password"] = Mock()
for name in ("evidence", "guidance", "memory_config"):
    sys.modules["muster_enterprise." + name] = Mock()
from muster_enterprise import evidence, policy, whatsapp_events


class Data(defaultdict):
    __getattr__ = dict.get
    __setattr__ = dict.__setitem__


class WhatsAppEventPolicy(unittest.TestCase):
    def setUp(self):
        self.rules = []
        frappe.get_all.side_effect = lambda *args, **kwargs: self.rules
        frappe.session.user = "a@test.invalid"
        frappe.db.get_value = lambda doctype, name, field: name == "a@test.invalid"
        frappe.conf = {"muster_whatsapp_events": {"enabled": True, "secret": "test-only-key", "accounts": {
            "acct-a": {"enabled": True, "user": "a@test.invalid", "workspace": "WS-A", "service": "whatsapp",
                       "scopes": {"ops": "120363000000000001@g.us"},
                       "participants": {"15550000001@s.whatsapp.net": "Test Person"}}}}}
        evidence.mapping.reset_mock()
        evidence.mapping.return_value = None
        self.site = Data(None, allow_whatsapp=1, allow_event_watch=1, allow_inbox=1)

    def row(self, **over):
        row = Data(None, name="WS-A", allow_whatsapp=1, allow_event_watch=1, allow_inbox=1)
        row.update(over)
        return row

    def effective(self, row, user="a@test.invalid"):
        return policy.effective(user, [row], self.site, [])[0]

    def test_linked_event_does_not_require_export_mapping(self):
        row = self.effective(self.row())
        self.assertTrue(row.allow_whatsapp_event)
        self.assertFalse(row.allow_whatsapp)
        evidence.mapping.assert_called_once()

    def test_export_mapping_is_still_required_for_search(self):
        evidence.mapping.return_value = object()
        row = self.effective(self.row())
        self.assertTrue(row.allow_whatsapp and row.allow_whatsapp_event)

    def test_site_workspace_user_gateway_and_restrictions_gate_events(self):
        for site, row in ((dict(allow_whatsapp=0), {}), (dict(allow_event_watch=0), {}), ({}, dict(allow_whatsapp=0)),
                          ({}, dict(allow_event_watch=0)), ({}, dict(allow_inbox=0))):
            self.site.update(allow_whatsapp=1, allow_event_watch=1, allow_inbox=1)
            self.site.update(site)
            self.assertFalse(self.effective(self.row(**row)).allow_whatsapp_event)
        self.site.update(allow_whatsapp=1, allow_event_watch=1, allow_inbox=1)
        for denied in ("deny_whatsapp", "deny_event_watch", "deny_inbox"):
            self.rules = [Data(None, workspace="WS-A", **{denied: 1})]
            self.assertFalse(self.effective(self.row()).allow_whatsapp_event)
        self.rules = [Data(None, workspace="WS-A", disabled=1)]
        self.assertEqual(policy.effective("a@test.invalid", [self.row()], self.site, []), [])
        self.rules = []
        for user in ("Guest", "b@test.invalid"):
            frappe.session.user = user
            self.assertFalse(self.effective(self.row(), user).allow_whatsapp_event)
        frappe.session.user = "a@test.invalid"
        self.assertFalse(self.effective(self.row(name="WS-B")).allow_whatsapp_event)
        frappe.conf["muster_whatsapp_events"]["enabled"] = False
        self.assertFalse(self.effective(self.row()).allow_whatsapp_event)

    def test_gateway_eligibility_is_exact_boolean(self):
        original = whatsapp_events.eligible
        self.addCleanup(setattr, whatsapp_events, "eligible", original)
        whatsapp_events.eligible = Mock(return_value=1)
        self.assertFalse(self.effective(self.row()).allow_whatsapp_event)


if __name__ == "__main__":
    unittest.main()

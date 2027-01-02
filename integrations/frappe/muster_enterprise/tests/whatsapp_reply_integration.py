"""WhatsApp self replies, group mentions and passive watches through the real policy and event_watch gates."""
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
sys.modules.setdefault("frappe.model", Mock())
sys.modules.setdefault("frappe.model.document", Mock(Document=object))
for name in ("evidence", "guidance", "memory_config"):
    sys.modules["muster_enterprise." + name] = Mock()
from muster_enterprise import evidence, event_watch, group_bot, policy, self_reply, whatsapp_events

USER, WS, GROUP, SENDER, BOT = "a@test.invalid", "WS-A", "120363000000000001@g.us", "15550000001@s.whatsapp.net", "15559999999@s.whatsapp.net"


class Data(defaultdict):
    __getattr__ = dict.get
    __setattr__ = dict.__setitem__


def data(**values):
    row = Data(None)
    row.update(values)
    return row


def matches(row, filters):
    return all(row.get(k) == v for k, v in filters.items() if not isinstance(v, list))


class WhatsAppReplyIntegration(unittest.TestCase):
    def setUp(self):
        frappe.reset_mock()
        frappe.session.user = USER
        frappe.set_user.side_effect = lambda user: setattr(frappe.session, "user", user)
        self.site = data(site_id="s", enabled=1, allow_agents=1, allow_event_watch=1, allow_whatsapp=1,
                         allow_inbox=1, daily_limit=4000, oauth_client="cli")
        self.raw = dict(name=WS, enabled=1, allow_whatsapp=1, allow_event_watch=1, allow_inbox=1, allow_agent=1,
                        agent_profile="approved", chat_access="workspace", daily_budget=4000)
        self.rules, self.members = [], [data(name="M1", account="org", group_jid=GROUP, sender_jid=SENDER,
                                             employee=USER, workspace=WS, approved=1, verified=1, revoked=0,
                                             approved_ms=5)]
        self.watches = [data(name="W-ops", employee=USER, workspace=WS, service="whatsapp", scope="ops", enabled=1,
                             opted_in_ms=10, cursor_ms=0),
                        data(name="W-self", employee=USER, workspace=WS, service="whatsapp", scope="self",
                             enabled=1, opted_in_ms=10, cursor_ms=0),
                        data(name="W-group", employee=USER, workspace=WS, service="whatsapp", scope=GROUP,
                             enabled=1, opted_in_ms=10, cursor_ms=0)]
        frappe.get_single.return_value = self.site
        frappe.get_doc.return_value.user_has_allowed_role.return_value = True
        frappe.get_all.side_effect = self.rows
        frappe.db.get_value.side_effect = self.value
        frappe.conf = {
            "muster_whatsapp_events": {"enabled": True, "secret": "events-test-key", "accounts": {
                "acct-a": {"enabled": True, "user": USER, "workspace": WS, "service": "whatsapp",
                           "scopes": {"ops": "120363000000000002@g.us", "self": SENDER},
                           "participants": {SENDER: "Test Person"}}}},
            "muster_whatsapp_group_bot": {"enabled": True, "live": True, "accounts": {
                "org": {"enabled": True, "bot_jid": BOT, "groups": {GROUP: WS}, "secret": "group-test-key-0123456"}}}}
        evidence.mapping.return_value = None
        event_watch.api = Mock(workspaces=lambda user: policy.effective(user, [data(**self.raw)], self.site, []))
        event_watch.agent = Mock(profile=lambda row: {"kind": "x"}, consumed_units=lambda user, ws, *lane: 0)

    def rows(self, doctype, filters=None, **kw):
        source = {"Muster Restriction": self.rules, group_bot.DOCTYPE: self.members,
                  event_watch.DOCTYPE: self.watches}.get(doctype, [])
        return [r for r in source if doctype == "Muster Restriction" or matches(r, filters or {})]

    def value(self, doctype, filters, fields=None, as_dict=False, **kw):
        if doctype == "User":
            return 1
        found = next((w for w in self.watches if matches(w, filters)), None)
        return found if (found and as_dict) else (found and found.name)

    def watch(self, scope):
        return next(w for w in self.watches if w.scope == scope)

    def team(self):
        return group_bot._Reader("org", GROUP, SENDER, self.members[0])

    def test_personal_and_self_watches_need_linked_device_but_not_export_mapping(self):
        self.assertTrue(event_watch.eligible(USER, WS, self.watch("ops"), whatsapp_events))
        self.assertTrue(self_reply._row(USER, WS, self.watch("self")))
        self.assertTrue(event_watch.visible("event-whatsapp:W-self", USER, event_watch.api.workspaces(USER)[0]))
        frappe.conf["muster_whatsapp_events"]["accounts"]["acct-a"]["enabled"] = False
        self.assertIsNone(event_watch.eligible(USER, WS, self.watch("ops"), whatsapp_events))
        self.assertIsNone(self_reply._row(USER, WS, self.watch("self")))
        self.assertFalse(event_watch.visible("event-whatsapp:W-self", USER, event_watch.api.workspaces(USER)[0]))

    def test_raw_site_workspace_and_deny_rules_gate_personal_and_team_watches(self):
        for change in ("site", "workspace", "deny_whatsapp", "deny_event_watch", "deny_inbox"):
            self.setUp()
            if change == "site":
                self.site.allow_whatsapp = 0
            elif change == "workspace":
                self.raw["allow_whatsapp"] = 0
            else:
                self.rules.append(data(workspace=WS, **{change: 1}))
            row = (event_watch.api.workspaces(USER) or [data(name=WS)])[0]
            self.assertIsNone(event_watch.eligible(USER, WS, self.watch("ops"), whatsapp_events), change)
            self.assertIsNone(event_watch.eligible(USER, WS, self.watch(GROUP), self.team()), change)
            self.assertFalse(event_watch.visible("event-whatsapp:W-group", USER, row), change)

    def test_team_member_needs_verified_binding_not_personal_device_and_revokes_live(self):
        frappe.conf["muster_whatsapp_events"]["accounts"].clear()
        row = event_watch.eligible(USER, WS, self.watch(GROUP), self.team())
        self.assertTrue(row)
        self.assertFalse(row.allow_whatsapp_event)
        self.assertTrue(event_watch.visible("event-whatsapp:W-group", USER, row))
        self.assertIsNone(event_watch.eligible(USER, WS, self.watch(GROUP), whatsapp_events))
        self.assertIsNone(event_watch.eligible(USER, WS, self.watch("ops"), self.team()))
        frappe.conf["muster_whatsapp_group_bot"]["accounts"]["org"]["groups"] = {GROUP: "WS-B"}
        self.assertIsNone(event_watch.eligible(USER, WS, self.watch(GROUP), self.team()))
        self.assertFalse(event_watch.visible("event-whatsapp:W-group", USER, row))
        frappe.conf["muster_whatsapp_group_bot"]["accounts"]["org"]["groups"] = {GROUP: WS}
        self.members[0].revoked = 1
        self.assertIsNone(event_watch.eligible(USER, WS, self.watch(GROUP), self.team()))
        self.assertFalse(event_watch.visible("event-whatsapp:W-group", USER, row))

    def test_passive_summaries_skip_reply_only_watches_and_isolate_failures(self):
        self.watches.append(data(name="W-mail", employee=USER, workspace=WS, service="gmail", scope="label:x",
                                 enabled=1, opted_in_ms=10, cursor_ms=0))
        seen, original = [], event_watch._watch

        def fake(watch, user, workspace, limit):
            seen.append(watch.name)
            if watch.name == "W-mail":
                raise RuntimeError("provider down")
            return 1
        event_watch._watch = fake
        try:
            self.watches.insert(0, self.watches.pop())
            self.assertEqual(event_watch._events(USER, WS), 1)
        finally:
            event_watch._watch = original
        self.assertEqual(seen, ["W-mail", "W-ops"])

    def test_muster_prefix_is_case_insensitive(self):
        for text in ("@muster when is the pour?", "@MUSTER when is the pour?", " @Muster when is the pour?"):
            self.assertTrue(self_reply.PREFIX.match(text), text)
            self.assertEqual(group_bot._question(text, BOT), "when is the pour?")
        self.assertIsNone(self_reply.PREFIX.match("@musterbot hi"))
        self.assertIsNone(group_bot._question("@musterbot hi", BOT))


if __name__ == "__main__":
    unittest.main()

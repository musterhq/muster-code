"""Inbox reply navigation with synthetic chat rows and no site connection."""
import json
import sys
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
frappe = sys.modules["frappe"] = MagicMock()
frappe.whitelist = lambda **kw: lambda fn: fn
frappe.PermissionError = PermissionError
frappe.DoesNotExistError = LookupError
from muster_enterprise import api, inbox, order_history, thread_history


class Row(dict):
    __getattr__ = dict.get
    __setattr__ = dict.__setitem__


class InboxChatLink(unittest.TestCase):
    # Spec: MUS-SPEC-02-1162H (docs/spec/clauses/02-inbox-chat.md#mus-spec-02-1162h)
    def test_source_chat(self):
        site = Row(site_id="alpha")
        space = Row(name="design", allow_agent=True, allow_inbox=True, erp_project="P",
                    allow_mattermost_mentions=True, allow_routines=True, order_skill=True)
        frappe.session.user = user = "employee"
        messages, chats, lookups = [], [], []
        def reply(label, thread="", **extra):
            messages.append(Row(name=label, body=label, author="Mira", conversation=thread,
                                creation="2026-12-28", **extra))

        for i, label in enumerate(("mine", "hidden", "foreign", "other-site", "other-space", "mismatch", "invalid")):
            public = f"11111111-1111-4111-8111-{i:012d}"
            thread = api._thread(site, user, space.name, public)
            chats.append(Row(name=label, owner=user, site_id=site.site_id, workspace=space.name,
                             chat_key=thread, conversation=public, chat_title=label))
            reply(label, thread)
        chats[1].chat_title = "Mattermost · invalid"
        chats[2].owner = "someone"
        chats[3].site_id = "beta"
        chats[4].workspace = "staging"
        chats[5].conversation = chats[0].conversation
        chats[6].conversation = "bogus"
        reply("second", chats[0].chat_key)
        reply("older", None)
        reply("scheduled", request_key="scheduled", orders_used='["PO-1"]')
        reply("mention", inbox.MATTERMOST_MENTION, request_key="mention")
        reply("task", chats[0].chat_key, record_type="Task", record_id="TASK-1")
        reply("progress", chats[0].chat_key, request_key="progress")
        reply("unmapped", "a" * 64)
        reply("body resembles a link " + chats[0].conversation, "invalid-key")
        def fetch(kind, filters, **kwargs):
            if kind == "Muster Message":
                self.assertEqual((filters["owner"], filters["workspace"], filters["visibility"]),
                                 (user, space.name, "Agent"))
                return messages
            if kind == "Muster Chat":
                lookups.append(filters)
                return chats  # Also exercise defence against a malformed or unscoped response.
            return []
        frappe.get_all.side_effect = fetch
        frappe.get_list.return_value = []
        frappe.db.table_exists.return_value = False
        with patch.object(api, "access", return_value=(site, user, space)), \
                patch.object(api, "agent_available", return_value=True), \
                patch.object(api, "can_read_orders", return_value=True), \
                patch.object(api, "_visible_orders", return_value=[{"name":"PO-1"}]), \
                patch.object(inbox.records, "get", return_value={"title":"Task"}), \
                patch.object(inbox.records, "allowed", return_value=["Task"]), \
                patch.object(thread_history, "bridge_keys", return_value=set()), \
                patch.object(order_history, "index", return_value={}):
            result = inbox.list_items(space.name)
            rows = {r["detail"]:r for r in result["rows"]}
            self.assertEqual({k:r["conversation"] for k,r in rows.items() if "conversation" in r},
                             {"mine":chats[0].conversation, "second":chats[0].conversation, "older":"legacy"})
            self.assertEqual(len(lookups), 1)
            filters = lookups[0]
            self.assertEqual((filters["owner"], filters["site_id"], filters["workspace"]), (user, site.site_id, space.name))
            self.assertEqual(filters["chat_key"][0], "in")
            self.assertEqual(set(filters["chat_key"][1]), {c.chat_key for c in chats} | {"a"*64})
            self.assertEqual(rows["task"]["record_id"], "TASK-1")
            self.assertEqual(rows["mention"]["origin"], "Mattermost mention")
            self.assertEqual(rows["scheduled"]["origin"], "Scheduled check")
            self.assertNotIn(chats[0].chat_key, json.dumps(result))
            chats[0].chat_title = "Mattermost · unavailable"
            refreshed = inbox.mark(space.name, rows["mine"]["id"], "0")
            self.assertFalse(any(r.get("conversation") == chats[0].conversation for r in refreshed["rows"]))
            with patch.object(api, "agent_available", return_value=False):
                self.assertEqual(inbox.list_items(space.name)["rows"], [])


if __name__ == "__main__":
    unittest.main()

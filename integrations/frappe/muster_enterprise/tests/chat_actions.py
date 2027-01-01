"""Use real chat list, permission and action paths over a private in-memory table."""
import sys
import unittest
import uuid
from pathlib import Path
from unittest.mock import MagicMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
frappe = sys.modules["frappe"] = MagicMock()
frappe.whitelist = lambda **kw: lambda fn: fn
frappe.PermissionError = PermissionError
frappe.throw.side_effect = PermissionError("Denied")
from muster_enterprise import api, order_history


class Row(dict):
    __getattr__ = dict.get
    __setattr__ = dict.__setitem__


class ChatActions(unittest.TestCase):
    def setUp(self):
        frappe.reset_mock()
        self.addCleanup(patch.stopall)
        self.user = frappe.session.user = "maya@example.test"
        self.site = Row(site_id="test", oauth_client="desktop")
        self.north = Row(name="north", allow_agent=True, agent_profile="fixture", daily_budget=500, agent_avatar="cat")
        self.south = Row(self.north, name="south")
        self.id = str(uuid.uuid4())
        self.records = []
        self.orders = set()
        self.own = self.make()
        self.colleague = self.make(owner="pat@example.test")
        self.another = self.make(workspace="south")
        self.other_site = self.make(site="elsewhere")
        self.member = patch.object(api, "member", side_effect=lambda: (self.site, frappe.session.user)).start()
        patch.object(api, "workspaces", return_value=[self.north, self.south]).start()
        patch.object(api, "agent_available", side_effect=lambda row: row.allow_agent).start()
        patch.object(order_history, "project", side_effect=lambda site, user, workspace, rows: rows).start()
        frappe.db.has_column.return_value = True
        frappe.db.table_exists.return_value = True
        frappe.get_request_header.return_value = "Bearer synthetic"
        frappe.local.mcp_request = False
        frappe.db.get_value.side_effect = self.get_value
        frappe.db.set_value.side_effect = self.set_value
        frappe.get_all.side_effect = self.list_rows

    def make(self, owner=None, workspace="north", site="test", conversation=None, title="Original"):
        owner, conversation = owner or self.user, conversation or self.id
        chat = Row(name=uuid.uuid4().hex, site_id=site, workspace=workspace, owner=owner,
                   conversation=conversation, chat_title=title, avatar="frog", archived=0, last_turn="2026-12-28",
                   chat_key=api._thread(Row(site_id=site), owner, workspace, conversation))
        self.records.append(chat)
        return chat

    def list_rows(self, kind, filters=None, fields=None, **kw):
        if kind == "Muster Message":
            return []
        if kind == "Muster Work Order":
            return list(self.orders)
        self.assertEqual(kind, "Muster Chat")
        return [Row({field:chat[field] for field in fields}) for chat in self.records
                if all(chat[key] == value for key,value in filters.items())]

    def get_value(self, kind, filters, fields, **kw):
        if kind == "OAuth Bearer Token":
            return "desktop"
        if kind == "Muster Message":
            return self.previous.get(filters["request_key"])
        if "chat_title" in fields:
            self.assertTrue(kw["for_update"])
        self.assertEqual(set(filters), {"site_id","workspace","owner","conversation","chat_key"})
        rows = self.list_rows(kind, filters=filters, fields=fields)
        return rows[0] if rows else None

    def set_value(self, kind, name, update, **kw):
        self.assertEqual(kind, "Muster Chat")
        self.assertTrue(set(update) <= {"archived", "chat_title"})
        next(row for row in self.records if row.name == name).update(update)

    def change(self, action, title="", conversation=None):
        return api.chat_action("north", self.id if conversation is None else conversation, action, title)

    # Spec: MUS-SPEC-02-1164A (docs/spec/clauses/02-chat-actions.md#mus-spec-02-1164a)
    def test_private_history(self):
        original = self.own.copy()
        for action, state in [("rename","0"),("archive","1"),("archive","1"),("restore","0")]:
            result = self.change(action, "  July proposal  " if action == "rename" else "")
            self.assertEqual(result, {"site_id":"test","rows":[dict(id=self.id,title="July proposal",archived=state,editable="1")]})
            listed = api.chats("north")["rows"]
            self.assertEqual(listed, [dict(id=self.id,title="July proposal",archived=state,editable="1",
                                           updated=original["last_turn"],avatar="frog")])
        self.assertEqual(self.own,dict(original,chat_title="July proposal"))
        for row in (self.colleague,self.another,self.other_site):
            self.assertEqual((row.chat_title,row.archived),("Original",0))
        self.assertFalse(frappe.db.delete.called)

    # Spec: MUS-SPEC-02-1164A
    def test_refusals(self):
        for value in ("legacy","",None,"bad",str(uuid.uuid4()),["in",[]]):
            with self.assertRaises(PermissionError):
                api.chat_action("north",value,"archive","")
        for title in ("","  ","a"*141,"line\nbreak","bidi\u202e","<b>title</b>","Mattermost · forged"," matterMOST   · hello",["evil"]):
            with self.assertRaises(PermissionError):
                self.change("rename",title)
        for action in ("delete","rename_all",""):
            with self.assertRaises(PermissionError):
                self.change(action)
        for row,field,bad in [(frappe.session,"user","outsider"),(self.site,"site_id","foreign"),
                              (self.own,"chat_key","other"),(self.own,"chat_title","Mattermost · team"),
                              (self.north,"allow_agent",False),(frappe.local,"mcp_request",True)]:
            saved = getattr(row,field)
            setattr(row,field,bad)
            with self.assertRaises(PermissionError):
                self.change("archive")
            setattr(row,field,saved)
        self.orders.add(self.id)
        self.assertEqual(api.chats("north")["rows"][0]["editable"],"0")
        with self.assertRaises(PermissionError):
            self.change("archive")
        frappe.db.set_value.assert_not_called()

    # Spec: MUS-SPEC-02-1164A
    def test_rollout(self):
        frappe.db.has_column.return_value=False
        row=api.chats("north")["rows"][0]
        self.assertEqual((row["title"],row["archived"],row["editable"]),("Original","0","0"))
        with self.assertRaises(PermissionError):
            self.change("rename","Updated")
        frappe.db.set_value.assert_not_called()

    # Spec: MUS-SPEC-02-1164A
    def test_archived_post(self):
        from muster_enterprise import agent
        self.own.archived = 1
        self.north.chat_access = "workspace"
        prior = api.policy.request_key(self.site.site_id, self.user, "north", "Agent", [self.own.chat_key, "done"])
        self.previous = {prior:"Previous request"}
        def post(key, body):
            return api.post("north", "Agent", body, request_id=key, conversation=self.id)
        receipt = {"site_id":"test","rows":[{"body":"Previous reply"}]}
        with patch.object(api, "messages", return_value=receipt), patch.object(api, "_touch_chat"), patch.object(api.panels,"from_chat",return_value=None), \
             patch.object(agent, "answer", return_value=("reply",10,{})) as answer, patch.object(api,"_insert") as insert:
            self.assertEqual(post("done", "Previous request"),receipt)
            with self.assertRaises(PermissionError): post("done", "changed body")
            with self.assertRaises(PermissionError): post("fresh", "New request")
            answer.assert_not_called()
            insert.assert_not_called()
            self.change("restore")
            def concurrent(*args, **kwargs):
                self.own.archived = 1
                return ("reply",10,{})
            answer.side_effect = concurrent
            with self.assertRaises(PermissionError): post("fresh", "New request")
            answer.assert_called_once()
            insert.assert_not_called()
            frappe.db.commit.assert_not_called()


if __name__ == "__main__":
    unittest.main()

"""Offline tests for muster_enterprise.thread_mcp: scheduled thread sessions call Frappe MCP as one employee.

Spec: ../../../docs/spec/clauses/13-muster-server.md (scheduled runs act only as their owner; see MUS-SPEC-13-1226C).
"""
import datetime
import json
import sys
import unittest
from pathlib import Path
from unittest.mock import MagicMock, Mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
frappe = sys.modules["frappe"] = MagicMock()
sys.modules["frappe.utils"] = frappe.utils
sys.modules["frappe.utils.password"] = frappe.utils.password
sys.modules.setdefault("requests", MagicMock())
frappe.whitelist = lambda **kw: lambda fn: fn
frappe.PermissionError = PermissionError
frappe.DoesNotExistError = LookupError
from muster_enterprise import thread_mcp

NOW = datetime.datetime(2026, 12, 27, 12, 0)
TOKEN = "tok-buyer-secret"


class Row(dict):
    __getattr__ = dict.get
    __setattr__ = dict.__setitem__


class Response:
    def __init__(self, status=200, body=None, kind="application/json", raw=None):
        self.status_code, self.headers = status, {"Content-Type": kind}
        self.content = raw if raw is not None else json.dumps(body).encode()


class ThreadMcp(unittest.TestCase):
    def setUp(self):
        self.site = Row(enabled=1, site_id="harbour", oauth_client="desk", mobile_client="phone", cli_client="cli")
        self.tokens = {TOKEN: Row(name=TOKEN, user="buyer", status="Active", client="cli",
                                  expiration_time=NOW + datetime.timedelta(hours=1)),
                       "tok-other": Row(name="tok-other", user="other", status="Active", client="cli",
                                        expiration_time=NOW + datetime.timedelta(hours=1))}
        self.groups = {"g-buyer": ["buyer"], "g-shared": ["buyer", "other"], "g-other": ["other"]}
        self.spaces = {"buyer": [Row(name="north", enabled=1, user_group="g-buyer"),
                                 Row(name="shared", enabled=1, user_group="g-shared")],
                       "other": [Row(name="south", enabled=1, user_group="g-other")]}
        self.conf = {"enabled": True, "origin": "https://erp.example.com", "bindings": [
            {"employee": "buyer", "workspace": "north", "access_token_encrypted": "enc:" + TOKEN, "computer": True},
            {"employee": "buyer", "workspace": "shared", "access_token_encrypted": "enc:" + TOKEN, "computer": True},
            {"employee": "other", "workspace": "south", "access_token_encrypted": "enc:tok-other", "computer": True}]}
        frappe.conf = {thread_mcp.CONFIG_KEY: self.conf}
        frappe.local.request = None
        frappe.session.user = "buyer"
        frappe.get_single.return_value = self.site
        frappe.utils.now_datetime.return_value = NOW
        frappe.utils.get_url.return_value = "https://erp.example.com"
        frappe.utils.password.decrypt.side_effect = lambda value: value.removeprefix("enc:")
        frappe.db.get_value.side_effect = self.get_value
        frappe.get_all.side_effect = lambda doctype, filters=None, pluck=None, **kw: (
            list(self.groups.get(filters.get("parent"), [])) if doctype == "User Group Member" else [])
        client = Mock(is_public_client=Mock(return_value=True), skip_authorization=0,
                      user_has_allowed_role=Mock(return_value=True))
        frappe.get_doc.side_effect = lambda doctype, name: client
        thread_mcp.api = Mock()
        thread_mcp.api.workspaces.side_effect = lambda user: list(self.spaces.get(user, []))
        self.calls, self.reply = [], self.ok
        self.session = Mock()
        self.session.post.side_effect = self.post
        thread_mcp.requests = Mock()
        thread_mcp.requests.Session.return_value = self.session

    def get_value(self, doctype, name, fields=None, as_dict=False, **kw):
        if doctype == "User":
            return 1 if name in ("buyer", "other", "Administrator") else None
        if doctype == "OAuth Bearer Token":
            return self.tokens.get(name)
        return None

    def ok(self, payload, result=None):
        result = result or {"site_id": "harbour", "rows": [{"name": "PO-1"}]}
        return Response(body={"jsonrpc": "2.0", "id": payload["id"], "result": {"structuredContent": {"result": result}}})

    def post(self, url, **kw):
        self.calls.append(dict(kw, url=url))
        return self.reply(kw["json"])

    def denied(self, method="record", fields=None, user="buyer", workspace="north"):
        with self.assertRaises(PermissionError) as caught:
            thread_mcp.call(user, workspace, method, fields or {"doctype": "Purchase Order", "record": "PO-1"})
        self.assertNotIn(TOKEN, str(caught.exception))

    def test_record_calls_live_frappe_mcp_as_the_bound_employee(self):
        result = thread_mcp.call("buyer", "north", "record", {"doctype": "Purchase Order", "record": "PO-1"})
        self.assertEqual(result, {"site_id": "harbour", "rows": [{"name": "PO-1"}]})
        self.assertEqual(len(self.calls), 1)
        sent = self.calls[0]
        self.assertEqual(sent["url"], "https://erp.example.com/api/v2/mcp")
        self.assertFalse(sent["allow_redirects"])
        self.assertFalse(self.session.trust_env)
        self.assertEqual(sent["headers"], {"Authorization": "Bearer " + TOKEN, "Content-Type": "application/json",
                                           "Accept": "application/json, text/event-stream",
                                           "MCP-Protocol-Version": "2025-11-25"})
        self.assertEqual(sent["json"]["jsonrpc"], "2.0")
        self.assertEqual(sent["json"]["method"], "tools/call")
        self.assertEqual(sent["json"]["params"], {"name": "call_method", "arguments": {
            "method": "muster_enterprise.api.record",
            "args": {"doctype": "Purchase Order", "record": "PO-1", "workspace": "north"}}})

    def test_update_record_over_event_stream_and_never_retried(self):
        def stream(payload):
            body = json.dumps({"jsonrpc": "2.0", "id": payload["id"], "result": {
                "structuredContent": {"result": {"site_id": "harbour", "rows": []}}}})
            return Response(kind="text/event-stream", raw=("event: message\ndata: " + body + "\n\n").encode())
        self.reply = stream
        fields = {"doctype": "Purchase Order", "record": "PO-1", "base": "b1", "edits": "{\"qty\": 2}"}
        self.assertEqual(thread_mcp.call("buyer", "north", "update_record", fields)["rows"], [])
        self.reply = lambda payload: Response(status=502, body={})
        self.denied("update_record", fields)
        self.assertEqual(len(self.calls), 2)
        self.reply = Mock(side_effect=OSError("reset " + TOKEN))
        self.denied("update_record", fields)
        self.assertEqual(len(self.calls), 3)

    def test_strict_cross_user_and_workspace_failures(self):
        frappe.session.user = "other"
        self.denied()
        frappe.session.user = "buyer"
        self.denied(user="other", workspace="south")
        self.denied(workspace="south")
        self.denied(workspace="shared")
        self.tokens[TOKEN] = Row(self.tokens[TOKEN], user="other")
        self.denied()
        self.assertEqual(self.calls, [])

    def test_token_must_be_live_and_from_a_project_client(self):
        for change in ({"status": "Revoked"}, {"expiration_time": NOW}, {"client": "foreign"}, {"client": None}):
            self.setUp()
            self.tokens[TOKEN] = Row(self.tokens[TOKEN], **change)
            self.denied()
            self.assertEqual(self.calls, [])
        for client in ("desk", "phone", "cli"):
            self.setUp()
            self.tokens[TOKEN] = Row(self.tokens[TOKEN], client=client)
            thread_mcp.call("buyer", "north", "record", {"doctype": "Purchase Order", "record": "PO-1"})
        self.setUp()
        self.conf["bindings"][0]["access_token_encrypted"] = "enc:missing"
        self.denied()
        self.assertEqual(self.calls, [])

    def test_only_scheduled_sessions_for_real_employees(self):
        frappe.local.request = object()
        self.denied()
        frappe.local.request = None
        for user in ("Guest", "Administrator"):
            frappe.session.user = user
            self.conf["bindings"].append({"employee": user, "workspace": "north",
                                          "access_token_encrypted": "enc:" + TOKEN, "computer": True})
            self.denied(user=user)
        self.assertEqual(self.calls, [])

    def test_config_and_origin_fail_closed(self):
        cases = [("enabled", False), ("origin", "http://erp.example.com"), ("origin", "https://evil.example.com"),
                 ("origin", "https://erp.example.com/"), ("origin", "https://u:p@erp.example.com"),
                 ("origin", "http://127.0.0.1:18278"), ("origin", "http://localhost:18278")]
        for key, value in cases:
            self.setUp()
            self.conf[key] = value
            self.denied()
        self.setUp()
        self.conf["bindings"][0]["computer"] = False
        self.denied()
        self.setUp()
        self.conf["bindings"].append(dict(self.conf["bindings"][0]))
        self.denied()
        self.assertEqual(self.calls, [])
        self.setUp()
        self.conf["origin"] = "http://127.0.0.1:18278"
        frappe.conf["muster_mattermost_private_pilot"] = True
        thread_mcp.call("buyer", "north", "record", {"doctype": "Purchase Order", "record": "PO-1"})
        self.assertEqual(self.calls[0]["url"], "http://127.0.0.1:18278/api/v2/mcp")
        self.setUp()
        frappe.conf["muster_mattermost_private_pilot"] = "yes"
        self.conf["origin"] = "http://127.0.0.1:18278"
        self.denied()

    def test_methods_and_fields_cannot_be_spoofed(self):
        for method, fields in (("check_access", {"doctype": "x", "record": "y"}),
                               ("record", {"doctype": "x", "record": "y", "workspace": "south"}),
                               ("record", {"doctype": "x", "record": "y", "mcp_request": "1"}),
                               ("record", {"doctype": "x"}), ("record", {"doctype": "x", "record": 3}),
                               ("update_record", {"doctype": "x", "record": "y", "base": "b"}),
                               ("record", "doctype=x")):
            self.denied(method, fields)
        self.assertEqual(self.calls, [])

    def test_response_must_match_request_and_tenant(self):
        bad = [lambda p: Response(status=302, body={}),
               lambda p: Response(body={"jsonrpc": "2.0", "id": "other", "result": {}}),
               lambda p: self.ok(p, {"site_id": "elsewhere", "rows": []}),
               lambda p: self.ok(p, {"site_id": "harbour"}),
               lambda p: Response(body={"jsonrpc": "2.0", "id": p["id"], "error": {"message": TOKEN}}),
               lambda p: Response(body={"jsonrpc": "2.0", "id": p["id"], "result": {"isError": True, "structuredContent": {
                   "result": {"site_id": "harbour", "rows": []}}}}),
               lambda p: Response(kind="text/html", raw=b"<html>")]
        for reply in bad:
            self.reply = reply
            self.denied()


if __name__ == "__main__":
    unittest.main()

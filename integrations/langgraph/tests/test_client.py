"""Spec: 12.Enterprise-team — LangGraph Flow client contract tests (standalone, no network)."""
import asyncio
import json
import sys
import types
import unittest
import uuid
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from muster_langgraph import FlowTool, MusterFlowClient, MusterFlowError  # noqa: E402

SITE = "site-acme"
SLUGS = [
    "expense_report", "leave-request", "vendor_onboard", "invoice-approve",
    "standup_digest", "crm-sync", "hiring_pipeline",
]


def text_result(payload, is_error=False):
    return types.SimpleNamespace(
        isError=is_error,
        content=[types.SimpleNamespace(type="text", text=json.dumps(payload))],
        structuredContent=None,
    )


def structured_result(payload):
    return types.SimpleNamespace(isError=False, content=[], structuredContent=payload)


def catalog(site=SITE, slugs=SLUGS):
    return {"message": {"site_id": site, "tools": [
        {"name": s, "description": f"Flow {s}", "requires_confirmation": i % 2 == 0,
         "inputSchema": {"type": "object", "properties": {"amount": {"type": "number"}},
                         "required": ["amount"]}}
        for i, s in enumerate(slugs)]}}


class FakeSession:
    def __init__(self, responses=None, raises=None, user="alice"):
        self.responses = list(responses or [])
        self.raises = raises
        self.user = user
        self.calls = []

    async def call_tool(self, name, arguments):
        self.calls.append((name, arguments))
        if self.raises:
            raise self.raises
        return self.responses.pop(0)


def run(coro):
    return asyncio.run(coro)


class CatalogTests(unittest.TestCase):
    def test_lists_seven_custom_flow_slugs(self):
        session = FakeSession([text_result(catalog())])
        tools = run(MusterFlowClient(session, "ws-1").list_flows())
        self.assertEqual([t.name for t in tools], SLUGS)
        self.assertIsInstance(tools[0], FlowTool)
        self.assertEqual(session.calls[0], ("call_method", {
            "method": "muster_enterprise.api.flow_catalog", "args": {"workspace": "ws-1"}}))
        self.assertEqual(tools[0].input_schema["required"], ["amount"])

    def test_structured_content_envelope(self):
        session = FakeSession([structured_result({"result": catalog()})])
        self.assertEqual(len(run(MusterFlowClient(session, "ws").list_flows())), 7)

    def test_tool_error_fails_closed(self):
        session = FakeSession([text_result({"error": "denied"}, is_error=True)])
        with self.assertRaises(MusterFlowError):
            run(MusterFlowClient(session, "ws").list_flows())

    def test_error_payload_fails_closed(self):
        session = FakeSession([text_result({"exc_type": "PermissionError", "message": None})])
        with self.assertRaises(MusterFlowError):
            run(MusterFlowClient(session, "ws").list_flows())

    def test_unhealthy_session(self):
        with self.assertRaises(MusterFlowError):
            run(MusterFlowClient(FakeSession(raises=ConnectionError("closed")), "ws").list_flows())
        with self.assertRaises(MusterFlowError):
            MusterFlowClient(None, "ws")

    def test_wrong_site_fails_closed(self):
        session = FakeSession([text_result(catalog(site="site-evil"))])
        with self.assertRaises(MusterFlowError):
            run(MusterFlowClient(session, "ws", expected_site_id=SITE).list_flows())

    def test_bad_slug_and_non_json_rejected(self):
        with self.assertRaises(MusterFlowError):
            run(MusterFlowClient(FakeSession([text_result(catalog(slugs=["os.system"]))]), "ws").list_flows())
        bad = types.SimpleNamespace(isError=False, structuredContent=None,
                                    content=[types.SimpleNamespace(type="text", text="<html>")])
        with self.assertRaises(MusterFlowError):
            run(MusterFlowClient(FakeSession([bad]), "ws").list_flows())


class InvokeTests(unittest.TestCase):
    def client(self, *responses, expected=SITE):
        session = FakeSession([text_result(catalog()), *responses])
        return MusterFlowClient(session, "ws-1", expected_site_id=expected), session

    def test_invoke_proposed_with_uuid4_request_id(self):
        client, session = self.client(text_result({"message": {
            "site_id": SITE, "status": "proposed", "proposal_id": "p1"}}))
        result = run(client.invoke("expense_report", {"amount": 5}))
        self.assertEqual(result["status"], "proposed")
        name, args = session.calls[1]
        self.assertEqual(args["method"], "muster_enterprise.api.flow_invoke")
        inner = args["args"]
        self.assertEqual(set(inner), {"workspace", "tool", "arguments", "request_id"})
        self.assertEqual((inner["workspace"], inner["tool"], inner["arguments"]),
                         ("ws-1", "expense_report", {"amount": 5}))
        self.assertEqual(uuid.UUID(inner["request_id"]).version, 4)
        self.assertFalse(any("confirm" in c[1]["method"] for c in session.calls))

    def test_invoke_success(self):
        client, _ = self.client(structured_result({"site_id": SITE, "status": "success", "output": 1}))
        self.assertEqual(run(client.invoke("leave-request", {"amount": 1}))["status"], "success")

    def test_unknown_tool_and_non_dict_args_rejected(self):
        client, session = self.client()
        with self.assertRaises(MusterFlowError):
            run(client.invoke("muster_enterprise.api.flow_confirm", {}))
        with self.assertRaises(MusterFlowError):
            run(client.invoke("crm-sync", ["x"]))
        self.assertEqual(len(session.calls), 1)

    def test_invoke_cross_site_and_bad_status(self):
        client, _ = self.client(text_result({"message": {"site_id": "other", "status": "success"}}))
        with self.assertRaises(MusterFlowError):
            run(client.invoke("crm-sync", {"amount": 1}))
        client, _ = self.client(text_result({"message": {"site_id": SITE, "status": "pending"}}))
        with self.assertRaises(MusterFlowError):
            run(client.invoke("crm-sync", {"amount": 1}))

    def test_confirmation_flow_cannot_report_executed(self):
        client, _ = self.client(text_result({"message": {"site_id": SITE, "status": "success"}}))
        with self.assertRaises(MusterFlowError):
            run(client.invoke("expense_report", {"amount": 1}))

    def test_invoke_error(self):
        client, _ = self.client(text_result({"error": "boom"}, is_error=True))
        with self.assertRaises(MusterFlowError):
            run(client.invoke("crm-sync", {"amount": 1}))

    def test_user_contexts_isolated(self):
        alice = FakeSession([text_result(catalog(slugs=SLUGS[:2]))], user="alice")
        bob = FakeSession([text_result(catalog(slugs=SLUGS[2:]))], user="bob")
        ca, cb = MusterFlowClient(alice, "ws"), MusterFlowClient(bob, "ws")
        self.assertEqual(len(run(ca.list_flows())), 2)
        self.assertEqual(len(run(cb.list_flows())), 5)
        with self.assertRaises(MusterFlowError):
            run(ca.invoke(SLUGS[3], {"amount": 1}))
        self.assertEqual(len(alice.calls), 1)
        self.assertEqual(len(bob.calls), 1)


class StructuredToolTests(unittest.TestCase):
    def setUp(self):
        class StructuredTool:
            def __init__(self, **kw):
                self.__dict__.update(kw)
        tools_mod = types.ModuleType("langchain_core.tools")
        tools_mod.StructuredTool = StructuredTool
        self._saved = {k: sys.modules.get(k) for k in ("langchain_core", "langchain_core.tools")}
        sys.modules["langchain_core"] = types.ModuleType("langchain_core")
        sys.modules["langchain_core.tools"] = tools_mod

    def tearDown(self):
        for key, mod in self._saved.items():
            if mod is None:
                sys.modules.pop(key, None)
            else:
                sys.modules[key] = mod

    def test_bindings_preserve_schema_and_hide_context(self):
        session = FakeSession([text_result(catalog()), structured_result(
            {"site_id": SITE, "status": "proposed"})])
        tools = run(MusterFlowClient(session, "ws", expected_site_id=SITE).as_langchain_tools())
        self.assertEqual(len(tools), 7)
        tool = tools[0]
        self.assertEqual(tool.args_schema["required"], ["amount"])
        self.assertNotIn("workspace", tool.args_schema["properties"])
        self.assertEqual(run(tool.coroutine(amount=3))["status"], "proposed")
        self.assertEqual(session.calls[1][1]["args"]["arguments"], {"amount": 3})

    def test_missing_langchain_core_is_clear(self):
        sys.modules["langchain_core.tools"] = None
        session = FakeSession([text_result(catalog())])
        with self.assertRaises(ImportError):
            run(MusterFlowClient(session, "ws").as_langchain_tools())


if __name__ == "__main__":
    unittest.main()

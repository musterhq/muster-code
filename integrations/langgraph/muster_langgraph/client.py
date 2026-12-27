from __future__ import annotations

import copy
import json
import re
import uuid
from dataclasses import dataclass, field
from typing import Any

CATALOG_METHOD = "muster_enterprise.api.flow_catalog"
INVOKE_METHOD = "muster_enterprise.api.flow_invoke"
RESULT_STATUSES = frozenset({"proposed", "success"})
SLUG_PATTERN = re.compile(r"^[a-z0-9][a-z0-9_-]{0,63}$")
ERROR_KEYS = ("error", "exc_type", "exc", "_server_messages")


class MusterFlowError(RuntimeError):
    """Raised whenever a Flow call cannot be trusted; callers must not retry blindly."""


@dataclass(frozen=True)
class FlowTool:
    name: str
    description: str
    input_schema: dict[str, Any] = field(repr=False)
    requires_confirmation: bool


def _unwrap(result: Any) -> dict[str, Any]:
    if getattr(result, "isError", False):
        raise MusterFlowError(f"Flow server reported an error: {_text(result)[:200]}")
    payload = getattr(result, "structuredContent", None)
    if payload is None:
        text = _text(result)
        try:
            payload = json.loads(text)
        except (TypeError, ValueError) as exc:
            raise MusterFlowError("Flow server returned non-JSON content") from exc
    for _ in range(4):
        if not isinstance(payload, dict):
            raise MusterFlowError("Flow server returned a non-object payload")
        if any(payload.get(key) for key in ERROR_KEYS):
            raise MusterFlowError("Flow server returned an error payload")
        inner = next((payload[key] for key in ("result", "message") if key in payload), None)
        if inner is None or "site_id" in payload:
            return payload
        payload = inner
    raise MusterFlowError("Flow response envelope is nested too deeply")


def _text(result: Any) -> str:
    parts = [getattr(item, "text", None) for item in getattr(result, "content", None) or []]
    return "".join(part for part in parts if isinstance(part, str))


class MusterFlowClient:
    """Lists and invokes Muster Flows for one employee's MCP session and one workspace.

    The session must already be authenticated with that employee's OAuth token; this
    client never sees credentials and never confirms or executes pending writes.
    """

    def __init__(self, session: Any, workspace: str, expected_site_id: str | None = None):
        if session is None or not callable(getattr(session, "call_tool", None)):
            raise MusterFlowError("An authenticated mcp.ClientSession is required")
        if not isinstance(workspace, str) or not workspace:
            raise MusterFlowError("workspace must be a non-empty string")
        self._session = session
        self._workspace = workspace
        self._site_id = expected_site_id
        self._tools: dict[str, FlowTool] | None = None

    async def _call(self, method: str, args: dict[str, Any]) -> dict[str, Any]:
        try:
            result = await self._session.call_tool("call_method", {"method": method, "args": args})
        except MusterFlowError:
            raise
        except Exception as exc:
            raise MusterFlowError(f"MCP session is unavailable: {type(exc).__name__}") from exc
        payload = _unwrap(result)
        site_id = payload.get("site_id")
        if not isinstance(site_id, str) or not site_id:
            raise MusterFlowError("Flow response is missing site_id")
        if self._site_id is None:
            self._site_id = site_id
        elif site_id != self._site_id:
            raise MusterFlowError("Flow response came from an unexpected site")
        return payload

    async def list_flows(self, refresh: bool = False) -> list[FlowTool]:
        if self._tools is None or refresh:
            payload = await self._call(CATALOG_METHOD, {"workspace": self._workspace})
            entries = payload.get("tools")
            if not isinstance(entries, list):
                raise MusterFlowError("Flow catalog is missing tools")
            tools: dict[str, FlowTool] = {}
            for entry in entries:
                tool = self._parse_tool(entry)
                if tool.name in tools:
                    raise MusterFlowError(f"Duplicate Flow slug {tool.name!r}")
                tools[tool.name] = tool
            self._tools = tools
        return list(self._tools.values())

    @staticmethod
    def _parse_tool(entry: Any) -> FlowTool:
        if not isinstance(entry, dict):
            raise MusterFlowError("Flow catalog entry must be an object")
        name, schema = entry.get("name"), entry.get("inputSchema")
        if not isinstance(name, str) or not SLUG_PATTERN.match(name):
            raise MusterFlowError("Flow catalog entry has an invalid slug")
        if not isinstance(schema, dict) or schema.get("type") != "object":
            raise MusterFlowError(f"Flow {name!r} has an invalid inputSchema")
        description = entry.get("description")
        return FlowTool(
            name=name,
            description=description if isinstance(description, str) else "",
            input_schema=copy.deepcopy(schema),
            requires_confirmation=entry.get("requires_confirmation") is not False,
        )

    @staticmethod
    def _request_id(value: str) -> str:
        try:
            checked = uuid.UUID(value)
        except (TypeError, ValueError, AttributeError):
            raise MusterFlowError("Expected a request UUID") from None
        if str(checked) != value or checked.version != 4:
            raise MusterFlowError("Expected a request UUID")
        return value

    async def receipt(self, request_id: str) -> dict[str, Any]:
        """Read the outcome after an interrupt. Never sends a decision."""
        key = self._request_id(request_id)
        payload = await self._call("muster_enterprise.api.flow_receipt", {
            "workspace": self._workspace, "request_id": key,
        })
        if payload.get("request_id") != key or payload.get("status") not in ("pending", "applied", "denied", "expired"):
            raise MusterFlowError("Unrecognized decision receipt")
        return payload

    async def invoke(self, tool: str, arguments: dict[str, Any], *, request_id: str | None = None) -> dict[str, Any]:
        await self.list_flows()
        flow = self._tools.get(tool) if isinstance(tool, str) else None
        if flow is None:
            raise MusterFlowError(f"Unknown Flow {tool!r} for this user and workspace")
        if not isinstance(arguments, dict):
            raise MusterFlowError("Flow arguments must be an object")
        payload = await self._call(INVOKE_METHOD, {
            "workspace": self._workspace,
            "tool": flow.name,
            "arguments": copy.deepcopy(arguments),
            "request_id": self._request_id(request_id) if request_id is not None else str(uuid.uuid4()),
        })
        status = payload.get("status")
        if status not in RESULT_STATUSES:
            raise MusterFlowError(f"Unexpected Flow status {status!r}")
        if flow.requires_confirmation and status != "proposed":
            raise MusterFlowError("Confirmation-required Flow did not return a proposal")
        return payload

    async def as_langchain_tools(self) -> list[Any]:
        try:
            from langchain_core.tools import StructuredTool
        except ImportError as exc:
            raise ImportError("Install langchain-core to build LangGraph tool bindings") from exc
        return [self._bind(StructuredTool, flow) for flow in await self.list_flows(refresh=True)]

    def _bind(self, structured_tool: Any, flow: FlowTool) -> Any:
        async def run_flow(**arguments: Any) -> dict[str, Any]:
            return await self.invoke(flow.name, arguments)

        description = flow.description or f"Run the {flow.name} Flow."
        if flow.requires_confirmation:
            description += " Returns a proposal; a person must confirm it in Muster."
        return structured_tool(
            name=flow.name,
            description=description,
            args_schema=copy.deepcopy(flow.input_schema),
            coroutine=run_flow,
        )

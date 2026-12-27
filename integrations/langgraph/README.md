# Connect a Frappe Flow tool to Muster and LangGraph

A developer publishes a typed Python function in an installed Frappe app. The Flow administrator assigns it to an agent. A Muster workspace that follows that agent picks up its eligible tools on the next request. The developer does not have to add a connector for each function.

## 1. Publish a tool in your Frappe app

For example, put this function in `dispatch/tools.py` in an app named `dispatch`.

```python
from frappe.flow.lib.tool import ToolContext, tool

@tool
def open_item_count(total: int, resolved: int, *, ctx: ToolContext) -> int:
    """Count outstanding items after resolved items have been removed."""
    if not 0 <= resolved <= total:
        raise ValueError("Resolved items must be between zero and the total.")
    return total - resolved
```

Add the dotted path to your app's existing `flow_tools` hook in `hooks.py`.

```python
flow_tools = ["dispatch.tools.open_item_count"]
```

Deploy the app normally and run the site's migration. Frappe's synchronization creates the imported Flow Tool. In **Flow Agent → Tools**, enable `dispatch/open_item_count` on the intended agent. A developer can also include the decorated function in a code-defined Flow Agent.

Use type annotations, an accurate docstring and keyword-only `ctx`. Return JSON-compatible data. For operations that change data, use `@tool(requires_confirmation=True, needs_user=True)`. Validate every record against the current user's rights, including project boundaries, inside the tool. Use normal Frappe document APIs and validations. A database read-only transaction cannot prevent arbitrary Python from sending an external request. Review installed apps before granting their tools.

## 2. Configure the site once

Install or update the Muster Enterprise app with its Python dependencies. Migrate the site. This path was tested on Frappe 16.68.0. In **Muster Workspace**, select the employee group and enable records and agent access. Set the model and budget. In **Frappe Flow**, turn on the integration and choose the Flow Agent.

- **Follow tools enabled on the Flow agent** includes eligible Python tools as the agent changes. Existing workspaces retain explicit selection until an administrator opts in.
- For a fixed list, turn off Follow and enter allowed Flow Tool IDs, one per line. An empty list in this mode grants nothing.
- Enable Inbox and change review for write proposals. Restrict write access in both the workspace and Frappe. A read-only chat cannot propose changes.
- Set the implementation project for implementation tools. A parameter named `project` is bound on the server. Tools that require it are unavailable without a configured project. Do not expose identity or approval parameters to the model.

## 3. Use the MCP connection

Use one authenticated session per employee, site and workspace. Supply the user's approved OAuth token through transport headers only. Pin the expected site ID from discovery. Use a separate client for automated agents and reserve interactive approval for the desktop employee. The server runs the same checks on discovery, invocation and approval.

Frappe 16.68's native `tools/list` does not enumerate individual Flow Tools. The Muster client uses Frappe's MCP `call_method` at `/api/v2/mcp` to call `muster_enterprise.api.flow_catalog`, `flow_invoke` and `flow_receipt`. It exposes the resulting schemas to LangGraph as typed tools. Frappe names `dispatch/open_item_count` as `dispatch__open_item_count` for the model.

Install the local package with `python -m pip install '.[langgraph]'`. With an initialized MCP ClientSession, bind the tools at the start of a run.

```python
from langgraph.prebuilt import ToolNode
from muster_langgraph import MusterFlowClient

async def bind(session, workspace, site_id):
    client = MusterFlowClient(session, workspace, expected_site_id=site_id)
    tools = await client.as_langchain_tools()
    node = ToolNode(tools)
    return client, node, tools
```

Bind the same tool list to the model. Rebuild the node on a new run to pick up additions. For a long-lived client use `await client.list_flows(refresh=True)`. Removing an existing tool prevents execution even if another client still has its old schema.

For a direct check, call `await client.invoke("dispatch__open_item_count", {"total": 12, "resolved": 8})`. The result should be 4. For a change, save a separate UUID4 per intended operation and supply it via `request_id=` when invoking. A proposed result means **waiting for the person**, never saved. Pause the graph and check `await client.receipt(request_id)` after review. Handle pending, applied, denied and expired separately. Only an applied receipt confirms a write. Never submit a second operation to poll.

## Boundaries

The generic registry supports installed apps' enabled, system-generated Imported Python tools. Special handling remains for ERP record scope and private Flow attachments. Frappe's interactive screen and secret prompts, daemon-only extensions, arbitrary execution, and script tools do not automatically become standalone Python tools. They require their native execution environment or a separately reviewed adapter. Tool names are never used as arbitrary import paths. A model provider must support function calling for automatic tool selection in chat.

Run the client tests with `python -m unittest discover -s tests`. The registry and authorization tests are in `../frappe/muster_enterprise/tests`.

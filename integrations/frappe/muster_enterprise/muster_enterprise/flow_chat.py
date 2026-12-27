"""Use the same live Flow catalog for authenticated foreground chat and the MCP client.

The model chooses one function, never a site, identity or approval. Validation and invocation
happen after api.post discards the model's database snapshot and checks the live grant again.
"""
import json
import re
import uuid

import frappe

from muster_enterprise import api, flow_bridge

MARK = "Frappe Flow · "


def tools_for(row, mode, text):
    if not row.allow_agent or not row.allow_records or not mode:
        return []
    if not frappe.db.get_value("Muster Workspace", row.name, "flow_enabled"):
        return []
    try:
        catalog = flow_bridge.catalog(row.name)
    except frappe.PermissionError:
        frappe.clear_last_message()
        return []
    tools = []
    for entry in catalog["tools"]:
        gated = entry["requires_confirmation"]
        if gated and mode == "read-only":
            continue
        description = entry["description"][:500]
        if gated:
            description += " Propose only. The employee must review this in Inbox."
        tools.append(dict(type="function", function=dict(name=entry["name"], description=description,
                                                           parameters=entry["inputSchema"])))
    # Prefer explicitly named functions. This also keeps a one-tool request cheap on large sites.
    words = set(re.findall(r"[a-z0-9_]+", text.lower()))
    mentioned = [item for item in tools if item["function"]["name"] in words]
    if mentioned:
        return mentioned[:32]
    if len(tools) > 32:
        def relevance(item):
            name = item["function"]["name"].split("__")[-1]
            return len(words.intersection(name.split("_")))
        tools.sort(key=relevance, reverse=True)
    return tools[:32]


def parse(message, offered):
    calls = message.get("tool_calls")
    if not calls:
        return message["content"].strip()
    if not isinstance(calls, list) or len(calls) != 1 or calls[0].get("type") != "function":
        raise ValueError("Expected one Flow call")
    selected = calls[0]["function"]
    name = selected.get("name")
    if name not in {entry["function"]["name"] for entry in offered}:
        raise ValueError("The model selected an unavailable tool")
    raw = selected["arguments"]
    if not isinstance(raw, str) or len(raw) > 16384:
        raise ValueError("Invalid Flow input")
    args = json.loads(raw)
    if not isinstance(args, dict):
        raise ValueError("Invalid Flow input")
    return {"name": name, "args": args}


def finish(row, choice, mode, key):
    context = flow_bridge._scope(row.name)
    name, args = choice["name"], choice["args"]
    spec, _ = flow_bridge._checked(context, name, args)
    if mode == "read-only" and spec["requires_confirmation"]:
        api.deny()
    rid = str(uuid.UUID(key[:32], version=4)) if key else str(uuid.uuid4())
    response = flow_bridge._invoke(context, row.name, name, args, rid)
    label = name.split("__")[-1].replace("_", " ").capitalize()
    heading = MARK + label + "\n\n"
    if response["status"] == "proposed":
        return heading + "Review the proposed change in Inbox. No changes have been made in Frappe."
    result = response["result"]
    # Do not feed tool output into another model turn. In particular it cannot trigger follow-on work.
    if isinstance(result, str):
        text = result
    elif isinstance(result, dict) and all(isinstance(v, (str, bool, int, float)) for v in result.values()):
        text = "\n".join(k.replace("_", " ").capitalize() + ": " + str(v) for k, v in result.items())
    else:
        text = json.dumps(result, ensure_ascii=False, default=str, indent=2)
    if len(heading + text) > 3950:
        return heading + text[:3800] + "\n\nPartial result. Narrow the request to see more detail."
    return heading + text

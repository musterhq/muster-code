"""Private MCP bridge for scheduled Muster thread sessions, acting only as one bound employee.

Not whitelisted. A scheduled job (never a web request) running as the employee calls ``call`` to reach the
live Frappe MCP endpoint with that employee's own OAuth bearer token, so Frappe re-applies every permission.
The per-site ``muster_thread_tools`` config binds exactly one employee to one user-specific workspace. Only the
``record``, ``update_record`` and ``start_task`` API methods are reachable; writes are never retried and nothing is written to
the database here. Redirects, proxies and environment credentials are refused and no token reaches an error.
Spec: docs/spec/clauses/13-muster-server.md (scheduled runs act only as their owner, MUS-SPEC-13-1226C).
"""

import json
import secrets
from urllib.parse import urlsplit

import frappe
from muster_enterprise.config import get as setting
import requests

from muster_enterprise import api

CONFIG_KEY = "muster_thread_tools"
PILOT_KEY = "muster_mattermost_private_pilot"
LOOPBACK = "http://127.0.0.1:18278"
PROTOCOL = "2025-11-25"
FIELDS = {"record": ("doctype", "record"), "update_record": ("doctype", "record", "base", "edits"),
          "start_task": ("record", "base")}
BINDING = {"employee", "workspace", "access_token_encrypted", "computer"}
TIMEOUT = 30
LIMIT = 4 * 1024 * 1024


def _deny():
    raise frappe.PermissionError("This workspace is unavailable for your account.")


def _text(value):
    return isinstance(value, str) and bool(value) and value == value.strip()


def _site_origin():
    url = urlsplit(frappe.utils.get_url() or "")
    if url.scheme != "https" or not url.hostname or url.username or url.password:
        return None
    return "https://" + url.netloc


def _origin(data):
    origin = data.get("origin")
    if not isinstance(origin, str):
        return None
    if origin == LOOPBACK:
        return origin if setting(PILOT_KEY) is True else None
    url = urlsplit(origin)
    if (url.scheme != "https" or url.username or url.password or url.path or url.query or url.fragment
            or "@" in origin):
        return None
    return origin if origin == _site_origin() else None


def _binding(data, user, workspace):
    bindings = data.get("bindings")
    if not (isinstance(bindings, list) and all(isinstance(b, dict) and set(b) == BINDING for b in bindings)):
        return None
    mine = [b for b in bindings if b["employee"] == user and b["workspace"] == workspace]
    if len(mine) != 1 or mine[0]["computer"] is not True or not _text(mine[0]["access_token_encrypted"]):
        return None
    return mine[0]


def _workspace(user, workspace):
    row = next((r for r in api.workspaces(user) if r.name == workspace), None)
    if not (row and row.enabled and row.user_group):
        return None
    members = frappe.get_all("User Group Member", filters={
        "parent": row.user_group, "parenttype": "User Group", "parentfield": "user_group_members"}, pluck="user")
    return row if list(members) == [user] else None


def _token(binding, user, site):
    from frappe.utils.password import decrypt
    try:
        token = decrypt(binding["access_token_encrypted"])
    except Exception:
        return None
    if not _text(token):
        return None
    grant = frappe.db.get_value("OAuth Bearer Token", token, ["name", "user", "status", "expiration_time", "client"],
                                as_dict=True)
    if (not grant or grant.name != token or grant.user != user or grant.status != "Active"
            or not grant.expiration_time or grant.expiration_time <= frappe.utils.now_datetime()):
        return None
    allowed = {c for c in (site.oauth_client, site.mobile_client, site.cli_client) if c}
    if not grant.client or grant.client not in allowed:
        return None
    client = frappe.get_doc("OAuth Client", grant.client)
    if not client.is_public_client() or client.skip_authorization or not client.user_has_allowed_role():
        return None
    return token


def _messages(response):
    kind = (response.headers.get("Content-Type") or "").split(";")[0].strip().lower()
    body = response.content
    if not isinstance(body, bytes) or len(body) > LIMIT:
        return []
    text = body.decode("utf-8")
    if kind == "application/json":
        return [json.loads(text)]
    if kind == "text/event-stream":
        out = []
        for event in text.replace("\r\n", "\n").split("\n\n"):
            data = "\n".join(line[5:].lstrip() for line in event.split("\n") if line.startswith("data:"))
            if data:
                out.append(json.loads(data))
        return out
    return []


def _result(response, request_id, site_id):
    if response.status_code != 200:
        return None
    try:
        messages = _messages(response)
    except Exception:
        return None
    mine = [m for m in messages if isinstance(m, dict) and m.get("id") == request_id]
    if len(mine) != 1:
        return None
    message = mine[0]
    result = message.get("result")
    if message.get("jsonrpc") != "2.0" or "error" in message or not isinstance(result, dict) or result.get("isError"):
        return None
    content = result.get("structuredContent")
    data = content.get("result") if isinstance(content, dict) else None
    if not (isinstance(data, dict) and data.get("site_id") == site_id and isinstance(data.get("rows"), list)):
        return None
    return data


def call(user, workspace, method, fields):
    """Call ``muster_enterprise.api.<method>`` over live Frappe MCP as ``user`` and return its result dict."""
    if getattr(frappe.local, "request", None) is not None:
        _deny()
    if not (_text(user) and _text(workspace)) or user in ("Guest", "Administrator") or frappe.session.user != user:
        _deny()
    if method not in FIELDS or not isinstance(fields, dict) or set(fields) != set(FIELDS[method]):
        _deny()
    if not all(_text(fields[key]) for key in FIELDS[method]):
        _deny()
    if not frappe.db.get_value("User", user, "enabled"):
        _deny()
    data = setting(CONFIG_KEY)
    if not (isinstance(data, dict) and data.get("enabled") is True):
        _deny()
    origin, binding = _origin(data), _binding(data, user, workspace)
    if not (origin and binding):
        _deny()
    site = frappe.get_single("Muster Settings")
    if not (site and site.enabled and site.site_id and site.oauth_client):
        _deny()
    if not _workspace(user, workspace):
        _deny()
    token = _token(binding, user, site)
    if not token:
        _deny()
    request_id = secrets.token_hex(16)
    payload = {"jsonrpc": "2.0", "id": request_id, "method": "tools/call", "params": {
        "name": "call_method", "arguments": {
            "method": "muster_enterprise.api." + method,
            "args": dict({key: fields[key] for key in FIELDS[method]}, workspace=workspace)}}}
    headers = {"Authorization": "Bearer " + token, "Content-Type": "application/json",
               "Accept": "application/json, text/event-stream", "MCP-Protocol-Version": PROTOCOL}
    session = requests.Session()
    try:
        session.trust_env = False
        session.proxies = {}
        response = session.post(origin + "/api/v2/mcp", json=payload, headers=headers, timeout=TIMEOUT,
                                allow_redirects=False)
        result = _result(response, request_id, site.site_id)
    except Exception:
        result = None
    finally:
        session.close()
    if result is None:
        _deny()
    return result

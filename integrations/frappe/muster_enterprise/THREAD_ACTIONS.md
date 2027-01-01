# Thread record actions

`muster_enterprise/thread_actions.py` exposes `execute(user, workspace, text, guard)` for enterprise Mattermost thread workers. It returns a plain string, or `None` when the text is not a tool command so the worker carries on as usual.

Related spec: [13 Muster server](https://github.com/musterhq/muster-code/blob/agent-v0.3.22/docs/spec/clauses/13-muster-server.md) (scheduled runs act only as their owner, MUS-SPEC-13-1226C). Tests: [`tests/thread_actions.py`](tests/thread_actions.py).

## Commands

The whole message must be exactly one command on one line. Matching ignores case.

| Command | Effect |
| --- | --- |
| `@muster set Task TASK-2026-00001 priority to High` | Edits one native editor field |
| `@muster show Task TASK-2026-00001` | Replies with status and priority only |
| `@muster verify Task TASK-2026-00001 on screen` (or `using computer use`) | Reads the record, then calls `thread_computer.verify` |

These all return `None` and make no tool calls: text that doesn't start with `@muster`, quoted text, negations (`not`, `don't`, `ignore`, …), more than one `@muster`, more than one line, values with quotes, brackets, `@` or URLs, and any other verb.

## Opt-in gate (checked before any call)

- `frappe.session.user == user`, and there is no web request (`frappe.local.request` is not set).
- `frappe.conf.muster_thread_tools = {"enabled": True, "bindings": [{"employee": user, "workspace": workspace, "computer": True}]}`. The user must have exactly one binding, and it must be for this workspace. `verify` also needs `"computer": True`.
- The current `api.workspaces(user)` row has `allow_records`, `allow_agent` and `allow_inbox` turned on, and `records.allowed(row)` includes the DocType. Any record ID that DocType allows is accepted.
- `guard()` must return `True` right before every MCP call and right before computer use. If it doesn't, the reply is "Stopped: …".

## Edits

1. Run `thread_mcp.call(user, workspace, "record", {doctype, record})` and parse `rows[0]` in the records API shape (`title`, `editor`, `updated`, …).
2. Match the field by key or label, ignoring case. The field must be in the native editor, must not be `read_only`, must not be protected (`status`, `owner`, `name`, …), and must be a Select, Data, Small Text or Date field. Select values are matched case-insensitively against the field's `options`. Anything that mentions Highrise is refused.
3. Run `call(..., "update_record", {doctype, record, base: <live updated>, edits: JSON})`.
4. Read the record again. The reply says "Updated" only if the new value is confirmed. It reports the old value, the new value and the ID. If the result is stale, needs review or is unconfirmed, the reply says so truthfully. Errors give fixed messages and never include internal text or a model-written reply.

## Evidence

- Red: `python3 tests/thread_actions.py` → `ImportError: cannot import name 'thread_actions'` (before the module existed).
- Green: `python3 tests/thread_actions.py` → `Ran 16 tests … OK` (offline fakes for Frappe, MCP and computer use).

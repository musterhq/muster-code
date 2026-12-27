# Thread computer verification

`thread_computer.verify(user, workspace, kind, name, guard)` lets a scheduled `thread_actions` run confirm what
the site's visual worker sees for one record. It is read-only, launches no browser, shell or external command,
and is never callable from a web request.

## Checks (all fail closed with a friendly message)
- Runs only as the current, enabled, non-admin session user (not Guest, Administrator or System Manager).
- `frappe.conf.muster_thread_tools` must be a dict with `enabled: true` and exactly one binding for the
  employee and workspace with `computer: true`.
- The employee's workspace must be enabled with both `allow_records` and `allow_browser`.
- Only `Task` is supported. `records.load(row, kind, name)` re-checks scope and read permission before the
  request and again after the reply; field-level read permissions apply.
- `guard()` must return `True` before the request and after the reply.

## Queue
The worker opts in per site by creating `sites/<site>/private/muster-computer/` (owned by the bench user,
mode `0700`). A request is written atomically as `<uuidhex>.request.json` with mode `0600`:
`{id, employee, workspace, kind, name, created_ms}`. The worker answers with `<uuidhex>.response.json`
containing exactly `{id, employee, workspace, kind, name, ok: true, priority, status}`. Muster polls at 4 Hz
for at most 55 seconds and deletes both files afterwards.

## Result
The reply must match the request exactly and its `priority` and `status` must equal the fresh live Task
fields. Only then is `Verified on screen: Task <ID> is <status> with <priority> priority.` returned; worker
output is never echoed.

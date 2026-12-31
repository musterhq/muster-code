# Clause 13-1207 — Independent project discussion (Frappe backend)

Messages for a native Muster project live in their own `Muster Project Message` DocType, keyed by workspace and project. They are never written to `Muster Message`, so the generic Team channel, general history, agent prompts for other rooms, workspace feeds, inbox wake, device sync and search never see them. Direct Desk access is refused through the same private-DocType hooks as other Muster records. The migration is additive: one new DocType, no changes to existing rows.

API: `POST api.project_messages(workspace, project, receipt="")` and `POST api.project_message(workspace, project, body, request_id)`. Both return `{site_id, rows:[{id, owner, body, creation, author, delivery?}]}`, oldest first, up to the latest 50.

### MUS-SPEC-13-1207A — Each project has its own chronological room
Rows for one project are returned oldest first. Messages from another project, or from the Team channel, never appear. `author` is empty for people and holds the agent's display name for agent replies.
Tests in tests/project_messages.py (test_messages_are_separate_per_project_and_chronological).

### MUS-SPEC-13-1207B — Same project scope and grants as the catalog
Reading and posting require the workspace's projects grant, `allow_project_discussion`, and a project in the caller's `project_catalog` (a workspace-audience project, the caller's own private project or the linked project). Employees and Administrators are treated the same. The body must be 1–4000 characters after trimming, and `request_id` must be 1–140 characters.
Tests in tests/project_messages.py (test_requires_catalog_project_grant_and_discussion).

### MUS-SPEC-13-1207C — Retry safety and delivery receipts
Repeating a `request_id` with the same body and project never posts again. Reusing it with a different body or project is refused. `delivery` appears only on the caller's own user message that matches `receipt`. It is `waiting` while a directed agent reply is still missing, otherwise `sent`. Request keys are never returned.
Tests in tests/project_messages.py (test_retry_is_idempotent_and_receipt_only_marks_own_message, test_waiting_until_agent_replies_and_plain_never_calls_model).

### MUS-SPEC-13-1207D — An explicit @agent question is answered in the project only
A message that mentions the workspace agent, or an enabled team agent, with `@` is committed first. The agent then answers once in the same project room. Its prompt holds only the last eight messages from that project. The agent has no tools, cannot delegate, and cannot create or change tasks. Plain text, email addresses and partial names never call the model.
Tests in tests/project_messages.py (test_directed_agent_answers_in_project_only, test_waiting_until_agent_replies_and_plain_never_calls_model).

### MUS-SPEC-13-1207E — Grants are checked again before the model call and before posting
The scope, agent availability, assigned model and mention target are checked again under the budget lock before the model call. They are checked a final time before the reply is stored. If anything is revoked, no reply is posted. If the agent is disabled, the message is posted as plain discussion.
Tests in tests/project_messages.py (test_grants_rechecked_before_model_and_before_posting).

### MUS-SPEC-13-1207F — Existing model and daily budget
Replies use the workspace's assigned model profile and the employee's shared daily budget (at most 512 output units). Units are charged to the reply row, and `agent.consumed_units` includes `Muster Project Message`. If the budget is exhausted, the call is refused before the model runs.
Tests in tests/project_messages.py (test_grants_rechecked_before_model_and_before_posting, test_budget_ledger_counts_project_replies_and_no_tools_or_tasks).

Evidence: red run before implementation (/tmp/red-1207.txt: 7 tests, failures=1, errors=6). Green run after (/tmp/green-1207.txt: 7 OK). The neighbouring suites discussion, project_catalog, project_runs and project_room still pass.

### MUS-SPEC-13-1211A — Disconnect an implementation board
Clearing the implementation project in a Flow workspace hides the connected board on the next home refresh. The native catalog and discussion remain available. Restoring the link makes the board available again. No external records are modified.
Test in tests/branding.py (test_disconnect_implementation_board).

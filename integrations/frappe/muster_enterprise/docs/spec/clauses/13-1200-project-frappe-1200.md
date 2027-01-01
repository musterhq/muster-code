### MUS-SPEC-13-1200A — List only accessible projects in a workspace
`project_catalog(workspace)` returns the employee's existing linked project, plus enabled Muster Projects in the same workspace that have the `workspace` audience or are `private` and owned by the caller. The list is limited to 200 entries. A project from another workspace is never listed. The workspace's projects grant is required.
Tests in tests/project_catalog.py (test_catalog_lists_only_accessible_projects_in_this_workspace, test_catalog_needs_projects_grant).

### MUS-SPEC-13-1200B — Creation is opt-in and requires an explicit audience
`allow_project_creation` defaults to off. `project_create` is rejected unless the workspace sets it and also grants projects. The audience must be stated explicitly as `workspace` or `private`. Title and initial tasks are validated as a JSON list with at most 100 distinct tasks, each up to 140 characters.
Tests in tests/project_catalog.py (test_create_is_off_unless_workspace_opts_in, test_create_requires_explicit_audience_and_valid_tasks).

### MUS-SPEC-13-1200C — Create a project with initial tasks idempotently
A valid request creates one Muster Project linked to the workspace, and its initial tasks are created through the existing Muster Task flow. Repeating the same `request_id` returns the same project without making duplicates. No external HI or ERP data is read or written.
Tests in tests/project_catalog.py (test_create_project_with_initial_tasks_is_idempotent).

### MUS-SPEC-13-1200D — Explicit per-request selection, never stored
`project(workspace, project=...)` and the board read the selected project only if it is in the caller's catalog for that workspace. The selection applies to that request only. The stored member row and the agents are never changed, so a later request or an agent cannot be pointed at the wrong records.
Tests in tests/project_catalog.py (test_explicit_selection_reads_selected_project_only).

### MUS-SPEC-13-1200E — Per-workspace flags on home, enforced on the server
Each workspace in `api.home` exposes `allow_project_creation` (default off), `allow_project_discussion`, `allow_project_orchestration` and `allow_document_assistance` (default on, so existing grants keep working). Project run/room/direct routes require orchestration. Document preparation and the documents view require document assistance. Project-team discussion requires discussion.
Tests in tests/project_catalog.py (test_home_flags_and_server_limits) and tests/project_runs.py.

Evidence: red run before implementation (7 errors, /tmp/red-1200.txt); green run after (7 OK). The full suite showed no regressions against a clean HEAD copy.

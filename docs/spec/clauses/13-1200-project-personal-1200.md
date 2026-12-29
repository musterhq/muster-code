# 13-1200 Individual projects UI (personal, native)

<a id="mus-spec-13-1200a"></a>
#### MUS-SPEC-13-1200A: Orchestrator tab shows the real team, assignments, activity and run state controls
- Precondition: A personal (Muster) project with agent members and tasks from `project.members.list` and `project.work`.
- Action: Open the project and choose the Orchestrator tab. Use Pause runs, the Auto-dispatch checkbox and Pause {worker}.
- Expected result: Each non-revoked agent is listed as `Worker {name}` with its open assigned tasks, or "No assignments". Unassigned open tasks and recent activity are listed. A status chip shows Runs paused, Auto-dispatch on or Manual dispatch. The controls call `project.scheduler.set` and `project.members.pause`, then reload. Failures show as an alert. Archived projects hide the controls.
- Test: `packages/agent-app/src/renderer/components/ProjectOrchestrator.test.tsx::MUS-SPEC-13-1200A orchestrator shows the real team, open assignments, activity and run state`; `packages/agent-app/src/renderer/components/ProjectOrchestrator.test.tsx::MUS-SPEC-13-1200A state controls call project.scheduler.set and project.members.pause`
- Environment: linkedom + React test renderer, mocked `window.muster.invoke` (bundled with esbuild, run with `node --test`).
- Known gaps: Reassigning tasks stays in Tasks. Not checked against a live account or real runs.
- Evidence: Red: `Could not resolve "./ProjectOrchestratorMissing"` (no component). Green: `✔ … ℹ pass 3 ℹ fail 0`.

<a id="mus-spec-13-1200b"></a>
#### MUS-SPEC-13-1200B: Discussion alongside is optional (default off) and standalone Discussions stay reachable
- Precondition: The project has chats, some archived.
- Action: Open Orchestrator, then press "Discussion alongside". In the project header, press "Discussions".
- Expected result: The toggle starts with `aria-pressed=false` and no Discussion column. When on, `aside[aria-label=Discussion]` appears as a separate grid column next to the Orchestrator, not overlaid; it stacks under 760px. It lists non-archived chats, which open on click, plus New discussion. The header "Discussions" button opens Settings → Chats, the standalone list. File work stays in the existing Workspace side pane.
- Test: `packages/agent-app/src/renderer/components/ProjectOrchestrator.test.tsx::MUS-SPEC-13-1200B discussion alongside is off by default and toggles a separate column`
- Environment: as in 13-1200A.
- Known gaps: Header "Discussions" button and Workspace pane layout are only checked by typecheck/manual review, not by a DOM test.
- Evidence: Green in the same run (3/3 pass).

<a id="mus-spec-13-1200c"></a>
#### MUS-SPEC-13-1200C: Projects home has a compact Create menu, search and status filters
- Precondition: Projects home with several projects.
- Action: Type in "Search projects", choose a status filter chip, open the plus "Create" menu.
- Expected result: Rows filter by name or goal and by status. A no-match empty state says "No matching projects". The Create menu offers New project, which respects the create-project gate. Sort, Archived, Hidden, star and hide controls are unchanged.
- Test: Manual review only; no automated test yet.
- Environment: Desktop renderer.
- Known gaps: No DOM test, because ProjectsScreen pulls in ProjectPage, which needs the coordinator-provided `ProjectFileButton` before it can be bundled.
- Evidence: `tsc --noEmit` shows no errors in ProjectsScreen.tsx.

<a id="mus-spec-13-1200d"></a>
#### MUS-SPEC-13-1200D: New file button in the native project header
- Precondition: A non-archived personal project.
- Action: Open the project.
- Expected result: The header renders `<ProjectFileButton projectId={project.id}/>` from `src/renderer/project-studio/ProjectFileButton`. It is hidden when the project is archived.
- Test: Pending; the coordinator provides the component.
- Environment: Desktop renderer.
- Known gaps: `project-studio/ProjectFileButton` is not in this worktree yet, so typecheck reports TS2307 until it lands.
- Evidence: `tsc`: only `ProjectPage.tsx(17,35): error TS2307: Cannot find module '../../project-studio/ProjectFileButton'`.

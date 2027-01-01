# MUS-SPEC-12: Projects, orgs, tasks and check-out

A Project groups chats, tasks and agents around shared goals. An org is the team of agents and people that works on them. This is the Paperclip-style workspace.

What the user can do:
- create Projects and orgs, hire agents into an org chart, and set their roles and budgets;
- create tasks as threads with properties (status, owner, priority, labels, sub-tasks), and see them in the Inbox, My work, All tasks, the Dashboard and the Roster;
- let an agent check out a task, work on it, and hand it back; see runs and activity.

Boundaries:
- A task is checked out by at most one agent at a time.
- Agent wakes that were waiting are not lost when Muster quits; they resume once when it opens.
- Opening an org's page switches to that org first.

## Acceptance cases

| Case | What the assertions check | Test |
|---|---|---|
| [MUS-SPEC-12-1275A](12-projects-orgs-and-tasks.md#mus-spec-12-1275a) | The task ends blocked with a reason that says every file change was refused and quotes the refusal; nothing is saved. A run with one saved write still ends implemented. | [`a task run whose every write was refused is blocked, not implemented, even when the agent says it saved the file`](../../../packages/agent-app/tests/live-benchmark-1275.test.ts) |
| [MUS-SPEC-12-1241C](12-projects-orgs-and-tasks.md#mus-spec-12-1241c) | Two of three racing draws start, the third waits while others run and is out of budget once none runs; held money shrinks with spend and is released when the request ends. | [`parallel draws on a reservation for two: two start, the third waits, and money held is not free for other starts`](../../../packages/agent-app/tests/budget-reservation.test.ts) |
| [MUS-SPEC-12-1241B](12-projects-orgs-and-tasks.md#mus-spec-12-1241b) | All agents run when the person chooses to run anyway, and the reservation is recorded. | [`run anyway reserves for every agent, all of them run, and the choice is recorded`](../../../packages/agent-app/tests/budget-reservation.test.ts) |
| [MUS-SPEC-12-1241A](12-projects-orgs-and-tasks.md#mus-spec-12-1241a) | Without a choice the request is refused with the estimate and nothing starts; within budget only two of three run, the third is blocked with the reason, and spend stays inside the budget. | [`three parallel agents with a budget for two: the request asks first, and within budget the third waits and never overspends`](../../../packages/agent-app/tests/budget-reservation.test.ts) |
| [MUS-SPEC-12-1156E](12-projects-orgs-and-tasks.md#mus-spec-12-1156e) | Controls stay usable without a local ticket, text results stay separate from delivery, and a missing grant exposes no action. | [`edit text checks and inspect a hosted request before the first reply`](../../../packages/agent-app/tests/question-answer.browser.tsx) |
| [MUS-SPEC-12-1156D](12-projects-orgs-and-tasks.md#mus-spec-12-1156d) | Only the final revised output goes to the room. Both phases remain separate in worker history. | [`a late pre-change stream stays separate from the current team result`](../../../packages/agent-app/tests/team-brief.test.ts) |
| [MUS-SPEC-12-1156C](12-projects-orgs-and-tasks.md#mus-spec-12-1156c) | A changed payload cannot reuse an operation id and contradictory checks do not start work. | [`revised requirements retain checks across edits and reject replay drift`](../../../packages/agent-app/tests/team-brief.test.ts) |
| [MUS-SPEC-12-1156B](12-projects-orgs-and-tasks.md#mus-spec-12-1156b) | The latest reply passes the deterministic checks without automatically verifying its ticket. | [`check actual worker output without promoting text checks to ticket verification`](../../../packages/agent-app/tests/team-brief.test.ts) |
| [MUS-SPEC-12-1156A](12-projects-orgs-and-tasks.md#mus-spec-12-1156a) | Record the discrepancy for this version, withhold delegation and prevent verification of that result. | [`a positive status cannot waive an unmet result check`](../../../packages/agent-app/tests/team-brief.test.ts) |
| [MUS-SPEC-12-1154H](12-projects-orgs-and-tasks.md#mus-spec-12-1154h) | Only the matching task and brief may be reviewed. Review does not by itself verify a ticket. | [`an earlier result needs a version-specific review before verification`](../../../packages/agent-app/tests/team-brief.test.ts) |
| [MUS-SPEC-12-1154G](12-projects-orgs-and-tasks.md#mus-spec-12-1154g) | The worker stops before contacting a model and the request shows a blocker. | [`a superseded handoff cannot reach the model`](../../../packages/agent-app/tests/team-brief.test.ts) |
| [MUS-SPEC-12-1154F](12-projects-orgs-and-tasks.md#mus-spec-12-1154f) | Only the explicit refusal receives a second attempt. No duplicate delivery or queued message. | [`retry only a definite miss and keep uncertain writes out of the retry`](../../../packages/agent-app/tests/team-brief.test.ts) |
| [MUS-SPEC-12-1154E](12-projects-orgs-and-tasks.md#mus-spec-12-1154e) | The very first model input includes the latest revision exactly once. | [`a change during provider setup reaches the first model call`](../../../packages/agent-app/tests/team-brief.test.ts) |
| [MUS-SPEC-12-1154D](12-projects-orgs-and-tasks.md#mus-spec-12-1154d) | Keep edits on failure, show per-assignment delivery and leave the other request alone. | [`edit the current brief from the work map without losing a rejected change`](../../../packages/agent-app/tests/question-answer.browser.tsx) |
| [MUS-SPEC-12-1154C](12-projects-orgs-and-tasks.md#mus-spec-12-1154c) | The old instructions cannot spawn another worker, enter the queue or appear as confirmed. | [`refused steering cannot produce a successful automatic handoff`](../../../packages/agent-app/tests/team-brief.test.ts) |
| [MUS-SPEC-12-1154B](12-projects-orgs-and-tasks.md#mus-spec-12-1154b) | The lead, child and final report each get the latest revision. No extra model turn is created. | [`later specialists and their lead inherit the revised instructions`](../../../packages/agent-app/tests/team-brief.test.ts) |
| [MUS-SPEC-12-1154A](12-projects-orgs-and-tasks.md#mus-spec-12-1154a) | Send one live steer to that request only. Reject stale editors and unrelated rooms. | [`change a running brief once without touching a sibling request`](../../../packages/agent-app/tests/team-brief.test.ts) |
| [MUS-SPEC-12-1148D](12-projects-orgs-and-tasks.md#mus-spec-12-1148d) | Load scoped receipts and reject a mismatched response. | [`open evidence inside a team request and reject mismatched receipts`](../../../packages/agent-app/tests/question-answer.browser.tsx) |
| [MUS-SPEC-12-1148C](12-projects-orgs-and-tasks.md#mus-spec-12-1148c) | The owner and queued state appear without an invented reply, completed result or model call. | [`show a newly queued request before the first agent reply`](../../../packages/agent-app/tests/question-answer.browser.tsx) |
| [MUS-SPEC-12-1148B](12-projects-orgs-and-tasks.md#mus-spec-12-1148b) | Display only this request and keep unresolved work visible when a lead posts a summary. | [`review a request by owner and open only its linked blocker`](../../../packages/agent-app/tests/question-answer.browser.tsx) |
| [MUS-SPEC-12-1148A](12-projects-orgs-and-tasks.md#mus-spec-12-1148a) | The original blocker survives both summaries and the top lead receives the conflicting evidence. | [`a manager cannot erase an unresolved descendant in a polished summary`](../../../packages/agent-app/tests/group-delegation.test.ts) |
| [MUS-SPEC-12-1143A](12-projects-orgs-and-tasks.md#mus-spec-12-1143a) | Give eligible workers scoped access on a single turn and keep reviewers read-only. | [`workspace consent applies only to the intended team turn and eligible workers`](../../../packages/agent-app/tests/group-delegation.test.ts) |
| [MUS-SPEC-12-1143B](12-projects-orgs-and-tasks.md#mus-spec-12-1143b) | Return to discussion after one request. | [`the team edit choice clears after one send`](../../../packages/agent-app/tests/composer-s3a-components.tsx) |
| [MUS-SPEC-12-1141A](12-projects-orgs-and-tasks.md#mus-spec-12-1141a) | Find a specific role in a narrow window without clipping the action. | [`find a long agent name by role without overflowing the delegation sheet`](../../../packages/agent-app/tests/finishing-919.browser.tsx) |
| [MUS-SPEC-12-1140C](12-projects-orgs-and-tasks.md#mus-spec-12-1140c) | Two ready agent tasks get independent checkouts. No human ticket starts. | [`automatic project work uses a separate checkout for each agent ticket`](../../../packages/agent-app/tests/project-dispatch.test.ts) |
| [MUS-SPEC-12-1140A](12-projects-orgs-and-tasks.md#mus-spec-12-1140a) | Keep the full brief through automatic routing and replay. | [`a long project brief reaches the lead intact and delegates once`](../../../packages/agent-app/tests/group-delegation.test.ts) |
| [MUS-SPEC-12-1140B](12-projects-orgs-and-tasks.md#mus-spec-12-1140b) | Only a task’s prepared worktree inherits its live source access. | [`a source-scoped agent starts only its own delegated task worktree`](../../../packages/agent-app/tests/project-dispatch.test.ts) |
| [MUS-SPEC-12-1064J](12-projects-orgs-and-tasks.md#mus-spec-12-1064j) | Open a nested team thread and inspect status and parentage. | [`group thread shows real parent to child handoffs, live status and the lead conclusion`](../../../packages/agent-app/tests/group-thread-hierarchy.tsx) |
| [MUS-SPEC-12-1064K](12-projects-orgs-and-tasks.md#mus-spec-12-1064k) | Open a long thread, then page backward. | [`enormous threads mount a bounded window and page earlier updates on request`](../../../packages/agent-app/tests/group-thread-hierarchy.tsx) |
| [MUS-SPEC-12-1064L](12-projects-orgs-and-tasks.md#mus-spec-12-1064l) | Open a plain chat with stale task and agent references. | [`plain chats and unlinked rows stay flat; unknown members and tasks are not clickable`](../../../packages/agent-app/tests/group-thread-hierarchy.tsx) |
| [MUS-SPEC-12-1064G](12-projects-orgs-and-tasks.md#mus-spec-12-1064g) | Delegate to a child and send a change back through review. | [`group parent hands to a child, a reviewer corrects it, and the lead reports back with real identities on every notice`](../../../packages/agent-app/tests/group-handoff-acceptance.test.ts) |
| [MUS-SPEC-12-1064H](12-projects-orgs-and-tasks.md#mus-spec-12-1064h) | Remove the agent before rendering an existing notification. | [`a group notice names nobody once the agent is gone from the roster and never borrows another identity`](../../../packages/agent-app/tests/group-handoff-acceptance.test.ts) |
| [MUS-SPEC-12-1064I](12-projects-orgs-and-tasks.md#mus-spec-12-1064i) | Run the group conversation in a mounted DOM. | [`group thread hierarchy DOM check`](../../../packages/agent-app/tests/group-handoff-acceptance.test.ts) |
| [MUS-SPEC-12-1089A](12-projects-orgs-and-tasks.md#mus-spec-12-1089a) | Failed and unconfirmed checks keep dependent tickets blocked. | [`unsuccessful test evidence cannot release dependent work`](../../../packages/agent-app/tests/project-tasks.test.ts) |
| [MUS-SPEC-12-1222A](12-projects-orgs-and-tasks.md#mus-spec-12-1222a) | An untagged 50/46 message reaches the lead, runs two checks in parallel and reports one variance. | [`an untagged 50 ordered / 46 received message goes to the lead, runs two checks in parallel and reports one variance`](../../../packages/agent-app/tests/finance-delegation.test.ts) |
| [MUS-SPEC-12-1080A](12-projects-orgs-and-tasks.md#mus-spec-12-1080a) | Each ticket shows its roster owner, parallel work and unmet dependencies, counting cancelled and off-page ones as the runtime does. | [`a team ticket shows its owner, parallel progress and the dependency it waits on`](../../../packages/agent-app/tests/team-tickets.tsx) |
| [MUS-SPEC-12-1080B](12-projects-orgs-and-tasks.md#mus-spec-12-1080b) | Evidence loads only when opened, lists documents and work products, closes the board, then opens the real run chat or run details. | [`team ticket evidence lists documents and work products, opens the run chat and closes the board first`](../../../packages/agent-app/tests/team-tickets.tsx) |
| [MUS-SPEC-12-1080C](12-projects-orgs-and-tasks.md#mus-spec-12-1080c) | The next action follows a server grant bound to the current account. Matching a display name cannot unlock an action. | [`the next ticket action follows the authenticated viewer and denies when unknown`](../../../packages/agent-app/tests/team-tickets.tsx) |
| [MUS-SPEC-12-1086A](12-projects-orgs-and-tasks.md#mus-spec-12-1086a) | Confirm only actual sends. | [`receipt follows send and evidence follows completion`](../../../packages/agent-app/tests/project-worker.test.ts) |
| [MUS-SPEC-12-1086B](12-projects-orgs-and-tasks.md#mus-spec-12-1086b) | Stop uncertain work. | [`restart reconciles lost acknowledgements without replay`](../../../packages/agent-app/tests/project-worker.test.ts) |
| [MUS-SPEC-12-1086C](12-projects-orgs-and-tasks.md#mus-spec-12-1086c) | Bound retries. | [`transient refusals back off then escalate`](../../../packages/agent-app/tests/project-worker.test.ts) |
| [MUS-SPEC-12-1086D](12-projects-orgs-and-tasks.md#mus-spec-12-1086d) | Respect changed authority. | [`pause or narrower access during send cancels the start`](../../../packages/agent-app/tests/project-worker.test.ts) |
| [MUS-SPEC-12-1086E](12-projects-orgs-and-tasks.md#mus-spec-12-1086e) | One slow project cannot starve the rest. | [`a slow project does not starve other projects and shutdown or idleness cost nothing`](../../../packages/agent-app/tests/project-fairness.test.ts) |
| [MUS-SPEC-12-1086F](12-projects-orgs-and-tasks.md#mus-spec-12-1086f) | A repeated message is one paid turn. | [`a repeated message makes one paid turn across a restart while other scopes still run`](../../../packages/agent-app/tests/project-efficiency.test.ts) |
| [MUS-SPEC-12-1086G](12-projects-orgs-and-tasks.md#mus-spec-12-1086g) | Shorter context, same evidence. | [`reports keep conflicting evidence but never repeat identical or inherited context`](../../../packages/agent-app/tests/project-efficiency.test.ts) |
| [MUS-SPEC-12-1086H](12-projects-orgs-and-tasks.md#mus-spec-12-1086h) | Measured workflow requests. | [`the representative workflow makes one request per distinct piece of work`](../../../packages/agent-app/tests/project-efficiency.test.ts) |
| [MUS-SPEC-12-1081F](12-projects-orgs-and-tasks.md#mus-spec-12-1081f) | A late start cannot link a chat. | [`a failing lease heartbeat is contained, surfaced, stops renewing and blocks the late start`](../../../packages/agent-app/tests/task-coordination.test.ts) |
| [MUS-SPEC-12-1081G](12-projects-orgs-and-tasks.md#mus-spec-12-1081g) | No renewal after shutdown. | [`shutting down during a slow start stops the heartbeat and never touches the closed ledger`](../../../packages/agent-app/tests/task-coordination.test.ts) |
| [MUS-SPEC-12-1081H](12-projects-orgs-and-tasks.md#mus-spec-12-1081h) | One handoff, no duplicate on retry. | [`a receipt write error after the run was accepted neither fails the start nor allows a duplicate`](../../../packages/agent-app/tests/task-coordination.test.ts) |
| [MUS-SPEC-12-1081E](12-projects-orgs-and-tasks.md#mus-spec-12-1081e) | One analyst, one reviewer and one report. | [`a repeated invoice handoff keeps one independent review`](../../../packages/agent-app/tests/group-delegation.test.ts) |
| [MUS-SPEC-12-1081A](12-projects-orgs-and-tasks.md#mus-spec-12-1081a) | Only one more start is allowed. | [`two dispatchers sharing one ledger never exceed the project limit or start a refund check twice`](../../../packages/agent-app/tests/task-coordination.test.ts) |
| [MUS-SPEC-12-1081B](12-projects-orgs-and-tasks.md#mus-spec-12-1081b) | The first start remains exclusive. | [`a slow start keeps its claim while its dispatcher is alive, so a second dispatcher does not repeat the handoff`](../../../packages/agent-app/tests/task-coordination.test.ts) |
| [MUS-SPEC-12-1081C](12-projects-orgs-and-tasks.md#mus-spec-12-1081c) | Only the replacement can link a chat. | [`a dispatcher that dies mid-start is recovered once after its claim expires and expired claims are cleared`](../../../packages/agent-app/tests/task-coordination.test.ts) |
| [MUS-SPEC-12-1081D](12-projects-orgs-and-tasks.md#mus-spec-12-1081d) | Only failed work retries until an explicit edit. | [`a handoff the provider already accepted is not delivered again for the same revision, but a failed start can be retried`](../../../packages/agent-app/tests/task-coordination.test.ts) |
| [MUS-SPEC-12-1069B](12-projects-orgs-and-tasks.md#mus-spec-12-1069b) | Escalate without using another provider. | [`a missing reviewer model escalates without substituting the project default`](../../../packages/agent-app/tests/team-review-loop.test.ts) |
| [MUS-SPEC-12-1069A](12-projects-orgs-and-tasks.md#mus-spec-12-1069a) | Only the reviewed revision reaches the group. | [`a project specialist rejects a missed negative path and only the reviewed revision reaches the team`](../../../packages/agent-app/tests/team-review-loop.test.ts) |
| [MUS-SPEC-12-1068B](12-projects-orgs-and-tasks.md#mus-spec-12-1068b) | Restore the missing reply without any repeated execution or duplicate ticket. | [`recovering a team after the summary commits restores missing replies without dispatching any agent twice`](../../../packages/agent-app/tests/group-delegation.test.ts) |
| [MUS-SPEC-12-1068A](12-projects-orgs-and-tasks.md#mus-spec-12-1068a) | Both findings reach the next manager together with one blocker and no repeated assignments. | [`a paused lead returns all parallel findings and one blocker to the next manager`](../../../packages/agent-app/tests/group-delegation.test.ts) |
| [MUS-SPEC-12-1065C](12-projects-orgs-and-tasks.md#mus-spec-12-1065c) | Return the two recorded versions only and reject unrelated chats, projects and paths. | [`ticket evidence opens the original code after later edits and refuses mismatched requests`](../../../packages/agent-app/tests/task-recorded-file.test.ts) |
| [MUS-SPEC-12-1064B](12-projects-orgs-and-tasks.md#mus-spec-12-1064b) | Only matching replies appear and the sender opens by member ID. | [`group thread shows a compact reply count and expands linked stages`](../../../packages/agent-app/tests/group-thread.tsx) |
| [MUS-SPEC-12-1066A](12-projects-orgs-and-tasks.md#mus-spec-12-1066a) | Ordinary messages stay in the active chat. Only selected agent mentions delegate. | [`ordinary project follow-ups stay in the active chat`](../../../packages/agent-app/tests/composer-s3a-components.tsx) |
| [MUS-SPEC-12-1066B](12-projects-orgs-and-tasks.md#mus-spec-12-1066b) | Never choose a blocked or ambiguous identity. | [`selects an explicit or uniquely responsible active lead and skips blocked identities`](../../../packages/agent-app/tests/project-lead.test.ts) |
| [MUS-SPEC-12-1065A](12-projects-orgs-and-tasks.md#mus-spec-12-1065a) | Route to the correct identity and baseline and distinguish test commands from tests. | [`task evidence shows real linked runs, files, tests and agent navigation`](../../../packages/agent-app/tests/task-evidence.tsx) |
| [MUS-SPEC-12-1065B](12-projects-orgs-and-tasks.md#mus-spec-12-1065b) | Give the ticket title and the assigned agent separate targets. | [`sidebar task rows keep the ticket target separate from the validated assignee avatar control`](../../../packages/agent-app/tests/sidebar-agent-tree.test.ts) |
| [MUS-SPEC-12-1064A](12-projects-orgs-and-tasks.md#mus-spec-12-1064a) | Recognize explicit assignments only and refuse ambiguous or cyclic targets. | [`final handoff lines parse only eligible agents and explicit sequential routes`](../../../packages/agent-app/tests/group-routing.test.ts) |
| [MUS-SPEC-12-1063B](12-projects-orgs-and-tasks.md#mus-spec-12-1063b) | The reply remains linked by immutable roster identity. | [`a project reply retains the sender identity after a roster rename`](../../../packages/agent-app/tests/wave1-identity.test.ts) |
| [MUS-SPEC-12-1225A](12-projects-orgs-and-tasks.md#mus-spec-12-1225a) | An empty recipient list is refused with no task and no provider call; an explicit lead hand-off still reaches the lead. | [`a team message with no named agent is refused and creates no task`](../../../packages/agent-app/tests/group-delegation.test.ts) |
| [MUS-SPEC-12-1066C](12-projects-orgs-and-tasks.md#mus-spec-12-1066c) | Untagged is refused; only an explicit lead hand-off reaches the lead; named and lead targets never mix; no duplicate ticket. | [`an explicit lead hand-off routes to its lead while untagged messages, direct mentions and child runs stay independent`](../../../packages/agent-app/tests/group-delegation.test.ts) |
| [MUS-SPEC-12-1064F](12-projects-orgs-and-tasks.md#mus-spec-12-1064f) | Skip the dependent step and report the blocker to the lead. | [`a failed worker prevents dependent review and reports a blocker to the manager`](../../../packages/agent-app/tests/group-delegation.test.ts) |
| [MUS-SPEC-12-1064E](12-projects-orgs-and-tasks.md#mus-spec-12-1064e) | The reviewer gets the findings and applies its own negative test instructions. | [`a sequential review starts after the source result and returns to the lead`](../../../packages/agent-app/tests/group-delegation.test.ts) |
| [MUS-SPEC-12-1064D](12-projects-orgs-and-tasks.md#mus-spec-12-1064d) | Report a blocker without creating a new assignment. | [`an agent without assignment rights cannot use a chat mention to dispatch a report`](../../../packages/agent-app/tests/group-delegation.test.ts) |
| [MUS-SPEC-12-1064C](12-projects-orgs-and-tasks.md#mus-spec-12-1064c) | Join both returns, keep specialist instructions separate and report once to the manager. | [`a manager delegates through a lead, joins parallel work and gets a single report back`](../../../packages/agent-app/tests/group-delegation.test.ts) |
| [MUS-SPEC-12-1010B](12-projects-orgs-and-tasks.md#mus-spec-12-1010b) | A saved role follows only its owner. | [`a named assistant remembers its responsibilities without changing ordinary conversations`](../../../packages/agent-app/tests/wave1-identity.test.ts) |
| [MUS-SPEC-12-1007A](12-projects-orgs-and-tasks.md#mus-spec-12-1007a) | Existing answers survive and only missing deliveries replay. | [`restart repairs a missing group reply without resending or duplicating committed answers`](../../../packages/agent-app/tests/wave1-identity.test.ts) |
| [MUS-SPEC-12-993A](12-projects-orgs-and-tasks.md#mus-spec-12-993a) | The team runs once, unrelated tasks stay idle, and the lead receives reviewed findings only after all dependencies are verified. | [`one reviewed team plan runs only its assignments and waits for verified evidence`](../../../packages/agent-app/tests/wave1-identity.test.ts) |
| [MUS-SPEC-12-993B](12-projects-orgs-and-tasks.md#mus-spec-12-993b) | The named lead and specialist are editable before launch. Closing the plan starts no work. | [`preview assignments on project home before starting a team`](../../../packages/agent-app/tests/projects-parity-components.tsx) |
| [MUS-SPEC-12-997A](12-projects-orgs-and-tasks.md#mus-spec-12-997a) | Open the workspace without leaving the project. Show its folder and avoid starting an unrelated shell. | [`project workspace offers scoped review, test browsing and terminal selection`](../../../packages/agent-app/tests/projects-parity-components.tsx) |
| [MUS-SPEC-12-999A](12-projects-orgs-and-tasks.md#mus-spec-12-999a) | Only tagged agents run. Retrying the same message creates no duplicates and both replies retain their agent identity. | [`tag two project agents and get both answers in the original chat`](../../../packages/agent-app/tests/wave1-identity.test.ts) |
| [MUS-SPEC-12-994A](12-projects-orgs-and-tasks.md#mus-spec-12-994a) | The task, team and reporting line appear immediately. A historical read occurs only on explicit expansion. Project settings filter to the matching section. | [`project home shows the current work and reporting line without fetching historical charts`](../../../packages/agent-app/tests/projects-parity-components.tsx) |
| [MUS-SPEC-12-984B](12-projects-orgs-and-tasks.md#mus-spec-12-984b) | Show the file being approved. | [`file approvals show the complete path and all decision controls in a narrow task`](../../../packages/agent-app/tests/finishing-919.browser.tsx) |
| [MUS-SPEC-12-984A](12-projects-orgs-and-tasks.md#mus-spec-12-984a) | One request across tasks and Inbox. | [`a task approval has one live identity from Inbox to decision and becomes a review`](../../../packages/agent-app/tests/project-dispatch.test.ts) |
| [MUS-SPEC-12-983A](12-projects-orgs-and-tasks.md#mus-spec-12-983a) | Render local task reports in place. | [`local agent reports render inside task replies while user examples stay source`](../../../packages/agent-app/tests/finishing-919.browser.tsx) |
| [MUS-SPEC-12-982A](12-projects-orgs-and-tasks.md#mus-spec-12-982a) | Opening and saving a draft do not assign or start. Assignment saves the owner, then an explicit start uses the reviewed revision. | [`a local task delegation separates draft, assignment and start`](../../../packages/agent-app/tests/finishing-919.browser.tsx) |
| [MUS-SPEC-12-982B](12-projects-orgs-and-tasks.md#mus-spec-12-982b) | An old review cannot create a run. A fresh review starts one run in a separate worktree. | [`a reviewed task cannot start after its owner changed`](../../../packages/agent-app/tests/project-dispatch.test.ts) |
| [MUS-SPEC-12-948B](12-projects-orgs-and-tasks.md#mus-spec-12-948b) | The previous spend and history disappear before the next project responds. Failed requests display Unavailable and let the reader retry. | [`switching dashboards never shows another project’s ledger results`](../../../packages/agent-app/tests/projects-parity-components.tsx) |
| [MUS-SPEC-12-948A](12-projects-orgs-and-tasks.md#mus-spec-12-948a) | The cards show the project scope and the checked time. The roster and task tiles open the matching project tab. | [`project dashboard tiles open the current project roster and tasks`](../../../packages/agent-app/tests/projects-parity-components.tsx) |
| [MUS-SPEC-12-398A](12-projects-orgs-and-tasks.md#mus-spec-12-398a) | The row shows zero tasks without an in-progress badge. | [`a project with zero tasks does not claim work is in progress`](../../../packages/agent-app/tests/ui-sweep-dom.tsx) |
| [MUS-SPEC-12-683A](12-projects-orgs-and-tasks.md#mus-spec-12-683a) | When the hand-back countdown runs out, the timer callback finishes only once the hand-back has gone through, however long reading the chat takes. | [`#683 plain folder: the countdown's timer callback finishes only when the hand-back is done`](../../../packages/agent-app/tests/checkout-service.test.ts) |
| [MUS-SPEC-12-462A](12-projects-orgs-and-tasks.md#mus-spec-12-462a) | The run carries a protocol that limits stopping to user-only decisions, tells the agent to poll running work and no longer says not to wait. | [`G40: task runs get the muster_tasks MCP server; the host refuses callers without the token`](../../../packages/agent-app/tests/wave4-task-tools.test.ts) |
| [MUS-SPEC-12-462B](12-projects-orgs-and-tasks.md#mus-spec-12-462b) | The protocol and the end-of-run line tell the agent to post the handoff comment with task_comment instead of asking. | [`G40: task runs get the muster_tasks MCP server; the host refuses callers without the token`](../../../packages/agent-app/tests/wave4-task-tools.test.ts) |
| [MUS-SPEC-12-157A](12-projects-orgs-and-tasks.md#mus-spec-12-157a) | A task with 2,000 messages still wakes: the run gets the newest messages that fit, the true count, and a logged packet size, and the protocol is never cut. | [`#157: a task with 2,000 messages still wakes; the packet is capped to the newest messages and the cap is logged in the activity`](../../../packages/agent-app/tests/wave1-fix-bounded-wake.test.ts) |
| [MUS-SPEC-12-157B](12-projects-orgs-and-tasks.md#mus-spec-12-157b) | A prompt too big for one argument reaches Gemini on stdin (as its docs describe); a short one stays in argv, and Cursor and OpenCode keep argv. | [`#157: Gemini (whose docs say piped stdin joins --prompt) gets a prompt too big for one argument on stdin; Cursor and OpenCode keep argv, which the bounded packet keeps small`](../../../packages/agent-app/tests/wave1-fix-bounded-wake.test.ts) |
| [MUS-SPEC-12-157C](12-projects-orgs-and-tasks.md#mus-spec-12-157c) | The same start error three times in a row raises one Inbox Problem and stops that task's retries until you resolve it. | [`#157: the same start error three times in a row raises one Problem and stops that task's retries until you act`](../../../packages/agent-app/tests/wave1-fix-bounded-wake.test.ts) |
| [MUS-SPEC-12-157D](12-projects-orgs-and-tasks.md#mus-spec-12-157d) | Different errors, or errors that are not start errors, never add up to a start Problem. | [`#157: different errors, or a run that gets going in between, do not add up to a Problem`](../../../packages/agent-app/tests/wave1-fix-bounded-wake.test.ts) |
| [MUS-SPEC-12-573A](12-projects-orgs-and-tasks.md#mus-spec-12-573a) | Two wakes asked at once leave one waiting wake and one timer. | [`two simultaneous wakes inside the minimum gap coalesce into one waiting wake and one timer`](../../../packages/agent-app/tests/wake-queue-bughunt.test.ts) |
| [MUS-SPEC-12-573B](12-projects-orgs-and-tasks.md#mus-spec-12-573b) | The gap is measured from the start of the delayed wake. | [`the minimum gap is measured from when a delayed wake actually started, not from when it was first requested`](../../../packages/agent-app/tests/wake-queue-bughunt.test.ts) |
| [MUS-SPEC-12-573C](12-projects-orgs-and-tasks.md#mus-spec-12-573c) | A wake asked during a follow-up start is joined to it, with no second run. | [`a wake asked for while a deferred follow-up is being started joins it instead of starting a second run`](../../../packages/agent-app/tests/wake-queue-bughunt.test.ts) |
| [MUS-SPEC-12-574A](12-projects-orgs-and-tasks.md#mus-spec-12-574a) | A second check-out while the first runs is refused: one worktree, one chat, one comment. | [`two simultaneous check-outs of one task make one worktree, one chat and one check-out post`](../../../packages/agent-app/tests/checkout-bughunt.test.ts) |
| [MUS-SPEC-12-574B](12-projects-orgs-and-tasks.md#mus-spec-12-574b) | The same task asked for by id and by key is checked out once. | [`a check-out by id and one by key at the same time make one worktree`](../../../packages/agent-app/tests/checkout-bughunt.test.ts) |
| [MUS-SPEC-12-574C](12-projects-orgs-and-tasks.md#mus-spec-12-574c) | Release is refused while a hand-back is in flight. | [`a release while a hand-back is under way is refused`](../../../packages/agent-app/tests/checkout-bughunt.test.ts) |
| [MUS-SPEC-12-574D](12-projects-orgs-and-tasks.md#mus-spec-12-574d) | A second hand-back while one runs is refused: one push, one comment. | [`two simultaneous hand-backs of one task push once and hand back once`](../../../packages/agent-app/tests/checkout-bughunt.test.ts) |
| [MUS-SPEC-12-574E](12-projects-orgs-and-tasks.md#mus-spec-12-574e) | A device name with --> or entities reads back unchanged from the marker. | [`a device name with --> or entities survives the marker`](../../../packages/agent-app/tests/lease-marker-bughunt.test.ts) |
| [MUS-SPEC-12-447A](12-projects-orgs-and-tasks.md#mus-spec-12-447a) | A check-out idle for days becomes one Needs-you item with how long it has been idle and a server note saying the same; Keep, Release and Hand back each clear it and do what they say. | [`#447 a check-out idle for days becomes ONE Needs-you item with how long, one server note, and Keep, Release and Hand back each do what they say`](../../../packages/agent-app/tests/checkout-service.test.ts) |
| [MUS-SPEC-12-556A](12-projects-orgs-and-tasks.md#mus-spec-12-556a) | After two overlapping workspace reads, the newer org's snapshot is kept when the older read finishes last. | [`a slower workspace read from before an org switch does not overwrite the newer one`](../../../packages/agent-app/tests/hub-store-race.tsx) |
| [MUS-SPEC-12-556B](12-projects-orgs-and-tasks.md#mus-spec-12-556b) | After two overlapping My work reads, a mounted component still shows the newer data. | [`a slower My work read from before an org switch does not overwrite the newer one`](../../../packages/agent-app/tests/hub-store-race.tsx) |
| [MUS-SPEC-12-556C](12-projects-orgs-and-tasks.md#mus-spec-12-556c) | Opening a task and a project in another org does not reject, leaves the route unchanged and raises an error notice with the reason. | [`a failed org switch is reported and the page stays where it was`](../../../packages/agent-app/tests/org-open-failure.tsx) |
| [MUS-SPEC-12-556D](12-projects-orgs-and-tasks.md#mus-spec-12-556d) | A failed My work read shows a Retry button; clicking it reads again and clears the error. | [`My work offers Retry after a failed read, and Retry reads again`](../../../packages/agent-app/tests/my-work-retry-dom.tsx) |
| [MUS-SPEC-12-1244A](12-projects-orgs-and-tasks.md#mus-spec-12-1244a) | A hosted member whose role may not run orgs.* sees My work as not part of their role, with no error, no Retry and no repeat reads. | [`a member refused by the role check sees My work as not part of their role, with no error, no Retry and no repeat reads`](../../../packages/agent-app/tests/my-work-forbidden-dom.tsx) |
| [MUS-SPEC-12-557A](12-projects-orgs-and-tasks.md#mus-spec-12-557a) | An emoji or a rare character is shown whole, leading spaces are skipped, and an empty name shows a question mark. | [`an org avatar shows the whole first emoji or character of the name`](../../../packages/agent-app/tests/org-avatar-emoji.tsx) |
| [MUS-SPEC-12-558A](12-projects-orgs-and-tasks.md#mus-spec-12-558a) | After the chosen Group has no items left, the Inbox lists the remaining items instead of an empty list. | [`the Inbox shows the remaining items when the chosen group has none left`](../../../packages/agent-app/tests/inbox-group-stale-dom.tsx) |
| [MUS-SPEC-12-558B](12-projects-orgs-and-tasks.md#mus-spec-12-558b) | A failed impact check shows its error and a Try again button, and clicking it shows the impact list. | [`archive confirmation offers Try again after a failed impact check`](../../../packages/agent-app/tests/project-confirm-retry-dom.tsx) |
| [MUS-SPEC-12-558C](12-projects-orgs-and-tasks.md#mus-spec-12-558c) | After the runtime rejects a quiet-hours value of 9999, the field shows the saved value 8. | [`a quiet-hours value the runtime rejects is replaced by the saved value`](../../../packages/agent-app/tests/checkout-settings-reject-dom.tsx) |
| [MUS-SPEC-12-560C](12-projects-orgs-and-tasks.md#mus-spec-12-560c) | On a Russian layout the physical C, G then I keys run New task and Go to Inbox; on a Dvorak-style Latin layout the typed letter still wins. | [`single-key shortcuts follow the physical letter on non-Latin layouts`](../../../packages/agent-app/tests/wave3-nav.test.ts) |
| [MUS-SPEC-12-572A](12-projects-orgs-and-tasks.md#mus-spec-12-572a) | A priority named like an object key is dropped, not sent. | [`creating a task ignores a priority that is an Object.prototype key`](../../../packages/agent-app/tests/protocol-bughunt.test.ts) |
| [MUS-SPEC-12-673A](12-projects-orgs-and-tasks.md#mus-spec-12-673a) | The branch is named release, not heads/release, when a tag shares the name. | [`checkout and memory name the branch when a tag shares its name`](../../../packages/agent-app/tests/branch-tag-same-name.test.ts) |
| [MUS-SPEC-12-673B](12-projects-orgs-and-tasks.md#mus-spec-12-673b) | With a detached HEAD, check-out gives the short commit id and memory records no branch. | [`a detached HEAD: checkout falls back to the short sha, memory records no branch`](../../../packages/agent-app/tests/branch-tag-same-name.test.ts) |
| [MUS-SPEC-12-890A](12-projects-orgs-and-tasks.md#mus-spec-12-890a) | Both workspaces are orgs; the project and its issues show with Multica’s status, priority (urgent as Critical), agent or person assignee and labels; the detail has the description and the agent’s comment; issue calls name their workspace. | [`a Multica workspace shows its projects and issues on the Projects pages, and an issue opens with its description and comments`](../../../packages/agent-app/tests/multica-integration.test.ts) |
| [MUS-SPEC-12-890B](12-projects-orgs-and-tasks.md#mus-spec-12-890b) | Create, status, priority, person and agent assignee and a comment are sent as Multica’s own fields; mentions go in Multica’s form; a 403 shows Multica’s sentence and changes nothing. | [`acting on a Multica issue sends Multica’s own fields, keeps the server’s answer, and shows a refusal in the server’s words`](../../../packages/agent-app/tests/multica-integration.test.ts) |
| [MUS-SPEC-12-890C](12-projects-orgs-and-tasks.md#mus-spec-12-890c) | Check-out starts a chat, sets in_progress, keeps it on you and posts the check-out comment; hand-back sets in_review, assigns the reviewer agent and posts the summary with a Multica mention; nothing goes to routes Multica lacks. | [`working a Multica issue from a chat: check-out moves it to in_progress with a comment, hand-back moves it to in_review for the reviewer with a summary that mentions them`](../../../packages/agent-app/tests/multica-integration.test.ts) |
| [MUS-SPEC-12-890D](12-projects-orgs-and-tasks.md#mus-spec-12-890d) | With a Multica connection the top bar reads “Multica · Acme”, the issue and project badges say Multica, the Projects group reads “Acme · Multica”, the sidebar org row names Multica, and no page says Muster Server. | [`a Multica server is called Multica in the top bar, on an issue, on a project, in the Projects list and on the sidebar org`](../../../packages/agent-app/tests/multica-labels-dom.tsx) |
| [MUS-SPEC-12-890E](12-projects-orgs-and-tasks.md#mus-spec-12-890e) | With a Paperclip connection the top bar and the issue badge still read Muster Server and never Multica. | [`a Paperclip-backed connection keeps the Muster Server name`](../../../packages/agent-app/tests/multica-labels-dom.tsx) |
| [MUS-SPEC-12-1227A](12-projects-orgs-and-tasks.md#mus-spec-12-1227a) | An untagged request reaches the top lead and fans out through a tree. | [`an untagged request reaches the top lead, fans out through two branches, and every join waits for all of its children`](../../../packages/agent-app/tests/hierarchy-delegation.test.ts) |
| [MUS-SPEC-12-1227B](12-projects-orgs-and-tasks.md#mus-spec-12-1227b) | A manager hands work only to its direct reports. | [`a manager cannot skip a level: a CEO naming a specialist two levels down is refused and the specialist never runs`](../../../packages/agent-app/tests/hierarchy-delegation.test.ts) |
| [MUS-SPEC-12-1227C](12-projects-orgs-and-tasks.md#mus-spec-12-1227c) | Several equal leads, a paused chosen lead or a reporting loop refuse to guess. | [`equal leads, a missing top lead and a reporting loop refuse to guess and say what to do`](../../../packages/agent-app/tests/hierarchy-delegation.test.ts) |
| [MUS-SPEC-12-1227D](12-projects-orgs-and-tasks.md#mus-spec-12-1227d) | When the top of the tree is held, the refusal names who to resume. | [`with the top of the tree paused or revoked, the request is refused and the reason names who to resume`](../../../packages/agent-app/tests/hierarchy-delegation.test.ts) |
| [MUS-SPEC-12-1227E](12-projects-orgs-and-tasks.md#mus-spec-12-1227e) | A lead without assign permission or an unavailable model cannot dispatch. | [`a lead whose assign permission was revoked cannot dispatch, and an unavailable lead model stops before any child starts`](../../../packages/agent-app/tests/hierarchy-delegation.test.ts) |
| [MUS-SPEC-12-1227F](12-projects-orgs-and-tasks.md#mus-spec-12-1227f) | Every delegated task states its owner, purpose, scope and return. | [`every delegated task states its owner, purpose, scope, expected result, budget, revision, evidence and return destination`](../../../packages/agent-app/tests/hierarchy-delegation.test.ts) |
| [MUS-SPEC-12-1227G](12-projects-orgs-and-tasks.md#mus-spec-12-1227g) | A failed, paused or own reviewer is never replaced by the implementer. | [`an unavailable, paused or silent reviewer escalates to a person and the implementer never reviews its own work`](../../../packages/agent-app/tests/hierarchy-delegation.test.ts) |
| [MUS-SPEC-12-1227H](12-projects-orgs-and-tasks.md#mus-spec-12-1227h) | A verdict applies once and only to the revision that was reviewed. | [`a verdict is applied once: a repeated decision is refused, and an approval of work edited during review is not accepted`](../../../packages/agent-app/tests/hierarchy-delegation.test.ts) |
| [MUS-SPEC-12-1227I](12-projects-orgs-and-tasks.md#mus-spec-12-1227i) | An exhausted project budget stops new requests and tells waiting managers. | [`when the project budget is spent, a new request is refused with what to change, and a manager waiting on a gated report is told instead of left hanging`](../../../packages/agent-app/tests/hierarchy-delegation.test.ts) |
| [MUS-SPEC-12-1227J](12-projects-orgs-and-tasks.md#mus-spec-12-1227j) | A specialist that cannot start is reported to its manager, not retried forever. | [`a specialist whose model is unavailable is refused at hand-off and the manager reports the blocker to the next level`](../../../packages/agent-app/tests/hierarchy-delegation.test.ts) |
| [MUS-SPEC-12-1227K](12-projects-orgs-and-tasks.md#mus-spec-12-1227k) | A hire cannot exceed the agent that proposed it. | [`an agent that proposes a hire cannot widen access: the hire holds the proposer’s permission ceiling and folders, and a revision keeps them`](../../../packages/agent-app/tests/hierarchy-delegation.test.ts) |
| [MUS-SPEC-12-1227L](12-projects-orgs-and-tasks.md#mus-spec-12-1227l) | Disagreement between specialists keeps names and sources. | [`two specialists citing the same source with different numbers stay separate and named; identical findings are stated once with every author`](../../../packages/agent-app/tests/hierarchy-delegation.test.ts) |
| [MUS-SPEC-12-1228A](12-projects-orgs-and-tasks.md#mus-spec-12-1228a) | one ticket keeps one id and one number on every read, through edits and request replays | [`one ticket keeps one id and one number on every read, through edits and request replays`](../../../packages/server/tests/ticket-ids.test.ts) |
| [MUS-SPEC-12-1228B](12-projects-orgs-and-tasks.md#mus-spec-12-1228b) | the human ticket key is the project prefix and the stable number, and finishing work never renumbers | [`the human ticket key is the project prefix and the stable number, and finishing work never renumbers`](../../../packages/server/tests/ticket-ids.test.ts) |
| [MUS-SPEC-12-1228C](12-projects-orgs-and-tasks.md#mus-spec-12-1228c) | a deep link to a ticket answers the same way for a real id, a made-up id and a project the person cannot see, and leaks no title | [`a deep link to a ticket answers the same way for a real id, a made-up id and a project the person cannot see, and leaks no title`](../../../packages/server/tests/ticket-ids.test.ts) |
| [MUS-SPEC-12-1230A](12-projects-orgs-and-tasks.md#mus-spec-12-1230a) | a PostgreSQL ticket in review shows an independent editor a review stage at its exact revision, and nobody else | [`a PostgreSQL ticket in review shows an independent editor a review stage at its exact revision, and nobody else`](../../../packages/server/tests/pg-mobile-review.test.ts) |
| [MUS-SPEC-12-1230B](12-projects-orgs-and-tasks.md#mus-spec-12-1230b) | approving from the phone verifies exactly the revision the person saw, and a revision that moved is refused untouched | [`approving from the phone verifies exactly the revision the person saw, and a revision that moved is refused untouched`](../../../packages/server/tests/pg-mobile-review.test.ts) |
| [MUS-SPEC-12-1230C](12-projects-orgs-and-tasks.md#mus-spec-12-1230c) | whoever did the work, a viewer and a worker credential cannot decide on the phone path either | [`whoever did the work, a viewer and a worker credential cannot decide on the phone path either`](../../../packages/server/tests/pg-mobile-review.test.ts) |
| [MUS-SPEC-12-1230D](12-projects-orgs-and-tasks.md#mus-spec-12-1230d) | requesting changes needs a note, returns the ticket to the same assignee with the note, and repeats safely | [`requesting changes needs a note, returns the ticket to the same assignee with the note, and repeats safely`](../../../packages/server/tests/pg-mobile-review.test.ts) |
| [MUS-SPEC-12-1230E](12-projects-orgs-and-tasks.md#mus-spec-12-1230e) | review reads answer the same for a made-up ticket and another workspace's ticket, show no one else's data, and never reach the desktop runtime for PostgreSQL projects | [`review reads answer the same for a made-up ticket and another workspace's ticket, show no one else's data, and never reach the desktop runtime for PostgreSQL projects`](../../../packages/server/tests/pg-mobile-review.test.ts) |
| [MUS-SPEC-12-1245A](12-projects-orgs-and-tasks.md#mus-spec-12-1245a) | The card says “Not part of your role” with the note that administrators choose the organisations; there is no raw refusal and no alert. A real failure of the same read still shows its error as an alert. | [`a member refused by the role check sees the Organisations card as not part of their role, not the raw refusal`](../../../packages/agent-app/tests/orgs-card-forbidden-dom.tsx) |
| [MUS-SPEC-12-1246A](12-projects-orgs-and-tasks.md#mus-spec-12-1246a) | Back to app and the page title sit to the right of the sidebar toggle and the back and forward buttons, as on the other full-page screens; nothing overlaps. | [`every full-page screen header with Back to app clears the sidebar toggle when the sidebar is hidden`](../../../packages/agent-app/tests/screen-topbar-clearance.test.ts) |
| [MUS-SPEC-12-1246B](12-projects-orgs-and-tasks.md#mus-spec-12-1246b) | The maximized pane’s tabs start to the right of the sidebar toggle and the back and forward buttons; the first tab is never covered. | [`a maximized resource pane keeps its tab strip clear of the sidebar toggle when the sidebar is hidden`](../../../packages/agent-app/tests/screen-topbar-clearance.test.ts) |
| [MUS-SPEC-12-1260A](12-projects-orgs-and-tasks.md#mus-spec-12-1260a) | The thread says an agent task that was never started is not started and what starts it; the message box says there is no run yet. | [`an agent task that was created but never started says it is waiting for Start and that a message waits for the run`](../../../packages/agent-app/tests/project-delegation-feedback.test.ts) |
| [MUS-SPEC-12-1260B](12-projects-orgs-and-tasks.md#mus-spec-12-1260b) | The thread shows why an agent task's run could not start and what to change (set a model, then Delegate › Start). | [`an agent task whose run could not start shows why in its thread and what to change`](../../../packages/agent-app/tests/project-delegation-feedback.test.ts) |
| [MUS-SPEC-12-1260C](12-projects-orgs-and-tasks.md#mus-spec-12-1260c) | A running or auto-dispatched agent task gets no false "not started" notice. | [`a task that is running or auto-dispatched gets no "not started" notice and keeps the mailbox note`](../../../packages/agent-app/tests/project-delegation-feedback.test.ts) |
| [MUS-SPEC-12-1260D](12-projects-orgs-and-tasks.md#mus-spec-12-1260d) | A lead whose model is refused tells the team chat why and what to change. | [`a lead whose model is rejected tells the group chat why and what to change, never just "check the run"`](../../../packages/agent-app/tests/project-delegation-feedback.test.ts) |
| [MUS-SPEC-12-1260E](12-projects-orgs-and-tasks.md#mus-spec-12-1260e) | A launched plan runs the specialist first, then the lead once the specialist is verified, and both finish with receipts. | [`a launched plan runs the specialist first, then the lead once the specialist is verified, and both finish with receipts`](../../../packages/agent-app/tests/project-delegation-feedback.test.ts) |
| [MUS-SPEC-12-1260F](12-projects-orgs-and-tasks.md#mus-spec-12-1260f) | A lead task waiting for its specialists names what it waits for instead of saying nobody started it. | [`a lead task that waits for its specialists names what it waits for instead of saying nobody started it`](../../../packages/agent-app/tests/project-delegation-feedback.test.ts) |
| [MUS-SPEC-12-1260G](12-projects-orgs-and-tasks.md#mus-spec-12-1260g) | Every team-chat turn is told to answer in its final message, so a plan-mode engine still replies and hands off. | [`every team-chat turn is told to answer in its final message, so a read-only plan-mode engine still replies and hands off`](../../../packages/agent-app/tests/project-delegation-feedback.test.ts) |
| [MUS-SPEC-12-1266A](12-projects-orgs-and-tasks.md#mus-spec-12-1266a) | Assign & start with a model the provider refuses leaves the task failed and its thread says why and what to change. | [`Assign & start with a model the provider refuses leaves the task failed and its thread says why and what to change`](../../../packages/agent-app/tests/project-delegation-feedback.test.ts) |
| [MUS-SPEC-12-1266B](12-projects-orgs-and-tasks.md#mus-spec-12-1266b) | Launch with a specialist whose model is refused fails that ticket with the reason and keeps the lead waiting on it. | [`Launch with a specialist whose model is refused fails that ticket with the reason and keeps the lead waiting on it`](../../../packages/agent-app/tests/project-delegation-feedback.test.ts) |
| [MUS-SPEC-12-1267A](12-projects-orgs-and-tasks.md#mus-spec-12-1267a) | The first project message uses direct chat even with a lead. | [`the first project message uses direct chat even with a lead`](../../../packages/agent-app/tests/draft-project-lead-dom.tsx) |
| [MUS-SPEC-12-1267B](12-projects-orgs-and-tasks.md#mus-spec-12-1267b) | A failed direct project send retains its draft without delegating. | [`a failed direct project send retains its draft without delegating`](../../../packages/agent-app/tests/draft-project-lead-dom.tsx) |
| [MUS-SPEC-12-1267C](12-projects-orgs-and-tasks.md#mus-spec-12-1267c) | Without a lead group, outside a project, or for a slash command the first message is an ordinary send. | [`without a lead group, outside a project, or for a slash command the first message is an ordinary send`](../../../packages/agent-app/tests/draft-project-lead-dom.tsx) |
| [MUS-SPEC-12-1260H](12-projects-orgs-and-tasks.md#mus-spec-12-1260h) | The sidebar toggle and the Back/Forward buttons are never inside the window drag region, so a real click closes the sidebar. | [`the sidebar toggle and the history buttons come after every drag strip, so the window drag cannot swallow their clicks`](../../../packages/agent-app/tests/titlebar-drag-regions.test.ts) |
| [MUS-SPEC-12-1265A](12-projects-orgs-and-tasks.md#mus-spec-12-1265a) | Discussion times equal the chat view clock in local time. | [`the project Discussion shows message times in the same local clock as the chat view`](../../../packages/agent-app/tests/existing-ui-1265-dom.tsx) |
| [MUS-SPEC-12-1265B](12-projects-orgs-and-tasks.md#mus-spec-12-1265b) | The reply is rendered Markdown with no raw marks; the user message stays plain. | [`the project Discussion renders an agent reply as Markdown, like the chat view`](../../../packages/agent-app/tests/existing-ui-1265-dom.tsx) |
| [MUS-SPEC-12-1226A](12-projects-orgs-and-tasks.md#mus-spec-12-1226a) | A run that reports spend past the project's budget is stopped mid-run; the task is Blocked with the budget reason, the run's chat shows a notice, and nothing continues it. | [`a running project task stops mid-run once its reported spend reaches the project budget`](../../../packages/agent-app/tests/project-budget-turn-stop.test.ts) |

### Hand-back of a plain folder

<a id="mus-spec-12-1064j"></a>
#### MUS-SPEC-12-1064J: group thread shows real parent to child handoffs, live status and the lead conclusion

- Precondition: Use an isolated workspace with the permissions and sample data specified by the linked test.
- Action: Open a nested team thread and inspect status and parentage.
- Expected result: Group thread shows real parent to child handoffs, live status and the lead conclusion.
- Test: `packages/agent-app/tests/group-thread-hierarchy.tsx::group thread shows real parent to child handoffs, live status and the lead conclusion`
- Environment: Node test runner with isolated fixtures.
- Known gaps: This case does not verify a deployed organisation.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1064k"></a>
#### MUS-SPEC-12-1064K: enormous threads mount a bounded window and page earlier updates on request

- Precondition: Use an isolated workspace with the permissions and sample data specified by the linked test.
- Action: Open a long thread, then page backward.
- Expected result: Enormous threads mount a bounded window and page earlier updates on request.
- Test: `packages/agent-app/tests/group-thread-hierarchy.tsx::enormous threads mount a bounded window and page earlier updates on request`
- Environment: Node test runner with isolated fixtures.
- Known gaps: This case does not verify a deployed organisation.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1064l"></a>
#### MUS-SPEC-12-1064L: plain chats and unlinked rows stay flat; unknown members and tasks are not clickable

- Precondition: Use an isolated workspace with the permissions and sample data specified by the linked test.
- Action: Open a plain chat with stale task and agent references.
- Expected result: Plain chats and unlinked rows stay flat; unknown members and tasks are not clickable.
- Test: `packages/agent-app/tests/group-thread-hierarchy.tsx::plain chats and unlinked rows stay flat; unknown members and tasks are not clickable`
- Environment: Node test runner with isolated fixtures.
- Known gaps: This case does not verify a deployed organisation.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1064g"></a>
#### MUS-SPEC-12-1064G: group parent hands to a child, a reviewer corrects it, and the lead reports back with real identities on every notice

- Precondition: Use an isolated workspace with the permissions and sample data specified by the linked test.
- Action: Delegate to a child and send a change back through review.
- Expected result: Group parent hands to a child, a reviewer corrects it, and the lead reports back with real identities on every notice.
- Test: `packages/agent-app/tests/group-handoff-acceptance.test.ts::group parent hands to a child, a reviewer corrects it, and the lead reports back with real identities on every notice`
- Environment: Node test runner with isolated fixtures.
- Known gaps: This case does not verify a deployed organisation.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1064h"></a>
#### MUS-SPEC-12-1064H: a group notice names nobody once the agent is gone from the roster and never borrows another identity

- Precondition: Use an isolated workspace with the permissions and sample data specified by the linked test.
- Action: Remove the agent before rendering an existing notification.
- Expected result: A group notice names nobody once the agent is gone from the roster and never borrows another identity.
- Test: `packages/agent-app/tests/group-handoff-acceptance.test.ts::a group notice names nobody once the agent is gone from the roster and never borrows another identity`
- Environment: Node test runner with isolated fixtures.
- Known gaps: This case does not verify a deployed organisation.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1064i"></a>
#### MUS-SPEC-12-1064I: group thread hierarchy DOM check

- Precondition: Use an isolated workspace with the permissions and sample data specified by the linked test.
- Action: Run the group conversation in a mounted DOM.
- Expected result: Group thread hierarchy DOM check.
- Test: `packages/agent-app/tests/group-handoff-acceptance.test.ts::group thread hierarchy DOM check`
- Environment: Node test runner with isolated fixtures.
- Known gaps: This case does not verify a deployed organisation.
- Evidence: UNVERIFIED

<a id="mus-spec-12-683a"></a>
#### MUS-SPEC-12-683A: A countdown that ran out has handed the task back

- Precondition: A task checked out into a plain folder, a file added and one edited in it, a finished turn, and the 60 second countdown running. Reading the chat is slow (150 ms), as on a loaded machine.
- Action: The countdown runs out.
- Expected result: When the timer callback has finished, the task is handed back to the reviewer with the added file listed; it is never still checked out because the hand-back was still in flight.
- Test: `packages/agent-app/tests/checkout-service.test.ts::#683 plain folder: the countdown's timer callback finishes only when the hand-back is done`
- Environment: Node test runner; the checkout service with a fake server, a fake timer and a temp folder.
- Known gaps: The real timer ignores what the callback returns. Change detection by file content was already correct and is not part of this case.
- Evidence: UNVERIFIED

### Task protocol

<a id="mus-spec-12-462a"></a>
#### MUS-SPEC-12-462A: A task run waits on running work and stops only for the user

- Precondition: A Project task is assigned to an agent and a run starts.
- Action: Read the task protocol that is sent to the agent with the run.
- Expected result: Step 6 tells the agent to stop and ask only when the user alone can decide (an approval, a credential or a product choice). For a build, tests, a deploy or a long command it tells the agent to keep its turn open and poll with a tool call. The old line "Do not wait or poll" is gone.
- Test: `packages/agent-app/tests/wave4-task-tools.test.ts::G40: task runs get the muster_tasks MCP server; the host refuses callers without the token`
- Environment: Node test runner; temp data folder; local tool host on a loopback port; no provider or network.
- Known gaps: Checks the protocol text that the run carries. It does not show a model waiting on a build.
- Evidence: UNVERIFIED

<a id="mus-spec-12-462b"></a>
#### MUS-SPEC-12-462B: The agent posts the handoff comment itself

- Precondition: A Project task run, with run comments on.
- Action: Read the task protocol and the end-of-run line sent with the run.
- Expected result: Step 4 tells the agent to post the handoff comment itself with task_comment and never to draft it and ask the user. The end-of-run line says to post it with task_comment and not to ask whether to post.
- Test: `packages/agent-app/tests/wave4-task-tools.test.ts::G40: task runs get the muster_tasks MCP server; the host refuses callers without the token`
- Environment: Node test runner; temp data folder; local tool host on a loopback port; no provider or network.
- Known gaps: Checks the wording the run carries. There was no code path that drafts and asks, so no behaviour beyond the instructions is shown.
- Evidence: UNVERIFIED

### Bounded wake context and start failures

<a id="mus-spec-12-157a"></a>
#### MUS-SPEC-12-157A: A task with 2,000 messages still wakes with a bounded, logged packet

- Precondition: A Project task owned by an agent has 2,000 notes in its thread, each about 700 characters.
- Action: Wake the agent on demand.
- Expected result: The run starts and finishes. Its packet says the thread has 2,000 messages and shows only the newest few that fit, oldest first, with a count of the older ones left out. The newest note is in it and the oldest is not. The packet stays near the 8 KB block limit, nothing is cut off from the task protocol, and the task activity has a line giving the packet size and how many of the 2,000 messages were included.
- Test: `packages/agent-app/tests/wave1-fix-bounded-wake.test.ts::#157: a task with 2,000 messages still wakes; the packet is capped to the newest messages and the cap is logged in the activity`
- Environment: Node test runner; the real agent service, real SQLite, a real git repo and a scripted provider.
- Known gaps: The thread is clipped to the newest messages with a count, not summarised by a model. Hindsight recall is not used for the packet.
- Evidence: UNVERIFIED

<a id="mus-spec-12-157b"></a>
#### MUS-SPEC-12-157B: A prompt too big for one argument goes to Gemini on stdin

- Precondition: A Gemini chat whose turn text is 300,000 bytes, and short Gemini, Cursor and OpenCode chats.
- Action: Run each turn with a fake CLI process that records its arguments and stdin.
- Expected result: For Gemini, no argument is larger than 1,000 bytes and the whole text arrives on stdin. A short Gemini prompt stays in argv with nothing on stdin. Cursor and OpenCode keep the prompt in argv with nothing on stdin.
- Test: `packages/agent-app/tests/wave1-fix-bounded-wake.test.ts::#157: Gemini (whose docs say piped stdin joins --prompt) gets a prompt too big for one argument on stdin; Cursor and OpenCode keep argv, which the bounded packet keeps small`
- Environment: Node test runner; fake child processes, no real CLI.
- Known gaps: Only checks what Muster sends; the real Gemini binary was not run (its docs describe stdin joined with --prompt). Cursor and OpenCode are not moved to stdin because their own docs do not confirm it, so a prompt larger than the OS argument limit still cannot start them; the bounded wake packet (case 157A) keeps Muster's own text far below that. Codex and Claude Code already use stdin and are unchanged.
- Evidence: UNVERIFIED

<a id="mus-spec-12-157c"></a>
#### MUS-SPEC-12-157C: Three identical start errors stop a task and raise one Problem

- Precondition: An agent-owned task whose run fails to start with the same error (a missing program) each time.
- Action: Start the task three times, then start it again, wake its agent, and finally resolve the Problem.
- Expected result: After the third start there is exactly one open Problem for the task in the Inbox, naming the error. A fourth start and a wake are refused with no run started, and no second Problem appears. Another task of the same agent still runs. After the Problem is resolved the task can start again.
- Test: `packages/agent-app/tests/wave1-fix-bounded-wake.test.ts::#157: the same start error three times in a row raises one Problem and stops that task's retries until you act`
- Environment: Node test runner; the real agent service and a scripted provider that fails to start.
- Known gaps: Counts errors that look like a failed start (could not start, spawn errors, no usable runner or worktree). Other failures keep their existing retry rules.
- Evidence: UNVERIFIED

<a id="mus-spec-12-157d"></a>
#### MUS-SPEC-12-157D: Errors that are not repeated start errors never raise the Problem

- Precondition: Tasks that fail twice with a start error, or four times with an ordinary model refusal.
- Action: Run each task to its failures.
- Expected result: No start Problem is raised for either task.
- Test: `packages/agent-app/tests/wave1-fix-bounded-wake.test.ts::#157: different errors, or a run that gets going in between, do not add up to a Problem`
- Environment: Node test runner; the real agent service and a scripted provider.
- Known gaps: Does not cover a different start error in between resetting the count beyond the two-then-different case shown.
- Evidence: UNVERIFIED

<a id="mus-spec-12-573a"></a>
#### MUS-SPEC-12-573A: Two wakes in one moment join into one waiting wake

- Precondition: A wake already ran for a task, and the minimum gap of 30 s has not passed.
- Action: Ask for two more wakes for the same task at the same moment, then let the gap pass.
- Expected result: One is waiting and the other is joined to it, with one timer. After the gap one follow-up run carries both reasons.
- Test: `packages/agent-app/tests/wake-queue-bughunt.test.ts::two simultaneous wakes inside the minimum gap coalesce into one waiting wake and one timer`
- Environment: Node test runner; real governance store in a temp folder; fake clock and fake delivery.
- Known gaps: Uses a fake clock and a fake delivery. It does not start a real agent run.
- Evidence: UNVERIFIED

<a id="mus-spec-12-573b"></a>
#### MUS-SPEC-12-573B: The minimum gap counts from when a delayed wake started

- Precondition: A wake started at 0 s, and a second one asked at 10 s that runs at 30 s.
- Action: Ask for a third wake at 31 s and move the clock forward.
- Expected result: The third wake does not run until 30 s after the second one started.
- Test: `packages/agent-app/tests/wake-queue-bughunt.test.ts::the minimum gap is measured from when a delayed wake actually started, not from when it was first requested`
- Environment: Node test runner; real governance store in a temp folder; fake clock and fake delivery.
- Known gaps: Uses a fake clock and a fake delivery.
- Evidence: UNVERIFIED

<a id="mus-spec-12-573c"></a>
#### MUS-SPEC-12-573C: A wake asked while a follow-up is starting joins that follow-up

- Precondition: A task that is running, with one deferred wake waiting for it.
- Action: The run ends and, in the same moment, another wake is asked for the task.
- Expected result: No second run starts. One follow-up run carries both reasons.
- Test: `packages/agent-app/tests/wake-queue-bughunt.test.ts::a wake asked for while a deferred follow-up is being started joins it instead of starting a second run`
- Environment: Node test runner; real governance store in a temp folder; fake clock and fake delivery.
- Known gaps: Uses a fake clock and a fake delivery.
- Evidence: UNVERIFIED

<a id="mus-spec-12-574a"></a>
#### MUS-SPEC-12-574A: Two check-outs of one task at once make one check-out

- Precondition: A task assigned to the user and a project bound to a repository.
- Action: Start the check-out twice at the same moment.
- Expected result: One start succeeds and the other is refused. There is one worktree, one chat and one check-out comment.
- Test: `packages/agent-app/tests/checkout-bughunt.test.ts::two simultaneous check-outs of one task make one worktree, one chat and one check-out post`
- Environment: Node test runner; fake Muster Server, in-memory SQLite and a fake git.
- Known gaps: The server and git are fakes. It does not click the Check out button.
- Evidence: UNVERIFIED

<a id="mus-spec-12-574b"></a>
#### MUS-SPEC-12-574B: A check-out by id and one by key at once make one check-out

- Precondition: A task with an id (t1) and a key (RAG-1).
- Action: Start a check-out by id and another by key at the same moment, then release and check out again.
- Expected result: Only one start succeeds and one worktree is made. After the release the task can be checked out again.
- Test: `packages/agent-app/tests/checkout-bughunt.test.ts::a check-out by id and one by key at the same time make one worktree`
- Environment: Node test runner; fake Muster Server, in-memory SQLite and a fake git.
- Known gaps: The server and git are fakes.
- Evidence: UNVERIFIED

<a id="mus-spec-12-574c"></a>
#### MUS-SPEC-12-574C: A release during a hand-back is refused

- Precondition: A checked-out task whose first turn is complete.
- Action: Start a hand-back and release the task before it finishes.
- Expected result: The release is refused with "being handed back". The hand-back finishes and posts one hand-back comment.
- Test: `packages/agent-app/tests/checkout-bughunt.test.ts::a release while a hand-back is under way is refused`
- Environment: Node test runner; fake Muster Server, in-memory SQLite and a fake git.
- Known gaps: The server and git are fakes.
- Evidence: UNVERIFIED

<a id="mus-spec-12-574d"></a>
#### MUS-SPEC-12-574D: Two hand-backs of one task at once push once

- Precondition: A checked-out task whose first turn is complete.
- Action: Start two hand-backs of the task at the same moment.
- Expected result: One succeeds and the other is refused. The branch is pushed once and one hand-back comment is posted.
- Test: `packages/agent-app/tests/checkout-bughunt.test.ts::two simultaneous hand-backs of one task push once and hand back once`
- Environment: Node test runner; fake Muster Server, in-memory SQLite and a fake git.
- Known gaps: The server and git are fakes.
- Evidence: UNVERIFIED

<a id="mus-spec-12-574e"></a>
#### MUS-SPEC-12-574E: A device name survives the check-out marker

- Precondition: Device names such as "Mac --> office", `a "quoted" & <b> name`, "x--&gt;y" and "&amp;quot;".
- Action: Write each into a check-out marker and read the marker back.
- Expected result: The device name that comes back is exactly the one that went in.
- Test: `packages/agent-app/tests/lease-marker-bughunt.test.ts::a device name with --> or entities survives the marker`
- Environment: Node test runner; no network.
- Known gaps: Unit test of the marker writer and reader. It does not post a real comment.
- Evidence: UNVERIFIED

<a id="mus-spec-12-447a"></a>
#### MUS-SPEC-12-447A: An idle check-out asks its owner what to do

- Precondition: A task checked out on this Mac and left alone, with the clock moving from two days to eight days and then a day more.
- Action: Check the stale check-outs and read the Inbox items, then press Keep, Release or Hand back.
- Expected result: At two days there is nothing. At eight days there is exactly one Needs-you item for the check-out ("No activity for 8 days") and one note on the server task that says "Idle for 8 days"; checking again does not add another note or item. Keep clears the item (a later quiet stretch brings it back with its own note), Release clears it and puts the task back, Hand back clears it. Activity in another chat of the same worktree means no note and no item. Nothing is handed back or released by itself.
- Test: `packages/agent-app/tests/checkout-service.test.ts::#447 a check-out idle for days becomes ONE Needs-you item with how long, one server note, and Keep, Release and Hand back each do what they say`
- Environment: Node test runner; the checkout service with a fake server and a movable clock.
- Known gaps: The Inbox row buttons and the merge into the Inbox list are not driven here; they call the same Keep, Release and Hand back service methods.
- Evidence: UNVERIFIED

### Switching org and reading My work

<a id="mus-spec-12-556a"></a>
#### MUS-SPEC-12-556A: A slower workspace read from before an org switch cannot bring the old org back

- Precondition: The Hub has started a workspace read for the old org, and the user switches org, which starts a second read.
- Action: The newer read finishes first, then the older read finishes.
- Expected result: The Hub keeps the newer org's workspace. The older read is dropped and does not bring the old org's projects and tasks back.
- Test: `packages/agent-app/tests/hub-store-race.tsx::a slower workspace read from before an org switch does not overwrite the newer one`
- Environment: Node, the real hub store and a fake bridge whose reads are finished by the test; no server.
- Known gaps: Drives the store, not a mounted Hub page, so what is drawn is not checked.
- Evidence: UNVERIFIED

<a id="mus-spec-12-556b"></a>
#### MUS-SPEC-12-556B: A slower My work read from before an org switch cannot overwrite the newer one

- Precondition: My work has started a read, and a second read is started right after (as happens after an org switch).
- Action: The second read finishes first, then the first read finishes with older data.
- Expected result: A component showing My work still shows the newer data. The older read is dropped.
- Test: `packages/agent-app/tests/hub-store-race.tsx::a slower My work read from before an org switch does not overwrite the newer one`
- Environment: Node, linkedom, a probe component using the real My work store, and a fake bridge whose reads are finished by the test; no server.
- Known gaps: Uses a small probe component, not the My work page itself.
- Evidence: UNVERIFIED

<a id="mus-spec-12-556c"></a>
#### MUS-SPEC-12-556C: A failed org switch is reported and the page stays where it was

- Precondition: The user opens a task or a project that belongs to another org, and switching to that org fails with "server unreachable".
- Action: Open the task, then open the project.
- Expected result: Both calls end normally with no unhandled error. The Hub does not move to the task or project. An error notice shows the reason.
- Test: `packages/agent-app/tests/org-open-failure.tsx::a failed org switch is reported and the page stays where it was`
- Environment: Node and a fake bridge that fails the org switch; no server.
- Known gaps: Checks the store and the notice list; the notice is not drawn. The handler that opens a task from a chat link is not run.
- Evidence: UNVERIFIED

<a id="mus-spec-12-556d"></a>
#### MUS-SPEC-12-556D: My work offers Retry after a failed read

- Precondition: The My work page is open and its first read fails.
- Action: The page shows "Your work could not be read". Click Retry.
- Expected result: A Retry button is on the page. Clicking it reads again, and the error goes away when the read works.
- Test: `packages/agent-app/tests/my-work-retry-dom.tsx::My work offers Retry after a failed read, and Retry reads again`
- Environment: Node and linkedom: a DOM suite with the real page and a fake bridge; no server.
- Known gaps: None known.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1244a"></a>
#### MUS-SPEC-12-1244A: A member refused by the role check sees My work as not part of their role

- Precondition: The app is connected to a hosted server and the signed-in member's role may not run organisation commands, so the server answers orgs.work with 403 "forbidden".
- Action: Open My work, then let workspace and checkout events arrive.
- Expected result: The page says "Not part of your role". There is no "could not be read" error and no Retry button, the organisations block stays out of the sidebar, and orgs.work is read once, not again on each event.
- Test: `packages/agent-app/tests/my-work-forbidden-dom.tsx::a member refused by the role check sees My work as not part of their role, with no error, no Retry and no repeat reads`
- Environment: Node and linkedom: a DOM suite with the real page and sidebar and a fake bridge that rejects with the runtime's forbidden code; no server.
- Known gaps: The Organisations card in Settings still shows the raw refusal for a member.
- Evidence: UNVERIFIED

### Org avatars

<a id="mus-spec-12-557a"></a>
#### MUS-SPEC-12-557A: An org avatar shows the whole first character of the name

- Precondition: Orgs named "🚀 Launch", "  ragnar", "𝔸lpha" and "   " (spaces only).
- Action: Render the org avatar for each name.
- Expected result: The avatar shows 🚀, R, 𝔸 and ?. An emoji is never cut in half into a broken character.
- Test: `packages/agent-app/tests/org-avatar-emoji.tsx::an org avatar shows the whole first emoji or character of the name`
- Environment: Node and react-dom/server: the real OrgAvatar component rendered to markup; no server.
- Known gaps: Renders to static markup, so colour and size are not checked.
- Evidence: UNVERIFIED

### Hub pages that recover from stale or failed states

<a id="mus-spec-12-558a"></a>
#### MUS-SPEC-12-558A: The Inbox shows what is left when the chosen group is empty

- Precondition: The Inbox has two items in groups Alpha and Beta, and the user has chosen the group Alpha.
- Action: The Alpha item is resolved, so only the Beta item is left, and the Inbox is drawn again.
- Expected result: The Inbox shows the Beta item. It does not stay empty behind a Group control that is hidden because only one group is left.
- Test: `packages/agent-app/tests/inbox-group-stale-dom.tsx::the Inbox shows the remaining items when the chosen group has none left`
- Environment: Node and linkedom: a DOM suite with the real InboxPage; no server.
- Known gaps: Does not click the Group menu back to Everything; only the fall-back is checked.
- Evidence: UNVERIFIED

<a id="mus-spec-12-558b"></a>
#### MUS-SPEC-12-558B: Archive and delete confirmations offer Try again when the impact check fails

- Precondition: The user opens the archive confirmation for a project, and the first impact check fails with "busy".
- Action: Click Try again.
- Expected result: The error is shown with a Try again button. After the click the impact check runs again and the impact list appears.
- Test: `packages/agent-app/tests/project-confirm-retry-dom.tsx::archive confirmation offers Try again after a failed impact check`
- Environment: Node and linkedom: a DOM suite with the real ConfirmProjectAction and a fake bridge; no server.
- Known gaps: Only the archive action is run; delete uses the same dialog code.
- Evidence: UNVERIFIED

<a id="mus-spec-12-558c"></a>
#### MUS-SPEC-12-558C: A rejected check-out setting is put back to the saved value

- Precondition: The Local checkouts card in Settings shows a quiet-hours value of 8, and the runtime rejects any value above 720.
- Action: Type 9999 in the field and leave it.
- Expected result: The runtime's error is reported and the field goes back to the saved 8. It does not keep showing 9999 as if saved.
- Test: `packages/agent-app/tests/checkout-settings-reject-dom.tsx::a quiet-hours value the runtime rejects is replaced by the saved value`
- Environment: Node and linkedom: a DOM suite with the real LocalCheckoutsCard and a fake bridge; no server.
- Known gaps: Only the quiet-hours field is run; the device-name field uses the same recovery code.
- Evidence: UNVERIFIED

### Work shortcuts

<a id="mus-spec-12-560c"></a>
#### MUS-SPEC-12-560C: Single-key work shortcuts work on non-Latin keyboard layouts

- Precondition: The work screens are open and no text field has focus. The keyboard layout is Russian, where the physical C key types "с", G types "п" and I types "ш".
- Action: Press the physical C key; then the physical G key followed by the physical I key. Then press a key that types "j" while on the physical C position (a Latin layout such as Dvorak).
- Expected result: C starts a new task. G then I goes to the Inbox. On the Latin layout, the typed letter wins, so the "j" key moves to the next row and does not start a new task.
- Test: `packages/agent-app/tests/wave3-nav.test.ts::single-key shortcuts follow the physical letter on non-Latin layouts`
- Environment: Node test runner; no UI and no network.
- Known gaps: Unit test of the shortcut resolver with key event objects, not real key presses in a window. The resolver's use in the screens is not driven.
- Evidence: UNVERIFIED

<a id="mus-spec-12-572a"></a>
#### MUS-SPEC-12-572A: A task priority named like an object key is ignored

- Precondition: A workspace with one project and a fake command channel.
- Action: Create a task whose priority is constructor, toString, __proto__ or hasOwnProperty.
- Expected result: Each task is still created, and none of them carries a priority.
- Test: `packages/agent-app/tests/protocol-bughunt.test.ts::creating a task ignores a priority that is an Object.prototype key`
- Environment: Node test runner; no network.
- Known gaps: The command channel is fake. It does not use the New task form.
- Evidence: UNVERIFIED

<a id="mus-spec-12-673a"></a>
#### MUS-SPEC-12-673A: Check-out names the branch when a tag has the same name

- Precondition: A repository on branch release with a tag also named release.
- Action: Ask check-out for the current branch name.
- Expected result: The answer is release, not heads/release.
- Test: `packages/agent-app/tests/branch-tag-same-name.test.ts::checkout and memory name the branch when a tag shares its name`
- Environment: Node test runner; git on PATH; a real repository in a temp folder.
- Known gaps: Tests the git helper. It does not run a full check-out. The same test covers memory (MUS-SPEC-11-673A).
- Evidence: UNVERIFIED

<a id="mus-spec-12-673b"></a>
#### MUS-SPEC-12-673B: A detached HEAD gives a short commit id, and memory records no branch

- Precondition: A repository whose HEAD is detached.
- Action: Ask check-out for the branch name and read the memory evidence.
- Expected result: Check-out answers with the short commit id. Memory has a head commit and no branch.
- Test: `packages/agent-app/tests/branch-tag-same-name.test.ts::a detached HEAD: checkout falls back to the short sha, memory records no branch`
- Environment: Node test runner; git on PATH; a real repository in a temp folder.
- Known gaps: On main this file fails to load because readRepoEvidence is not exported, so the red result comes from that; the check-out half answered HEAD on main.
- Evidence: UNVERIFIED

<a id="mus-spec-12-398a"></a>
#### MUS-SPEC-12-398A: A project with zero tasks does not claim work is in progress

- Precondition: A project has zero tasks and its default state is in_progress.
- Action: Open the project list.
- Expected result: The row shows zero tasks without an in-progress badge.
- Test: `packages/agent-app/tests/ui-sweep-dom.tsx::a project with zero tasks does not claim work is in progress`
- Environment: Node and linkedom with the real renderer and a fixture bridge; responsive navigation uses a window media-query fixture. No desktop app or network.
- Known gaps: Does not exercise a live provider or imported history database. Visual layout is checked separately in a browser harness.
- Evidence: UNVERIFIED

### Multica workspaces, issues and check-out

<a id="mus-spec-12-890a"></a>
#### MUS-SPEC-12-890A: A Multica workspace shows its projects and issues

- Precondition: A connected Multica server with two workspaces; Acme has one project, three issues (one assigned to an agent, one to you, one unassigned), a label and an agent’s comment.
- Action: Read the Projects snapshot, then open the first issue.
- Expected result: Both workspaces are listed as orgs and Acme is shown. The project Website lists two issues, both open. Each issue has its Multica key, status and priority (urgent reads as Critical, none as Low), its assignee by name (Dev Agent, You, or none) and its labels. The workspace members can be assigned. The issue opens with its description and the agent’s comment, its mention shown in Muster’s own link form. Every issue call names its workspace in X-Workspace-ID.
- Test: `packages/agent-app/tests/multica-integration.test.ts::a Multica workspace shows its projects and issues on the Projects pages, and an issue opens with its description and comments`
- Environment: Node test runner; the runtime’s paperclip handlers; a fake Multica server on loopback HTTP.
- Known gaps: The Projects pages render these rows through the same components as other servers; no DOM suite renders a Multica issue page here. Multica runs, inbox items and squads are not read.
- Evidence: UNVERIFIED

<a id="mus-spec-12-890b"></a>
#### MUS-SPEC-12-890B: Acting on a Multica issue

- Precondition: A connected Multica server and its snapshot read.
- Action: Create an issue in a project with a priority and an agent; change another issue’s status and priority; assign it to a person, then an agent; comment with a mention; then try to assign it to an agent the server refuses.
- Expected result: The new issue is created with Multica’s own fields (title, status, description, priority high, project_id, assignee_type agent and assignee_id) and gets the next key. Status and priority are sent as Multica values (Critical as urgent) and the returned issue is the server’s answer. A person is assigned as a member by user id and an agent as an agent. The mention is sent as mention://agent/ so Multica wakes the agent. The refused assignment fails with Multica’s own sentence and code (403), and the issue keeps its assignee.
- Test: `packages/agent-app/tests/multica-integration.test.ts::acting on a Multica issue sends Multica’s own fields, keeps the server’s answer, and shows a refusal in the server’s words`
- Environment: Node test runner; the runtime’s paperclip handlers; a fake Multica server on loopback HTTP.
- Known gaps: Custom statuses are read by their lifecycle category but cannot be picked from Muster. Editing a title or description is not covered.
- Evidence: UNVERIFIED

<a id="mus-spec-12-890c"></a>
#### MUS-SPEC-12-890C: Working a Multica issue from a chat

- Precondition: A connected Multica server; an issue in the Website project assigned to you; the project bound to a plain folder on this computer.
- Action: Plan and start the check-out, change a file, then hand it back to the QA agent with a summary.
- Expected result: The plan shows the issue is yours, in Acme’s Website project. Check-out starts a Muster chat, moves the issue to in_progress, keeps it assigned to you, and posts the check-out comment. Hand-back moves it to in_review (done stays with a person, as Multica’s own agents do), assigns it to the QA agent, and posts the hand-back summary with the agent mentioned as mention://agent/, so Multica wakes it. No request goes to document or cost-event routes, the token goes only to that server, and every call names the issue’s workspace.
- Test: `packages/agent-app/tests/multica-integration.test.ts::working a Multica issue from a chat: check-out moves it to in_progress with a comment, hand-back moves it to in_review for the reviewer with a summary that mentions them`
- Environment: Node test runner; the real check-out service and store with SQLite in memory, a fake git and chat port, a plain temp folder, and a fake Multica server on loopback HTTP.
- Known gaps: Multica has no lease or lock: the check-out lease is Muster’s own comment marker, so two computers are kept apart only by that marker. The local work log document and cost events are not sent, because Multica has no such routes. Muster is not registered as a Multica runtime, so Multica cannot dispatch an issue to Muster.
- Evidence: UNVERIFIED

<a id="mus-spec-12-890d"></a>
#### MUS-SPEC-12-890D: A Multica server is called Multica

- Precondition: The workspace snapshot comes from a Multica server (kind multica) with the Acme workspace, one project and one issue; the sidebar lists the Acme org.
- Action: Open the issue, then the project, then the Projects list, then the sidebar.
- Expected result: The hub top bar reads “Multica · Acme”. The issue’s source badge and the project’s badge say Multica, and neither page says Muster Server anywhere. The Projects list groups the project under “Acme · Multica”. The sidebar org row’s tooltip reads “Acme · Multica · projects.acme.example”.
- Test: `packages/agent-app/tests/multica-labels-dom.tsx::a Multica server is called Multica in the top bar, on an issue, on a project, in the Projects list and on the sidebar org`
- Environment: DOM suite (linkedom) rendering the real components with a stubbed bridge.
- Known gaps: The snapshot is stubbed; MUS-SPEC-12-890A checks the runtime marks a Multica snapshot with its kind. The Inbox, Roster and Dashboard use the same name helper but are not opened here.
- Evidence: UNVERIFIED

<a id="mus-spec-12-890e"></a>
#### MUS-SPEC-12-890E: Paperclip keeps the Muster Server name

- Precondition: The same snapshot, marked as coming from a Paperclip server.
- Action: Open the issue.
- Expected result: The top bar reads “Muster Server · Acme” and the issue’s source badge says Muster Server; nothing says Multica.
- Test: `packages/agent-app/tests/multica-labels-dom.tsx::a Paperclip-backed connection keeps the Muster Server name`
- Environment: DOM suite (linkedom) rendering the real components with a stubbed bridge.
- Known gaps: A Muster Server connection uses the same default and is not opened separately.
- Evidence: UNVERIFIED

<a id="mus-spec-12-948a"></a>
#### MUS-SPEC-12-948A: project dashboard tiles open the current project roster and tasks

- Precondition: An open dashboard and a workspace snapshot with tasks, agents and unpriced turns.
- Action: Navigate through the dashboard, change scope and refresh the ledger.
- Expected result: The cards show the project scope and the checked time. The roster and task tiles open the matching project tab.
- Test: `packages/agent-app/tests/projects-parity-components.tsx::project dashboard tiles open the current project roster and tasks`
- Environment: Renderer with a controlled desktop bridge.
- Known gaps: No remote server requests.
- Evidence: UNVERIFIED

<a id="mus-spec-12-948b"></a>
#### MUS-SPEC-12-948B: switching dashboards never shows another project’s ledger results

- Precondition: An open dashboard and a workspace snapshot with tasks, agents and unpriced turns.
- Action: Navigate through the dashboard, change scope and refresh the ledger.
- Expected result: The previous spend and history disappear before the next project responds. Failed requests display Unavailable and let the reader retry.
- Test: `packages/agent-app/tests/projects-parity-components.tsx::switching dashboards never shows another project’s ledger results`
- Environment: Renderer with a controlled desktop bridge.
- Known gaps: No remote server requests.
- Evidence: UNVERIFIED

<a id="mus-spec-12-982a"></a>
#### MUS-SPEC-12-982A: a local task delegation separates draft, assignment and start

- Precondition: An existing local task can be assigned to one of two active agents.
- Action: Review the task, change its owner and start the reviewed revision.
- Expected result: Opening and saving a draft do not assign or start. Assignment saves the owner, then an explicit start uses the reviewed revision.
- Test: `packages/agent-app/tests/finishing-919.browser.tsx::a local task delegation separates draft, assignment and start`
- Environment: Chrome with a controlled task and roster.
- Known gaps: Hosted execution is independent of local delegation.
- Evidence: UNVERIFIED

<a id="mus-spec-12-982b"></a>
#### MUS-SPEC-12-982B: a reviewed task cannot start after its owner changed

- Precondition: An existing local task can be assigned to one of two active agents.
- Action: Review the task, change its owner and start the reviewed revision.
- Expected result: An old review cannot create a run. A fresh review starts one run in a separate worktree.
- Test: `packages/agent-app/tests/project-dispatch.test.ts::a reviewed task cannot start after its owner changed`
- Environment: Local service and a temporary Git repository with a scripted provider.
- Known gaps: Hosted execution is independent of local delegation.
- Evidence: UNVERIFIED

<a id="mus-spec-12-983a"></a>
#### MUS-SPEC-12-983A: Render local task reports in place

- Precondition: A local task has a report fence in a user example and in a linked run response.
- Action: Open its conversation.
- Expected result: Only the linked answer uses the report renderer. The user example remains a code block.
- Test: `packages/agent-app/tests/finishing-919.browser.tsx::local agent reports render inside task replies while user examples stay source`
- Environment: Browser with controlled task data.
- Known gaps: Page contents are verified separately in Electron.
- Evidence: UNVERIFIED

<a id="mus-spec-12-984a"></a>
#### MUS-SPEC-12-984A: Keep one live decision across tasks and Inbox

- Precondition: A local project agent requests command approval.
- Action: Open its Inbox entry and task, respond once and wait for completion.
- Expected result: The Inbox shows one approval bound to the task request. The task names the waiting chat. After the decision both release the pending request and the task enters review.
- Test: `packages/agent-app/tests/project-dispatch.test.ts::a task approval has one live identity from Inbox to decision and becomes a review`
- Environment: Local runtime, scripted provider, temporary repository.
- Known gaps: Remote hosts have their own approval actions.
- Evidence: UNVERIFIED

<a id="mus-spec-12-984b"></a>
#### MUS-SPEC-12-984B: Show the file being approved

- Precondition: A file request carries a long worktree path.
- Action: View the request at 320px.
- Expected result: The full path, including the final filename, fits without horizontal clipping. Every decision is visible.
- Test: `packages/agent-app/tests/finishing-919.browser.tsx::file approvals show the complete path and all decision controls in a narrow task`
- Environment: Real browser at desktop and reduced motion settings.
- Known gaps: Platform-specific path display conventions.
- Evidence: UNVERIFIED

<a id="mus-spec-12-994a"></a>
#### MUS-SPEC-12-994A: project home shows the current work and reporting line without fetching historical charts

- Precondition: An open local workspace has a team and assigned work.
- Action: Open the relevant section and use its navigation and disclosure controls.
- Expected result: The task, team and reporting line appear immediately. A historical read occurs only on explicit expansion. Project settings filter to the matching section.
- Test: `packages/agent-app/tests/projects-parity-components.tsx::project home shows the current work and reporting line without fetching historical charts`
- Environment: Renderer workflow with a controlled workspace.
- Known gaps: Visual fit is checked separately in Electron.
- Evidence: UNVERIFIED

<a id="mus-spec-12-993a"></a>
#### MUS-SPEC-12-993A: one reviewed team plan runs only its assignments and waits for verified evidence

- Precondition: A local project has a lead, two specialists and independent pending work. Automatic dispatch is off.
- Action: Queue two assignments, retry the request and verify each result in turn.
- Expected result: The team runs once, unrelated tasks stay idle, and the lead receives reviewed findings only after all dependencies are verified.
- Test: `packages/agent-app/tests/wave1-identity.test.ts::one reviewed team plan runs only its assignments and waits for verified evidence`
- Environment: Local project service and scripted agent.
- Known gaps: Live model quality varies.
- Evidence: UNVERIFIED

<a id="mus-spec-12-993b"></a>
#### MUS-SPEC-12-993B: preview assignments on project home before starting a team

- Precondition: A project has a lead and a report.
- Action: Open the team plan and cancel.
- Expected result: The named lead and specialist are editable before launch. Closing the plan starts no work.
- Test: `packages/agent-app/tests/projects-parity-components.tsx::preview assignments on project home before starting a team`
- Environment: Project renderer.
- Known gaps: Device layout checked separately.
- Evidence: UNVERIFIED

<a id="mus-spec-12-997a"></a>
#### MUS-SPEC-12-997A: project workspace offers scoped review, test browsing and terminal selection

- Precondition: A local project has a folder with no chats.
- Action: Open the tool picker on the dashboard, inspect its conversation target, then dismiss it.
- Expected result: Open the workspace without leaving the project. Show its folder and avoid starting an unrelated shell.
- Test: `packages/agent-app/tests/projects-parity-components.tsx::project workspace offers scoped review, test browsing and terminal selection`
- Environment: Project renderer.
- Known gaps: Native views checked separately in Electron.
- Evidence: UNVERIFIED

<a id="mus-spec-12-999a"></a>
#### MUS-SPEC-12-999A: tag two project agents and get both answers in the original chat

- Precondition: A local project chat has two roster agents.
- Action: Address both and reopen the original conversation.
- Expected result: Only tagged agents run. Retrying the same message creates no duplicates and both replies retain their agent identity.
- Test: `packages/agent-app/tests/wave1-identity.test.ts::tag two project agents and get both answers in the original chat`
- Environment: Local project service with scripted agents.
- Known gaps: Hosted model responses vary.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1007a"></a>
#### MUS-SPEC-12-1007A: restart repairs a missing group reply without resending or duplicating committed answers

- Precondition: Two addressed agents finish and the process exits before recording delivery.
- Action: Restart after one committed answer and one missing answer.
- Expected result: Both original authors appear exactly once, without another attempt.
- Test: `packages/agent-app/tests/wave1-identity.test.ts::restart repairs a missing group reply without resending or duplicating committed answers`
- Environment: Local service with two real SQLite databases and a scripted provider.
- Known gaps: Simulated interruption at the persistence boundary.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1010b"></a>
#### MUS-SPEC-12-1010B: a named assistant remembers its responsibilities without changing ordinary conversations

- Precondition: One assistant and an unrelated conversation use the same provider.
- Action: Define the assistant’s job and send to both.
- Expected result: Only the assistant receives its name and scope. A normal chat cannot be assigned assistant instructions.
- Test: `packages/agent-app/tests/wave1-identity.test.ts::a named assistant remembers its responsibilities without changing ordinary conversations`
- Environment: Local service, scripted provider.
- Known gaps: Model compliance varies.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1064c"></a>
#### MUS-SPEC-12-1064C: a manager delegates through a lead, joins parallel work and gets a single report back

- Precondition: A lead has permission to assign tasks and two specialists.
- Action: Delegate from a manager through the lead and retry the original message.
- Expected result: Join both returns, keep specialist instructions separate and report once to the manager.
- Test: `packages/agent-app/tests/group-delegation.test.ts::a manager delegates through a lead, joins parallel work and gets a single report back`
- Environment: Local test harness with controlled inputs.
- Known gaps: Live accounts and packaged releases require separate testing.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1064d"></a>
#### MUS-SPEC-12-1064D: an agent without assignment rights cannot use a chat mention to dispatch a report

- Precondition: An agent has no assignment rights.
- Action: Return a message requesting work from a teammate.
- Expected result: Report a blocker without creating a new assignment.
- Test: `packages/agent-app/tests/group-delegation.test.ts::an agent without assignment rights cannot use a chat mention to dispatch a report`
- Environment: Local test harness with controlled inputs.
- Known gaps: Live accounts and packaged releases require separate testing.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1064e"></a>
#### MUS-SPEC-12-1064E: a sequential review starts after the source result and returns to the lead

- Precondition: A lead assigns research followed by review.
- Action: Complete the research and inspect the review and manager prompts.
- Expected result: The reviewer gets the findings and applies its own negative test instructions.
- Test: `packages/agent-app/tests/group-delegation.test.ts::a sequential review starts after the source result and returns to the lead`
- Environment: Local test harness with controlled inputs.
- Known gaps: Live accounts and packaged releases require separate testing.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1064f"></a>
#### MUS-SPEC-12-1064F: a failed worker prevents dependent review and reports a blocker to the manager

- Precondition: A worker has a downstream reviewer.
- Action: Simulate a worker failure.
- Expected result: Skip the dependent step and report the blocker to the lead.
- Test: `packages/agent-app/tests/group-delegation.test.ts::a failed worker prevents dependent review and reports a blocker to the manager`
- Environment: Local test harness with controlled inputs.
- Known gaps: Live accounts and packaged releases require separate testing.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1225a"></a>
#### MUS-SPEC-12-1225A: a team message with no named agent is refused and creates no task

- Precondition: A project chat has a lead and a second agent on its roster.
- Action: Send a team message with an empty recipient list and no lead hand-off, then send the same text with an explicit lead hand-off.
- Expected result: The first send is refused with "Name an agent", no task, no timeline row and no provider call. The explicit hand-off creates one task owned by the lead.
- Test: `packages/agent-app/tests/group-delegation.test.ts::a team message with no named agent is refused and creates no task`
- Environment: Local test harness with controlled inputs.
- Known gaps: No visible "hand to lead" control exists yet; the hand-off is tested at the protocol level only.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1066c"></a>
#### MUS-SPEC-12-1066C: an explicit lead hand-off routes to its lead while untagged messages, direct mentions and child runs stay independent

- Precondition: The user opens a team chat.
- Action: Send without tags, hand the message to the lead, mix the lead hand-off with a named agent, tag a specialist and switch leads, then retry the hand-off.
- Expected result: The untagged send is refused. The hand-off reaches the lead, a mixed request is refused, the tagged send reaches the specialist, and the retry never duplicates a ticket.
- Test: `packages/agent-app/tests/group-delegation.test.ts::an explicit lead hand-off routes to its lead while untagged messages, direct mentions and child runs stay independent`
- Environment: Local test harness with controlled inputs.
- Known gaps: Live accounts and packaged releases require separate testing.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1063b"></a>
#### MUS-SPEC-12-1063B: a project reply retains the sender identity after a roster rename

- Precondition: A teammate responds to a tagged task.
- Action: Rename the member.
- Expected result: The reply remains linked by immutable roster identity.
- Test: `packages/agent-app/tests/wave1-identity.test.ts::a project reply retains the sender identity after a roster rename`
- Environment: Local test harness with controlled inputs.
- Known gaps: Live accounts and packaged releases require separate testing.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1064a"></a>
#### MUS-SPEC-12-1064A: final handoff lines parse only eligible agents and explicit sequential routes

- Precondition: A manager has eligible direct reports.
- Action: Parse terminal assignment lines and quoted examples.
- Expected result: Recognize explicit assignments only and refuse ambiguous or cyclic targets.
- Test: `packages/agent-app/tests/group-routing.test.ts::final handoff lines parse only eligible agents and explicit sequential routes`
- Environment: Local test harness with controlled inputs.
- Known gaps: Live accounts and packaged releases require separate testing.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1065b"></a>
#### MUS-SPEC-12-1065B: sidebar task rows keep the ticket target separate from the validated assignee avatar control

- Precondition: An assigned task is visible in the project sidebar.
- Action: Inspect the task and assignee actions.
- Expected result: Give the ticket title and the assigned agent separate targets.
- Test: `packages/agent-app/tests/sidebar-agent-tree.test.ts::sidebar task rows keep the ticket target separate from the validated assignee avatar control`
- Environment: Local test harness with controlled inputs.
- Known gaps: Live accounts and packaged releases require separate testing.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1065a"></a>
#### MUS-SPEC-12-1065A: task evidence shows real linked runs, files, tests and agent navigation

- Precondition: A task has a known run and a changed file.
- Action: Open the agent, recorded file and run.
- Expected result: Route to the correct identity and baseline and distinguish test commands from tests.
- Test: `packages/agent-app/tests/task-evidence.tsx::task evidence shows real linked runs, files, tests and agent navigation`
- Environment: Local test harness with controlled inputs.
- Known gaps: Live accounts and packaged releases require separate testing.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1066b"></a>
#### MUS-SPEC-12-1066B: selects an explicit or uniquely responsible active lead and skips blocked identities

- Precondition: A reporting hierarchy has a manager and direct reports.
- Action: Resolve explicit, ambiguous, paused and cyclic reporting lines.
- Expected result: Never choose a blocked or ambiguous identity.
- Test: `packages/agent-app/tests/project-lead.test.ts::selects an explicit or uniquely responsible active lead and skips blocked identities`
- Environment: Local test harness with controlled inputs.
- Known gaps: Live accounts and packaged releases require separate testing.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1066a"></a>
#### MUS-SPEC-12-1066A: ordinary project follow-ups stay in the active chat

- Precondition: A project resolves a lead agent.
- Action: Send a presentation request and follow up without selecting an agent.
- Expected result: Ordinary messages stay in the active chat. Only selected agent mentions delegate.
- Test: `packages/agent-app/tests/composer-s3a-components.tsx::ordinary project follow-ups stay in the active chat`
- Environment: Local test harness with controlled inputs.
- Known gaps: Live accounts and packaged releases require separate testing.
- Evidence: local; cd packages/agent-app && bash ~/.muster-work/review/1222/run.sh draft-project-lead-dom composer-s3a-components; exit 0; 8 passed, 0 failed, 0 skipped; commit 34031d4d253491e92b4cc8e9f5be124bc95fdc55

<a id="mus-spec-12-1064b"></a>
#### MUS-SPEC-12-1064B: group thread shows a compact reply count and expands linked stages

- Precondition: Two requests have different reply chains.
- Action: Open the requested thread and select a sender.
- Expected result: Only matching replies appear and the sender opens by member ID.
- Test: `packages/agent-app/tests/group-thread.tsx::group thread shows a compact reply count and expands linked stages`
- Environment: Local test harness with controlled inputs.
- Known gaps: Live accounts and packaged releases require separate testing.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1065c"></a>
#### MUS-SPEC-12-1065C: ticket evidence opens the original code after later edits and refuses mismatched requests

- Precondition: A project task has a ledger entry with before and after Git objects.
- Action: Modify the working file again and open the recorded file from the original ticket.
- Expected result: Return the two recorded versions only and reject unrelated chats, projects and paths.
- Test: `packages/agent-app/tests/task-recorded-file.test.ts::ticket evidence opens the original code after later edits and refuses mismatched requests`
- Environment: Local test harness with controlled inputs.
- Known gaps: Live accounts and packaged releases require separate testing.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1068a"></a>
#### MUS-SPEC-12-1068A: a paused lead returns all parallel findings and one blocker to the next manager

- Precondition: Two specialists are working for the same lead.
- Action: Pause the lead before either returns.
- Expected result: Both findings reach the next manager together with one blocker and no repeated assignments.
- Test: `packages/agent-app/tests/group-delegation.test.ts::a paused lead returns all parallel findings and one blocker to the next manager`
- Environment: Local test harness with controlled inputs.
- Known gaps: Live accounts and packaged releases require separate testing.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1068b"></a>
#### MUS-SPEC-12-1068B: recovering a team after the summary commits restores missing replies without dispatching any agent twice

- Precondition: A team has finished work and saved a manager summary.
- Action: Simulate a missing timeline delivery, restart the service and resend the request ID.
- Expected result: Restore the missing reply without any repeated execution or duplicate ticket.
- Test: `packages/agent-app/tests/group-delegation.test.ts::recovering a team after the summary commits restores missing replies without dispatching any agent twice`
- Environment: Local test harness with controlled inputs.
- Known gaps: Live accounts and packaged releases require separate testing.
- Evidence: UNVERIFIED

### Task coordination and recovery (#1081)

<a id="mus-spec-12-1081f"></a>
#### MUS-SPEC-12-1081F: Heartbeat failure

- Precondition: A slow start holds a claim.
- Action: Renewal fails with a locked database.
- Expected result: The timer stops, the failure is shown in activity and the late start is refused.
- Test: `packages/agent-app/tests/task-coordination.test.ts::a failing lease heartbeat is contained, surfaced, stops renewing and blocks the late start`
- Environment: Temporary SQLite store with injected failures.
- Known gaps: Failures are injected, not produced by a real disk or lock.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1081g"></a>
#### MUS-SPEC-12-1081G: Shutdown during start

- Precondition: A slow start is in flight.
- Action: Dispose the scheduler and close the ledger.
- Expected result: No timer fires or writes afterwards and nothing is reported as failed.
- Test: `packages/agent-app/tests/task-coordination.test.ts::shutting down during a slow start stops the heartbeat and never touches the closed ledger`
- Environment: Temporary SQLite store with injected failures.
- Known gaps: Failures are injected, not produced by a real disk or lock.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1081h"></a>
#### MUS-SPEC-12-1081H: Receipt error

- Precondition: A run was accepted.
- Action: The receipt write fails.
- Expected result: The start still counts and a retry sends nothing again.
- Test: `packages/agent-app/tests/task-coordination.test.ts::a receipt write error after the run was accepted neither fails the start nor allows a duplicate`
- Environment: Temporary SQLite store with injected failures.
- Known gaps: Failures are injected, not produced by a real disk or lock.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1081e"></a>
#### MUS-SPEC-12-1081E: Independent review

- Precondition: A lead repeats an identical invoice route.
- Action: Send the request and replay it.
- Expected result: One analyst, one reviewer and one report.
- Test: `packages/agent-app/tests/group-delegation.test.ts::a repeated invoice handoff keeps one independent review`
- Environment: Local service and scripted provider.
- Known gaps: Exact routes only.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1081a"></a>
#### MUS-SPEC-12-1081A: Shared capacity

- Precondition: Two project slots are available.
- Action: A second dispatcher takes one during admission.
- Expected result: Only one more start is allowed.
- Test: `packages/agent-app/tests/task-coordination.test.ts::two dispatchers sharing one ledger never exceed the project limit or start a refund check twice`
- Environment: Temporary SQLite stores.
- Known gaps: Local scheduling only.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1081b"></a>
#### MUS-SPEC-12-1081B: Slow start

- Precondition: A start takes longer than its lease.
- Action: A second scheduler checks the queue.
- Expected result: The first start remains exclusive.
- Test: `packages/agent-app/tests/task-coordination.test.ts::a slow start keeps its claim while its dispatcher is alive, so a second dispatcher does not repeat the handoff`
- Environment: Temporary SQLite store.
- Known gaps: Requires a responsive event loop.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1081c"></a>
#### MUS-SPEC-12-1081C: Takeover

- Precondition: An invoice claim is abandoned before chat linkage.
- Action: Advance time and attempt a late start during takeover.
- Expected result: Only the replacement can link a chat.
- Test: `packages/agent-app/tests/task-coordination.test.ts::a dispatcher that dies mid-start is recovered once after its claim expires and expired claims are cleared`
- Environment: Synthetic clock and SQLite.
- Known gaps: Simulated process loss.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1081d"></a>
#### MUS-SPEC-12-1081D: Acceptance

- Precondition: One start succeeds and another fails before acceptance.
- Action: Reopen the ledger and retry.
- Expected result: Only failed work retries until an explicit edit.
- Test: `packages/agent-app/tests/task-coordination.test.ts::a handoff the provider already accepted is not delivered again for the same revision, but a failed start can be retried`
- Environment: Synthetic dispatch adapter.
- Known gaps: Cannot infer unacknowledged provider effects.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1069a"></a>
#### MUS-SPEC-12-1069A: a project specialist rejects a missed negative path and only the reviewed revision reaches the team

- Precondition: A specialist and a human must review a team task.
- Action: Reject the draft, revise, then approve both stages.
- Expected result: Only the reviewed revision reaches the group.
- Test: `packages/agent-app/tests/team-review-loop.test.ts::a project specialist rejects a missed negative path and only the reviewed revision reaches the team`
- Environment: Local test harness with controlled inputs.
- Known gaps: Live accounts and packaged releases require separate testing.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1069b"></a>
#### MUS-SPEC-12-1069B: a missing reviewer model escalates without substituting the project default

- Precondition: The configured reviewer model is missing.
- Action: Submit work for review.
- Expected result: Escalate without using another provider.
- Test: `packages/agent-app/tests/team-review-loop.test.ts::a missing reviewer model escalates without substituting the project default`
- Environment: Local test harness with controlled inputs.
- Known gaps: Live accounts and packaged releases require separate testing.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1080a"></a>
#### MUS-SPEC-12-1080A: a team ticket shows its owner, parallel progress and the dependency it waits on

- Precondition: Tickets exist with an owner, a parallel run and a dependency.
- Action: Open the team board.
- Expected result: Each ticket shows its roster owner, parallel work and unmet dependencies, counting cancelled and off-page ones as the runtime does.
- Test: `packages/agent-app/tests/team-tickets.tsx::a team ticket shows its owner, parallel progress and the dependency it waits on`
- Environment: Local test harness with controlled inputs.
- Known gaps: Live accounts and packaged releases require separate testing.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1080b"></a>
#### MUS-SPEC-12-1080B: team ticket evidence lists documents and work products, opens the run chat and closes the board first

- Precondition: A ticket has a document, an artifact and a review note, and another has nothing.
- Action: Open the evidence and the run chat and run details links.
- Expected result: Evidence loads only when opened, lists documents and work products, closes the board, then opens the real run chat or run details.
- Test: `packages/agent-app/tests/team-tickets.tsx::team ticket evidence lists documents and work products, opens the run chat and closes the board first`
- Environment: Local test harness with controlled inputs.
- Known gaps: Live accounts and packaged releases require separate testing.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1080c"></a>
#### MUS-SPEC-12-1080C: the next ticket action follows the authenticated viewer and denies when unknown

- Precondition: A review ticket is open for an editor, a viewer, an unknown hosted person and the desktop owner.
- Action: Resolve the next action for each viewer.
- Expected result: The next action follows a server grant bound to the current account. Matching a display name cannot unlock an action.
- Test: `packages/agent-app/tests/team-tickets.tsx::the next ticket action follows the authenticated viewer and denies when unknown`
- Environment: Local test harness with controlled inputs.
- Known gaps: Live accounts and packaged releases require separate testing.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1089a"></a>
#### MUS-SPEC-12-1089A: unsuccessful test evidence cannot release dependent work

- Precondition: A ticket awaiting verification has a dependent task.
- Action: Submit failed, negated, incomplete and contradictory test reports, then supply a successful result.
- Expected result: No unsuccessful report advances the ticket or its dependent. An explicit passing result with zero failures unlocks the next step.
- Test: `packages/agent-app/tests/project-tasks.test.ts::unsuccessful test evidence cannot release dependent work`
- Environment: Local project store and task actions with synthetic test evidence.
- Known gaps: Checks inconsistencies in reported results. It cannot independently attest an external test execution.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1086a"></a>
#### MUS-SPEC-12-1086A: Worker delivery

- Precondition: An agent owns a ready ticket.
- Action: Observe the chat commit and let the worker finish.
- Expected result: A durable checkpoint precedes acceptance. The receipt follows the chat commit and completion links evidence without verifying the ticket.
- Test: `packages/agent-app/tests/project-worker.test.ts::receipt follows send and evidence follows completion`
- Environment: Temporary service and local model.
- Known gaps: No remote provider.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1086b"></a>
#### MUS-SPEC-12-1086B: Interrupted delivery

- Precondition: A crash leaves a checkpoint with or without a committed message.
- Action: Restart the service, enable dispatch and try a direct wake of the blocked ticket.
- Expected result: Recover only matching acceptance, escalate uncertain work for inspection and never automatically repeat it.
- Test: `packages/agent-app/tests/project-worker.test.ts::restart reconciles lost acknowledgements without replay`
- Environment: Temporary SQLite crash images.
- Known gaps: No machine power loss.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1086c"></a>
#### MUS-SPEC-12-1086C: Retry limits

- Precondition: The local transport reports temporary contention before acceptance.
- Action: Tick before and after successive retry deadlines.
- Expected result: Keep one logical request, wait at least 1, 5, 30 and 120 seconds, then block after five refusals with a recovery instruction.
- Test: `packages/agent-app/tests/project-worker.test.ts::transient refusals back off then escalate`
- Environment: Local service with injected contention.
- Known gaps: No remote queue.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1086d"></a>
#### MUS-SPEC-12-1086D: Cancellation before acceptance

- Precondition: A worker is preparing a message.
- Action: Pause dispatch or narrow its grant before acceptance.
- Expected result: No model call or acceptance. A later retry must pass current authority and budget checks.
- Test: `packages/agent-app/tests/project-worker.test.ts::pause or narrower access during send cancels the start`
- Environment: Temporary service and local model.
- Known gaps: No remote policy propagation.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1086e"></a>
#### MUS-SPEC-12-1086E: Fair scheduling

- Precondition: Three local projects have ready tickets and one dispatch is slow.
- Action: Run scheduler rounds, then shut down and try an idle round.
- Expected result: Every project gets a turn while the slow one runs, in-flight work counts against the global cap, and idle or disposed rounds do nothing.
- Test: `packages/agent-app/tests/project-fairness.test.ts::a slow project does not starve other projects and shutdown or idleness cost nothing`
- Environment: Temporary SQLite ledger.
- Known gaps: No real CPU measurement.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1086f"></a>
#### MUS-SPEC-12-1086F: Repeated message

- Precondition: A group message is queued and the app restarts.
- Action: Send the same text with new request ids, other agents, other chats and different wording.
- Expected result: The same agents, chat and text are one piece of work, including after restart and replay. Different scopes, indentation and quoted values must stay distinct.
- Test: `packages/agent-app/tests/project-efficiency.test.ts::a repeated message makes one paid turn across a restart while other scopes still run`
- Environment: Real service with a fake local model.
- Known gaps: Only repeats while work is pending are merged.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1086g"></a>
#### MUS-SPEC-12-1086G: Shorter context

- Precondition: A manager, reviewers and parallel checkers answer.
- Action: Read the prompts each step receives.
- Expected result: Identical outcomes appear once with every author named. Conflicting or negative results stay complete. A reviewer does not get the manager plan again.
- Test: `packages/agent-app/tests/project-efficiency.test.ts::reports keep conflicting evidence but never repeat identical or inherited context`
- Environment: Real service with a fake local model.
- Known gaps: Prompt size is measured, not model quality.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1086h"></a>
#### MUS-SPEC-12-1086H: Measured workflow

- Precondition: A fixed invoice and coding workflow includes repeats and a negative review.
- Action: Run it and count requests and prompt bytes.
- Expected result: Each distinct piece of work makes one request. Metrics are written when requested.
- Test: `packages/agent-app/tests/project-efficiency.test.ts::the representative workflow makes one request per distinct piece of work`
- Environment: Real service with a fake local model.
- Known gaps: Tokens are estimated from bytes.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1222a"></a>
#### MUS-SPEC-12-1222A: untagged 50/46 request is delegated in parallel and reported once (1222 handoff)

- Precondition: A desktop project has a lead agent that may assign and two specialists (document check, receiving check) reporting to it, with scripted providers.
- Action: A member sends "We ordered 50 chairs, received 46…" without tagging anyone, then sends the same request id again.
- Expected result: The lead is chosen automatically, starts both checks, which overlap in time and run read-only, and one joined report shows 4 outstanding and 92% received. The repeated send replays the first result and starts no agent.
- Test: `packages/agent-app/tests/finance-delegation.test.ts::an untagged 50 ordered / 46 received message goes to the lead, runs two checks in parallel and reports one variance`
- Environment: Real agent service and SQLite on a temporary data directory with a scripted provider; no model or network.
- Known gaps: Scripted replies, so it proves routing, parallelism and joining, not model judgement. The desktop runtime keeps its own tickets; the PostgreSQL chain is covered by MUS-SPEC-13-1087D.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1227a"></a>
#### MUS-SPEC-12-1227A: an untagged request reaches the top lead, fans out through two branches, and every join waits for all of its children

- Precondition: CEO→CTO/CFO→lead→specialist with a scripted provider; two branches have several specialists and joins.
- Action: Send an untagged request to the project chat.
- Expected result: The CEO is chosen, both branches run in parallel read-only, each manager gets one Report back only after all of its children return, and the CEO answers once; repeating the request starts nothing.
- Test: `packages/agent-app/tests/hierarchy-delegation.test.ts::an untagged request reaches the top lead, fans out through two branches, and every join waits for all of its children`
- Environment: Real agent service and SQLite on a temporary data directory with a scripted provider; no account, model or network.
- Known gaps: Scripted replies prove routing, parallelism and joins, not model judgement. Desktop SQLite runtime only; the hosted PostgreSQL chain does not run this group workflow.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1227b"></a>
#### MUS-SPEC-12-1227B: a manager cannot skip a level: a CEO naming a specialist two levels down is refused and the specialist never runs

- Precondition: The same tree.
- Action: The CEO names a specialist that does not report to it.
- Expected result: The hand-off is refused with a reason and the specialist never starts.
- Test: `packages/agent-app/tests/hierarchy-delegation.test.ts::a manager cannot skip a level: a CEO naming a specialist two levels down is refused and the specialist never runs`
- Environment: Real agent service and SQLite on a temporary data directory with a scripted provider; no account, model or network.
- Known gaps: Scripted provider; SQLite runtime only.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1227c"></a>
#### MUS-SPEC-12-1227C: equal leads, a missing top lead and a reporting loop refuse to guess and say what to do

- Precondition: Teams with equal roots, a paused preferred lead, and a loop.
- Action: Send an untagged request.
- Expected result: The request is refused with an action (choose a lead in Project team, fix who reports to whom); no task is created and the provider is not called.
- Test: `packages/agent-app/tests/hierarchy-delegation.test.ts::equal leads, a missing top lead and a reporting loop refuse to guess and say what to do`
- Environment: Real agent service and SQLite on a temporary data directory with a scripted provider; no account, model or network.
- Known gaps: The message names the screen to use; there is no UI test of that screen here.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1227d"></a>
#### MUS-SPEC-12-1227D: with the top of the tree paused or revoked, the request is refused and the reason names who to resume

- Precondition: A CEO who is paused or revoked.
- Action: Send an untagged request.
- Expected result: The request is refused and the reason names the held member and says to resume, restore or approve them or add an agent. Nobody else is silently chosen.
- Test: `packages/agent-app/tests/hierarchy-delegation.test.ts::with the top of the tree paused or revoked, the request is refused and the reason names who to resume`
- Environment: Real agent service and SQLite on a temporary data directory with a scripted provider; no account, model or network.
- Known gaps: SQLite runtime only.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1227e"></a>
#### MUS-SPEC-12-1227E: a lead whose assign permission was revoked cannot dispatch, and an unavailable lead model stops before any child starts

- Precondition: A lead with each condition.
- Action: Send an untagged request, or let the lead answer with a hand-off.
- Expected result: An unavailable model is refused before anything is created and names the model and where to change it. A lead without permission is blocked with a message naming the missing permission; no child starts.
- Test: `packages/agent-app/tests/hierarchy-delegation.test.ts::a lead whose assign permission was revoked cannot dispatch, and an unavailable lead model stops before any child starts`
- Environment: Real agent service and SQLite on a temporary data directory with a scripted provider; no account, model or network.
- Known gaps: Scripted model catalogue; the real provider list is not exercised.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1227f"></a>
#### MUS-SPEC-12-1227F: every delegated task states its owner, purpose, scope, expected result, budget, revision, evidence and return destination

- Precondition: A lead delegates to a specialist.
- Action: Read the child task and its group rows.
- Expected result: Owner, purpose (title), acceptance, read-only scope, parent, revision, evidence, attempts, dependencies and a run budget exist. The return destination is stored only in the group tables.
- Test: `packages/agent-app/tests/hierarchy-delegation.test.ts::every delegated task states its owner, purpose, scope, expected result, budget, revision, evidence and return destination`
- Environment: Real agent service and SQLite on a temporary data directory with a scripted provider; no account, model or network.
- Known gaps: There is no structured expiry or expected-result field and group children carry no dependencies; these are recorded in GAPS.md, not added.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1227g"></a>
#### MUS-SPEC-12-1227G: an unavailable, paused or silent reviewer escalates to a person and the implementer never reviews its own work

- Precondition: A policy with an agent review stage.
- Action: Submit work for review under each reviewer condition.
- Expected result: The stage goes to a person with the reason. The task owner never reviews and no other agent is substituted.
- Test: `packages/agent-app/tests/hierarchy-delegation.test.ts::an unavailable, paused or silent reviewer escalates to a person and the implementer never reviews its own work`
- Environment: Real agent service and SQLite on a temporary data directory with a scripted provider; no account, model or network.
- Known gaps: Scripted reviewer replies.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1227h"></a>
#### MUS-SPEC-12-1227H: a verdict is applied once: a repeated decision is refused, and an approval of work edited during review is not accepted

- Precondition: An agent review is in flight.
- Action: Decide twice; edit the task during the review and then approve.
- Expected result: The second decision is refused. A verdict for an older revision is not applied; the stage goes to a person with a message naming both revisions.
- Test: `packages/agent-app/tests/hierarchy-delegation.test.ts::a verdict is applied once: a repeated decision is refused, and an approval of work edited during review is not accepted`
- Environment: Real agent service and SQLite on a temporary data directory with a scripted provider; no account, model or network.
- Known gaps: There is no UI for “send back for new review”.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1227i"></a>
#### MUS-SPEC-12-1227I: when the project budget is spent, a new request is refused with what to change, and a manager waiting on a gated report is told instead of left hanging

- Precondition: A 1,000-token monthly budget and a delegation in flight.
- Action: Let spend pass the budget, then send another request.
- Expected result: A run that reports spend past the budget is stopped (see MUS-SPEC-12-1226A), the gated report does not start, the person sees a blocked reply naming the budget, and a new request is refused with “Raise the budget”.
- Test: `packages/agent-app/tests/hierarchy-delegation.test.ts::when the project budget is spent, a new request is refused with what to change, and a manager waiting on a gated report is told instead of left hanging`
- Environment: Real agent service and SQLite on a temporary data directory with a scripted provider; no account, model or network.
- Known gaps: Spend is read from the turn ledger, written after a run settles, so a child can start inside that short lag; the stop is bounded, not instant.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1227j"></a>
#### MUS-SPEC-12-1227J: a specialist whose model is unavailable is refused at hand-off and the manager reports the blocker to the next level

- Precondition: A lead delegates to an unavailable specialist and an available one.
- Action: Run the delegation.
- Expected result: The unavailable specialist never runs; the lead gets one Report back naming it and the working specialist’s result.
- Test: `packages/agent-app/tests/hierarchy-delegation.test.ts::a specialist whose model is unavailable is refused at hand-off and the manager reports the blocker to the next level`
- Environment: Real agent service and SQLite on a temporary data directory with a scripted provider; no account, model or network.
- Known gaps: Only budget and “choose a model” refusals are converted; other start failures keep the existing three-strikes breaker.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1227k"></a>
#### MUS-SPEC-12-1227K: an agent that proposes a hire cannot widen access: the hire holds the proposer’s permission ceiling and folders, and a revision keeps them

- Precondition: A proposer with a read-only ceiling and one folder.
- Action: Propose a hire, then revise the proposal.
- Expected result: The hire has the same ceiling and folders.
- Test: `packages/agent-app/tests/hierarchy-delegation.test.ts::an agent that proposes a hire cannot widen access: the hire holds the proposer’s permission ceiling and folders, and a revision keeps them`
- Environment: Real agent service and SQLite on a temporary data directory with a scripted provider; no account, model or network.
- Known gaps: The proposer’s containment setting is not copied (recorded in GAPS.md).
- Evidence: UNVERIFIED

<a id="mus-spec-12-1227l"></a>
#### MUS-SPEC-12-1227L: two specialists citing the same source with different numbers stay separate and named; identical findings are stated once with every author

- Precondition: Four specialists; two disagree and two agree.
- Action: Run the delegation.
- Expected result: The Report back lists each disagreeing specialist separately with their own text; identical findings are stated once with all authors.
- Test: `packages/agent-app/tests/hierarchy-delegation.test.ts::two specialists citing the same source with different numbers stay separate and named; identical findings are stated once with every author`
- Environment: Real agent service and SQLite on a temporary data directory with a scripted provider; no account, model or network.
- Known gaps: The runtime preserves text and authors; it does not judge which number is right.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1228a"></a>
#### MUS-SPEC-12-1228A: one ticket keeps one id and one number on every read, through edits and request replays

- Precondition: A hosted project on PostgreSQL with two tickets; a viewer on an API token.
- Action: Edit a ticket, send the same edit request again, then read it by get, list, work and activity, as the admin and as the viewer.
- Expected result: The id and number never change; the replay makes no second revision; activity entries point at the same id.
- Test: `packages/server/tests/ticket-ids.test.ts::one ticket keeps one id and one number on every read, through edits and request replays`
- Environment: Real server command dispatcher, accounts and grants on a real temporary PostgreSQL cluster; the agent runtime is a stub and nothing is sent.
- Known gaps: The surfaces covered are the server's reads. Chat-thread links and the desktop board are not driven here.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1228b"></a>
#### MUS-SPEC-12-1228B: the human ticket key is the project prefix and the stable number, and finishing work never renumbers

- Precondition: A hosted project named Fixture with three tickets.
- Action: Finish one ticket, then add another and list all.
- Expected result: Keys read FIX-1 to FIX-4 in order and no number moves when work finishes.
- Test: `packages/server/tests/ticket-ids.test.ts::the human ticket key is the project prefix and the stable number, and finishing work never renumbers`
- Environment: Real server command dispatcher, accounts and grants on a real temporary PostgreSQL cluster; the agent runtime is a stub and nothing is sent.
- Known gaps: Deleting a ticket is not available on the hosted chain, so number reuse after a delete is not exercised. The server returns seq; each client builds the key.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1228c"></a>
#### MUS-SPEC-12-1228C: a deep link to a ticket answers the same way for a real id, a made-up id and a project the person cannot see, and leaks no title

- Precondition: Two hosted projects; a member of one only, then removed from it.
- Action: Open tickets and read list, activity and work by id: real, made-up, in another project, in an unknown project, after removal.
- Expected result: Every case the person may not see returns one refusal, inside the workspace a foreign id looks like a missing one, and no refusal carries a title.
- Test: `packages/server/tests/ticket-ids.test.ts::a deep link to a ticket answers the same way for a real id, a made-up id and a project the person cannot see, and leaks no title`
- Environment: Real server command dispatcher, accounts and grants on a real temporary PostgreSQL cluster; the agent runtime is a stub and nothing is sent.
- Known gaps: Covers the API. In-flight revocation during a request and cross-tool isolation are tracked under the RBAC items.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1230a"></a>
#### MUS-SPEC-12-1230A: a PostgreSQL ticket in review shows an independent editor a review stage at its exact revision, and nobody else

- Precondition: A hosted project on PostgreSQL task storage; a ticket worked by one person and handed in for review with evidence; an independent editor, the creator, the worker and a viewer.
- Action: Read project.gov.task, project.gov.summary and paperclip.task as each person.
- Expected result: Only a person who did not do the work and can write is shown an awaiting review stage that names the revision; it is in their review list; the evidence is the current generation of notes; the worker and a viewer get no stage and an empty list.
- Test: `packages/server/tests/pg-mobile-review.test.ts::a PostgreSQL ticket in review shows an independent editor a review stage at its exact revision, and nobody else`
- Environment: Real server command dispatcher, accounts and grants on a real temporary PostgreSQL cluster; the agent runtime is a stub and nothing is sent.
- Known gaps: Server side only; the phone screen is covered by 23-1230A. No real phone, push or desktop board was used. The approver is always "a person"; agent reviewers and multi-stage policies do not exist on the hosted chain.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1230b"></a>
#### MUS-SPEC-12-1230B: approving from the phone verifies exactly the revision the person saw, and a revision that moved is refused untouched

- Precondition: A ticket in review at revision N.
- Action: Approve at N-1, with an unconfirmed note, and with a good note at N; approve again.
- Expected result: An older revision is a 409 and an unconfirmed note a 400 with the ticket unchanged; the good decision verifies once at N+1 with the reviewer note; repeating it makes no second revision.
- Test: `packages/server/tests/pg-mobile-review.test.ts::approving from the phone verifies exactly the revision the person saw, and a revision that moved is refused untouched`
- Environment: Real server command dispatcher, accounts and grants on a real temporary PostgreSQL cluster; the agent runtime is a stub and nothing is sent.
- Known gaps: Server side only; the phone screen is covered by 23-1230A. No real phone, push or desktop board was used. The approver is always "a person"; agent reviewers and multi-stage policies do not exist on the hosted chain.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1230c"></a>
#### MUS-SPEC-12-1230C: whoever did the work, a viewer and a worker credential cannot decide on the phone path either

- Precondition: A ticket in review.
- Action: Approve and request changes as the person who did the work, as a viewer and with an API token.
- Expected result: Every attempt is a 403 and the ticket keeps its state and revision.
- Test: `packages/server/tests/pg-mobile-review.test.ts::whoever did the work, a viewer and a worker credential cannot decide on the phone path either`
- Environment: Real server command dispatcher, accounts and grants on a real temporary PostgreSQL cluster; the agent runtime is a stub and nothing is sent.
- Known gaps: Server side only; the phone screen is covered by 23-1230A. No real phone, push or desktop board was used. The approver is always "a person"; agent reviewers and multi-stage policies do not exist on the hosted chain.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1230d"></a>
#### MUS-SPEC-12-1230D: requesting changes needs a note, returns the ticket to the same assignee with the note, and repeats safely

- Precondition: A ticket in review.
- Action: Request changes with a blank note, then with a note twice; the assignee works again.
- Expected result: Blank is a 400; the note sends the ticket back with one new revision and the same assignee; the repeat answers the same; the next review shows round 1 and only the new evidence.
- Test: `packages/server/tests/pg-mobile-review.test.ts::requesting changes needs a note, returns the ticket to the same assignee with the note, and repeats safely`
- Environment: Real server command dispatcher, accounts and grants on a real temporary PostgreSQL cluster; the agent runtime is a stub and nothing is sent.
- Known gaps: Server side only; the phone screen is covered by 23-1230A. No real phone, push or desktop board was used. The approver is always "a person"; agent reviewers and multi-stage policies do not exist on the hosted chain.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1230e"></a>
#### MUS-SPEC-12-1230E: review reads answer the same for a made-up ticket and another workspace's ticket, show no one else's data, and never reach the desktop runtime for PostgreSQL projects

- Precondition: Two hosted projects and a ticket titled with a marker in the other one; a project the server does not own.
- Action: Read and decide on a made-up id, on the other project's ticket id, on a project the person was not given, and on an unowned project.
- Expected result: Foreign and made-up ids are one 404 with no title; an ungranted project is a 403; an unowned project reaches the desktop runtime as before.
- Test: `packages/server/tests/pg-mobile-review.test.ts::review reads answer the same for a made-up ticket and another workspace's ticket, show no one else's data, and never reach the desktop runtime for PostgreSQL projects`
- Environment: Real server command dispatcher, accounts and grants on a real temporary PostgreSQL cluster; the agent runtime is a stub and nothing is sent.
- Known gaps: Server side only; the phone screen is covered by 23-1230A. No real phone, push or desktop board was used. The approver is always "a person"; agent reviewers and multi-stage policies do not exist on the hosted chain.
- Evidence: UNVERIFIED

### Fixes from the handoff review (1245)

<a id="mus-spec-12-1245a"></a>
#### MUS-SPEC-12-1245A: A member refused by the role check sees the Organisations card as not part of their role

- Precondition: The app is connected to a hosted server and the signed-in member’s role may not run organisation commands, so the server answers orgs.list with 403 “forbidden”.
- Action: Open Settings and its Organisations card.
- Expected result: The card says “Not part of your role” with the note that administrators choose the organisations; there is no raw refusal and no alert. A real failure of the same read still shows its error as an alert.
- Test: `packages/agent-app/tests/orgs-card-forbidden-dom.tsx::a member refused by the role check sees the Organisations card as not part of their role, not the raw refusal`
- Environment: Node and linkedom: the real card and a fake bridge that rejects with the runtime’s forbidden code; no server.
- Known gaps: None.
- Evidence: local; cd packages/agent-app && tests/orgs-card-forbidden-dom.tsx (linkedom suite, esbuild bundle via a one-suite runner); exit 0; 2 passed, 0 failed, 0 skipped; commit 202ce256ccb9f27c2efa0f6522dbbbdf649dd868

### Fixes from the pilot UI check (1246)

<a id="mus-spec-12-1246a"></a>
#### MUS-SPEC-12-1246A: The Projects page header stays clear of the sidebar toggle and the back and forward buttons when the sidebar is hidden

- Precondition: The sidebar is hidden and the Projects page is open.
- Action: Look at the page header at any window width.
- Expected result: Back to app and the page title sit to the right of the sidebar toggle and the back and forward buttons, as on the other full-page screens; nothing overlaps.
- Test: `packages/agent-app/tests/screen-topbar-clearance.test.ts::every full-page screen header with Back to app clears the sidebar toggle when the sidebar is hidden`
- Environment: Node test over the renderer sources: every full-page screen header that carries Back to app has a hidden-sidebar clearance rule.
- Known gaps: Pixel placement was confirmed in the isolated app at 390px and 1280px.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/screen-topbar-clearance.test.ts; exit 0; 2 passed, 0 failed, 0 skipped; commit 786e73e141f64c51b051b19081de0135a216a182

<a id="mus-spec-12-1246b"></a>
#### MUS-SPEC-12-1246B: A maximized resource pane keeps its tab strip clear of the sidebar toggle when the sidebar is hidden

- Precondition: The sidebar is hidden and a resource pane tab (for example the Browser) is maximized over the chat.
- Action: Look at the pane's tab strip.
- Expected result: The maximized pane’s tabs start to the right of the sidebar toggle and the back and forward buttons; the first tab is never covered.
- Test: `packages/agent-app/tests/screen-topbar-clearance.test.ts::a maximized resource pane keeps its tab strip clear of the sidebar toggle when the sidebar is hidden`
- Environment: Node test over the renderer styles.
- Known gaps: Pixel placement was confirmed in the isolated app at 1280px.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/screen-topbar-clearance.test.ts; exit 0; 2 passed, 0 failed, 0 skipped; commit 786e73e141f64c51b051b19081de0135a216a182

<a id="mus-spec-12-1260a"></a>
#### MUS-SPEC-12-1260A: A Project task assigned to an agent that was never started says so, and says what starts it

- Precondition: A Project has an agent on its Roster and auto-dispatch is off (the default). A task owned by that agent was made with Create task, so no run exists.
- Action: Open the task.
- Expected result: The thread shows a notice that the task is not started and that nothing runs it until Delegate › Start is pressed or auto-dispatch is turned on. The message box does not claim a message was delivered to a run; it says there is no run yet and the message is held until the agent starts.
- Test: `packages/agent-app/tests/project-delegation-feedback.test.ts::an agent task that was created but never started says it is waiting for Start and that a message waits for the run`
- Environment: Node test over LocalWorkspace.detail with a fake command bridge.
- Known gaps: The live app run (create, Delegate › Start, failure notice) is recorded in ~/.muster-work/review/h1222-work/36-projects/REPORT.md.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/project-delegation-feedback.test.ts; exit 0; 3 passed, 0 failed, 0 skipped; commit b6aa24b2cc6c627f733f84e338042069886d23bb

<a id="mus-spec-12-1260b"></a>
#### MUS-SPEC-12-1260B: An agent task whose run could not start shows the reason in its thread and what to change

- Precondition: An agent task was started and its run failed straight away, for example because the agent's model is refused for the account (HTTP 403 "not allowed for this API key"). The task is Blocked.
- Action: Open the task.
- Expected result: The thread shows a notice naming the agent and quoting the provider's reason. For a model or sign-in reason it says to set a model that works for that agent in the Roster and press Delegate › Start; for any other reason it says to open the run chat and press Delegate › Start to try again.
- Test: `packages/agent-app/tests/project-delegation-feedback.test.ts::an agent task whose run could not start shows why in its thread and what to change`
- Environment: Node test over LocalWorkspace.detail with a failed attempt and a run error.
- Known gaps: The live app run (create, Delegate › Start, failure notice) is recorded in ~/.muster-work/review/h1222-work/36-projects/REPORT.md.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/project-delegation-feedback.test.ts; exit 0; 3 passed, 0 failed, 0 skipped; commit b6aa24b2cc6c627f733f84e338042069886d23bb

<a id="mus-spec-12-1260c"></a>
#### MUS-SPEC-12-1260C: A running agent task, or one waiting for auto-dispatch, gets no false "not started" notice

- Precondition: One agent task has a live run. Another has no run while auto-dispatch is on.
- Action: Open each task.
- Expected result: The running task shows no delegation notice and keeps the note that messages go into the run's next turn. The waiting task says it is waiting for auto-dispatch and never says it was not started.
- Test: `packages/agent-app/tests/project-delegation-feedback.test.ts::a task that is running or auto-dispatched gets no "not started" notice and keeps the mailbox note`
- Environment: Node test over LocalWorkspace.detail.
- Known gaps: The live app run (create, Delegate › Start, failure notice) is recorded in ~/.muster-work/review/h1222-work/36-projects/REPORT.md.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/project-delegation-feedback.test.ts; exit 0; 3 passed, 0 failed, 0 skipped; commit b6aa24b2cc6c627f733f84e338042069886d23bb

<a id="mus-spec-12-1260d"></a>
#### MUS-SPEC-12-1260D: A lead whose model is refused tells the team chat why and what to change

- Precondition: A project lead agent has no runner model, so the default model is used and the provider refuses it (HTTP 403 "not allowed for this API key"). A person messages the lead in the project conversation.
- Action: Send a message with no one tagged (automatic routing to the lead).
- Expected result: The lead's reply in the conversation says it could not complete the request, quotes the provider's reason without the request URL or id, and says to set a model that works for that agent in the Roster (Runner and model), then send the message again. It never says only "check the run".
- Test: `packages/agent-app/tests/project-delegation-feedback.test.ts::a lead whose model is rejected tells the group chat why and what to change, never just "check the run"`
- Environment: Node test over the project team harness with a refused runner.
- Known gaps: The live app run is recorded in ~/.muster-work/review/h1222-work/36-projects/REPORT.md.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/project-delegation-feedback.test.ts; exit 0; 7 passed, 0 failed, 0 skipped; commit 7c94fc6ba4525de85624f7a834bfdc6654864617

<a id="mus-spec-12-1260e"></a>
#### MUS-SPEC-12-1260E: A launched plan runs the specialist first, then the lead once the specialist is verified, and both finish with receipts

- Precondition: A project has a launched plan: a specialist child task and a lead parent task that depends on it.
- Action: Launch the plan (project.team.launch), then verify the specialist's task.
- Expected result: The specialist runs first and finishes with a receipt. The lead does not start until the specialist is verified; once it is, the lead runs and finishes with a receipt.
- Test: `packages/agent-app/tests/project-delegation-feedback.test.ts::a launched plan runs the specialist first, then the lead once the specialist is verified, and both finish with receipts`
- Environment: Node test over the project team harness.
- Known gaps: The live app run is recorded in ~/.muster-work/review/h1222-work/36-projects/REPORT.md.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/project-delegation-feedback.test.ts; exit 0; 7 passed, 0 failed, 0 skipped; commit 7c94fc6ba4525de85624f7a834bfdc6654864617

<a id="mus-spec-12-1260f"></a>
#### MUS-SPEC-12-1260F: A lead task waiting for its specialists names what it waits for instead of saying nobody started it

- Precondition: A lead task depends on a specialist task that is implemented but not yet verified, and the lead has no run.
- Action: Open the lead task.
- Expected result: The thread says the lead is waiting for the named specialist task to be verified before it starts. It does not say that nobody started it.
- Test: `packages/agent-app/tests/project-delegation-feedback.test.ts::a lead task that waits for its specialists names what it waits for instead of saying nobody started it`
- Environment: Node test over LocalWorkspace.detail.
- Known gaps: The live app run is recorded in ~/.muster-work/review/h1222-work/36-projects/REPORT.md.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/project-delegation-feedback.test.ts; exit 0; 7 passed, 0 failed, 0 skipped; commit 7c94fc6ba4525de85624f7a834bfdc6654864617

<a id="mus-spec-12-1260g"></a>
#### MUS-SPEC-12-1260G: Every team-chat turn is told to answer in its final message, so a plan-mode engine still replies and hands off

- Precondition: A team chat where a lead hands work to a specialist and the engine's lane maps read-only to plan mode.
- Action: Build the prompt for each kind of team-chat turn (lead, specialist, report back).
- Expected result: Every prompt says to write the answer as the final message and not to write a plan file or wait for plan approval, so the turn replies and hands off instead of drafting a plan.
- Test: `packages/agent-app/tests/project-delegation-feedback.test.ts::every team-chat turn is told to answer in its final message, so a read-only plan-mode engine still replies and hands off`
- Environment: Node test over the group prompt builder and the team harness.
- Known gaps: The live app run is recorded in ~/.muster-work/review/h1222-work/36-projects/REPORT.md.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/project-delegation-feedback.test.ts; exit 0; 7 passed, 0 failed, 0 skipped; commit 7c94fc6ba4525de85624f7a834bfdc6654864617

<a id="mus-spec-12-1260h"></a>
#### MUS-SPEC-12-1260H: The sidebar toggle and the Back/Forward buttons are never inside the window drag region, so a real click closes the sidebar

- Precondition: The signed macOS app with the left sidebar open. Electron builds the window's draggable region from every -webkit-app-region box in tree order, where the last box wins.
- Action: Click "Hide left sidebar" (or Back) in the top bar. The same applies to "Show left sidebar" and Forward on screens whose top bar is a drag area (Projects, Settings) while the sidebar is hidden.
- Expected result: The click reaches the button: the sidebar closes. The toggle and the history buttons come after every drag strip in the DOM so their no-drag area is never covered by the sidebar's, the chat header's or a top bar's drag strip.
- Test: `packages/agent-app/tests/titlebar-drag-regions.test.ts::the sidebar toggle and the history buttons come after every drag strip, so the window drag cannot swallow their clicks`
- Environment: Node source-order test over App.tsx. The real-window click cannot be sent through CDP, which ignores drag regions.
- Known gaps: The live app run is recorded in ~/.muster-work/review/h1222-work/36-projects/REPORT.md.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/titlebar-drag-regions.test.ts; exit 0; 1 passed, 0 failed, 0 skipped; commit 7c94fc6ba4525de85624f7a834bfdc6654864617

<a id="mus-spec-12-1266a"></a>
#### MUS-SPEC-12-1266A: Assign & start with a model the provider refuses leaves the task failed and its thread says why and what to change

- Precondition: A Roster agent whose model the provider refuses (403, not allowed for this API key).
- Action: Create a task with Assign & start (paperclip.task.create with start) and let the run fail. Open the task.
- Expected result: The task is failed, never silent. Its thread says the agent could not finish and quotes the reason without request ids or addresses, then says to set a model that works in the Roster.
- Test: `packages/agent-app/tests/project-delegation-feedback.test.ts::Assign & start with a model the provider refuses leaves the task failed and its thread says why and what to change`
- Environment: Node test over the real service with a scripted provider that refuses the model.
- Known gaps: The Assign & start sheet itself is not driven; its toast reads the same startError field.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/project-delegation-feedback.test.ts; exit 0; 9 passed, 0 failed, 0 skipped; commit b6a74adcd9b31032484737fa73bea17f30c3877a

<a id="mus-spec-12-1266b"></a>
#### MUS-SPEC-12-1266B: Launch with a specialist whose model is refused fails that ticket with the reason and keeps the lead waiting on it

- Precondition: A launched plan: a lead with one specialist whose model the provider refuses.
- Action: Launch the plan and let the specialist run fail. Open the specialist ticket and the lead ticket.
- Expected result: The specialist ticket is failed and its thread names the reason and the fix. The lead ticket stays todo and says it waits for the specialist ticket.
- Test: `packages/agent-app/tests/project-delegation-feedback.test.ts::Launch with a specialist whose model is refused fails that ticket with the reason and keeps the lead waiting on it`
- Environment: Node test over the real service with a scripted provider that refuses the model.
- Known gaps: The Launch button is not driven; it calls project.team.launch.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/project-delegation-feedback.test.ts; exit 0; 9 passed, 0 failed, 0 skipped; commit b6a74adcd9b31032484737fa73bea17f30c3877a

<a id="mus-spec-12-1267a"></a>
#### MUS-SPEC-12-1267A: The first project message uses direct chat even with a lead

- Precondition: A New chat draft aimed at a project whose chat has a lead agent group.
- Action: Type a message and send it.
- Expected result: Send one direct chat message and clear the sent draft. Do not assign a ticket.
- Test: `packages/agent-app/tests/draft-project-lead-dom.tsx::the first project message uses direct chat even with a lead`
- Environment: Renderer DOM suite over the real store and draft module with a stubbed bridge.
- Known gaps: Runtime delegation is covered separately by 12-1260D.
- Evidence: local; cd packages/agent-app && bash ~/.muster-work/review/1222/run.sh draft-project-lead-dom composer-s3a-components; exit 0; 8 passed, 0 failed, 0 skipped; commit 34031d4d253491e92b4cc8e9f5be124bc95fdc55

<a id="mus-spec-12-1267b"></a>
#### MUS-SPEC-12-1267B: A failed direct project send retains its draft without delegating

- Precondition: A project draft whose direct send fails.
- Action: Send the first message.
- Expected result: The draft remains available and no handoff starts.
- Test: `packages/agent-app/tests/draft-project-lead-dom.tsx::a failed direct project send retains its draft without delegating`
- Environment: Renderer DOM suite with a stubbed bridge.
- Known gaps: None.
- Evidence: local; cd packages/agent-app && bash ~/.muster-work/review/1222/run.sh draft-project-lead-dom composer-s3a-components; exit 0; 8 passed, 0 failed, 0 skipped; commit 34031d4d253491e92b4cc8e9f5be124bc95fdc55

<a id="mus-spec-12-1267c"></a>
#### MUS-SPEC-12-1267C: Without a lead group, outside a project, or for a slash command the first message is an ordinary send

- Precondition: A draft with no lead group, a draft outside any project, and a draft starting with a slash.
- Action: Send each.
- Expected result: Each is one ordinary chat.send and no team message.
- Test: `packages/agent-app/tests/draft-project-lead-dom.tsx::without a lead group, outside a project, or for a slash command the first message is an ordinary send`
- Environment: Renderer DOM suite with a stubbed bridge.
- Known gaps: None.
- Evidence: local; cd packages/agent-app && tests/draft-project-lead-dom.tsx (esbuild bundle run under linkedom); exit 0; 3 passed, 0 failed, 0 skipped; commit b6a74adcd9b31032484737fa73bea17f30c3877a

### 12.Enterprise-team — Workspace membership and delegated work
- The signed-in employee sees only assigned workspaces. A read-only employee can never enqueue, claim, or reassign work. Removing access also stops future worker writes.
- A workspace administrator chooses the roster, reporting line, permitted roles, roster limit and running capacity. Explicit zero denies work. A disabled roster cannot fall back to site defaults. A personal project retains its own independent settings.
- A workspace with assignment enabled advertises that capability to Electron. A message targets an existing writable project task. A leading mention chooses an active specialist. Otherwise the project lead receives it. Retries must not create new work. A different command cannot silently reuse an active ticket.
- The workspace shows employee-scoped handoffs, independent review, and returns without changing the official ERP task status or publishing private messages to shared memory.

### 12.Flow-tools — Use Frappe tools in an employee workspace
- With Follow enabled, a newly registered Python Flow tool assigned to the selected Flow Agent appears by its Frappe call name with its declared input schema. Neither a Muster release nor a new adapter is needed. List mode includes only the selected tools.
- List and invoke as the current OAuth employee. Recheck the live site, user, group, agent, model, membership and enabled state. Reject tool arguments that supply an actor, scope or approval. Enforce the read-only transaction for ordinary imported readers.
- Route gated changes through a private proposal. Allow the employee to see the changes and confirm or decline. Never let a model approve its own call. Bind the receipt to the employee, workspace, submitted arguments and tool definition, reject stale proposals and do not repeat the effect on retry.
- Keep the current conversation available when a tool is removed. Require an explicit new choice if the tool is no longer available. Tools that require the native Flow interface must not appear as callable standalone tools.

### 12.Native-Flow — Work alongside a managed Flow agent in Electron

- An administrator opts in per workspace. The employee can open Flow beside their current view, start a real daemon turn, inspect tool activity, stop, and reopen it. No credentials or daemon tokens go to model input.
- A read-screen prompt defaults to withholding data. Show and allow reduction of the visible workspace text before sharing. Never capture passwords, drafts, the whole desktop, or another workspace. Reject an old challenge after a new call.
- Only a pending request for a permitted Password field can be answered. Recheck user, site, agent, writable field and record on save. Support decline. The desktop password field must clear after submission and never appear in transcript or tool arguments.
- Enforce the agent tool list and remaining allowance. Revocation, cross-account requests, stale approvals and unavailable daemons fail closed. Code-reading, network and subagent permissions come from the configured Flow agent.

### 12.Inbox-routing — An employee may have a private source and a different project destination
- When the source workspace is blocked for the selected message, offer another authorized destination. All eligibility checks are previews, never task creation. Stop on revocation and preserve the explicit start decision.

### 12.Unattended — Pre-authorized work from employee channels
- A disabled or expired rule, an ambiguous match, an unlinked sender, a non-private Mattermost channel, another user's email or WhatsApp conversation, or a repeated delivery cannot create work. Each admitted event has one ticket and one private thread. No ordinary Inbox approval is inferred from message content.
- Automation can operate only in the employee's assigned workspace, with a named, enabled team and the configured budget. Recheck the original policy before external effects. A site inspection remains open for review if requested evidence is absent.
- Software delivery requires a separate administrator grant on an exact private repository. Exclude unapproved paths. Run checks in isolation, require independent review, and bind approval and merge to the tested commit. No private release on test failure, drift or permission loss.
- The product owns job state, retries, evidence, the result and delivery confirmation. A duplicate event cannot resend an acknowledgment or create a second release.

<a id="mus-spec-12-1140a"></a>
#### MUS-SPEC-12-1140A: Long project briefs reach the team intact

- Precondition: A project has a lead and a direct report. Routine dispatch is off.
- Action: Send an untagged multi-section brief longer than 4,000 characters, replay it, and try an oversized tagged request.
- Expected result: The full brief reaches the lead once, the specialist responds, and the summary returns to the same room. Oversized input creates no task.
- Test: `packages/agent-app/tests/group-delegation.test.ts::a long project brief reaches the lead intact and delegates once`
- Environment: Local agent service, scripted provider.
- Known gaps: No provider billing.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/group-*.test.ts tests/project-{dispatch,scheduler,team,team-avatar,team-policy,delegation-feedback}.test.ts tests/hierarchy-delegation.test.ts tests/paperclip-import.test.ts tests/team-review-loop.test.ts tests/finance-delegation.test.ts tests/e2e-fixes.test.ts; exit 0; 124 passed, 0 failed, 0 skipped; commit 340457aca915f2590f2f09b2c2d7f3df1ac33200

<a id="mus-spec-12-1140b"></a>
#### MUS-SPEC-12-1140B: Delegate respects the source folder and task worktree boundary

- Precondition: A named agent has only the project's primary folder and workspace access.
- Action: Start a reviewed task in its own worktree. Try an unrelated task there and remove the original grant.
- Expected result: The named agent runs outside the checkout without gaining any other folder. A different task and a revoked grant cannot use that exception.
- Test: `packages/agent-app/tests/project-dispatch.test.ts::a source-scoped agent starts only its own delegated task worktree`
- Environment: Local agent service and temporary Git repo.
- Known gaps: No external hosting.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/group-*.test.ts tests/project-{dispatch,scheduler,team,team-avatar,team-policy,delegation-feedback}.test.ts tests/hierarchy-delegation.test.ts tests/paperclip-import.test.ts tests/team-review-loop.test.ts tests/finance-delegation.test.ts tests/e2e-fixes.test.ts; exit 0; 124 passed, 0 failed, 0 skipped; commit 340457aca915f2590f2f09b2c2d7f3df1ac33200

<a id="mus-spec-12-1141a"></a>
#### MUS-SPEC-12-1141A: Find a teammate without losing their name or the submit action

- Precondition: A narrow task view has a long brief and an agent with a long name and role.
- Action: Open Delegate, filter by role, choose with the keyboard and dismiss the menu.
- Expected result: The selected member stays identifiable, controls fit the window and the draft is unchanged until assignment.
- Test: `packages/agent-app/tests/finishing-919.browser.tsx::find a long agent name by role without overflowing the delegation sheet`
- Environment: Headless Chromium, both themes.
- Known gaps: No native touch input.
- Evidence: local; cd packages/agent-app && node tests/run-finishing-919.mjs; exit 0; 72 passed, 0 failed, 0 skipped; commit 340457aca915f2590f2f09b2c2d7f3df1ac33200

<a id="mus-spec-12-1140c"></a>
#### MUS-SPEC-12-1140C: Automatically assigned local work stays in an isolated checkout

- Precondition: A local Git project allows two jobs and has a named agent with a scoped workspace grant.
- Action: Assign a ready ticket to a person, then assign two tickets to the agent.
- Expected result: The person's ticket stays idle. Each agent ticket starts once, in a different worktree. The working checkout is unchanged.
- Test: `packages/agent-app/tests/project-dispatch.test.ts::automatic project work uses a separate checkout for each agent ticket`
- Environment: Local agent service, scripted provider and real Git.
- Known gaps: Remote computers are separate.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/group-*.test.ts tests/project-{dispatch,scheduler,team,team-avatar,team-policy,delegation-feedback}.test.ts tests/hierarchy-delegation.test.ts tests/paperclip-import.test.ts tests/team-review-loop.test.ts tests/finance-delegation.test.ts tests/e2e-fixes.test.ts; exit 0; 124 passed, 0 failed, 0 skipped; commit 340457aca915f2590f2f09b2c2d7f3df1ac33200

<a id="mus-spec-12-1143a"></a>
#### MUS-SPEC-12-1143A: Explicit work in a project conversation

- Precondition: A read-only lead manages a writer and a read-only reviewer. The project and conversation allow workspace access.
- Action: Authorize edits for one message. Replay that request under another mode, then send a plain message.
- Expected result: Only the writer gets a writable checkout. Review and summary stay read-only. A replay cannot change authority. Ordinary chat stays read-only.
- Test: `packages/agent-app/tests/group-delegation.test.ts::workspace consent applies only to the intended team turn and eligible workers`
- Environment: Real local Git and SQLite with a scripted model.
- Known gaps: No external accounts.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1143b"></a>
#### MUS-SPEC-12-1143B: Consent clears after sending

- Precondition: The employee has a workspace-enabled project conversation with a lead.
- Action: Select an agent, choose Allow edits and send a message. Select the agent again for a second message.
- Expected result: Only the first request authorizes eligible workers to edit files.
- Test: `packages/agent-app/tests/composer-s3a-components.tsx::the team edit choice clears after one send`
- Environment: Local renderer workflow.
- Known gaps: No external provider.
- Evidence: local; cd packages/agent-app && bash ~/.muster-work/review/1222/run.sh draft-project-lead-dom composer-s3a-components; exit 0; 8 passed, 0 failed, 0 skipped; commit 34031d4d253491e92b4cc8e9f5be124bc95fdc55

<a id="mus-spec-12-1148a"></a>
#### MUS-SPEC-12-1148A: a manager cannot erase an unresolved descendant in a polished summary

- Precondition: A lead delegates to a manager and the specialist makes an invalid handoff.
- Action: Both managers report success despite the blocked worker.
- Expected result: The original blocker survives both summaries and the top lead receives the conflicting evidence.
- Test: `packages/agent-app/tests/group-delegation.test.ts::a manager cannot erase an unresolved descendant in a polished summary`
- Environment: Local desktop runtime or Chromium with synthetic fixtures.
- Known gaps: No external account or provider.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1148b"></a>
#### MUS-SPEC-12-1148B: review a request by owner and open only its linked blocker

- Precondition: A project request has a live ticket, a blocked ticket and a separate unrelated request.
- Action: Open the request, filter to blockers, open the ticket and inspect the profile.
- Expected result: Display only this request and keep unresolved work visible when a lead posts a summary.
- Test: `packages/agent-app/tests/question-answer.browser.tsx::review a request by owner and open only its linked blocker`
- Environment: Local desktop runtime or Chromium with synthetic fixtures.
- Known gaps: No external account or provider.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1148c"></a>
#### MUS-SPEC-12-1148C: show a newly queued request before the first agent reply

- Precondition: A new message has an assigned ticket with no run yet.
- Action: Open its progress from chat.
- Expected result: The owner and queued state appear without an invented reply, completed result or model call.
- Test: `packages/agent-app/tests/question-answer.browser.tsx::show a newly queued request before the first agent reply`
- Environment: Local desktop runtime or Chromium with synthetic fixtures.
- Known gaps: No external account or provider.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1148d"></a>
#### MUS-SPEC-12-1148D: Review work directly in the request

- Precondition: A specialist has returned work with a linked run, tests and files.
- Action: Open the task evidence within the conversation, then load a mismatched ticket response.
- Expected result: Fetch evidence only when requested. Show the recorded test command count and file paths only for the right project and ticket.
- Test: `packages/agent-app/tests/question-answer.browser.tsx::open evidence inside a team request and reject mismatched receipts`
- Environment: Browser fixture with synthetic work records.
- Known gaps: Uses scripted IPC.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1154a"></a>
#### MUS-SPEC-12-1154A: change a running brief once without touching a sibling request

- Precondition: Two rooms have active requests with identical IDs.
- Action: Revise one request and retry its delivery ID.
- Expected result: Send one live steer to that request only. Reject stale editors and unrelated rooms.
- Test: `packages/agent-app/tests/team-brief.test.ts::change a running brief once without touching a sibling request`
- Environment: Local desktop runtime or Chromium with synthetic fixtures.
- Known gaps: No external account or provider.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1154b"></a>
#### MUS-SPEC-12-1154B: later specialists and their lead inherit the revised instructions

- Precondition: The lead has a queued assignment.
- Action: Update the brief before launch and allow delegation.
- Expected result: The lead, child and final report each get the latest revision. No extra model turn is created.
- Test: `packages/agent-app/tests/team-brief.test.ts::later specialists and their lead inherit the revised instructions`
- Environment: Local desktop runtime or Chromium with synthetic fixtures.
- Known gaps: No external account or provider.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1154c"></a>
#### MUS-SPEC-12-1154C: refused steering cannot produce a successful automatic handoff

- Precondition: A running lead cannot take new input.
- Action: Change the instructions before the lead delegates.
- Expected result: The old instructions cannot spawn another worker, enter the queue or appear as confirmed.
- Test: `packages/agent-app/tests/team-brief.test.ts::refused steering cannot produce a successful automatic handoff`
- Environment: Local desktop runtime or Chromium with synthetic fixtures.
- Known gaps: No external account or provider.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1154d"></a>
#### MUS-SPEC-12-1154D: edit the current brief from the work map without losing a rejected change

- Precondition: An expanded request has work and another request shares its chat.
- Action: Open the editor, enter a change, encounter a conflict and retry.
- Expected result: Keep edits on failure, show per-assignment delivery and leave the other request alone.
- Test: `packages/agent-app/tests/question-answer.browser.tsx::edit the current brief from the work map without losing a rejected change`
- Environment: Local desktop runtime or Chromium with synthetic fixtures.
- Known gaps: No external account or provider.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1154e"></a>
#### MUS-SPEC-12-1154E: a change during provider setup reaches the first model call

- Precondition: The task is starting but the provider has no input channel yet.
- Action: Change the instructions while run options resolve.
- Expected result: The very first model input includes the latest revision exactly once.
- Test: `packages/agent-app/tests/team-brief.test.ts::a change during provider setup reaches the first model call`
- Environment: Local desktop runtime or Chromium with synthetic fixtures.
- Known gaps: No external account or provider.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1154f"></a>
#### MUS-SPEC-12-1154F: retry only a definite miss and keep uncertain writes out of the retry

- Precondition: Two workers are live. One refuses and another loses its connection.
- Action: Retry the change twice.
- Expected result: Only the explicit refusal receives a second attempt. No duplicate delivery or queued message.
- Test: `packages/agent-app/tests/team-brief.test.ts::retry only a definite miss and keep uncertain writes out of the retry`
- Environment: Local desktop runtime or Chromium with synthetic fixtures.
- Known gaps: No external account or provider.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1154g"></a>
#### MUS-SPEC-12-1154G: a superseded handoff cannot reach the model

- Precondition: A fresh handoff replaces the prepared packet while a worker connects.
- Action: Start a task and supersede the packet before delivery.
- Expected result: The worker stops before contacting a model and the request shows a blocker.
- Test: `packages/agent-app/tests/team-brief.test.ts::a superseded handoff cannot reach the model`
- Environment: Local desktop runtime or Chromium with synthetic fixtures.
- Known gaps: No external account or provider.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1154h"></a>
#### MUS-SPEC-12-1154H: an earlier result needs a version-specific review before verification

- Precondition: An assignment returned before the brief changed.
- Action: Try to verify it, then compare the work against the current revision and keep it.
- Expected result: Only the matching task and brief may be reviewed. Review does not by itself verify a ticket.
- Test: `packages/agent-app/tests/team-brief.test.ts::an earlier result needs a version-specific review before verification`
- Environment: Local desktop runtime or Chromium with synthetic fixtures.
- Known gaps: No external account or provider.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1156a"></a>
#### MUS-SPEC-12-1156A: a positive status cannot waive an unmet result check

- Precondition: A live assignment gets revised instructions.
- Action: The worker claims compliance but repeats a withdrawn term and tries to delegate.
- Expected result: Record the discrepancy for this version, withhold delegation and prevent verification of that result.
- Test: `packages/agent-app/tests/team-brief.test.ts::a positive status cannot waive an unmet result check`
- Environment: Local desktop runtime or Chromium with synthetic fixtures.
- Known gaps: No external account or provider.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1156b"></a>
#### MUS-SPEC-12-1156B: check actual worker output without promoting text checks to ticket verification

- Precondition: An updated brief contains target and excluded text.
- Action: The worker follows the correction.
- Expected result: The latest reply passes the deterministic checks without automatically verifying its ticket.
- Test: `packages/agent-app/tests/team-brief.test.ts::check actual worker output without promoting text checks to ticket verification`
- Environment: Local desktop runtime or Chromium with synthetic fixtures.
- Known gaps: No external account or provider.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1156c"></a>
#### MUS-SPEC-12-1156C: revised requirements retain checks across edits and reject replay drift

- Precondition: A request has requirements.
- Action: Edit the instructions, replay with altered checks and try a contradictory check.
- Expected result: A changed payload cannot reuse an operation id and contradictory checks do not start work.
- Test: `packages/agent-app/tests/team-brief.test.ts::revised requirements retain checks across edits and reject replay drift`
- Environment: Local desktop runtime or Chromium with synthetic fixtures.
- Known gaps: No external account or provider.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1156d"></a>
#### MUS-SPEC-12-1156D: a late pre-change stream stays separate from the current team result

- Precondition: A worker reads the original request before a correction arrives.
- Action: Finish its old stream after steering and then stream the corrected reply.
- Expected result: Only the final revised output goes to the room. Both phases remain separate in worker history.
- Test: `packages/agent-app/tests/team-brief.test.ts::a late pre-change stream stays separate from the current team result`
- Environment: Local desktop runtime or Chromium with synthetic fixtures.
- Known gaps: No external account or provider.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1156e"></a>
#### MUS-SPEC-12-1156E: edit text checks and inspect a hosted request before the first reply

- Precondition: An authorized team request is visible before its board tickets arrive.
- Action: Edit the request, enter optional phrases, and inspect conflicting and successful responses.
- Expected result: Controls stay usable without a local ticket, text results stay separate from delivery, and a missing grant exposes no action.
- Test: `packages/agent-app/tests/question-answer.browser.tsx::edit text checks and inspect a hosted request before the first reply`
- Environment: Local desktop runtime or Chromium with synthetic fixtures.
- Known gaps: No external account or provider.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1275a"></a>
#### MUS-SPEC-12-1275A: A task whose writes were all refused is not marked implemented

- Precondition: A project task with a folder. Its run uses Muster's file tools at read-only access.
- Action: Start the task. The agent tries write_file twice, both refused, and ends with "Done. I saved the report". Then run a second task where one write is refused and the next one saves.
- Expected result: The first task ends blocked, not implemented. Its reason says every file change the agent tried was refused, so nothing was saved, and quotes "read-only access". No file was written. The second task ends implemented and its file is there.
- Test: `packages/agent-app/tests/live-benchmark-1275.test.ts::a task run whose every write was refused is blocked, not implemented, even when the agent says it saved the file`
- Environment: Node test runner; the real agent service and task store in a temp folder, with a fake provider that calls the real tool executor.
- Known gaps: The status comes from the tool rows of the run's last turn. A run that tried no file change at all is judged as before. Writes refused inside a CLI agent's own sandbox count only when the CLI reports them as failed or declined file changes.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1265a"></a>
#### MUS-SPEC-12-1265A: The project Discussion shows times in the chat view's local clock

- Precondition: A project Discussion with a message sent at 20:43 UTC and a reply at 20:45 UTC, viewed in India (UTC+5:30).
- Action: Open the Discussion.
- Expected result: The messages read 02:13 and 02:15, the same text and hover date the chat view shows for the same time, not 20:43 and 20:45.
- Test: `packages/agent-app/tests/existing-ui-1265-dom.tsx::the project Discussion shows message times in the same local clock as the chat view`
- Environment: Node script with a fake DOM (linkedom), the platform pinned to Linux and the clock to India (UTC+5:30); the real components and store; no Electron.
- Known gaps: Server stamps without a time zone (Enterprise threads) keep their own clock and are not covered.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1265b"></a>
#### MUS-SPEC-12-1265B: The project Discussion renders replies as Markdown

- Precondition: A project Discussion with an agent reply holding a heading, bold text, a list and inline code.
- Action: Open the Discussion.
- Expected result: The reply renders with the chat view's Markdown renderer (heading, bold, two list items, code) and shows no raw marks; your own message stays plain text, as in the chat view.
- Test: `packages/agent-app/tests/existing-ui-1265-dom.tsx::the project Discussion renders an agent reply as Markdown, like the chat view`
- Environment: Node script with a fake DOM (linkedom), the platform pinned to Linux and the clock to India (UTC+5:30); the real components and store; no Electron.
- Known gaps: Layout inside the bubble is checked in the app screenshots, not by this test.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1241a"></a>
#### MUS-SPEC-12-1241A: three parallel agents with a budget for two: the request asks first, and within budget the third waits and never overspends

- Precondition: A project with a 1,500-token run history, a 5,000-token monthly budget, the budget stop on, and three agents.
- Action: Check the budget for three runs, send to all three without a choice, then send again choosing to run within the budget.
- Expected result: The check shows 4,500 needed, 3,500 free, 2 that fit. Without a choice the send is refused with the estimate and what to change, and nothing is created or run. Within budget, two agents run, the third ends Blocked with "the budget reserved for this team request ran out", total spend stays at or under 5,000 tokens, and the reservation is released afterwards.
- Test: `packages/agent-app/tests/budget-reservation.test.ts::three parallel agents with a budget for two: the request asks first, and within budget the third waits and never overspends`
- Environment: Real agent service and SQLite on a temporary data directory with a scripted provider; no account, model or network.
- Known gaps: Token budget only (the scripted model has no price). A running agent is not stopped mid-run; that is the separate turn-level stop. The desktop app has no control to pick a choice yet; it shows the refusal in its existing error notice.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1241b"></a>
#### MUS-SPEC-12-1241B: run anyway reserves for every agent, all of them run, and the choice is recorded

- Precondition: The same project and budget as 1241A.
- Action: Send to all three agents choosing to run anyway.
- Expected result: All three agents run and the activity log records the reservation made over the budget by choice.
- Test: `packages/agent-app/tests/budget-reservation.test.ts::run anyway reserves for every agent, all of them run, and the choice is recorded`
- Environment: Real agent service and SQLite on a temporary data directory with a scripted provider; no account, model or network.
- Known gaps: Does not check the meter in the Budget tab.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1241c"></a>
#### MUS-SPEC-12-1241C: parallel draws on a reservation for two: two start, the third waits, and money held is not free for other starts

- Precondition: A $10 reservation for three tasks at an estimate of $5 per run.
- Action: Start all three at once, then finish the first two at $4.20 and $4.60.
- Expected result: Two draws succeed and the third waits while they run. Once neither runs, the third is out of budget. Held money is $10 before spend and $1.20 after; the reservation is kept while a task can still start and released when none can.
- Test: `packages/agent-app/tests/budget-reservation.test.ts::parallel draws on a reservation for two: two start, the third waits, and money held is not free for other starts`
- Environment: Real SQLite in memory; no agent service.
- Known gaps: Draw accounting only; the service path is 1241A.
- Evidence: UNVERIFIED

<a id="mus-spec-12-1226a"></a>
#### MUS-SPEC-12-1226A: a running project task stops mid-run once its reported spend reaches the project budget

- Precondition: A project with a 1,000-token monthly budget, the budget stop on, and nothing spent yet.
- Action: Start a long task run. While it is still running, the provider reports 1,500 tokens for it.
- Expected result: Muster stops the run without waiting for it to finish. The task is Blocked with a reason that names the budget and says the work so far is kept. The run's chat shows a notice in the same words. One budget incident is raised, the activity log says why the run stopped, no continuation or retry starts, and a new start is refused.
- Test: `packages/agent-app/tests/project-budget-turn-stop.test.ts::a running project task stops mid-run once its reported spend reaches the project budget`
- Environment: Local agent service with real SQLite, a real git repository and a scripted provider.
- Known gaps: Spend in flight is priced from the user's or the catalog's price; a model with no price counts only toward a token budget. A provider that reports usage only when the turn ends is stopped at that point, not earlier. Team chats and reviewer runs are checked only at their start.
- Evidence: UNVERIFIED

# MUS-SPEC-11: Memory

Memory lets agents recall facts and decisions across chats. It is stored locally per user and per Project.

What the user can do:
- see what an agent recalled for a reply, and open the memory behind it;
- browse, search, edit and delete memories, and turn memory on or off per Project;
- reflect on a chat to save what was learned.

Boundaries:
- Memory never stores secrets; redaction (clause [19](19-security-and-redaction.md)) runs before anything is saved.
- One Project's memory is not recalled in another Project.

## Acceptance cases

| Case | What the assertions check | Test |
|---|---|---|
| [MUS-SPEC-11-398A](11-memory.md#mus-spec-11-398a) | All 20 start compact with source and summary; only the selected suggestion opens its editor; remembering removes that suggestion. | [`memory suggestions start as compact source rows and expand for review`](../../../packages/agent-app/tests/ui-sweep-dom.tsx) |
| [MUS-SPEC-11-471A](11-memory.md#mus-spec-11-471a) | A memory suggestion row is left out of the transcript rows while other notices stay. | [`memory offers stay out of the transcript (they live in the Memory inbox)`](../../../packages/agent-app/tests/activity.test.ts) |
| [MUS-SPEC-11-471B](11-memory.md#mus-spec-11-471b) | Five finished runs in one chat leave one listed suggestion in the Memory inbox (the newest), all five are recorded, and a restart does not reset the limit. | [`many turns in one chat list at most one offer per day, older ones are kept as replaced, and the throttle survives a restart`](../../../packages/agent-app/tests/memory-run.test.ts) |
| [MUS-SPEC-11-467A](11-memory.md#mus-spec-11-467a) | A Personal rule and a Personal note about the user both reach a chat in a folder. | [`folder chats still get Personal directives and Personal facts the user already gave`](../../../packages/agent-app/tests/memory-run.test.ts) |
| [MUS-SPEC-11-467B](11-memory.md#mus-spec-11-467b) | A bare "continue" searches memory with the first request and recent user messages, ends with "continue", stays within 1,600 characters, and recalls the matching note. | [`recall query uses the task and recent user messages, so a bare "continue" still recalls`](../../../packages/agent-app/tests/memory-run.test.ts) |
| [MUS-SPEC-11-467C](11-memory.md#mus-spec-11-467c) | The default recall wait is 4,000 ms instead of 1,800 ms. | [`the default recall timeout is raised to about four seconds`](../../../packages/agent-app/tests/memory-run.test.ts) |
| [MUS-SPEC-11-558A](11-memory.md#mus-spec-11-558a) | After the first save fails slowly and a later toggle saves, the later choice (After runs) is still selected. | [`a failed memory save does not undo a later toggle that went through`](../../../packages/agent-app/tests/memory-settings-rollback-dom.tsx) |
| [MUS-SPEC-11-673A](11-memory.md#mus-spec-11-673a) | Repository evidence records the branch as release when a tag shares the name. | [`checkout and memory name the branch when a tag shares its name`](../../../packages/agent-app/tests/branch-tag-same-name.test.ts) |
| [MUS-SPEC-11-117A](11-memory.md#mus-spec-11-117a) | Only admins set policy. Account overrides are private, survive a lock and cannot bypass it through legacy commands. | [`account memory follows organisation defaults and enforced choices`](../../../packages/server/tests/memory-policy.test.ts) |
| [MUS-SPEC-11-117B](11-memory.md#mus-spec-11-117b) | Banks and directives are distinct, local saves stay local and disabled turns receive no context. | [`hosted memory separates accounts and suppresses remote and disabled recall`](../../../packages/agent-app/tests/memory-run.test.ts) |
| [MUS-SPEC-11-117C](11-memory.md#mus-spec-11-117c) | Import assigns a new ID; only the owning scope can edit it. | [`directive import creates a fresh scoped copy and rejects foreign edits`](../../../packages/agent-app/tests/memory-run.test.ts) |
| [MUS-SPEC-11-117D](11-memory.md#mus-spec-11-117d) | Members choose or inherit an engine. Only admins see policy controls; locking shows the enforced engine and unlocking restores the override. | [`server memory settings respect account overrides and organisation locks`](../../../packages/agent-app/tests/server-memory-settings-dom.tsx) |
| [MUS-SPEC-11-117E](11-memory.md#mus-spec-11-117e) | Concurrent account requests keep separate memory contexts across awaits. Calls outside a request have no memory access. | [`runtime host carries each memory decision through asynchronous work`](../../../packages/server/tests/memory-policy.test.ts) |
| [MUS-SPEC-11-1088A](11-memory.md#mus-spec-11-1088a) | hosted workspace memory (#1088) | [`workspace memory follows live grants and private scopes`](../../../packages/server/tests/memory-policy.test.ts) |
| [MUS-SPEC-11-1088B](11-memory.md#mus-spec-11-1088b) | hosted engine failure (#1088) | [`hosted recall checks live access and isolates failed connections`](../../../packages/agent-app/tests/memory-run.test.ts) |
| [MUS-SPEC-11-1088C](11-memory.md#mus-spec-11-1088c) | workspace settings (#1088) | [`workspace controls follow server grants`](../../../packages/agent-app/tests/server-memory-settings-dom.tsx) |
| [MUS-SPEC-11-1261A](11-memory.md#mus-spec-11-1261a) | hosted memory against a real Hindsight engine | [`hosted memory against a real Hindsight: retain, recall, per-person privacy, organisation default and workspace override`](../../../packages/server/tests/hindsight-live.test.ts) |
| [MUS-SPEC-11-1261B](11-memory.md#mus-spec-11-1261b) | a person with no saved memory is not a failed engine | [`recall on a bank nobody has written to is an empty memory, not a failed connection`](../../../packages/agent-app/tests/hindsight-service.test.ts) |
| [MUS-SPEC-11-1088D](11-memory.md#mus-spec-11-1088d) | explicit workspace publication (#1088) | [`only explicitly published workspace text crosses actors`](../../../packages/agent-app/tests/memory-run.test.ts) |
| [MUS-SPEC-11-1225A](11-memory.md#mus-spec-11-1225a) | private memory is never reachable by another person or an administrator (handoff 1222) | [`one person's private memory is never recalled, reflected, browsed or contributed to a run for another person or an administrator`](../../../packages/agent-app/tests/memory-privacy.test.ts) |
| [MUS-SPEC-11-1225B](11-memory.md#mus-spec-11-1225b) | work with no signed-in person has no memory, and a hosted person's notes never fall back to a shared home folder (handoff 1222) | [`work with no signed-in person (scheduled, background, watch) has no memory access at all`](../../../packages/agent-app/tests/memory-privacy.test.ts) |
| [MUS-SPEC-11-1225C](11-memory.md#mus-spec-11-1225c) | a failing engine never moves private memory to another scope, engine or the workspace bank (handoff 1222) | [`a failing or unreachable engine never moves a private write or recall to another scope, engine or the workspace bank`](../../../packages/agent-app/tests/memory-privacy.test.ts) |
| [MUS-SPEC-11-1225D](11-memory.md#mus-spec-11-1225d) | revoked access stops an in-flight answer from reaching the caller (handoff 1222) | [`access revoked while an engine call is in flight stops the answer from reaching the caller`](../../../packages/agent-app/tests/memory-privacy.test.ts) |
| [MUS-SPEC-11-1225E](11-memory.md#mus-spec-11-1225e) | a published workspace note is withdrawn by its publisher only (handoff 1222) | [`a published workspace note can be withdrawn by the person who published it and by nobody else`](../../../packages/agent-app/tests/memory-privacy.test.ts) |
| [MUS-SPEC-11-1225F](11-memory.md#mus-spec-11-1225f) | publication and withdrawal are audited without the note text (handoff 1222) | [`publishing and withdrawing workspace memory is audited without the memory text`](../../../packages/server/tests/memory-policy.test.ts) |
| [MUS-SPEC-11-1225G](11-memory.md#mus-spec-11-1225g) | desktop-only memory stores stay closed to hosted people; accounts differ by tenant, project and person; limits only narrow (handoff 1222) | [`desktop-only memory stores stay closed to hosted people and each person, project and tenant has its own account`](../../../packages/server/tests/memory-policy.test.ts) |
| [MUS-SPEC-11-1292A](11-memory.md#mus-spec-11-1292a) | The real-engine Hindsight live suite passes against a fake engine over HTTP and fails against a leaky one, which proves the harness and the privacy checks (simulated Hindsight). | [`SIMULATED Hindsight: the real-engine live suite (retain, recall, per-person privacy, organisation default, workspace override, revocation, secrets) passes against the fake engine over HTTP, which proves the harness and the suite are wired and the suite fails on a leak`](../../../packages/server/tests/hindsight-fake-1292.test.ts) |
| [MUS-SPEC-11-1292B](11-memory.md#mus-spec-11-1292b) | Reflect answers each person from their own bank only, the engine prompt and model never contain another person's note, and a removed member is refused (simulated Hindsight). | [`SIMULATED Hindsight: reflect answers each person from their own bank only; the prompt the engine builds and the model it asks never contain another person's note, and a member removed from the workspace is refused`](../../../packages/server/tests/hindsight-fake-1292.test.ts) |
| [MUS-SPEC-11-1292C](11-memory.md#mus-spec-11-1292c) | The organisation default and the workspace override decide before any request leaves; local-only and locked-off settings reach neither retain, recall nor reflect, and a person cannot widen them (simulated Hindsight). | [`SIMULATED Hindsight: the organisation default and the workspace override decide before any request leaves; a local-only workspace and a locked-off organisation reach neither retain, recall nor reflect, and a person cannot widen what the workspace narrowed`](../../../packages/server/tests/hindsight-fake-1292.test.ts) |
| [MUS-SPEC-11-1292D](11-memory.md#mus-spec-11-1292d) | Secrets are scrubbed before retain, an engine without a language model reports reflect as unavailable without leaking, and an outage never turns a refusal into an answer (simulated Hindsight). | [`SIMULATED Hindsight: secrets are scrubbed before retain, an engine without a language model reports reflect as unavailable without leaking, and an engine outage never turns a refusal into an answer`](../../../packages/server/tests/hindsight-fake-1292.test.ts) |
| [MUS-SPEC-11-1279A](11-memory.md#mus-spec-11-1279a) | After a note is deleted, its engine copy (stored under its own engine id, linked by document id) is absent from the run context, browse and recall; the engine delete is queued; a corrected note's engine copy is not recalled either. | [`a deleted note's engine copy (same document_id) never reaches the run context`](../../../packages/agent-app/tests/memory-privacy.test.ts) |
| [MUS-SPEC-11-1279B](11-memory.md#mus-spec-11-1279b) | Over 18 labelled requests, at least 40% of the recalled notes are relevant and at least 60% of the wanted notes are found; an unrelated preference never takes a note slot; at most two ride along as standing preferences; "continue" and a README typo fix get at most two notes. | [`saved preferences no longer crowd out the notes a request needs`](../../../packages/agent-app/tests/memory-recall-quality.test.ts) |
| [MUS-SPEC-11-1279C](11-memory.md#mus-spec-11-1279c) | After one recall that never answers, the next turn takes under 50 ms and does not ask the engine, status reads local-only with a reason, and the engine is asked again after a minute; an engine whose last request failed is also skipped, and so is one that outlasts the run's 2-second prompt budget. | [`a hung or failing memory engine is skipped for a minute instead of slowing every turn, and status says so`](../../../packages/agent-app/tests/hindsight-service.test.ts) |
| [MUS-SPEC-11-1279D](11-memory.md#mus-spec-11-1279d) | A run suggestion does not start with the request and holds no "Done.", "Review the changes…" or "Let me know…"; it keeps the sentence naming the changed files; the request is stored beside it; a boilerplate-only answer becomes "Changed <files>."; the auto-saved lesson holds only the outcome. | [`a run suggestion is the lesson from the outcome, not the request plus a status line`](../../../packages/agent-app/tests/memory-completion.test.ts) |
| [MUS-SPEC-11-1301A](11-memory.md#mus-spec-11-1301a) | In turn 2 of a chat, "How do I run the tests?" recalls the test-suite note after a question about ports; the 8080 and 3000 port notes never ride together (the newest is kept and marked); saving the same text twice returns `duplicateOf` and stores no second copy. | [`a later topic in a chat is recalled, a contradicting pair never rides together, and saving the same text twice gives duplicateOf`](../../../packages/agent-app/tests/memory-recall-quality.test.ts) |
| [MUS-SPEC-11-1301B](11-memory.md#mus-spec-11-1301b) | Run context keeps only the newest of near-duplicate notes, and of two notes that are the same but for a number or a negation keeps the newest marked "(replaces an older note)"; short notes that differ in their key word, or in their subject and number, are both kept; lexical recall stems words and counts the current message's words twice. | [`run context keeps the newest of near-duplicate or contradicting notes; lexical recall stems words and weighs the current message`](../../../packages/agent-app/tests/memory-completion.test.ts) |
| [MUS-SPEC-11-1301C](11-memory.md#mus-spec-11-1301c) | A note recalled locally and from the engine (by its `local_id`) is one candidate, kept as the local record with source "both" and the engine score. | [`a note recalled locally and from the engine (its local_id) is one candidate, kept as the local record with the engine score`](../../../packages/agent-app/tests/memory-run.test.ts) |
| [MUS-SPEC-11-1301D](11-memory.md#mus-spec-11-1301d) | A 20 KB Project goal holding a key reaches the run masked, cut to its bound and only inside the Project context block; an archived Project adds no goal text. | [`a 20 KB goal with a key reaches the run masked, within the block cap and inside <context>; an archived Project adds no goal`](../../../packages/agent-app/tests/project-goal-context.test.ts) |
| [MUS-SPEC-11-1301E](11-memory.md#mus-spec-11-1301e) | Two finished edit runs in one chat on one day leave one listed suggestion, carrying the newer summary; the older one stays stored as replaced; after the day's suggestion is dismissed, a third run is held. | [`a second finished run in one chat on one day replaces the listed suggestion instead of being lost`](../../../packages/agent-app/tests/memory-run.test.ts) |
| [MUS-SPEC-11-1301F](11-memory.md#mus-spec-11-1301f) | The memory block's data names every selected note id, at most 6 texts that are masked and at most 140 characters, and the scope label; the run's context-sources notice carries it. | [`the recalled notes that joined a run ride on its context-sources data: ids, short redacted texts and the scope`](../../../packages/agent-app/tests/memory-run.test.ts) |
| [MUS-SPEC-11-1301G](11-memory.md#mus-spec-11-1301g) | `memory.counts` returns, for each scope asked (Personal as ''), the number of notes `memory.browse` lists there. | [`memory.counts gives each scope the number of notes browse lists`](../../../packages/agent-app/tests/memory-run.test.ts) |
| [MUS-SPEC-11-1233A](11-memory.md#mus-spec-11-1233a) | On a repository bank on a memory server the suggestion button reads "Remember for team" and the form button "Save for team"; local-only, not set up, Personal and no-remote banks keep "Remember" and "Save memory". | [`on a repository bank shared on a memory server the Remember controls name the team, and local or personal banks keep their words`](../../../packages/agent-app/tests/memory-team-wording-dom.tsx) |
| [MUS-SPEC-11-1233B](11-memory.md#mus-spec-11-1233b) | A repository folder with a memory server is 'team' with an endpoint, and its after-run notice reads "Saved a note about this run to team memory."; without a server there is no endpoint and the notice is unchanged. | [`a repository folder on a shared memory server is team memory and the after-run notice says so; without a server it does not`](../../../packages/agent-app/tests/memory-run.test.ts) |
| [MUS-SPEC-11-1235A](11-memory.md#mus-spec-11-1235a) | Two people on one repository get different bank ids on Personal and one bank id on Team; the Team id is the old id, so existing banks stay readable. | [`the same repository gives two people different banks on Personal and one bank on Team, and Team keeps the old bank id`](../../../packages/agent-app/tests/memory-identity.test.ts) |
| [MUS-SPEC-11-1235B](11-memory.md#mus-spec-11-1235b) | Folders that existed when a memory server was already set up stay on their Team bank; later folders and fresh setups start Personal; the choice persists and moves saves. | [`an existing memory server keeps existing folders on their team bank, new folders start Personal, and the choice moves saves`](../../../packages/agent-app/tests/memory-bank-scope.test.ts) |
| [MUS-SPEC-11-1235C](11-memory.md#mus-spec-11-1235c) | Two people on one memory server with the same repository only share notes when both choose Team. | [`two people on one memory server with the same repository share notes only when both choose Team`](../../../packages/agent-app/tests/memory-bank-scope.test.ts) |

### Memory suggestions (#471)

<a id="mus-spec-11-471a"></a>
#### MUS-SPEC-11-471A: Memory suggestions stay out of the chat transcript

- Precondition: A chat timeline with a memory suggestion row and a compaction notice.
- Action: Build the transcript rows from the timeline.
- Expected result: Only the compaction notice is a row. The memory suggestion is not shown in the transcript.
- Test: `packages/agent-app/tests/activity.test.ts::memory offers stay out of the transcript (they live in the Memory inbox)`
- Environment: Node test runner; the renderer's timeline projection, no DOM.
- Known gaps: Checks the projection that builds the rows, not the rendered transcript. The Memory inbox list is covered by MUS-SPEC-11-471B.
- Evidence: UNVERIFIED

<a id="mus-spec-11-471b"></a>
#### MUS-SPEC-11-471B: Each chat lists at most one memory suggestion per day

- Precondition: A chat in a folder with memory set to ask before saving. Five different runs finish in it, each with a file edit and a real answer.
- Action: Let each run settle, then read the Memory inbox. Restart the memory domain and let a sixth run settle.
- Expected result: One suggestion is listed in the inbox and the other four are recorded as replaced rows that are not listed. After the restart the sixth run replaces the listed one, so the chat still has one listed suggestion that day and it is the sixth run's.
- Test: `packages/agent-app/tests/memory-run.test.ts::many turns in one chat list at most one offer per day, older ones are kept as replaced, and the throttle survives a restart`
- Environment: Node test runner; the memory domain on a temp database with a fake memory service; no network.
- Known gaps: Uses the local clock for "today" and does not cross midnight. It reads the stored rows and the inbox list, not the rendered Memory screen.
- Evidence: local; cd packages/agent-app && PATH=<node and git only> node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/memory-run.test.ts (Linux); exit 0; 25 passed, 0 failed, 0 skipped; commit 3b686b17bc1f46acc47c224e8caf30c0b8246c1d

### Recall in every chat (#467)

<a id="mus-spec-11-467a"></a>
#### MUS-SPEC-11-467A: Personal rules and notes reach chats in a folder or Project

- Precondition: A chat in a folder. Memory holds a Personal rule "Always answer in British English" and a Personal note "My name is Priya and I prefer pnpm over npm". The folder has no notes of its own.
- Action: Build the memory context for the message "Which package manager do I prefer, pnpm or npm?".
- Expected result: The context includes the Personal rule and the Personal note, so the agent in a folder or Project chat sees what the user already said about themselves.
- Test: `packages/agent-app/tests/memory-run.test.ts::folder chats still get Personal directives and Personal facts the user already gave`
- Environment: Node test runner; the memory domain on a temp database with a fake memory service; no network.
- Known gaps: Calls the memory prompt contributor, not a whole turn through the agent service. The composer's recall chip preview uses the same scopes but is not asserted here.
- Evidence: UNVERIFIED

<a id="mus-spec-11-467b"></a>
#### MUS-SPEC-11-467B: Recall looks at the task and recent messages, not only the latest one

- Precondition: A chat whose first message was "Build the invoice exporter with the Acme staging pipeline", then a reply, then "Use the CSV format". Memory holds a note "Acme staging pipeline needs the deploy token from vault".
- Action: Build the memory context for the message "continue". Then build it again after a 5,000-character user message, for a 5,000-character current message.
- Expected result: The search text holds the first request, the recent user messages and "continue" last, and the note about the deploy token is recalled. With very long messages the search text never goes over 1,600 characters and the current message keeps most of that space.
- Test: `packages/agent-app/tests/memory-run.test.ts::recall query uses the task and recent user messages, so a bare "continue" still recalls`
- Environment: Node test runner; the memory domain on a temp database with a fake memory service that records its search text; no network.
- Known gaps: Calls the memory prompt contributor, not a whole turn. It shows what text the memory service is asked about, not how well the real service ranks results.
- Evidence: UNVERIFIED

<a id="mus-spec-11-467c"></a>
#### MUS-SPEC-11-467C: Recall waits up to four seconds

- Precondition: The memory domain with its default settings.
- Action: Read the recall wait the domain uses by default.
- Expected result: It is 4,000 ms, so a slow memory service gets more time before the turn goes on without recall.
- Test: `packages/agent-app/tests/memory-run.test.ts::the default recall timeout is raised to about four seconds`
- Environment: Node test runner; no provider or network.
- Known gaps: Checks the value only, not a slow service being waited for. The abort of a request that runs out of time is covered by an existing test that sets its own short wait. It does not cover the memory context being sent again after a provider change: the only test for that passes on main, so it is not linked.
- Evidence: UNVERIFIED

### Memory settings

<a id="mus-spec-11-558a"></a>
#### MUS-SPEC-11-558A: A failed memory save does not undo a later toggle that went through

- Precondition: Settings > Memory is open. The first save is slow and then fails; the next save works.
- Action: Switch "Use memory in agent runs", then right away pick "After runs" for "After a run completes".
- Expected result: When the first save fails, its error is shown, but "After runs" stays selected because the later save went through.
- Test: `packages/agent-app/tests/memory-settings-rollback-dom.tsx::a failed memory save does not undo a later toggle that went through`
- Environment: Node and linkedom: a DOM suite with the real PreferencesScreen and a fake bridge; no server.
- Known gaps: Does not check the error notice text.
- Evidence: UNVERIFIED

<a id="mus-spec-11-673a"></a>
#### MUS-SPEC-11-673A: Memory records the branch when a tag has the same name

- Precondition: A repository on branch release with a tag also named release.
- Action: Read the repository evidence that memory saves.
- Expected result: The branch recorded is release.
- Test: `packages/agent-app/tests/branch-tag-same-name.test.ts::checkout and memory name the branch when a tag shares its name`
- Environment: Node test runner; git on PATH; a real repository in a temp folder.
- Known gaps: Reads the evidence function only. It does not save a memory. The same test covers check-out (MUS-SPEC-12-673A).
- Evidence: UNVERIFIED

<a id="mus-spec-11-398a"></a>
#### MUS-SPEC-11-398A: Memory suggestions start as compact source rows and expand for review

- Precondition: Memory has 20 pending suggestions with long transcripts.
- Action: Open Memory, expand one suggestion and remember it.
- Expected result: All 20 start compact with source and summary; only the selected suggestion opens its editor; remembering removes that suggestion.
- Test: `packages/agent-app/tests/ui-sweep-dom.tsx::memory suggestions start as compact source rows and expand for review`
- Environment: Node and linkedom with the real renderer and a fixture bridge; responsive navigation uses a window media-query fixture. No desktop app or network.
- Known gaps: Does not exercise a live provider or imported history database. Visual layout is checked separately in a browser harness.
- Evidence: UNVERIFIED

<a id="mus-spec-11-117a"></a>
#### MUS-SPEC-11-117A: account memory follows organisation defaults and enforced choices

- Precondition: Two accounts share a server with no saved memory policy.
- Action: Set account and organisation choices, force local and off, then unlock.
- Expected result: Only admins set policy. Account overrides are private, survive a lock and cannot bypass it through legacy commands.
- Test: `packages/server/tests/memory-policy.test.ts::account memory follows organisation defaults and enforced choices`
- Environment: Node 24, SQLite and a recording runtime.
- Known gaps: No browser sign-in.
- Evidence: UNVERIFIED

<a id="mus-spec-11-117b"></a>
#### MUS-SPEC-11-117B: hosted memory separates accounts and suppresses remote and disabled recall

- Precondition: A shared runtime with a configured Hindsight fixture.
- Action: Save and recall a directive under distinct accounts, local-only mode and disabled mode.
- Expected result: Banks and directives are distinct, local saves stay local and disabled turns receive no context.
- Test: `packages/agent-app/tests/memory-run.test.ts::hosted memory separates accounts and suppresses remote and disabled recall`
- Environment: Node 24 with a fake Hindsight client.
- Known gaps: No real Hindsight network calls.
- Evidence: UNVERIFIED

<a id="mus-spec-11-117c"></a>
#### MUS-SPEC-11-117C: directive import creates a fresh scoped copy and rejects foreign edits

- Precondition: An account-aware memory domain with a personal directive and a folder.
- Action: Export the directive, import into the folder, edit the copy and try editing it from another scope and account.
- Expected result: Import assigns a new ID; only the owning scope can edit it.
- Test: `packages/agent-app/tests/memory-run.test.ts::directive import creates a fresh scoped copy and rejects foreign edits`
- Environment: Node 24 with a temporary memory store.
- Known gaps: Domain only; shared server RPC still forbids archive operations.
- Evidence: UNVERIFIED

<a id="mus-spec-11-117d"></a>
#### MUS-SPEC-11-117D: server memory settings respect account overrides and organisation locks

- Precondition: A hosted Settings screen with an unlocked organisation default.
- Action: Browse as a member without server configuration controls, pick an engine, reset to the default, then enforce and release a policy as admin.
- Expected result: Members choose or inherit an engine. Only admins see policy controls; locking shows the enforced engine and unlocking restores the override.
- Test: `packages/agent-app/tests/server-memory-settings-dom.tsx::server memory settings respect account overrides and organisation locks`
- Environment: React, linkedom and a server bridge fixture.
- Known gaps: No live accounts.
- Evidence: UNVERIFIED

<a id="mus-spec-11-117e"></a>
#### MUS-SPEC-11-117E: runtime host carries each memory decision through asynchronous work

- Precondition: Two accounts dispatch commands through the same runtime host.
- Action: Interleave async runtime reads with different engine preferences, then call outside dispatch.
- Expected result: Concurrent account requests keep separate memory contexts across awaits. Calls outside a request have no memory access.
- Test: `packages/server/tests/memory-policy.test.ts::runtime host carries each memory decision through asynchronous work`
- Environment: SQLite, real RPC and runtime host with a temporary service fixture.
- Known gaps: No model or network calls.
- Evidence: UNVERIFIED

<a id="mus-spec-11-1088a"></a>
#### MUS-SPEC-11-1088A: hosted workspace memory (#1088)

- Precondition: Two people belong to two workspaces using one folder.
- Action: Switch actors and workspaces, narrow policy, opt out, revoke access and restart.
- Expected result: Persistent private banks separate tenant, workspace and actor. Only admins set organisation policy. Workspace owners can restrict but cannot override a lock. Direct calls and deferred work recheck scope. Only explicitly published, safe text is shared.
- Test: `packages/server/tests/memory-policy.test.ts::workspace memory follows live grants and private scopes`
- Environment: Temporary SQLite and RPC.
- Known gaps: No live enterprise deployment.
- Evidence: UNVERIFIED

<a id="mus-spec-11-1088b"></a>
#### MUS-SPEC-11-1088B: hosted engine failure (#1088)

- Precondition: An account uses a configured remote memory service.
- Action: Change connection after a failed request and restart.
- Expected result: Never forward an old key or expose service errors. Revoked work cannot contribute context.
- Test: `packages/agent-app/tests/memory-run.test.ts::hosted recall checks live access and isolates failed connections`
- Environment: Local HTTP fixture, no live account.
- Known gaps: No live enterprise deployment.
- Evidence: UNVERIFIED

<a id="mus-spec-11-1088c"></a>
#### MUS-SPEC-11-1088C: workspace settings (#1088)

- Precondition: Different signed-in members have different levels of access.
- Action: Open hosted memory as employee and lead.
- Expected result: Show effective private memory and only permitted workspace choices.
- Test: `packages/agent-app/tests/server-memory-settings-dom.tsx::workspace controls follow server grants`
- Environment: Isolated renderer with test accounts.
- Known gaps: No live enterprise deployment.
- Evidence: UNVERIFIED

<a id="mus-spec-11-1088d"></a>
#### MUS-SPEC-11-1088D: explicit workspace publication (#1088)

- Precondition: Two accounts have access to one project.
- Action: Publish selected notes and read them as a different project member.
- Expected result: Private notes stay private. Only sanitized, deliberately published text is shared.
- Test: `packages/agent-app/tests/memory-run.test.ts::only explicitly published workspace text crosses actors`
- Environment: Temporary SQLite profiles.
- Known gaps: No live enterprise deployment.
- Evidence: UNVERIFIED

<a id="mus-spec-11-1225a"></a>
#### MUS-SPEC-11-1225A: private memory is never reachable by another person or an administrator

- Precondition: Hosted memory domain with three signed-in people (Alice, Bob, an administrator) in one project, a fake in-process Hindsight engine that keeps one store per bank and logs which bank each call touched. Alice has saved a Personal note and a folder note.
- Action: As Bob and as the administrator: browse, recall, reflect, list, and build the memory context for a run. Then read which banks the engine was asked about.
- Expected result: Alice gets her own notes. Neither Bob nor the administrator sees any of her text from any of those paths, and the engine is only ever asked about banks derived from the caller's own account.
- Test: `packages/agent-app/tests/memory-privacy.test.ts::one person's private memory is never recalled, reflected, browsed or contributed to a run for another person or an administrator`
- Environment: Node test runner; fake engine, temp SQLite database; no network, no real account.
- Known gaps: The fake engine is a model of Hindsight, not Hindsight. Reflection and consolidation inside a real engine are not exercised. A real Hindsight deployment is not covered (needs approval).
- Evidence: UNVERIFIED

<a id="mus-spec-11-1225b"></a>
#### MUS-SPEC-11-1225B: work with no signed-in person has no memory, and a hosted person's notes never fall back to a shared home folder

- Precondition: The real agent service built with a per-request memory scope (the hosted shape), the built memory core, a scratch HOME. Alice saved a note.
- Action: Read it as Bob and as an administrator. Then run every memory command with no signed-in person (what a scheduled run, a connector wake-up or a background task has). Then read as Alice again and look for a `.muster` folder in the scratch HOME.
- Expected result: Bob and the administrator see nothing of Alice's. Every memory command refuses with "disabled" when nobody is signed in. Alice still has her note. Nothing was written to the server account's home folder.
- Test: `packages/agent-app/tests/memory-privacy.test.ts::work with no signed-in person (scheduled, background, watch) has no memory access at all`
- Environment: Node test runner; needs the built memory core (`dist/runtime/core-memory.cjs`, override with MUSTER_CORE_MEMORY_DIR) and skips when it is missing. HOME is a temp folder.
- Known gaps: Depends on a built bundle. Red before this change: the per-person folder did not exist, so the memory core silently used the server account's home folder, one store for every person. A real Hindsight deployment is not covered (needs approval).
- Evidence: UNVERIFIED

<a id="mus-spec-11-1225c"></a>
#### MUS-SPEC-11-1225C: a failing engine never moves private memory to another scope, engine or the workspace bank

- Precondition: A person whose engine is Hindsight, a fake engine that fails every call, a second person in the same project.
- Action: Save a note, then browse as the second person, then build the memory context as the first. Then set the workspace limit to local, and to off, and repeat.
- Expected result: The write is tried once, against the person's own bank only, reports that it was kept in local memory, and lands in no bank and not in the workspace bank. The second person sees nothing. Recall asks only the person's own banks. Local and off make no engine call.
- Test: `packages/agent-app/tests/memory-privacy.test.ts::a failing or unreachable engine never moves a private write or recall to another scope, engine or the workspace bank`
- Environment: Node test runner; fake engine; no network.
- Known gaps: Fail-closed is shown for one failure mode (the call throws). Timeouts and partial writes in a real engine are not. A real Hindsight deployment is not covered (needs approval).
- Evidence: UNVERIFIED

<a id="mus-spec-11-1225d"></a>
#### MUS-SPEC-11-1225D: revoked access stops an in-flight answer from reaching the caller

- Precondition: A person with a live grant; a fake engine that revokes the grant while it is answering.
- Action: Call browse (with a query), recall and reflect, then build the memory context for a run.
- Expected result: Each call is refused, or returns nothing of the person's notes, and the run gets no sources.
- Test: `packages/agent-app/tests/memory-privacy.test.ts::access revoked while an engine call is in flight stops the answer from reaching the caller`
- Environment: Node test runner; fake engine; no network.
- Known gaps: Red before this change: recall, reflect and browse returned the engine's answer after the grant had gone. The window is one await long, not zero: a revoke after the final check still lets that one answer out. A real Hindsight deployment is not covered (needs approval).
- Evidence: UNVERIFIED

<a id="mus-spec-11-1225e"></a>
#### MUS-SPEC-11-1225E: a published workspace note is withdrawn by its publisher only

- Precondition: A hosted project with two people. Alice has a private note and publishes one note to the workspace.
- Action: As Bob read the workspace notes, try to withdraw Alice's note, then as Alice withdraw it, withdraw it again, and withdraw an unknown id.
- Expected result: Bob sees the note and cannot withdraw it. Alice's withdrawal removes it for Bob at once, a second withdrawal and an unknown id are refused, and Alice's private note is untouched.
- Test: `packages/agent-app/tests/memory-privacy.test.ts::a published workspace note can be withdrawn by the person who published it and by nobody else`
- Environment: Node test runner; temp SQLite database.
- Known gaps: Notes published before withdrawal existed carry no publisher and cannot be withdrawn through this command; an operator has to remove them. An administrator cannot withdraw another person's note. A real Hindsight deployment is not covered (needs approval).
- Evidence: UNVERIFIED

<a id="mus-spec-11-1225f"></a>
#### MUS-SPEC-11-1225F: publication and withdrawal are audited without the note text

- Precondition: The server dispatcher with a runtime that returns a published note.
- Action: Publish a note whose text contains a distinctive phrase, then withdraw it. Read the audit log.
- Expected result: Two entries (memory.published, memory.withdrawn) naming the actor, the project and the note id. The phrase is nowhere in the log, and the hash chain verifies.
- Test: `packages/server/tests/memory-policy.test.ts::publishing and withdrawing workspace memory is audited without the memory text`
- Environment: Node test runner; in-memory server store; no network.
- Known gaps: Records the command that succeeded. An administrator removing a note directly from the database leaves no entry. A real Hindsight deployment is not covered (needs approval).
- Evidence: UNVERIFIED

<a id="mus-spec-11-1225g"></a>
#### MUS-SPEC-11-1225G: desktop-only memory stores stay closed to hosted people; accounts differ by tenant, project and person; limits only narrow

- Precondition: The server memory policy and dispatcher with two projects and two members.
- Action: Call every desktop-only memory command under each engine. Derive accounts for different tenant, project and person combinations. Limit one project to local, then switch the organisation off with the lock on.
- Expected result: Every desktop-only command is refused. Five different tenant, project and person combinations give five accounts, and an administrator's account is not anyone else's. The limit applies to its own project only. The locked organisation switch beats every narrower choice.
- Test: `packages/server/tests/memory-policy.test.ts::desktop-only memory stores stay closed to hosted people and each person, project and tenant has its own account`
- Environment: Node test runner; in-memory server store; no network.
- Known gaps: Pins the derivation and the policy order, not a deployment with many tenants. A real Hindsight deployment is not covered (needs approval).
- Evidence: UNVERIFIED

<a id="mus-spec-11-1261a"></a>
#### MUS-SPEC-11-1261A: hosted memory against a real Hindsight engine

- Precondition: A throwaway Hindsight API server (version 1.4.1, no model route, chunks extraction) on a random local port, `HINDSIGHT_LIVE_URL` set to it. A hosted server store with an administrator and two members who share two workspaces over one folder.
- Action: Through the server dispatcher and the agent runtime's memory domain, with the shipped Hindsight client: save a note as one member and recall it; recall as the other member; save and recall their own note; set the organisation default to Hindsight, restrict one workspace to local, try a personal choice, lift the restriction, lock the organisation off; remove the second member from the workspace.
- Expected result: The save is confirmed by the real server and the note comes back from the engine as source `hindsight`. The other member gets nothing of it, and the engine holds nothing of it in their bank (a raw query finds the note in the first member's bank). A second workspace for the same person uses another bank. A workspace limited to local never writes to the engine and refuses engine recall, a personal choice cannot widen it, and lifting it brings the earlier note back. A locked off policy refuses reads and writes. A removed member is refused at once. Every bank the run created is deleted.
- Test: `packages/server/tests/hindsight-live.test.ts::hosted memory against a real Hindsight: retain, recall, per-person privacy, organisation default and workspace override`
- Environment: Node test runner with `HINDSIGHT_LIVE_URL`; skipped without it. Real Hindsight 1.4.1, local embeddings and reranker; temporary SQLite.
- Known gaps: Retain uses chunk extraction, so facts are not model-extracted and `reflect`, observations and consolidation are not exercised. One server, no auth key, no restart of the engine mid-run. Not a production deployment.
- Evidence: local; cd packages/server && HINDSIGHT_LIVE_URL=<throwaway Hindsight 1.4.1> node --experimental-transform-types --test --test-concurrency=1 tests/hindsight-live.test.ts; exit 0; 1 passed, 0 failed, 0 skipped; commit 037ecd8a349ac7ce9d8ca3d0c0b4308e7d2753c4

<a id="mus-spec-11-1261b"></a>
#### MUS-SPEC-11-1261B: a person with no saved memory is not a failed engine

- Precondition: The engine answers HTTP 404 (bank not found) to a recall, as Hindsight 1.4.1 does for a bank nobody has written to.
- Action: Recall for a person with nothing saved; then recall against an engine that answers 500.
- Expected result: The first recall returns no results and the connection reads as verified. The 500 still fails the recall and marks the connection failed.
- Test: `packages/agent-app/tests/hindsight-service.test.ts::recall on a bank nobody has written to is an empty memory, not a failed connection`
- Environment: Node test runner; stub client.
- Known gaps: Only recall treats a missing bank as empty. Reflect on a missing bank still fails.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test tests/hindsight-service.test.ts; exit 0; 11 passed, 0 failed, 0 skipped; commit 037ecd8a349ac7ce9d8ca3d0c0b4308e7d2753c4

<a id="mus-spec-11-1292a"></a>
#### MUS-SPEC-11-1292A: The real-engine Hindsight live suite passes against a fake engine over HTTP and fails against a leaky one, which proves the harness and the privacy checks (simulated Hindsight)

- Precondition: A local fake Hindsight engine (per-bank retain, recall by word overlap, list, delete, reflect through a fake model); a second "leaky" proxy that maps every bank to one shared bank.
- Action: Run tests/hindsight-live.test.ts with HINDSIGHT_LIVE_URL pointing at the fake; run it again through the leaky proxy.
- Expected result: The suite passes with nothing skipped and no unhandled endpoint against the fake, and fails through the leaky proxy.
- Test: `packages/server/tests/hindsight-fake-1292.test.ts::SIMULATED Hindsight: the real-engine live suite (retain, recall, per-person privacy, organisation default, workspace override, revocation, secrets) passes against the fake engine over HTTP, which proves the harness and the suite are wired and the suite fails on a leak`
- Environment: Real Muster client and live suite against a loopback fake engine.
- Known gaps: This does not replace 11-1261A. The fake has no embeddings, no real extraction and no real reflect; a real Hindsight engine run of the same suite is still required.
- Evidence: local; cd packages/server && node --experimental-transform-types --test --test-concurrency=1 tests/hindsight-fake-1292.test.ts (macOS 27.2, PostgreSQL 14); exit 0; 4 passed, 0 failed, 0 skipped; commit 4f0730345c57ef6710c83c1fdf28488942620a62

<a id="mus-spec-11-1292b"></a>
#### MUS-SPEC-11-1292B: Reflect answers each person from their own bank only, the engine prompt and model never contain another person's note, and a removed member is refused (simulated Hindsight)

- Precondition: The fake engine and fake model; two people with a private note each in the same workspace, one then removed.
- Action: Each person reflects on a question that both notes could answer; the removed member reflects again.
- Expected result: Each answer draws on that person's bank alone, the model route never sees the other person's note, and the removed member is refused with no request reaching the engine.
- Test: `packages/server/tests/hindsight-fake-1292.test.ts::SIMULATED Hindsight: reflect answers each person from their own bank only; the prompt the engine builds and the model it asks never contain another person's note, and a member removed from the workspace is refused`
- Environment: Real Muster memory service and server policy against loopback fakes.
- Known gaps: Retrieval quality is word overlap in the fake; whether a real engine could blend banks was not tested. Reflect is a write-class call in the server policy, so a removed member is told they lack write access.
- Evidence: local; cd packages/server && node --experimental-transform-types --test --test-concurrency=1 tests/hindsight-fake-1292.test.ts (macOS 27.2, PostgreSQL 14); exit 0; 4 passed, 0 failed, 0 skipped; commit 4f0730345c57ef6710c83c1fdf28488942620a62

<a id="mus-spec-11-1292c"></a>
#### MUS-SPEC-11-1292C: The organisation default and the workspace override decide before any request leaves; local-only and locked-off settings reach neither retain, recall nor reflect, and a person cannot widen them (simulated Hindsight)

- Precondition: The fake engine with request logging; a local-only workspace, a locked-off organisation and a person's own setting that tries to widen each.
- Action: Retain, recall and reflect under each setting.
- Expected result: Every call is refused locally and the engine's request log stays empty; the person's own choice never widens a restriction.
- Test: `packages/server/tests/hindsight-fake-1292.test.ts::SIMULATED Hindsight: the organisation default and the workspace override decide before any request leaves; a local-only workspace and a locked-off organisation reach neither retain, recall nor reflect, and a person cannot widen what the workspace narrowed`
- Environment: Real Muster memory policy against a loopback fake engine.
- Known gaps: The admin screens that set these defaults were not driven here.
- Evidence: local; cd packages/server && node --experimental-transform-types --test --test-concurrency=1 tests/hindsight-fake-1292.test.ts (macOS 27.2, PostgreSQL 14); exit 0; 4 passed, 0 failed, 0 skipped; commit 4f0730345c57ef6710c83c1fdf28488942620a62

<a id="mus-spec-11-1292d"></a>
#### MUS-SPEC-11-1292D: Secrets are scrubbed before retain, an engine without a language model reports reflect as unavailable without leaking, and an outage never turns a refusal into an answer (simulated Hindsight)

- Precondition: The fake engine with and without a model route, and with an outage switch.
- Action: Retain a note holding a token; reflect with no model; reflect during an outage.
- Expected result: The stored note holds "Bearer [redacted]"; the model-less reflect rejects and nothing is asked of any model; the outage rejects with an error and asks no model.
- Test: `packages/server/tests/hindsight-fake-1292.test.ts::SIMULATED Hindsight: secrets are scrubbed before retain, an engine without a language model reports reflect as unavailable without leaking, and an engine outage never turns a refusal into an answer`
- Environment: Real Muster memory service against a loopback fake engine.
- Known gaps: Real engine error wording and retry behaviour were not observed.
- Evidence: local; cd packages/server && node --experimental-transform-types --test --test-concurrency=1 tests/hindsight-fake-1292.test.ts (macOS 27.2, PostgreSQL 14); exit 0; 4 passed, 0 failed, 0 skipped; commit 4f0730345c57ef6710c83c1fdf28488942620a62

### Memory engine fixes (#1279)

<a id="mus-spec-11-1279a"></a>
#### MUS-SPEC-11-1279A: A deleted note's engine copy never reaches an agent

- Precondition: A memory engine is set up (a local HTTP engine that stores each saved note under its own new id, with the note's document id and local id). A folder note "The API server runs on port 8080 in development." is saved, so it exists locally and in the engine.
- Action: Delete the note in Memory, then build the memory context for "Which port does the API server use in development?", browse and recall. Then save "port 4000", correct it to "port 3000" and build the context again.
- Expected result: The engine still answers with its copy, but no run context, browse or recall result contains "8080", and the engine document delete is queued for the note's id. After the correction, the context has "port 3000" and not "4000".
- Test: `packages/agent-app/tests/memory-privacy.test.ts::a deleted note's engine copy (same document_id) never reaches the run context`
- Environment: Node test runner; the memory domain on a temp database with the vendored engine client (bundled with esbuild) talking HTTP to a loopback engine; no real engine.
- Known gaps: A real engine's recall format was not observed; the loopback engine sends `document_id`, `mentioned_at`, `tags` and `metadata.local_id`. The engine here does not support document deletion, so the delete stays queued; the actual engine-side delete is covered by the MEM-14 tests.
- Evidence: UNVERIFIED

<a id="mus-spec-11-1279b"></a>
#### MUS-SPEC-11-1279B: Saved preferences do not crowd out the notes a request needs

- Precondition: No memory engine. Local memory holds 8 Personal notes (5 of them preferences such as "Answer in British English spelling.") and 16 notes for one repository, including an old and a new port note and two near-duplicate migration notes.
- Action: Build the memory context in a folder chat for 18 requests, each labelled with the notes a careful person would want included, among them "continue" and "Fix the typo in the README".
- Expected result: At least 40% of the recalled notes are relevant, and at least 60% of the wanted notes reach the run. A preference that shares no word with the request never takes a note slot; at most two such preferences ride along, on their own "Standing preferences" line. "continue" and the README request get at most two notes in total. A preference that matches the request ("Write the commit message…") is recalled as a note.
- Test: `packages/agent-app/tests/memory-recall-quality.test.ts::saved preferences no longer crowd out the notes a request needs`
- Environment: Node test runner; the memory domain's run contributor on a temp database with synthetic local notes; no engine, no network.
- Known gaps: Synthetic notes and hand-made labels. "Which database are we using?" still misses the Postgres note (stemming, and dropping near-duplicates and contradictions, came with #1301). Engine recall quality is not measured.
- Evidence: UNVERIFIED

<a id="mus-spec-11-1279c"></a>
#### MUS-SPEC-11-1279C: A hung or failing memory engine does not slow every turn

- Precondition: A memory engine is set up for a folder chat. In the first part it accepts recall requests and never answers; in the second part every recall fails.
- Action: Build the memory context for a turn, then for a second turn, and read the memory status. Move the clock forward 61 seconds and build it again. Repeat the first two turns with the failing engine, and with a hung engine under the default 4-second recall wait (so the run's 2-second prompt budget runs out first).
- Expected result: The first turn waits up to the recall timeout. The second turn takes under 50 ms and does not ask the engine. Status reads "local-only" with a reason that the engine did not answer, not "connected". After a minute the engine is asked again. With the failing engine, and with the hung engine under the default wait, the second turn does not ask it either and status reads "local-only".
- Test: `packages/agent-app/tests/hindsight-service.test.ts::a hung or failing memory engine is skipped for a minute instead of slowing every turn, and status says so`
- Environment: Node test runner; the memory domain on a temp database with a stub engine client and a 300 ms recall timeout (the default 4 s in the last part); the date is mocked, timers are real; no network.
- Known gaps: Calls the run contributor, not a whole turn through the agent service, so the measured time is the memory step only. The Memory screen's wording for the paused state is not checked. Explicit recall from the Memory screen still asks the engine during the pause.
- Evidence: UNVERIFIED

<a id="mus-spec-11-1279d"></a>
#### MUS-SPEC-11-1279D: A run suggestion is a lesson, not the request and a status line

- Precondition: A folder chat with Memory set to ask before saving. A run answered "zzedit: add a notes module that lists saved notes" by editing `src/notes.ts` and `src/index.ts` and closing with "Done. I created `src/notes.ts` with `listNotes()`, … Review the changes in the Changes panel. Let me know if you want tests."
- Action: The run finishes. Then a second run edits two files and answers only "Done. Review the changes in the Changes panel." Then Memory is set to save after completed runs and a third run finishes.
- Expected result: The suggestion in the Memory inbox does not start with the request and has no "Done.", "Review the changes" or "Let me know"; it keeps the sentence that names `src/notes.ts`. The request is stored beside the suggestion, not inside it. The second suggestion reads "Changed src/a.ts and src/b.ts.". The saved lesson from the third run holds no request text and no boilerplate.
- Test: `packages/agent-app/tests/memory-completion.test.ts::a run suggestion is the lesson from the outcome, not the request plus a status line`
- Environment: Node test runner; the memory domain on a temp database with a stub engine client; runs are settled through the domain hook with timeline rows written to the store; no provider, no network.
- Known gaps: The lesson is picked from the agent's closing message by rules (boilerplate patterns, sentences naming files, commands or decisions); it is not summarised by a model, and English closing phrases are the only boilerplate recognised. The Memory screen card is not rendered here.
- Evidence: UNVERIFIED

### Memory recall quality (#1301)

<a id="mus-spec-11-1301a"></a>
#### MUS-SPEC-11-1301A: A later topic is recalled, contradicting notes never ride together, and a repeated save is not stored twice

- Precondition: No memory engine. A folder holds five local notes: "The API server runs on port 8080 in development." (60 days old), "The API server runs on port 3000 in development." (1 day old), "The test suite runs with pnpm test -- --runInBand.", a note about the API server's logs and one about staging deploys.
- Action: In a folder chat, send "Which port does the API server use in development?", then "How do I run the tests?", and build the memory context for each turn. Then save "Invoices are numbered per customer, starting at 1000." to the folder twice, and once more to Personal.
- Expected result: The second turn's context includes the test-suite note, ranked ahead of the logs note that matches only the first question. Neither context holds both port notes: the 3000 note is kept, reads "(replaces an older note)", and the selection line says one older contradicting note was left out. The second folder save returns `duplicateOf` with the first note's id, and the folder still holds one copy. The Personal save is stored (another scope).
- Test: `packages/agent-app/tests/memory-recall-quality.test.ts::a later topic in a chat is recalled, a contradicting pair never rides together, and saving the same text twice gives duplicateOf`
- Environment: Node test runner; the memory domain's run contributor and save command on a temp database with synthetic local notes; no engine, no provider, no network.
- Known gaps: Synthetic notes. Stemming is light English only (plurals, -ing, -ed). Nothing in the app shows `duplicateOf` yet; the caller only receives it. Only local notes are checked at save, not the engine's copies.
- Evidence: local; cd packages/agent-app && PATH=<node and git only> node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/memory-recall-quality.test.ts (Linux); exit 0; 2 passed, 0 failed, 0 skipped; commit 1cc111465b991d8c617f1b3339c99ed85f83f829

<a id="mus-spec-11-1301b"></a>
#### MUS-SPEC-11-1301B: Run context keeps the newest of near-duplicate or contradicting notes

- Precondition: Candidate notes for one run: two migration notes that differ only in wording (9 and 2 days old); "Staging deploys need approval from the ops team." (1 day) and "Staging deploys do not need approval from the ops team." (20 days); the 8080 and 3000 port notes, the newer one ranked second; two notes on different subjects; "Tests: run npm test in packages/agent-app" and "Tests: run npm test in packages/server"; "The API runs on port 3000" and "The docs run on port 4000".
- Action: Compile the run context for each group. Rank two local notes for a query made of an earlier question about the API server and the current message "How do I run the tests?", first with every word counting the same and then with the current message given.
- Expected result: Only the newer migration note is kept, with no marker, and one duplicate is counted. Only the newer deploy note is kept, reading "(replaces an older note)", and one contradiction is counted. Only the 3000 note is kept. Notes on different subjects are both kept. Both npm test notes are kept and nothing is counted as a duplicate or a contradiction. Both port notes with different subjects are kept and neither is marked; "Tests use port 3000" and "Tests use port 4000" count as a contradiction, while a longer API/docs pair that differs in subject and number does not. "tests", "running", "stopped", "queries" and "boxes" stem to "test", "run", "stop", "query" and "box"; "status" and words with digits stay as they are. The test-suite note ranks after the logs note when every word counts the same and ahead of it when the current message counts twice.
- Test: `packages/agent-app/tests/memory-completion.test.ts::run context keeps the newest of near-duplicate or contradicting notes; lexical recall stems words and weighs the current message`
- Environment: Node test runner; pure functions of the memory context module; no database, no engine.
- Known gaps: Overlap is word-based. Two notes that say the same thing in different words are both kept, and so are two notes on the same subject with a changed word that is not a number or a negation ("webpack" and "esbuild"). A duplicate needs an overlap of at least 0.8 with at most one word on each side that the other lacks; a contradiction needs the notes to match word for word once numbers and negations are set aside. Negations are English words only.
- Evidence: local; cd packages/agent-app && PATH=<node and git only> node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/memory-completion.test.ts (Linux); exit 0; 10 passed, 0 failed, 0 skipped; commit 1cc111465b991d8c617f1b3339c99ed85f83f829

<a id="mus-spec-11-1301c"></a>
#### MUS-SPEC-11-1301C: A note found locally and by the engine counts once

- Precondition: A memory engine is set up for a folder chat. The folder has the local note "Deploys go through the staging pipeline before production" (id mem_a). The engine answers with its copy of that note (carrying `local_id` mem_a, score 0.93) and one note of its own.
- Action: Build the memory context for "Run the deploys through the staging pipeline".
- Expected result: The context has two notes: mem_a labelled "local + hindsight", and the engine's own note. The engine copy's id does not appear, no duplicate is reported, and the selection line reads "2 of 2 candidate notes". The merged record keeps the local id and the engine score.
- Test: `packages/agent-app/tests/memory-run.test.ts::a note recalled locally and from the engine (its local_id) is one candidate, kept as the local record with the engine score`
- Environment: Node test runner; the memory domain on a temp database with a stub engine client; no network.
- Known gaps: An engine copy whose local note did not match the request stays an engine result. The Memory screen's browse list is unchanged and still lists both copies.
- Evidence: local; cd packages/agent-app && PATH=<node and git only> node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/memory-run.test.ts (Linux); exit 0; 22 passed, 0 failed, 0 skipped; commit 1cc111465b991d8c617f1b3339c99ed85f83f829

<a id="mus-spec-11-1301d"></a>
#### MUS-SPEC-11-1301D: A Project goal reaches a run masked, bounded and marked as context

- Precondition: A Project "Billing" whose goal is over 20,000 characters and holds an API key near the start; a chat in that Project with a mocked model.
- Action: Send a message. Archive the Project and send another.
- Expected result: The first prompt has no key (it is masked), has "Shared goal: Ship the billing rewrite…" exactly once and only inside the `<context source="Project context…">` block, and the end of the goal is cut off; the block stays within the 8 KB contributor cap. After archiving, the Project context block goes out again with "This Project is archived." and no goal text.
- Test: `packages/agent-app/tests/project-goal-context.test.ts::a 20 KB goal with a key reaches the run masked, within the block cap and inside <context>; an archived Project adds no goal`
- Environment: Node test runner; the agent service with a mocked provider adapter on a temp data folder; no provider CLI, no network.
- Known gaps: The goal is cut at 2,000 characters; a longer goal's end never reaches a run. Only key shapes the secret masker knows are masked.
- Evidence: local; cd packages/agent-app && PATH=<node and git only> node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/project-goal-context.test.ts (Linux); exit 0; 1 passed, 0 failed, 0 skipped; commit 1cc111465b991d8c617f1b3339c99ed85f83f829

<a id="mus-spec-11-1301e"></a>
#### MUS-SPEC-11-1301E: A newer suggestion in a chat replaces the day's listed one

- Precondition: A chat in a folder with memory set to ask before saving. Two different runs finish in it on the same day, each with a file edit and a real answer ("Signing keys now rotate nightly…", then "Onboarding emails now ship in nine locales…").
- Action: Let both runs settle and read the Memory inbox. Dismiss the listed suggestion, then let a third run settle and read the inbox again.
- Expected result: The inbox lists one suggestion, for the second run, with the "Onboarding emails…" summary. The first run's suggestion is still stored with status replaced, its summary and `replacedBy` naming the second run. After the dismissal the third run's suggestion is held and the inbox is empty.
- Test: `packages/agent-app/tests/memory-run.test.ts::a second finished run in one chat on one day replaces the listed suggestion instead of being lost`
- Environment: Node test runner; the memory domain on a temp database with a fake memory service; runs are settled through the domain hook; no provider, no network.
- Known gaps: A replaced suggestion is kept in the store but the Memory screen does not show it. Once the day's suggestion was saved or dismissed, later ones that day are held and not listed. Uses the local clock for "today".
- Evidence: local; cd packages/agent-app && PATH=<node and git only> node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/memory-run.test.ts (Linux); exit 0; 25 passed, 0 failed, 0 skipped; commit 3b686b17bc1f46acc47c224e8caf30c0b8246c1d

<a id="mus-spec-11-1301f"></a>
#### MUS-SPEC-11-1301F: The context-sources notice records which notes joined a run

- Precondition: A folder chat with two local notes that match "Run the staging pipeline"; one of them holds an API key and is over 140 characters.
- Action: Preview the chat's recall for the prompt, then build the run's memory context for it. Separately, send a message through the agent service with a test contributor that returns data.
- Expected result: The memory block's data has `notes` with the same ids as the previewed selection (same length), `texts` of the same count (never more than 6), each at most 140 characters with the key masked, and `scope` set to the folder name. The run's context-sources notice carries the contributor's data, and its `kind` stays context-sources.
- Test: `packages/agent-app/tests/memory-run.test.ts::the recalled notes that joined a run ride on its context-sources data: ids, short redacted texts and the scope`
- Environment: Node test runner; the memory domain's run contributor on a temp database with a stub engine client; the notice itself is checked in `tests/domain-seam.test.ts` with a mocked provider adapter; no provider CLI, no network.
- Known gaps: Standing preferences that ride along are not listed in `notes`. The scope is the chat's own scope (folder or Personal), even when a note came from the Personal or Project bank. Data is recorded only on turns that send the memory block, not on turns where the provider thread already holds it. No screen shows the data yet.
- Evidence: local; cd packages/agent-app && PATH=<node and git only> node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/memory-run.test.ts (Linux); exit 0; 25 passed, 0 failed, 0 skipped; commit 3b686b17bc1f46acc47c224e8caf30c0b8246c1d

<a id="mus-spec-11-1301g"></a>
#### MUS-SPEC-11-1301G: memory.counts matches what browse lists per scope

- Precondition: A folder with two local notes, one Personal note and a second folder with none.
- Action: Call `memory.counts` with the first folder, '' (Personal) and the second folder, and call `memory.browse` for each. Call it with a non-list and with a missing Project bank.
- Expected result: Each count equals the number of records `memory.browse` lists for that scope (2, 1 and 0). A non-list and a missing Project are rejected. On Muster Server, the counts pass the same workspace checks as `memory.browse` (`packages/server/tests/memory-policy.test.ts`).
- Test: `packages/agent-app/tests/memory-run.test.ts::memory.counts gives each scope the number of notes browse lists`
- Environment: Node test runner; the memory domain on a temp database with a fake memory service; no network.
- Known gaps: Counts are of local notes, matching `memory.browse` without a search; engine-only notes are not counted. Nothing in the app calls the command yet.
- Evidence: local; cd packages/agent-app && PATH=<node and git only> node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/memory-run.test.ts (Linux); exit 0; 25 passed, 0 failed, 0 skipped; commit 3b686b17bc1f46acc47c224e8caf30c0b8246c1d

### Team memory on a shared memory server (#1233)

<a id="mus-spec-11-1233a"></a>
#### MUS-SPEC-11-1233A: The Remember controls name the team on a shared repository bank

- Precondition: Memory screen with one run suggestion. The status says, in turn: a repository bank on a memory server (connected, then not checked yet); local only; not set up; Personal on a server; a folder without a git remote on a server.
- Action: Open the suggestion and "Remember something".
- Expected result: For the shared repository bank the suggestion's button reads "Remember for team" and the form's button "Save for team". Every other case keeps "Remember" and "Save memory".
- Test: `packages/agent-app/tests/memory-team-wording-dom.tsx::on a repository bank shared on a memory server the Remember controls name the team, and local or personal banks keep their words`
- Environment: Node and linkedom: the real MemoryScreen with a fake bridge; no runtime.
- Known gaps: Only the button words change; there is no new label or tooltip. The status itself is covered by MUS-SPEC-11-1233B.
- Evidence: UNVERIFIED

<a id="mus-spec-11-1233b"></a>
#### MUS-SPEC-11-1233B: The runtime reports team memory only for a repository folder on a memory server

- Precondition: A chat in a folder whose git remote is a repository, with a memory server set (HINDSIGHT_API_URL), then the same with no server, then a folder without a remote.
- Action: Read the folder's memory status; finish a run with "Save after completed runs".
- Expected result: With a server the folder is 'team' with an endpoint, and the after-run notice reads "Saved a note about this run to team memory." with `team` in its data. Without a server there is no endpoint and the notice reads "Saved a note about this run to memory."; a folder without a remote is 'private'.
- Test: `packages/agent-app/tests/memory-run.test.ts::a repository folder on a shared memory server is team memory and the after-run notice says so; without a server it does not`
- Environment: Node test runner: the real memory domain, a fake Hindsight client and a fixed identity with a fixed git remote.
- Known gaps: The fixture's folder exists when the memory server is set up, so it is pinned to its Team bank (MUS-SPEC-11-1235B); a folder on its Personal bank reports 'private', which this test does not drive.
- Evidence: UNVERIFIED

### Memory bank scope on a shared memory server (#1235)

<a id="mus-spec-11-1235a"></a>
#### MUS-SPEC-11-1235A: The same repository gives two people separate banks unless they choose Team

- Precondition: Two people with different git emails clone github.com/acme/app into different paths, with the URL written in two different forms.
- Action: Compute the folder and Project bank ids for each person, once with Personal and once with Team, and once with no choice given.
- Expected result: On Personal the two people get different bank ids, and the same person on another computer gets the same one. On Team they get the same bank id, and it equals the id Muster used before this change (repo-5ea3e9f8f39c0fad5a852e01), so existing team banks keep their notes. No choice means Personal. The ids carry no email or URL. Folders without a remote and Personal memory keep their old ids.
- Test: `packages/agent-app/tests/memory-identity.test.ts::the same repository gives two people different banks on Personal and one bank on Team, and Team keeps the old bank id`
- Environment: Node test runner; injected git reader, no git process and no network.
- Known gaps: Checks the identity function only; the domain paths that use it are covered by MUS-SPEC-11-1235B and 1235C. The Team id is still computable from the repository URL; the server's API keys remain the access control.
- Evidence: UNVERIFIED

<a id="mus-spec-11-1235b"></a>
#### MUS-SPEC-11-1235B: Existing setups keep their team bank; new folders start Personal

- Precondition: A profile with a memory server set up and a git folder already added, from before this change. Then a second clone of the same repository is added. Separately, a fresh profile with no memory server.
- Action: Start the memory domain, read the status of each folder, save a note to each, switch the first folder to Personal and back, restart. In the fresh profile, set up a memory server afterwards and read the status. In a profile with MUSTER_MEMORY_BANK_SCOPE=team, add a folder, save a note, then choose Personal. Try the choice on Personal, a folder without a remote, and as a Muster Server account.
- Expected result: The existing folder starts on Team, its status says shared with the team, and its notes go to the old team bank. The new folder starts on Personal, its status says private, and its notes go to a personal bank. A switch changes where the next note goes and survives a restart, and the restart does not pin the new folder to Team. The fresh profile starts on Personal. With MUSTER_MEMORY_BANK_SCOPE=team a new folder starts on Team and its note goes to the team bank, and an explicit Personal choice still wins. The choice is refused for Personal, folders without a remote and Muster Server accounts, and their status carries no bank scope.
- Test: `packages/agent-app/tests/memory-bank-scope.test.ts::an existing memory server keeps existing folders on their team bank, new folders start Personal, and the choice moves saves`
- Environment: Node test runner; the memory domain on a temp database, injected git reader, fake memory engine client; no network.
- Known gaps: The legacy hindsight.* commands in service.ts use the same stored choice through the same helper but are not driven here. Notes already in a bank are never moved. There is no control on the Memory screen yet; the choice is set through the memory.scope.set command or MUSTER_MEMORY_BANK_SCOPE.
- Evidence: UNVERIFIED

<a id="mus-spec-11-1235c"></a>
#### MUS-SPEC-11-1235C: Two people share notes only when both choose Team

- Precondition: Two profiles (two people) on one fake memory engine that keeps one store per bank, each with a clone of the same repository added after the update.
- Action: Each saves a note on Personal, then each builds the memory context for a run. Then both choose Team, save again and recall again.
- Expected result: On Personal, neither person's run context contains the other's note. On Team, each run context contains the other's Team note and still not the other's Personal note.
- Test: `packages/agent-app/tests/memory-bank-scope.test.ts::two people on one memory server with the same repository share notes only when both choose Team`
- Environment: Node test runner; two memory domains on temp databases sharing one in-process fake engine; no network.
- Known gaps: The fake engine is a model of Hindsight, not Hindsight; a real server was not run.
- Evidence: UNVERIFIED

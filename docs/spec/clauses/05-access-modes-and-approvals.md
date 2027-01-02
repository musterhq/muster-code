# MUS-SPEC-05: Access modes, approvals and tool permissions

Each chat has an access mode that sets what the agent may do without asking: Read only, Workspace (edit inside the chat's folder), Auto (routine requests settle themselves; risky ones ask) or Full access.

What the user can do:
- pick the access mode per chat, and choose "Don't ask again" for Full access on a folder;
- approve or decline a command, a file write outside the workspace, a secret or a hire when the agent asks;
- set permission rules that always allow or always block certain tools or commands.

Boundaries:
- Full access never prompts.
- A declined or rule-blocked command does not run, and the timeline says Did not run.
- A chat started from another chat keeps that chat's access mode.
- Running commands inside a container is clause [06](06-sandbox.md).

## Acceptance cases

| Case | What the assertions check | Test |
|---|---|---|
| [MUS-SPEC-05-347A](05-access-modes-and-approvals.md#mus-spec-05-347a) | A folder swapped for a link after the path check and before the write makes the write fail and creates no folder outside the chat's folder. | [`a folder swapped for a link while a write waits for approval creates nothing outside`](../../../packages/agent-app/tests/write-confined-347.test.ts) |
| [MUS-SPEC-05-347B](05-access-modes-and-approvals.md#mus-spec-05-347b) | While another process keeps swapping a folder and a file name for links, repeated writes create no file or folder outside the chat's folder and leave the file already there unchanged. | [`a racer swapping a folder and a link under repeated writes puts no content outside`](../../../packages/agent-app/tests/write-confined-347.test.ts) |
| [MUS-SPEC-05-347C](05-access-modes-and-approvals.md#mus-spec-05-347c) | A policyOnly flag inside the parameters of an approval request does not skip the approval card. | [`a policyOnly flag inside request parameters does not skip the approval card`](../../../packages/agent-app/tests/write-confined-347.test.ts) |
| [MUS-SPEC-05-347D](05-access-modes-and-approvals.md#mus-spec-05-347d) | An HTTP route's file change asks for approval with policyOnly as a separate argument, not inside the parameters. | [`the HTTP tools pass policyOnly as a separate authorize argument`](../../../packages/agent-app/tests/write-confined-347.test.ts) |
| [MUS-SPEC-05-473F](05-access-modes-and-approvals.md#mus-spec-05-473f) | A mid-turn start by the agent is allowed only in Agent mode with Full access; a user start still waits for the turn. | [`commandAuthority: the agent may start mid-turn, but only in Agent mode with Full access`](../../../packages/agent-app/tests/process-continuations.test.ts) |
| [MUS-SPEC-05-473G](05-access-modes-and-approvals.md#mus-spec-05-473g) | The muster_background server and its instruction are added only for Agent mode with Full access. | [`the muster_background server is offered only in Agent mode with Full access, with its instruction`](../../../packages/agent-app/tests/process-continuations.test.ts) |
| [MUS-SPEC-05-459A](05-access-modes-and-approvals.md#mus-spec-05-459a) | The no-asking rule is in the instructions for Agent mode with Full access only, and in no other mode or access level. | [`Full access adds the no-asking rule to agent instructions only`](../../../packages/agent-app/tests/agent-autonomy.test.ts) |
| [MUS-SPEC-05-459B](05-access-modes-and-approvals.md#mus-spec-05-459b) | A Full access run on an HTTP route receives the no-asking rule, a Workspace run does not, and the tool note asks only before irreversibly deleting user data. | [`an API-key route in Full access gets the no-asking rule and a tool note that asks only before deleting user data`](../../../packages/agent-app/tests/agent-autonomy.test.ts) |
| [MUS-SPEC-05-1370A](05-access-modes-and-approvals.md#mus-spec-05-1370a) | The Full access rule and the API-key tool note no longer say to commit or push, say to commit or push only when the user asked or the task is about it, still say never to ask to proceed, stay within 400 characters, and a Full access turn's instructions carry the new wording. | [`#1370 the Full access rule lets the agent run, install and restart freely but commit or push only when asked`](../../../packages/agent-app/tests/full-access-commit-rule-1370.test.ts) |
| [MUS-SPEC-05-1370B](05-access-modes-and-approvals.md#mus-spec-05-1370b) | In Full access, commit, push, install, sudo and an edit outside the folder are each answered accept, and the chat has no approval card. | [`#1370 Full access still answers commit, push, install and edit requests without an approval card`](../../../packages/agent-app/tests/full-access-commit-rule-1370.test.ts) |
| [MUS-SPEC-05-1325A](05-access-modes-and-approvals.md#mus-spec-05-1325a) | The agent-mode rules say to talk (answer first, give a view, one real question at most, match length) when the person is talking, still say to do the obvious next step of a task without asking, and the goal rules answer a mid-goal question first. | [`#1325: agent mode talks when the person is talking, and still does the obvious next step of a task without asking`](../../../packages/agent-app/tests/conversation-rules-1325.test.ts) |
| [MUS-SPEC-05-573A](05-access-modes-and-approvals.md#mus-spec-05-573a) | A rule with many stars rejects a long command quickly and still matches as before. | [`a tool-rule glob with many stars matches in linear-ish time against a long command`](../../../packages/agent-app/tests/governance-bughunt.test.ts) |
| [MUS-SPEC-05-382A](05-access-modes-and-approvals.md#mus-spec-05-382a) | A Claude Code shell command in a Workspace chat shows an approval card, is not answered before the user decides, and Claude Code is told to go ahead once the user approves. | [`Claude Code in Workspace access: a shell command waits for the approval card and runs once approved`](../../../packages/agent-app/tests/claude-approvals-382.test.ts) |
| [MUS-SPEC-05-382B](05-access-modes-and-approvals.md#mus-spec-05-382b) | A declined shell command is refused to Claude Code with a reason and the turn still completes; Full access and Read only chats do not route prompts to Muster. | [`Claude Code in Workspace access: a declined shell command is refused and the turn still completes`](../../../packages/agent-app/tests/claude-approvals-382.test.ts) |
| [MUS-SPEC-05-407A](05-access-modes-and-approvals.md#mus-spec-05-407a) | Missing, empty, declined, timed-out and no-opinion permission replies refuse a file write; only an explicit allow or accepted reply writes the file. | [`an unanswered permission request refuses the file change and reports that it did not run`](../../../packages/agent-app/tests/runtime-quality-407.test.ts) |
| [MUS-SPEC-05-841A](05-access-modes-and-approvals.md#mus-spec-05-841a) | In Auto access, a safe command, a read anywhere and an edit inside the chat's folder are accepted with no card, and each tool row records the rule that approved it. | [`Auto access: safe commands, reads and edits inside the folder settle themselves and say so on the tool row`](../../../packages/agent-app/tests/auto-approvals-841.test.ts) |
| [MUS-SPEC-05-841B](05-access-modes-and-approvals.md#mus-spec-05-841b) | In Auto access, network installs, git push, sudo, deletes outside the folder, writes outside the folder, piped downloads and redirects outside raise approval cards and nothing is answered on its own. | [`Auto access: installs, pushes, sudo, deletes and writes outside the folder still ask`](../../../packages/agent-app/tests/auto-approvals-841.test.ts) |
| [MUS-SPEC-05-841C](05-access-modes-and-approvals.md#mus-spec-05-841c) | A command on the `approvals.autoAllow` setting is accepted in Auto access and its row names the allowlist; a command not on it still asks. | [`Auto access: a command on the person's allowlist settles itself and names the allowlist`](../../../packages/agent-app/tests/auto-approvals-841.test.ts) |
| [MUS-SPEC-05-841D](05-access-modes-and-approvals.md#mus-spec-05-841d) | A Claude Code chat in Auto access sends its permission prompts to Muster in default mode; a safe git command is allowed at once and git push waits for the card. | [`Auto access on Claude Code: prompts reach Muster, a safe command is allowed at once and git push still asks`](../../../packages/agent-app/tests/auto-approvals-841.test.ts) |
| [MUS-SPEC-05-841E](05-access-modes-and-approvals.md#mus-spec-05-841e) | Codex runs Auto with a workspace sandbox and asks Muster about every untrusted command; Full access still never prompts; an OpenCode route runs as Workspace; the picker lists Auto and says when it runs as Ask for approval. | [`Auto access: Codex asks Muster about every untrusted command; other routes run as Workspace and the picker says so`](../../../packages/agent-app/tests/auto-approvals-841.test.ts) |
| [MUS-SPEC-05-841F](05-access-modes-and-approvals.md#mus-spec-05-841f) | Environment prefixes, rg preprocessors, git config and output options, writing or executing sed scripts, sort helpers and tools that write output still ask in Auto; project code (tests, scripts, linters) settles only inside Codex's workspace sandbox; edits inside `.git` ask. | [`Auto access: read-only commands that can run programs or write files still ask`](../../../packages/agent-app/tests/auto-approvals-841.test.ts) |
| [MUS-SPEC-05-44G](05-access-modes-and-approvals.md#mus-spec-05-44g) | The child's approval card is copied onto the parent with the same text and data.delegated naming the child card; approving the parent's copy gives the child "accept" and both cards read approved; declining the next one in the child gives "decline" and the parent's copy reads declined. | [`a child's approval shows on its parent too and can be answered from either chat`](../../../packages/agent-app/tests/delegation-44.test.ts) |
| [MUS-SPEC-05-147A](05-access-modes-and-approvals.md#mus-spec-05-147a) | Auto settles the safe command by itself (no card) and the CLI is allowed. | [`approvals on the host go through Muster: Auto settles a safe command, Workspace shows a card`](../../../packages/agent-app/tests/ssh-agents-147.test.ts) |
| [MUS-SPEC-05-1275A](05-access-modes-and-approvals.md#mus-spec-05-1275a) | After Full access is narrowed to Read only mid-turn, the next write_file and run_command are refused with a tool error saying access was narrowed and nothing is written or run; reads still work; narrowed to Workspace, an edit is admitted and a command is refused. | [`HTTP tools: a turn dispatched with Full access loses writes and commands at its next call once access is narrowed`](../../../packages/agent-app/tests/access-narrowing-h5.test.ts) |
| [MUS-SPEC-05-1275C](05-access-modes-and-approvals.md#mus-spec-05-1275c) | A Full access turn accepts a command; after narrowing to Read only its next command and file change are declined; after narrowing to Workspace the next command shows an approval card instead of being accepted. | [`approval gate: narrowing Full access mid-turn declines the next command, and narrowing to Workspace routes it to a card`](../../../packages/agent-app/tests/access-narrowing-h5.test.ts) |
| [MUS-SPEC-05-1275E](05-access-modes-and-approvals.md#mus-spec-05-1275e) | Changing access three times during a run with background work never stops the run or releases the provider session, and the run completes. | [`changing access mid-turn never ends the turn or its background work`](../../../packages/agent-app/tests/access-narrowing-h5.test.ts) |
| [MUS-SPEC-05-1366A](05-access-modes-and-approvals.md#mus-spec-05-1366a) | After a quit and a start, approving the restored card continues the chat; the agent's identical re-ask is answered from the grant, the command runs once, the chat keeps one card (approved), and a later identical request raises a new card. | [`#1366 approving a restored card runs the command once, with no second card`](../../../packages/agent-app/tests/restored-approval-grant-1366.test.ts) |
| [MUS-SPEC-05-1366B](05-access-modes-and-approvals.md#mus-spec-05-1366b) | After a quit and a start, the restored card's chat shows Needs input (the header and sidebar status), has no error banner and no notice, its tool row is still running and blocked on the card, one live request counts; once the card is answered the old row stops running. | [`#1366 while a restored card waits, the chat reads only as needing the person`](../../../packages/agent-app/tests/restored-approval-grant-1366.test.ts) |
| [MUS-SPEC-05-1366C](05-access-modes-and-approvals.md#mus-spec-05-1366c) | While the carry-on turn after the approval runs, and after it, the chat keeps the title from the person's own message. | [`#1366 the carry-on message after a restored approval does not rename the chat`](../../../packages/agent-app/tests/restored-approval-grant-1366.test.ts) |
| [MUS-SPEC-05-1366D](05-access-modes-and-approvals.md#mus-spec-05-1366d) | After a crash and a start, the chat shows Needs input with no banner or notice and the row waits on the card; approving it runs the command once with no second card. | [`#1366 after a crash, a restored card also reads only as needing the person, and approving it runs the command once`](../../../packages/agent-app/tests/restored-approval-grant-1366.test.ts) |
| [MUS-SPEC-05-1316A](05-access-modes-and-approvals.md#mus-spec-05-1316a) | The card keeps its request, the run that asked and its deadline. After the restart it is pending on the same deadline and counts as one live request, and nothing ran meanwhile. Approving it continues the chat once with a message naming the approved command; no second card is raised, the same answer again is applied once and a different one is refused, and a second restart continues nothing. | [`a chat approval pending at a quit is the same live card after the start, and approving it continues the chat once`](../../../packages/agent-app/tests/durable-approvals-1316.test.ts) |
| [MUS-SPEC-05-1316B](05-access-modes-and-approvals.md#mus-spec-05-1316b) | After a crash (nothing disposed) the card is pending and live. Denying it sends the agent one message saying the named command was declined; because the unconfirmed attempt was the one waiting on this card, the chat continues and says so. The crashed provider request is never answered as approved. | [`after a crash mid-approval the card is restored, and denying it tells the agent it was declined`](../../../packages/agent-app/tests/durable-approvals-1316.test.ts) |
| [MUS-SPEC-05-1316C](05-access-modes-and-approvals.md#mus-spec-05-1316c) | A restored card past its deadline expires: a late approve is refused, no turn starts and it is no longer a live request. The next message the person sends carries one note naming the expired command as not approved and not done; the message after it does not repeat it. A card that lapsed while Muster was closed comes back expired at the start and is told the same way. | [`a restored card lapses as expired, nothing is approved or re-asked, and the agent is told with the next message`](../../../packages/agent-app/tests/durable-approvals-1316.test.ts) |
| [MUS-SPEC-05-1316D](05-access-modes-and-approvals.md#mus-spec-05-1316d) | After the restart the sub-agent's card is pending and live, and the parent keeps its single copy, still pending; the request counts once. Approving from the parent copy continues the sub-agent's own chat with the approval, and both the card and the parent copy read approved. | [`a sub-agent card mirrored into its parent survives a restart and is answered from the parent copy`](../../../packages/agent-app/tests/durable-approvals-1316.test.ts) |
| [MUS-SPEC-05-1318A](05-access-modes-and-approvals.md#mus-spec-05-1318a) | After widening, the running turn's next write and command go ahead where they were refused before. | [`HTTP tools: widening mid-turn admits the running turn's next write and command`](../../../packages/agent-app/tests/access-widening-1318.test.ts) |
| [MUS-SPEC-05-1318B](05-access-modes-and-approvals.md#mus-spec-05-1318b) | The tool list sent with each request follows the chat's access now. | [`HTTP route: the model is offered run_command on the request after access is widened`](../../../packages/agent-app/tests/access-widening-1318.test.ts) |
| [MUS-SPEC-05-1318C](05-access-modes-and-approvals.md#mus-spec-05-1318c) | After widening, the running turn's next command and file change are accepted without a card. | [`approval gate: widening Workspace to Full mid-turn accepts the next command without a card`](../../../packages/agent-app/tests/access-widening-1318.test.ts) |
| [MUS-SPEC-05-1318D](05-access-modes-and-approvals.md#mus-spec-05-1318d) | Widening answers the waiting cards the new access would have accepted; a card that access would still show stays. | [`widening settles the pending cards the new access would not have asked about, and only those`](../../../packages/agent-app/tests/access-widening-1318.test.ts) |
| [MUS-SPEC-05-1318E](05-access-modes-and-approvals.md#mus-spec-05-1318e) | Grok's permission answer follows the chat's access now in both directions. | [`Grok: a permission request follows the chat's access now, not the access it started with`](../../../packages/agent-app/tests/access-widening-1318.test.ts) |
| [MUS-SPEC-05-1318F](05-access-modes-and-approvals.md#mus-spec-05-1318f) | Which routes apply a mid-turn access change now, to approvals only, or next turn, and the note for each. | [`the composer says a mid-turn access change waits for the next turn only for a provider that cannot change it live`](../../../packages/agent-app/tests/access-widening-1318.test.ts) |

### Confined writes and policy-only requests

<a id="mus-spec-05-347a"></a>
#### MUS-SPEC-05-347A: A swapped folder cannot make a write create folders outside

- Precondition: A Workspace-access chat on an HTTP route. The chat's folder holds a real folder `d`. A folder `outside` lies beside it. While the file change waits for approval, `d` is replaced by a link to `outside`.
- Action: The model writes `d/sub/x.txt`.
- Expected result: The write fails. `outside` still has nothing in it: no `sub` folder and no file.
- Test: `packages/agent-app/tests/write-confined-347.test.ts::a folder swapped for a link while a write waits for approval creates nothing outside`
- Environment: Node test runner, temp folders, a file system that allows links.
- Known gaps: The swap is made while approval waits, which is the real window between the path check and the write. A swap in the few microseconds between two checks inside the write is only sampled by case 347B.
- Evidence: UNVERIFIED

<a id="mus-spec-05-347b"></a>
#### MUS-SPEC-05-347B: A racing process cannot push a write outside the folder

- Precondition: A Workspace-access chat on an HTTP route. A second process keeps swapping the folder `d` between a real folder and a link to `outside`, and the name `top.txt` between a file and a link to a file in `outside`.
- Action: The model writes `d/x.txt`, `d/sub/y.txt` and `top.txt` many times.
- Expected result: When the race ends, no file or folder was created in `outside`, including empty ones, and its existing file is unchanged.
- Test: `packages/agent-app/tests/write-confined-347.test.ts::a racer swapping a folder and a link under repeated writes puts no content outside`
- Environment: Node test runner, a concurrent filesystem racer, temp folders, a file system that allows links.
- Known gaps: A race test is a sample, not a proof. It does not show which check stopped each attempt. Deterministic creation races are covered by MUS-SPEC-19-710A, MUS-SPEC-19-710B and MUS-SPEC-19-710C.
- Evidence: local; ~/.muster-work/review/710/green-workflows.txt; exit 0; 51 passed, 0 failed, 1 skipped; commit db2dcfbd0197ba0406bb3135b41764e4ff8a15e2

<a id="mus-spec-05-347c"></a>
#### MUS-SPEC-05-347C: A policyOnly flag in the parameters is not trusted

- Precondition: A chat in Workspace access with no tool rules. The provider asks for approval of a file change and its parameters carry `policyOnly: true`, the way the Codex app-server path forwards parameters.
- Action: Send a message and let the provider make that request.
- Expected result: An approval card is raised, and the provider is not told to go ahead until the user answers.
- Test: `packages/agent-app/tests/write-confined-347.test.ts::a policyOnly flag inside request parameters does not skip the approval card`
- Environment: Node test runner, agent service with a fake provider.
- Known gaps: None known.
- Evidence: UNVERIFIED

<a id="mus-spec-05-347d"></a>
#### MUS-SPEC-05-347D: The HTTP route asks with policyOnly as its own argument

- Precondition: An HTTP route tool context in Workspace access with an `authorize` function that records what it is given.
- Action: The model writes a file.
- Expected result: `authorize` is called with the file change, parameters that have no `policyOnly` key, and a third argument `{policyOnly: true}`; the file is written.
- Test: `packages/agent-app/tests/write-confined-347.test.ts::the HTTP tools pass policyOnly as a separate authorize argument`
- Environment: Node test runner, temp folder.
- Known gaps: None known.
- Evidence: UNVERIFIED

### Background processes and access mode

<a id="mus-spec-05-473f"></a>
#### MUS-SPEC-05-473F: Only Agent mode with Full access may start a background process mid-turn

- Precondition: A running chat in Agent mode with Full access, then the same chat in Read only, Workspace and Ask mode.
- Action: Ask for permission to start a command as the user, then as the agent.
- Expected result: A user start mid-turn is refused with "Wait for the current agent attempt". The agent's start is allowed in Agent mode with Full access, and refused with a message naming Full access in Read only, Workspace and Ask.
- Test: `packages/agent-app/tests/process-continuations.test.ts::commandAuthority: the agent may start mid-turn, but only in Agent mode with Full access`
- Environment: Node test runner; temp folder; no provider or network.
- Known gaps: Calls the main-process authority check directly, not through a running chat.
- Evidence: UNVERIFIED

<a id="mus-spec-05-473g"></a>
#### MUS-SPEC-05-473G: The background tool is offered only in Agent mode with Full access

- Precondition: Chats in Agent mode with Full access, Workspace and Read only, and Ask and Plan chats in Full access.
- Action: Build the run options for each.
- Expected result: Only the Agent mode and Full access chat gets the muster_background server (with its chat ID) and its one-line instruction. All others, and a missing launcher, get nothing.
- Test: `packages/agent-app/tests/process-continuations.test.ts::the muster_background server is offered only in Agent mode with Full access, with its instruction`
- Environment: Node test runner; temp folder; no provider or network.
- Known gaps: Checks the run options, not a model using the tool.
- Evidence: UNVERIFIED

### Full access and asking

<a id="mus-spec-05-459a"></a>
#### MUS-SPEC-05-459A: Full access never ends an agent turn asking permission to proceed

- Precondition: Agent mode chats with each access mode (Full access, Workspace, Read only, and none set), and Ask and Plan chats in Full access.
- Action: Build the run instructions for each of them.
- Expected result: Only an Agent mode chat in Full access gets the rule that says never to ask permission or confirmation to proceed (no "reply go"). Workspace, Read only, no mode, Ask and Plan do not get it.
- Test: `packages/agent-app/tests/agent-autonomy.test.ts::Full access adds the no-asking rule to agent instructions only`
- Environment: Node test runner; no provider or network.
- Known gaps: Builds the instructions directly. It does not show a model obeying them, or the provider route that sends them.
- Evidence: UNVERIFIED

<a id="mus-spec-05-459b"></a>
#### MUS-SPEC-05-459B: API-key routes in Full access get the same rule and a softer tool note

- Precondition: A chat on an API-key route (an HTTP provider), in Agent mode, once with Full access and once with Workspace.
- Action: Run a turn on each through the real provider adapter and read the instructions the route receives. Read the tool note for Full access.
- Expected result: The Full access run receives the no-asking rule; the Workspace run does not. The tool note says not to ask permission to proceed (install, restart, run commands), to commit or push only when asked (MUS-SPEC-05-1370A), and to ask only before irreversibly deleting user data. It no longer lists force-pushing or system settings.
- Test: `packages/agent-app/tests/agent-autonomy.test.ts::an API-key route in Full access gets the no-asking rule and a tool note that asks only before deleting user data`
- Environment: Node test runner; a stub HTTP adapter behind the real provider adapter; no network.
- Known gaps: The stub adapter records its input; no real model is called. Codex and CLI routes share the same instruction builder and are covered by MUS-SPEC-05-459A.
- Evidence: UNVERIFIED

<a id="mus-spec-05-1370a"></a>
#### MUS-SPEC-05-1370A: Full access does not tell the agent to commit or push on its own

- Precondition: An Agent mode chat in Full access, on any route; an API-key route for the tool note.
- Action: Build the run instructions, read the Full access tool note, and run one turn ("fix the bug") through the real provider adapter.
- Expected result: The Full access rule says to install, restart and run commands without asking, and to commit or push only when the user asked for it or the task is about committing or publishing. It no longer says "Commit, push" or gives "should I push?" as an example. It still says never to ask permission to proceed, says it is about permission, not conversation, and stays within 400 characters. The API-key tool note says the same about commits and pushes. The turn's instructions carry the new wording.
- Test: `packages/agent-app/tests/full-access-commit-rule-1370.test.ts::#1370 the Full access rule lets the agent run, install and restart freely but commit or push only when asked`
- Environment: Node test runner; a stub HTTP adapter behind the real provider adapter; no network.
- Known gaps: Checks the words the model is sent, not that a model obeys them.
- Evidence: UNVERIFIED

<a id="mus-spec-05-1370b"></a>
#### MUS-SPEC-05-1370B: Full access still answers every request without asking

- Precondition: A chat in Full access on a fake provider that asks to run `git commit`, `git push`, `npm install` and `sudo systemctl restart`, and to edit `/etc/hosts`.
- Action: Send "fix the bug".
- Expected result: Every request is answered accept at once, and the chat shows no approval card. The rule change in MUS-SPEC-05-1370A changes no approval.
- Test: `packages/agent-app/tests/full-access-commit-rule-1370.test.ts::#1370 Full access still answers commit, push, install and edit requests without an approval card`
- Environment: Node test runner; the real agent service with a fake provider; no network.
- Known gaps: A guard: it passes before and after the change, to show approvals were left as they were.
- Evidence: UNVERIFIED

<a id="mus-spec-05-1325a"></a>
#### MUS-SPEC-05-1325A: Agent mode talks when the person is talking, and keeps going on a task

- Precondition: An Agent mode chat in Full access, and a chat with a goal set.
- Action: Build the run instructions and the goal instructions.
- Expected result: The agent rule says that when the person is talking rather than handing over a task (asking its view, unsure, weighing options, venting, brainstorming) it talks: answers directly first, gives its view and why, says what it would do, asks one real question only when the answer changes what happens next, and matches the person's length and tone. It still says to do the next obvious step of a task without asking and to end a task with a summary, not a question. The Full access rule still forbids "reply go", says to install, restart and run commands itself (commits and pushes are MUS-SPEC-05-1370A), and says it is about permission, not conversation. The goal rules still never ask to continue and answer a question from the person first. Both agent rules stay short (700 and 400 characters at most).
- Test: `packages/agent-app/tests/conversation-rules-1325.test.ts::#1325: agent mode talks when the person is talking, and still does the obvious next step of a task without asking`
- Environment: Node test runner; no provider or network.
- Known gaps: Builds the instructions directly. How a model follows them was compared once by hand with the same model and six synthetic prompts (old and new rules), in the pull request for #1325; that comparison is not repeated in CI.
- Evidence: UNVERIFIED

<a id="mus-spec-05-573a"></a>
#### MUS-SPEC-05-573A: A tool-rule pattern with many stars finishes fast

- Precondition: A tool rule with twelve stars and a 400-character command that cannot match.
- Action: Match the command against the rule.
- Expected result: The answer is no, in under 500 ms. Rules are still anchored and ignore case, ? matches one character, and dots and brackets are plain.
- Test: `packages/agent-app/tests/governance-bughunt.test.ts::a tool-rule glob with many stars matches in linear-ish time against a long command`
- Environment: Node test runner; no network.
- Known gaps: Tests the matcher. It does not run a tool call through the approval flow. The time limit may need care on a very slow machine. On main this test never finishes.
- Evidence: UNVERIFIED

### Claude Code shell approvals

<a id="mus-spec-05-382a"></a>
#### MUS-SPEC-05-382A: A Claude Code shell command waits for the user's approval

- Precondition: A chat on the Claude Code route with Workspace access. Claude Code asks to run a shell command that it does not allow on its own.
- Action: Send a message. Claude Code asks permission for the command. Approve the card.
- Expected result: An approval card for the command appears and Claude Code gets no answer before the user decides. After Approve, Claude Code is told to allow that command with its own input unchanged, and the turn completes.
- Test: `packages/agent-app/tests/claude-approvals-382.test.ts::Claude Code in Workspace access: a shell command waits for the approval card and runs once approved`
- Environment: Node test runner; a fake Claude Code process that speaks the stream-json permission protocol; no network.
- Known gaps: Uses the protocol as seen in Claude Code 2.1.x, not a live Claude Code run. "Approve for this session" is answered as a single approval.
- Evidence: UNVERIFIED

<a id="mus-spec-05-382b"></a>
#### MUS-SPEC-05-382B: A declined Claude Code shell command is refused

- Precondition: A chat on the Claude Code route with Workspace access. Claude Code asks to run a shell command.
- Action: Decline the approval card. Separately start a Full access chat and a Read only chat.
- Expected result: Claude Code is told to deny the command, with a message that the user declined it, and the turn still completes. Chats with Full access or Read only do not give Claude Code a permission prompt tool.
- Test: `packages/agent-app/tests/claude-approvals-382.test.ts::Claude Code in Workspace access: a declined shell command is refused and the turn still completes`
- Environment: Node test runner; a fake Claude Code process; no network.
- Known gaps: Uses the protocol as seen in Claude Code 2.1.x, not a live Claude Code run.
- Evidence: UNVERIFIED

### Runtime ownership and unanswered requests

<a id="mus-spec-05-407a"></a>
#### MUS-SPEC-05-407A: Missing, empty, declined, timed-out and no-opinion permission replies refuse a file write; only an explicit allow or accepted reply writes the file.

- Precondition: A Workspace chat on an HTTP route with the real provider adapter and file tool.
- Action: Request a file write with each host permission reply.
- Expected result: No answer, an empty reply, a failed or timed-out callback, deny and no-opinion leave the file absent and report a decline. Explicit allow and accept replies write the requested content.
- Test: `packages/agent-app/tests/runtime-quality-407.test.ts::an unanswered permission request refuses the file change and reports that it did not run`
- Environment: Node test runner, temporary folders and owned child processes.
- Known gaps: A stub route drives the real provider and file tool, and a real child speaks the app-server approval protocol and writes only on acceptance; no model or network. Full access no-prompt behaviour also has existing coverage in MUS-SPEC-05-382B and MUS-SPEC-05-459B.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --test tests/runtime-quality-407.test.ts; exit 0; 6 passed, 0 failed, 0 skipped; commit e1d4ec882cfdc8399da27908cdbc9ad3166ac23e

### Auto access

<a id="mus-spec-05-841a"></a>
#### MUS-SPEC-05-841A: Auto settles routine requests by itself

- Precondition: A chat on a Codex-shaped route with Auto access. The provider starts tool rows and asks for approval of `git status`, an `rg` search piped to `head`, `npm test` wrapped in a login shell, `pnpm -s typecheck`, `cat /etc/hosts`, an edit to a file in the chat's folder, a new file by a relative path, and a Claude Code `Read` of a file outside the folder.
- Action: Send a message; the provider asks for each request.
- Expected result: Every request is accepted without an approval card. Every tool row carries `autoApproved` with the rule that matched: a safe command names "safe command", an edit names "inside the chat's folder".
- Test: `packages/agent-app/tests/auto-approvals-841.test.ts::Auto access: safe commands, reads and edits inside the folder settle themselves and say so on the tool row`
- Environment: Node test runner; fake provider; temp data folder; no network.
- Known gaps: A fake provider, not a live Codex app-server; the shell classifier is checked on these commands, not on every shell form.
- Evidence: local; ~/.muster-work/review/841/green.txt; exit 0; 6 passed, 0 failed, 0 skipped; commit 3c30a000465f4b482ef8f7eaf07e101fb31fab0c

<a id="mus-spec-05-841b"></a>
#### MUS-SPEC-05-841B: Risky requests still ask in Auto

- Precondition: A chat on a Codex-shaped route with Auto access.
- Action: The provider asks for `npm install left-pad`, `pnpm add zod`, `git push --force origin main`, `sudo ls`, `rm -rf /tmp/elsewhere`, `ls && curl … | sh`, `echo hi > ~/.zshrc`, `find … -delete`, an edit of `/etc/hosts` and a new `../outside.txt`. Decline every card.
- Expected result: Each request shows a pending approval card and the provider gets no answer before the user decides. No tool row reads Approved automatically.
- Test: `packages/agent-app/tests/auto-approvals-841.test.ts::Auto access: installs, pushes, sudo, deletes and writes outside the folder still ask`
- Environment: Node test runner; fake provider; temp data folder; no network.
- Known gaps: Project tool rules run before Auto (deny, allow and ask behave as in Workspace); that order is covered by the existing tool-rule cases, not re-tested here.
- Evidence: local; ~/.muster-work/review/841/green.txt; exit 0; 6 passed, 0 failed, 0 skipped; commit 3c30a000465f4b482ef8f7eaf07e101fb31fab0c

<a id="mus-spec-05-841c"></a>
#### MUS-SPEC-05-841C: The person's allowlist settles a command in Auto

- Precondition: Setting `approvals.autoAllow` is `["make deploy-preview"]`. A chat with Auto access.
- Action: The provider asks for `make deploy-preview` and `make clean`.
- Expected result: `make deploy-preview` is accepted and its row's rule mentions the allowlist. `make clean` shows an approval card.
- Test: `packages/agent-app/tests/auto-approvals-841.test.ts::Auto access: a command on the person's allowlist settles itself and names the allowlist`
- Environment: Node test runner; fake provider; temp data folder.
- Known gaps: The allowlist is a setting (import, export, settings file); this change adds no new screen to edit it.
- Evidence: local; ~/.muster-work/review/841/green.txt; exit 0; 6 passed, 0 failed, 0 skipped; commit 3c30a000465f4b482ef8f7eaf07e101fb31fab0c

<a id="mus-spec-05-841d"></a>
#### MUS-SPEC-05-841D: Auto on Claude Code

- Precondition: A chat on the Claude Code route with Auto access.
- Action: Claude Code asks to run `git log --oneline -5`, then `git push origin main`. Decline the card.
- Expected result: Claude Code runs with `--permission-mode default` and `--permission-prompt-tool=stdio`. The safe command is allowed with its input unchanged and no card. `git push` shows a card and is answered only after the user declines.
- Test: `packages/agent-app/tests/auto-approvals-841.test.ts::Auto access on Claude Code: prompts reach Muster, a safe command is allowed at once and git push still asks`
- Environment: Node test runner; a fake Claude Code process speaking the stream-json permission protocol; no network.
- Known gaps: Uses the protocol as seen in Claude Code 2.1.x, not a live Claude Code run.
- Evidence: local; ~/.muster-work/review/841/green.txt; exit 0; 6 passed, 0 failed, 0 skipped; commit 3c30a000465f4b482ef8f7eaf07e101fb31fab0c

<a id="mus-spec-05-841e"></a>
#### MUS-SPEC-05-841E: Auto on Codex, fallback on other routes, and the picker

- Precondition: Agent mode with Auto access.
- Action: Read the Codex access policy; build Claude Code arguments for Full access; send a turn on an OpenCode route; list the picker options for a route with and without Auto.
- Expected result: Codex gets `workspace-write`, approval `untrusted`, no network; Plan stays read-only. Full access gets no permission prompt tool. The OpenCode adapter receives `workspace`. The picker lists Read only, Ask for approval, Auto, Full access; on a route without Auto the Auto row says it runs as Ask for approval.
- Test: `packages/agent-app/tests/auto-approvals-841.test.ts::Auto access: Codex asks Muster about every untrusted command; other routes run as Workspace and the picker says so`
- Environment: Node test runner; fake routes; no network.
- Known gaps: The picker check is on the option list the Composer and New chat screen render, not a rendered menu.
- Evidence: local; ~/.muster-work/review/841/green.txt; exit 0; 6 passed, 0 failed, 0 skipped; commit 3c30a000465f4b482ef8f7eaf07e101fb31fab0c

<a id="mus-spec-05-841f"></a>
#### MUS-SPEC-05-841F: Read-only commands that can run programs or write files still ask

- Precondition: Auto access. The chat's folder is a temp folder. One request set is judged as on Codex (inside Muster's workspace sandbox), another as on Claude Code (no OS sandbox).
- Action: Ask to run commands that look read-only but run a program or write a file: an environment assignment before any command (`GIT_EXTERNAL_DIFF=…`, `DYLD_INSERT_LIBRARIES=…`), `rg --pre`, git with `-c`, `--config-env`, `--exec-path`, `--git-dir`/`--work-tree`/`-C` outside the folder, `--output`, `--ext-diff`, `--textconv`, `git grep -O`, `git cat-file --filters`; sed scripts with `w`, `W`, `e`, the `w`/`e` flags of `s`, `-f` or in-place; `sort --compress-program` or `-o`; `tree -o`; `eslint --fix`/`-o`; `prettier` without `--check`; `tsc` without `--noEmit`; `uniq` with an output file; `file -C`; `cd` outside the folder. Then ask for project-code commands (npm test, package scripts, node --test, pytest, go/cargo, make, vitest, eslint, tsc, prettier) on each route; and for edits inside `.git`. On the Claude Code route, Claude Code asks to run `npm test`.
- Expected result: Every listed command asks (no rule matches). The same tools used read-only (`git diff`, `git -C . log`, `rg -n`, `sed -n "1,20p"`, `sort -u`, `tree -L 2`, `prettier --check`, `tsc --noEmit`, `uniq -c`, `cd src && ls`) settle. Project-code commands settle on Codex and ask on Claude Code unless they are on the allowlist; plain reads settle on both. Edits inside `.git` ask. On Claude Code, `npm test` shows a card and gets no answer until the user decides.
- Test: `packages/agent-app/tests/auto-approvals-841.test.ts::Auto access: read-only commands that can run programs or write files still ask`
- Environment: Node test runner; the Auto classifier and a fake Claude Code process; temp folder; no network.
- Known gaps: A conservative list, not a shell interpreter: forms it does not recognise ask. A program on PATH that was itself replaced is outside this check.
- Evidence: local; ~/.muster-work/review/841/green.txt; exit 0; 6 passed, 0 failed, 0 skipped; commit 3c30a000465f4b482ef8f7eaf07e101fb31fab0c

### Delegated chats (#44)

A chat another chat started has its parent's access, never more, and its approvals and questions also reach the parent.

<a id="mus-spec-05-44g"></a>
#### MUS-SPEC-05-44G: A child's approval shows on its parent too and can be answered from either chat

- Precondition: A Workspace parent with a child that asks to run two commands.
- Action: Approve the first from the parent's copy; decline the second in the child itself.
- Expected result: A child's approval and question cards also show on its parent (and every chat above it). Answering either card answers the child's request, and the other card closes with the same result.
- Test: `packages/agent-app/tests/delegation-44.test.ts::a child's approval shows on its parent too and can be answered from either chat`
- Environment: Node test runner; the real service and its approval flow; a fake provider that asks through onRequest.
- Known gaps: Questions use the same path (question.respond and question.dismiss answer the child's card); only approvals are driven here.
- Evidence: local; ~/.muster-work/review/44/green-workflow.log; exit 0; 11 passed, 0 failed, 0 skipped; commit 09558d095da37f8c76cd6c5ac337ee2cedb276e9

### Agents on an SSH host (#147)

<a id="mus-spec-05-147a"></a>
#### MUS-SPEC-05-147A: Approvals for a CLI on an SSH host go through Muster at every access level

- Precondition: Claude Code chats in a remote folder in Auto, Workspace and Full access.
- Action: In each, the CLI asks before `git status`; in Full access send a message.
- Expected result: Auto settles the safe command by itself (no card) and the CLI is allowed; Workspace shows an approval card naming the command; Full access runs the CLI with its bypass mode, which on the host is still only the host user’s own rights.
- Test: `packages/agent-app/tests/ssh-agents-147.test.ts::approvals on the host go through Muster: Auto settles a safe command, Workspace shows a card`
- Environment: Node test runner with the real agent service (Claude Code, Codex and ACP routes whose local binaries do not exist), a temp data folder and a temp HOME; a stand-in `ssh` on PATH (`tests/fixtures/fake-ssh/`) that runs the remote commands under /bin/sh on this machine with a host PATH of its own, relays reverse forwards over real 127.0.0.1 sockets, and starts each session in its own process group; the fake Claude Code (`fake-ssh/fake-claude.cjs`), the fake Codex app-server and the fake ACP agent "installed on the host". No network, no real host.
- Known gaps: Auto rules judge paths against the folder’s path on the host; a host whose paths differ only by links is not covered.
- Evidence: UNVERIFIED

### Narrowing access mid-turn (H-5)

When the user changes access mid-turn, the new access applies from the turn's next tool call, with no restart: narrowing (for example Full access to Read only) since #1307, widening since #1318 (MUS-SPEC-05-1318A to 1318F). A route that fixed its access when it started keeps it until the next turn. Changing access never stops the run or its background work. MUS-SPEC-05-1275B and 1275D, which said widening waits for the next turn, are retired.

<a id="mus-spec-05-1275a"></a>
#### MUS-SPEC-05-1275A: On an HTTP route, narrowing access refuses the next write or command

- Precondition: A turn on an HTTP route (Muster runs the tools itself) dispatched with Full access, in a temp folder.
- Action: Write a file; narrow the chat to Read only; write a file, run a command and read a file; narrow to Workspace; edit a file and run a command.
- Expected result: The first write goes ahead. After narrowing to Read only, the write and the command are refused with a tool error saying the user narrowed the chat's access while the turn was running, and nothing is written or run; the read works. After narrowing to Workspace, the edit inside the folder is admitted and the command is refused the same way.
- Test: `packages/agent-app/tests/access-narrowing-h5.test.ts::HTTP tools: a turn dispatched with Full access loses writes and commands at its next call once access is narrowed`
- Environment: Node test runner; the HTTP-route tool executor with a temp folder; no provider or network.
- Known gaps: Calls the executor with a live-access callback rather than a full HTTP turn; the service wiring of that callback is covered by MUS-SPEC-05-1275C. The Workspace edit's write needs the native workspace-write helper, so only its admission is asserted.
- Evidence: local; node --experimental-transform-types --test --test-concurrency=1 tests/access-narrowing-h5.test.ts (in packages/agent-app); exit 0; 5 passed, 0 failed, 0 skipped; commit 3781ff300c2c409e35f67d2264a06714e52eed36

<a id="mus-spec-05-1275c"></a>
#### MUS-SPEC-05-1275C: Narrowing access declines or asks about the running turn's next approval request

- Precondition: A running Agent chat dispatched with Full access on a route whose approvals Muster answers.
- Action: The provider asks to run a command; the user narrows access to Read only; the provider asks to run a command and to change a file; the user narrows to Workspace; the provider asks to run a command.
- Expected result: The first command is accepted. After narrowing to Read only, the turn's live access reads Read only, and the command and the file change are declined without a card. After narrowing to Workspace, the command shows an approval card and gets the user's answer instead of being accepted.
- Test: `packages/agent-app/tests/access-narrowing-h5.test.ts::approval gate: narrowing Full access mid-turn declines the next command, and narrowing to Workspace routes it to a card`
- Environment: Node test runner; the real agent service with a fake provider that holds the turn open and asks through onRequest; temp data folder; no network.
- Known gaps: A route that does not ask Muster before each tool call keeps its dispatch access until the turn ends: Claude Code in Full access runs with its own bypass mode, Codex in Full access does not ask before file changes, and Codex in Workspace access makes file changes inside the folder without asking, so narrowing it to Read only does not stop those. The provider is not told the reason for a decline.
- Evidence: local; node --experimental-transform-types --test --test-concurrency=1 tests/access-narrowing-h5.test.ts (in packages/agent-app); exit 0; 5 passed, 0 failed, 0 skipped; commit 3781ff300c2c409e35f67d2264a06714e52eed36

<a id="mus-spec-05-1275e"></a>
#### MUS-SPEC-05-1275E: Changing access mid-turn never ends the run or its background work

- Precondition: A running Full access chat whose provider reports active background work.
- Action: Change access to Read only, Workspace and Auto while the turn runs, then let it finish.
- Expected result: Each change is saved. The run is never stopped, the provider session holding the background work is never released, and the run completes.
- Test: `packages/agent-app/tests/access-narrowing-h5.test.ts::changing access mid-turn never ends the turn or its background work`
- Environment: Node test runner; the real agent service with a fake provider that holds the turn open and asks through onRequest; temp data folder; no network.
- Known gaps: No access change ends running work today, so there is nothing to refuse; this case guards that. Starting a new background process already checks the chat's current access (MUS-SPEC-05-473F).
- Evidence: local; node --experimental-transform-types --test --test-concurrency=1 tests/access-narrowing-h5.test.ts (in packages/agent-app); exit 0; 5 passed, 0 failed, 0 skipped; commit 3781ff300c2c409e35f67d2264a06714e52eed36

### Approvals across a restart

<a id="mus-spec-05-1316a"></a>
#### MUS-SPEC-05-1316A: A chat approval pending at a quit is the same live card after the start, and approving it continues the chat once

- Precondition: A Workspace chat whose provider asks to delete a file and waits on the approval card.
- Action: Quit gracefully while the card waits, start again, approve the card, approve it again and then deny it, then restart a second time.
- Expected result: The card keeps its request, the run that asked and its deadline. After the restart it is pending on the same deadline and counts as one live request, and nothing ran meanwhile. Approving it continues the chat once with a message naming the approved command; no second card is raised, the same answer again is applied once and a different one is refused, and a second restart continues nothing.
- Test: `packages/agent-app/tests/durable-approvals-1316.test.ts::a chat approval pending at a quit is the same live card after the start, and approving it continues the chat once`
- Environment: Local test harness: the real service on a scratch data directory, closed (or abandoned, for a crash) and opened again on the same directory; a scripted provider; no accounts, network or model.
- Known gaps: Only command, file-change, tool-call and elicitation cards of the provider are restored; an MCP app's own tool-call card (#844) still comes back unavailable. "Approve for this session" after a restart approves the one step: the provider session it would have applied to ended with the old process.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/durable-approvals-1316.test.ts; exit 0; 4 passed, 0 failed, 0 skipped; commit 118c598ef230e7402f0bccd7b6a49b50f1d37701

<a id="mus-spec-05-1316b"></a>
#### MUS-SPEC-05-1316B: After a crash mid-approval the card is restored, and denying it tells the agent it was declined

- Precondition: A Workspace chat whose provider asks to delete a file and waits on the approval card.
- Action: Drop the service without disposing it (a crash), start again on the same data, and deny the card.
- Expected result: After a crash (nothing disposed) the card is pending and live. Denying it sends the agent one message saying the named command was declined; because the unconfirmed attempt was the one waiting on this card, the chat continues and says so. The crashed provider request is never answered as approved.
- Test: `packages/agent-app/tests/durable-approvals-1316.test.ts::after a crash mid-approval the card is restored, and denying it tells the agent it was declined`
- Environment: Local test harness: the real service on a scratch data directory, closed (or abandoned, for a crash) and opened again on the same directory; a scripted provider; no accounts, network or model.
- Known gaps: When the chat's unconfirmed attempt is not the turn that raised the card (or the provider reported no turn), the answer is saved and a notice asks the person to check the attempt and send a message; it is not delivered later by itself.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/durable-approvals-1316.test.ts; exit 0; 4 passed, 0 failed, 0 skipped; commit ebe1033e4ae018127a98044886a45a10f5a8027b

<a id="mus-spec-05-1316c"></a>
#### MUS-SPEC-05-1316C: A restored card lapses as expired, nothing is approved or re-asked, and the agent is told with the next message

- Precondition: A Workspace chat with a pending approval card, restarted.
- Action: Move the clock past the card's deadline and sweep; try to approve; send two messages. Then raise a card in another chat, quit, start after its deadline and send a message there.
- Expected result: A restored card past its deadline expires: a late approve is refused, no turn starts and it is no longer a live request. The next message the person sends carries one note naming the expired command as not approved and not done; the message after it does not repeat it. A card that lapsed while Muster was closed comes back expired at the start and is told the same way.
- Test: `packages/agent-app/tests/durable-approvals-1316.test.ts::a restored card lapses as expired, nothing is approved or re-asked, and the agent is told with the next message`
- Environment: Local test harness: the real service on a scratch data directory, closed (or abandoned, for a crash) and opened again on the same directory; a scripted provider; no accounts, network or model.
- Known gaps: The agent hears about an expired card only when the chat next gets a message; nothing starts a turn for it. Ask again (#381) stays the person's choice.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/durable-approvals-1316.test.ts; exit 0; 4 passed, 0 failed, 0 skipped; commit ebe1033e4ae018127a98044886a45a10f5a8027b

<a id="mus-spec-05-1316d"></a>
#### MUS-SPEC-05-1316D: A sub-agent card mirrored into its parent survives a restart and is answered from the parent copy

- Precondition: A sub-agent chat with a pending approval card and its parent chat holding the delegated copy, stored before a start.
- Action: Start Muster on that data and approve from the parent's copy.
- Expected result: After the restart the sub-agent's card is pending and live, and the parent keeps its single copy, still pending; the request counts once. Approving from the parent copy continues the sub-agent's own chat with the approval, and both the card and the parent copy read approved.
- Test: `packages/agent-app/tests/durable-approvals-1316.test.ts::a sub-agent card mirrored into its parent survives a restart and is answered from the parent copy`
- Environment: Local test harness: the real service on a scratch data directory, closed (or abandoned, for a crash) and opened again on the same directory; a scripted provider; no accounts, network or model.
- Known gaps: The records are seeded directly in the store rather than raised by a live delegated run. A provider background sub-agent that asks after its turn ended is restored the same way (it is marked `background`), but that path was not exercised here.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/durable-approvals-1316.test.ts; exit 0; 4 passed, 0 failed, 0 skipped; commit ebe1033e4ae018127a98044886a45a10f5a8027b

### A restored approval grants its one request (#1366)

<a id="mus-spec-05-1366a"></a>
#### MUS-SPEC-05-1366A: Approving a card restored after a restart runs the command once, with no second card

- Precondition: A chat on a CLI route waits on a card to run `python3 -m pytest -q`. Muster quits and starts again; the card is raised again.
- Action: Approve the restored card. The chat continues, and the agent asks to run the same command again (its old request ended with the old process). Later, the person asks for it once more.
- Expected result: The re-ask, same kind, same command and same folder, is answered at once from the approval, so the command runs once and the chat has one card, approved. The grant is used up: the later identical request raises a new card and waits for the person.
- Test: `packages/agent-app/tests/restored-approval-grant-1366.test.ts::#1366 approving a restored card runs the command once, with no second card`
- Environment: Node test runner; the real agent service on a scratch data directory, closed (or dropped, for a crash) and opened again; a scripted provider on an in-process CLI route that asks again when its chat continues, as a CLI agent does. No model or provider CLI is called.
- Known gaps: The grant lives in memory for the approval window (ATTENTION_WINDOW_MS). If Muster restarts again before the agent asks, the re-ask raises a new card.
- Evidence: UNVERIFIED

<a id="mus-spec-05-1366b"></a>
#### MUS-SPEC-05-1366B: While a restored card waits, the chat reads only as needing the person

- Precondition: As in MUS-SPEC-05-1366A, after the quit and the start, with the card not yet answered.
- Action: Read the chat, its status as the header and sidebar show it, and its timeline. Then decline the card.
- Expected result: The status is Needs input, not Interrupted. There is no "Muster quit" or "Muster closed" banner or notice. The tool row is still waiting on the card, not Stopped. One live request counts, for Needs you. Once the card is answered, the old row no longer runs.
- Test: `packages/agent-app/tests/restored-approval-grant-1366.test.ts::#1366 while a restored card waits, the chat reads only as needing the person`
- Environment: Node test runner; the real agent service on a scratch data directory, closed (or dropped, for a crash) and opened again; a scripted provider on an in-process CLI route that asks again when its chat continues, as a CLI agent does. No model or provider CLI is called.
- Known gaps: The status is read through the same displayStatus function the header and sidebar use, not from a rendered screen.
- Evidence: UNVERIFIED

<a id="mus-spec-05-1366d"></a>
#### MUS-SPEC-05-1366D: After a crash, a restored card reads the same way and its approval runs the command once

- Precondition: As in MUS-SPEC-05-1366A, but Muster is killed instead of quitting.
- Action: Start again, read the chat, then approve the card.
- Expected result: As in MUS-SPEC-05-1366B: Needs input, no banner or notice, and the row waits on the card. Approving it runs the command once, with no second card.
- Test: `packages/agent-app/tests/restored-approval-grant-1366.test.ts::#1366 after a crash, a restored card also reads only as needing the person, and approving it runs the command once`
- Environment: Node test runner; the real agent service on a scratch data directory, closed (or dropped, for a crash) and opened again; a scripted provider on an in-process CLI route that asks again when its chat continues, as a CLI agent does. No model or provider CLI is called.
- Known gaps: As in MUS-SPEC-05-1366B.
- Evidence: UNVERIFIED

<a id="mus-spec-05-1366c"></a>
#### MUS-SPEC-05-1366C: The carry-on message after a restored approval does not rename the chat

- Precondition: As in MUS-SPEC-05-1366A, in a chat whose first turn never finished, so it still has its provisional title from the person's message.
- Action: Approve the restored card, and read the title while the carry-on turn runs and after it.
- Expected result: The title stays the one from the person's own message. It is never taken from Muster's carry-on message ("Muster restarted while you were waiting for approval of …").
- Test: `packages/agent-app/tests/restored-approval-grant-1366.test.ts::#1366 the carry-on message after a restored approval does not rename the chat`
- Environment: Node test runner; the real agent service on a scratch data directory, closed (or dropped, for a crash) and opened again; a scripted provider on an in-process CLI route that asks again when its chat continues, as a CLI agent does. No model or provider CLI is called.
- Known gaps: None known.
- Evidence: UNVERIFIED

### Widening access mid-turn (#1318)

A wider access the user picks while a turn runs applies from its next tool call, and it answers the approval cards already waiting that the wider access would not have asked about. Narrowing never answers a card.

<a id="mus-spec-05-1318a"></a>
#### MUS-SPEC-05-1318A: On an HTTP route, widening access admits the next write or command

- Precondition: HTTP-route turns (Muster runs the tools itself) dispatched with Read only and with Workspace access, in a temp folder.
- Action: Ask for a write in the Read only turn; widen the chat to Full access; ask for the write again, and for a command in the Workspace turn.
- Expected result: Before widening the write is refused with "This chat has read-only access." and nothing is written. After widening the write goes ahead and the command runs.
- Test: `packages/agent-app/tests/access-widening-1318.test.ts::HTTP tools: widening mid-turn admits the running turn's next write and command`
- Environment: Node test runner; the HTTP-route tool executor with a temp folder; no provider or network.
- Known gaps: Calls the executor with a live-access callback; the service wiring of that callback is covered by MUS-SPEC-05-1318C.
- Evidence: UNVERIFIED

<a id="mus-spec-05-1318b"></a>
#### MUS-SPEC-05-1318B: On an HTTP route, the model is offered the wider tools on its next request

- Precondition: A Workspace turn on an OpenAI-compatible HTTP route with a scripted endpoint.
- Action: The model calls a tool; the chat is widened to Full access while it runs; the model is asked again.
- Expected result: The first request offers no run_command; the next request in the same turn offers run_command.
- Test: `packages/agent-app/tests/access-widening-1318.test.ts::HTTP route: the model is offered run_command on the request after access is widened`
- Environment: Node test runner; the HTTP chat adapter with a scripted fetch and a temp folder; no network.
- Known gaps: The Messages lane builds its tool list the same way per round but is not run by this test.
- Evidence: UNVERIFIED

<a id="mus-spec-05-1318c"></a>
#### MUS-SPEC-05-1318C: Widening access mid-turn answers the next approval request without a card

- Precondition: A running Agent chat dispatched with Workspace access on a route whose approvals Muster answers.
- Action: Widen the chat to Full access; the provider asks to run a command and to change a file.
- Expected result: The running turn's live access reads Full access, both requests are accepted, and no approval card is shown.
- Test: `packages/agent-app/tests/access-widening-1318.test.ts::approval gate: widening Workspace to Full mid-turn accepts the next command without a card`
- Environment: Node test runner; the real agent service with a fake provider that holds the turn open and asks through onRequest (a route whose approvals Muster answers); temp data folder; no network.
- Known gaps: A route that does not ask Muster keeps its launch access until the next turn: Claude Code started in Read only (plan mode), Cursor, Gemini and OpenCode; Codex keeps its OS sandbox and network setting. The composer says so for those (MUS-SPEC-05-1318F).
- Evidence: UNVERIFIED

<a id="mus-spec-05-1318d"></a>
#### MUS-SPEC-05-1318D: Widening answers only the waiting cards the new access would not have asked about

- Precondition: A running Workspace chat with three approval cards waiting: `ls`, a command that would stop a process the user started, and a download piped into `sh`.
- Action: Narrow to Read only; widen to Auto; widen to Full access; decline the card that is left.
- Expected result: Narrowing answers no card. Auto answers `ls` yes (approved). Full access answers the download yes. The card for stopping the user's process stays until the user declines it, and the provider gets that decline.
- Test: `packages/agent-app/tests/access-widening-1318.test.ts::widening settles the pending cards the new access would not have asked about, and only those`
- Environment: Node test runner; the real agent service with a fake provider that holds the turn open and asks through onRequest (a route whose approvals Muster answers); temp data folder; no network. A stand-in list of the user's processes.
- Known gaps: An outside-text risk and an "ask" tool rule keep their cards the same way as the user-process guard, by the same check; only the guard is run here.
- Evidence: UNVERIFIED

<a id="mus-spec-05-1318e"></a>
#### MUS-SPEC-05-1318E: Grok answers a permission request with the chat's access now

- Precondition: A Grok turn started with Workspace access (so Grok asks before each tool).
- Action: Grok asks to run a command; the chat is widened to Full access; Grok asks again; the chat is narrowed to Read only; Grok asks to edit.
- Expected result: The first command is refused, the second allowed, and the edit refused.
- Test: `packages/agent-app/tests/access-widening-1318.test.ts::Grok: a permission request follows the chat's access now, not the access it started with`
- Environment: Node test runner; the Grok adapter's permission answer with a live-access callback; no Grok CLI.
- Known gaps: A Grok turn started with Full access runs with --always-approve and asks nothing, so narrowing it waits for the next turn.
- Evidence: UNVERIFIED

<a id="mus-spec-05-1318f"></a>
#### MUS-SPEC-05-1318F: The composer says a mid-turn change waits for the next turn only where it does

- Precondition: A running chat.
- Action: Work out when an access change reaches the running turn for each route and starting access.
- Expected result: HTTP routes, Claude Code started in Workspace or Auto, ACP agents and Grok (not started in Full access) apply it now, and the composer shows no note. Claude Code started in Read only or Full access, Cursor, Gemini and OpenCode wait for the next turn, and the note names the provider ("Applies to the next turn · Gemini CLI can’t change access mid-turn"). Codex, and Claude Code narrowed from Workspace to Read only, apply it to approvals now and the rest next turn, and the note says that.
- Test: `packages/agent-app/tests/access-widening-1318.test.ts::the composer says a mid-turn access change waits for the next turn only for a provider that cannot change it live`
- Environment: Node test runner; the pure rule the composer uses; no DOM.
- Known gaps: The composer's use of the rule is read, not rendered, by this test.
- Evidence: UNVERIFIED

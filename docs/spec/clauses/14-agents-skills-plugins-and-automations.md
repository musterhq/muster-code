# MUS-SPEC-14: Sub-agents, skills, plugins and automations

These extend what an agent can do: sub-agents it can hand work to, skills it can follow, plugins and MCP servers that add tools and pages, and automations that start work on a schedule or trigger.

What the user can do:
- see sub-agents run inside a turn, open their transcripts and stop them;
- write, record, edit and attach skills;
- install, enable and remove plugins and MCP servers;
- create automations that run on a schedule or a repository event, and see their results.

Boundaries:
- A finished sub-agent is announced once in the transcript.
- Plugin files stay inside the plugin's folder; path traversal and symlinks outside it are blocked.

## Acceptance cases

| Case | What the assertions check | Test |
|---|---|---|
| [MUS-SPEC-14-1178A](14-agents-skills-plugins-and-automations.md#mus-spec-14-1178a) | Open recent attachments for the first agent. | [`returning to an agent shows only its recent attachments, once and newest first`](../../../packages/agent-app/tests/agent-files-1178.test.ts) |
| [MUS-SPEC-14-1084A](14-agents-skills-plugins-and-automations.md#mus-spec-14-1084a) | A personal agent reports it can receive work only while a connection is fresh, and reading that status starts no run. | [`an agent is ready only with a fresh connection and reading its status starts no run`](../../../packages/agent-app/tests/assistant-readiness.test.ts) |
| [MUS-SPEC-14-1084B](14-agents-skills-plugins-and-automations.md#mus-spec-14-1084b) | Pausing stops real wakes: held approvals close, later events stay queued untouched, and a restart keeps it paused. | [`pausing an agent stops wakes for waiting and new events, resume delivers once, and a restart stays paused`](../../../packages/agent-app/tests/assistant-readiness.test.ts) |
| [MUS-SPEC-14-1084C](14-agents-skills-plugins-and-automations.md#mus-spec-14-1084c) | Two agents stay separate, a duplicate event wakes once and a revoked connection is refused for that agent only. | [`two agents keep their own connections, a duplicate event wakes once and revoking one connection stops only that agent`](../../../packages/agent-app/tests/assistant-readiness.test.ts) |
| [MUS-SPEC-14-1084D](14-agents-skills-plugins-and-automations.md#mus-spec-14-1084d) | The agent profile shows what needs attention and guides from set-up to working, with pause and resume, and never polls. | [`the agent profile guides setup, shows real readiness, pauses and resumes, and does not poll`](../../../packages/agent-app/tests/assistant-readiness-dom.tsx) |
| [MUS-SPEC-14-1058G](14-agents-skills-plugins-and-automations.md#mus-spec-14-1058g) | Drop unknown services, constrain counters, and replace malformed states with a generic error. | [`an invalid watcher cannot impersonate a healthy source or display raw diagnostics`](../../../packages/agent-app/tests/assistant-monitoring.test.ts) |
| [MUS-SPEC-14-1063A](14-agents-skills-plugins-and-automations.md#mus-spec-14-1063a) | Keep the selected character and reject unrecognized keys. | [`project roster avatar keys persist through add and update and reject unknown values`](../../../packages/agent-app/tests/project-team-avatar.test.ts) |
| [MUS-SPEC-14-1062A](14-agents-skills-plugins-and-automations.md#mus-spec-14-1062a) | Preserve valid choices and reject arbitrary paths. | [`named assistant avatars persist, map to mobile summaries and reject unsupported values`](../../../packages/agent-app/tests/assistant-avatar.test.ts) |
| [MUS-SPEC-14-1061A](14-agents-skills-plugins-and-automations.md#mus-spec-14-1061a) | Admit only the configured number of simultaneous computers. | [`simultaneous private computer starts respect configured capacity without changing the default`](../../../packages/agent-app/tests/scoped-computers.test.ts) |
| [MUS-SPEC-14-1058F](14-agents-skills-plugins-and-automations.md#mus-spec-14-1058f) | Ignore history and own posts, and isolate channel cursors. | [`Mattermost polling skips history, own posts, duplicates and isolates account cursors`](../../../packages/agent-app/tests/mattermost-poll.test.ts) |
| [MUS-SPEC-14-1058D](14-agents-skills-plugins-and-automations.md#mus-spec-14-1058d) | Reject ungated requests and deliver the approved item once. | [`external inbox updates require agent approval and reach the paired phone once after restart`](../../../packages/agent-app/tests/wave2-automations.test.ts) |
| [MUS-SPEC-14-1058E](14-agents-skills-plugins-and-automations.md#mus-spec-14-1058e) | Preserve each account and distinguish missing services. | [`assistant sources show every supported watcher and preserve live account state`](../../../packages/agent-app/tests/assistant-home-sources.test.tsx) |
| [MUS-SPEC-14-1058C](14-agents-skills-plugins-and-automations.md#mus-spec-14-1058c) | Read new matching messages without changing flags. | [`IMAP poll uses UIDVALIDITY, skips history, filters senders and never writes flags`](../../../packages/agent-app/tests/imap-poll.test.ts) |
| [MUS-SPEC-14-1058B](14-agents-skills-plugins-and-automations.md#mus-spec-14-1058b) | Skip its previous state and deliver its next update. | [`Atlassian polling establishes a cursor without importing history and delivers later assigned updates`](../../../packages/agent-app/tests/atlassian-poll.test.ts) |
| [MUS-SPEC-14-1058A](14-agents-skills-plugins-and-automations.md#mus-spec-14-1058a) | Ignore existing messages and allow only trusted continuation URLs. | [`Outlook delta polling establishes a baseline, follows safe links and deduplicates through the inbox`](../../../packages/agent-app/tests/outlook-poll.test.ts) |
| [MUS-SPEC-14-1015B](14-agents-skills-plugins-and-automations.md#mus-spec-14-1015b) | Explicit all-chat mode never mixes accounts or replays the same message. | [`each Gmail account and personal chat has an independent inbox cursor and message identity`](../../../packages/agent-app/tests/wave2-automations.test.ts) |
| [MUS-SPEC-14-1015A](14-agents-skills-plugins-and-automations.md#mus-spec-14-1015a) | Reject untrusted senders and deduplicate application events. | [`allowed inbox events reach an assistant approval once across retries and restart`](../../../packages/agent-app/tests/wave2-automations.test.ts) |
| [MUS-SPEC-14-1031A](14-agents-skills-plugins-and-automations.md#mus-spec-14-1031a) | Connection refusal returns an event to pending, while ambiguous delivery stays held for content-free reconciliation. | [`host refusal returns an inbox event to pending for a later drain`](../../../packages/agent-app/tests/inbox-recovery.test.ts) |
| [MUS-SPEC-14-1031B](14-agents-skills-plugins-and-automations.md#mus-spec-14-1031b) | Ambiguous delivery can be acknowledged without printing the event body. | [`an ambiguous response remains held and can be reconciled without exposing its body`](../../../packages/agent-app/tests/inbox-recovery.test.ts) |
| [MUS-SPEC-14-1023A](14-agents-skills-plugins-and-automations.md#mus-spec-14-1023a) | Identify LinkedIn email alerts without duplicate approvals. | [`LinkedIn notices retain Gmail identity and the original sender restrictions`](../../../packages/agent-app/tests/wave2-automations.test.ts) |
| [MUS-SPEC-14-1018C](14-agents-skills-plugins-and-automations.md#mus-spec-14-1018c) | Chrome shares only a selected site and title. | [`browser handoff rejects unknown sites and delivers only approved tab metadata`](../../../packages/agent-app/tests/wave2-automations.test.ts) |
| [MUS-SPEC-14-1018A](14-agents-skills-plugins-and-automations.md#mus-spec-14-1018a) | X and explicitly clicked browser events stay scoped to the configured account and origin and are deduplicated. | [`X messages and an explicitly clicked Chrome tab stay scoped and deduplicated`](../../../packages/agent-app/tests/wave2-automations.test.ts) |
| [MUS-SPEC-14-1018B](14-agents-skills-plugins-and-automations.md#mus-spec-14-1018b) | X polling resolves the account identity, advances a durable cursor, paginates and skips initial history and self messages. | [`X polling uses the account identity, cursor and pagination without importing history`](../../../packages/agent-app/tests/wave2-automations.test.ts) |
| [MUS-SPEC-14-398A](14-agents-skills-plugins-and-automations.md#mus-spec-14-398a) | Marketplace cards show their source name without a repeated runtime prefix; the full provenance stays in a tooltip. | [`marketplace cards show the source name and keep full provenance in a tooltip`](../../../packages/agent-app/tests/ui-sweep-dom.tsx) |
| [MUS-SPEC-14-382A](14-agents-skills-plugins-and-automations.md#mus-spec-14-382a) | After 31 minutes with no report the sub-agent still reads running, the chat run is still open and Claude Code input is open; Stop then interrupts Claude Code, the sub-agent reads interrupted and the run ends as Stopped. | [`Claude Code background sub-agent: no 30 minute cut-off while it is still running`](../../../packages/agent-app/tests/claude-background-382.test.ts) |
| [MUS-SPEC-14-480A](14-agents-skills-plugins-and-automations.md#mus-spec-14-480a) | An MCP server added mid-run stops the running chat once, re-sends its last message through the queue with the new server in its tools, leaves the queue unpaused and adds one notice. | [`an MCP server added mid-run restarts the running chat once and re-sends its prompt through the queue with the new tools`](../../../packages/agent-app/tests/plugin-reload.test.ts) |
| [MUS-SPEC-14-480B](14-agents-skills-plugins-and-automations.md#mus-spec-14-480b) | An idle chat whose last message asked for the plugin gets it re-sent; an idle chat on another topic and a running chat doing unrelated work are not stopped or re-sent. | [`an MCP server added mid-run restarts the running chat once and re-sends its prompt through the queue with the new tools`](../../../packages/agent-app/tests/plugin-reload.test.ts) |
| [MUS-SPEC-14-480C](14-agents-skills-plugins-and-automations.md#mus-spec-14-480c) | Adding a second, unrelated server later sends nothing again and stops nothing. | [`an MCP server added mid-run restarts the running chat once and re-sends its prompt through the queue with the new tools`](../../../packages/agent-app/tests/plugin-reload.test.ts) |
| [MUS-SPEC-14-480D](14-agents-skills-plugins-and-automations.md#mus-spec-14-480d) | Whole-word, case-insensitive matching with "google-drive" matching "Google Drive"; the last turn skips steering messages; an idle turn older than 30 minutes does not count; one install claims a chat once. | [`a turn is about a plugin only when it names it and ended recently`](../../../packages/agent-app/tests/plugin-reload.test.ts) |
| [MUS-SPEC-14-480E](14-agents-skills-plugins-and-automations.md#mus-spec-14-480e) | A marketplace install and an enabled MCP server give a plugin; a disabled server, an uninstall and an empty result give nothing. | [`installedPlugin reads marketplace installs and added MCP servers, nothing else`](../../../packages/agent-app/tests/plugin-reload.test.ts) |
| [MUS-SPEC-14-290A](14-agents-skills-plugins-and-automations.md#mus-spec-14-290a) | After a failed start-up and after a normal dispose, no scheduler tick runs against the closed database and the wake-up does nothing. | [`a domain set that fails to start or is disposed leaves no scheduler tick or wake behind`](../../../packages/agent-app/tests/domain-seam.test.ts) |
| [MUS-SPEC-14-651A](14-agents-skills-plugins-and-automations.md#mus-spec-14-651a) | A sub-agent name skips a leading location or boilerplate clause and keeps the task; a provider name still wins; a thread id is never a name. | [`a sub-agent is named from its task, not from the location clause the prompt opens with`](../../../packages/agent-app/tests/subagent-names-651.test.ts) |
| [MUS-SPEC-14-651B](14-agents-skills-plugins-and-automations.md#mus-spec-14-651b) | Two agents asked the same thing get "(2)" and "(3)"; a prompt with no readable task falls back to "Agent N". | [`names stay unique within a chat, and an unreadable prompt falls back to Agent N plus its first distinctive words`](../../../packages/agent-app/tests/subagent-names-651.test.ts) |
| [MUS-SPEC-14-651C](14-agents-skills-plugins-and-automations.md#mus-spec-14-651c) | The transcript announces three differently named sub-agents started together and each finished once, even though every prompt opens the same way. | [`three parallel sub-agents with the same location clause show three distinct rows in the transcript`](../../../packages/agent-app/tests/subagent-names-651.test.ts) |
| [MUS-SPEC-14-651E](14-agents-skills-plugins-and-automations.md#mus-spec-14-651e) | With three finished agents the panel lists three different names and its header reads "0 running 3 completed", not "0 completed 3 reported back". | [`three finished sub-agents with one location clause list three distinct names and read three completed`](../../../packages/agent-app/tests/subagent-components.tsx) |
| [MUS-SPEC-14-721E](14-agents-skills-plugins-and-automations.md#mus-spec-14-721e) | A desktop app is driven with no other app's plugin installed: reading it lists its controls, a click answers with only the lines that changed (a changed element once, as its new line), element numbers stay valid across steps and an unknown number is refused. | [`MUS-SPEC-14-721E: an agent drives a desktop app with Muster alone and each step answers with only what changed`](../../../packages/agent-app/tests/computer-mcp.test.ts) |
| [MUS-SPEC-14-721F](14-agents-skills-plugins-and-automations.md#mus-spec-14-721f) | In a read-only chat the click and type tools are not offered, a click is refused, and the app is unchanged. | [`MUS-SPEC-14-721F: a read-only chat can look at apps but not change them`](../../../packages/agent-app/tests/computer-mcp.test.ts) |
| [MUS-SPEC-14-721G](14-agents-skills-plugins-and-automations.md#mus-spec-14-721g) | Every agent chat gets the muster_computer server on Codex and Claude Code, a Full access router chat still runs on its own route, and without the helper the old note stays. | [`MUS-SPEC-14-721G: every agent chat gets Muster computer use on every MCP route, without forcing router chats onto Codex`](../../../packages/agent-app/tests/computer-mcp.test.ts) |
| [MUS-SPEC-14-906A](14-agents-skills-plugins-and-automations.md#mus-spec-14-906a) | A step runs straight away: no window outline and no glide before it, at most a small pointer with a press ripple, and `MUSTER_COMPUTER_CURSOR=0` still turns the pointer off. | [`MUS-SPEC-14-906A: a step runs straight away with no window outline or glide, and the pointer can be turned off`](../../../packages/agent-app/tests/computer-use-906.test.ts) |
| [MUS-SPEC-14-906B](14-agents-skills-plugins-and-automations.md#mus-spec-14-906b) | While the person has control no click reaches the app and reads still answer; Hand back ends the wait with a fresh full read and the paused click undone. | [`MUS-SPEC-14-906B: while the person has control nothing acts, reads still answer, and Hand back resumes from a fresh read`](../../../packages/agent-app/tests/computer-use-906.test.ts) |
| [MUS-SPEC-14-906C](14-agents-skills-plugins-and-automations.md#mus-spec-14-906c) | When the person keeps control past the limit the step answers that they still have control and to read the app again once they hand it back; nothing acts and a manual takeover is never auto-resumed. | [`MUS-SPEC-14-906C: when the person keeps control past the limit the step answers that they still have control and does nothing`](../../../packages/agent-app/tests/computer-use-906.test.ts) |
| [MUS-SPEC-14-906D](14-agents-skills-plugins-and-automations.md#mus-spec-14-906d) | The person's own click or key in the driven app pauses the session as theirs (Hand back shows); input in another app does not; a short idle hands it back with no typing and the next answer is a fresh read. | [`MUS-SPEC-14-906D: the person's own input in the driven app pauses the session as theirs and a short idle hands it back`](../../../packages/agent-app/tests/computer-use-906.test.ts) |
| [MUS-SPEC-14-906E](14-agents-skills-plugins-and-automations.md#mus-spec-14-906e) | A window on another Space keeps the run going: the read is not an error, it brings a screenshot, the menu bar and a calm note, and the first read once the window is back is the full tree. | [`MUS-SPEC-14-906E: a window on another Space keeps the run going with a screenshot, the menu bar and a calm note`](../../../packages/agent-app/tests/computer-use-906.test.ts) |
| [MUS-SPEC-14-906F](14-agents-skills-plugins-and-automations.md#mus-spec-14-906f) | Controls replaced by a re-render keep their numbers: the old number of a replaced button presses the new one instead of answering "gone". | [`MUS-SPEC-14-906F: an element replaced by a re-render keeps its number and is found again instead of gone`](../../../packages/agent-app/tests/computer-use-906.test.ts) |
| [MUS-SPEC-14-906G](14-agents-skills-plugins-and-automations.md#mus-spec-14-906g) | Text reaches a field that ignores accessibility text through key events, normal fields get it once, and a field that takes nothing is an error, never "Done". | [`MUS-SPEC-14-906G: type_text checks the field changed, falls back to key events, and never reports text that did not arrive`](../../../packages/agent-app/tests/computer-use-906.test.ts) |
| [MUS-SPEC-14-906H](14-agents-skills-plugins-and-automations.md#mus-spec-14-906h) | A helper that stops is restarted on the next call; a read is retried once; an action already sent is never sent again and the answer says to read the app again. | [`MUS-SPEC-14-906H: a helper that stops is restarted, a read is retried once, and an action is never sent twice`](../../../packages/agent-app/tests/computer-use-906.test.ts) |
| [MUS-SPEC-14-906I](14-agents-skills-plugins-and-automations.md#mus-spec-14-906i) | A locked screen holds the step with "Waiting for the screen to unlock" and the click happens once after unlock; past the wait the step says to call again. | [`MUS-SPEC-14-906I: a locked screen holds the step with "Waiting for the screen to unlock" and carries on after unlock`](../../../packages/agent-app/tests/computer-use-906.test.ts) |
| [MUS-SPEC-14-906J](14-agents-skills-plugins-and-automations.md#mus-spec-14-906j) | get_app_state answers with the changes since the last read by default, says when nothing changed, and gives the full tree with `full: true`. | [`MUS-SPEC-14-906J: get_app_state answers with only the changes since the last read unless the full tree is asked for`](../../../packages/agent-app/tests/computer-use-906.test.ts) |
| [MUS-SPEC-14-906K](14-agents-skills-plugins-and-automations.md#mus-spec-14-906k) | paste, select_text, drag and scroll by pages are offered to agent chats; a read-only chat is not offered them and is refused if it calls them. | [`MUS-SPEC-14-906K: paste, select_text and drag are offered to agent chats and hidden and refused in read-only chats`](../../../packages/agent-app/tests/computer-use-906.test.ts) |
| [MUS-SPEC-14-906L](14-agents-skills-plugins-and-automations.md#mus-spec-14-906l) | select_text selects a phrase, or puts the caret before or after it, so the next typing replaces or extends it; an ambiguous phrase is refused until a prefix or suffix picks one. | [`MUS-SPEC-14-906L: select_text selects a phrase or puts the caret beside it so the next typing replaces or extends it`](../../../packages/agent-app/tests/computer-use-906.test.ts) |
| [MUS-SPEC-14-906M](14-agents-skills-plugins-and-automations.md#mus-spec-14-906m) | drag moves a slider from one end to the other (posted events, or the slider's value through accessibility where its tracking can't see them) and scroll by pages moves a long log through its scroll bar. | [`MUS-SPEC-14-906M: drag moves a slider and scroll by pages moves a long log`](../../../packages/agent-app/tests/computer-use-906.test.ts) |
| [MUS-SPEC-14-906N](14-agents-skills-plugins-and-automations.md#mus-spec-14-906n) | paste puts formatted text into a field and the person's clipboard is the same afterwards. | [`MUS-SPEC-14-906N: paste puts formatted text into the field and puts the person's clipboard back`](../../../packages/agent-app/tests/computer-use-906.test.ts) |
| [MUS-SPEC-14-906O](14-agents-skills-plugins-and-automations.md#mus-spec-14-906o) | Whoever holds the endpoint token cannot end a Take control the person pressed: owner agent is refused, with or without `onlyIfAuto`, and the lease stays the person's; Hand back in Muster still works, and an automatic pause ends only through `onlyIfAuto`. | [`MUS-SPEC-14-906O: the lease endpoint never ends a Take control the person pressed and ends an automatic pause only when asked to`](../../../packages/agent-app/tests/computer-use-906.test.ts) |
| [MUS-SPEC-14-906P](14-agents-skills-plugins-and-automations.md#mus-spec-14-906p) | While the session is paused for the person's own input in a desktop app the chat's in-app browser tools still run; a Take control the person pressed still stops them with "The user has taken control of the browser". | [`MUS-SPEC-14-906P: a pause for the person's own input leaves the in-app browser working and a Take control they pressed stops it`](../../../packages/agent-app/tests/computer-use-906.test.ts) |
| [MUS-SPEC-14-906Q](14-agents-skills-plugins-and-automations.md#mus-spec-14-906q) | A browser call refused by Take control tells the agent the run is paused; the automation run waits as awaiting with the reason, a pending notice holds the approval window, nothing runs until Hand back, then the same run carries on in the same thread with a fresh read and finishes as one completed run. | [`MUS-SPEC-14-906Q: a browser call refused by Take control pauses the run and Hand back carries on the same run`](../../../packages/agent-app/tests/computer-takeover-pause-906.test.ts) |
| [MUS-SPEC-14-906R](14-agents-skills-plugins-and-automations.md#mus-spec-14-906r) | After a restart during a takeover `computer.lease` still answers the person, the pause notice is still pending with the same deadline, nothing carries on by itself, and Hand back carries the run on. | [`MUS-SPEC-14-906R: a restart during a takeover keeps the person in control and the run paused until Hand back`](../../../packages/agent-app/tests/computer-takeover-pause-906.test.ts) |
| [MUS-SPEC-14-906S](14-agents-skills-plugins-and-automations.md#mus-spec-14-906s) | Past the approval window the sweep expires the pause: the automation run ends as interrupted with "kept control … without handing it back", the chat notice says the same, the person keeps control, and a later Hand back starts nothing. | [`MUS-SPEC-14-906S: a takeover that outlasts the wait ends the run with the reason and leaves the person in control`](../../../packages/agent-app/tests/computer-takeover-pause-906.test.ts) |
| [MUS-SPEC-14-906T](14-agents-skills-plugins-and-automations.md#mus-spec-14-906t) | The lease endpoint's park pauses only a Take control the person pressed (not the agent's lease, not a pause for their own input); muster_computer's wait that runs out asks for the pause and tells the agent to end its turn, and without a pause answers as before. | [`MUS-SPEC-14-906T: computer use that waited out a Take control pauses the run, and a pause for the person's own input does not`](../../../packages/agent-app/tests/computer-takeover-pause-906.test.ts) |
| [MUS-SPEC-14-1232A](14-agents-skills-plugins-and-automations.md#mus-spec-14-1232a) | A drag the helper answers with needs_foreground is an error that reads "Couldn't drag: Board's window is behind other windows", says nothing was moved and tells the agent not to bring Board forward itself, never "Done"; the app is not read afterwards; the same drag goes through once the window is in front. | [`MUS-SPEC-14-1232A: a background drag that needs the window in front answers with a refusal, never Done`](../../../packages/agent-app/tests/computer-use-906.test.ts) |
| [MUS-SPEC-14-1232B](14-agents-skills-plugins-and-automations.md#mus-spec-14-1232b) | A drag where the app has no window under the pointer answers "Couldn't drag: MusterFixture has no window where the drag starts" and no mouse event reaches the app. | [`MUS-SPEC-14-1232B: the helper posts nothing for a drag where the app has no window in front and answers needs_foreground`](../../../packages/agent-app/tests/computer-use-906.test.ts) |
| [MUS-SPEC-14-1244A](14-agents-skills-plugins-and-automations.md#mus-spec-14-1244a) | Before the first read of an app process the helper sets AXManualAccessibility once and waits briefly for the tree; an AppKit app that refuses it is left alone. | [`MUS-SPEC-14-1244A: the first read of an Electron app sets AXManualAccessibility before reading, once per process, and waits for the tree`](../../../packages/agent-app/tests/computer-use-tree-enabler.test.ts) |
| [MUS-SPEC-14-1244B](14-agents-skills-plugins-and-automations.md#mus-spec-14-1244b) | Older Chromium gets AXEnhancedUserInterface, turned off again when the helper ends; one a screen reader turned on is not touched; a tree that stays thin is waited for once and reported. | [`MUS-SPEC-14-1244B: older Chromium gets AXEnhancedUserInterface, which is turned off again, and a tree that stays thin is noted`](../../../packages/agent-app/tests/computer-use-tree-enabler.test.ts) |
| [MUS-SPEC-14-1244C](14-agents-skills-plugins-and-automations.md#mus-spec-14-1244c) | In the shipped helper, snapshot() prepares the app first, SIGTERM and the end of input restore, and a thin tree becomes the get_app_state hint. | [`MUS-SPEC-14-1244C: the shipped helper prepares every app before it reads it and restores on SIGTERM and at the end of input`](../../../packages/agent-app/tests/computer-use-tree-enabler.test.ts) |
| [MUS-SPEC-14-729A](14-agents-skills-plugins-and-automations.md#mus-spec-14-729a) | Claude Code skills and commands from the user folder and a chat folder are listed with descriptions and argument hints; nested commands read `fe:comp`; non-skill folders are skipped. | [`the skills picker lists Claude Code skills and commands from ~/.claude with their descriptions, nested commands as fe:comp, and skips folders that are not skills`](../../../packages/agent-app/tests/claude-skills-729.test.ts) |
| [MUS-SPEC-14-729B](14-agents-skills-plugins-and-automations.md#mus-spec-14-729b) | A picked command on a Claude Code chat goes to Claude Code as `/bar <request>`, Claude Code expands it, and one "Ran /bar" row opens to the expansion. | [`a picked command on a Claude Code chat is sent as /bar with the request as its arguments, Claude Code expands it, and the transcript shows "Ran /bar the login flow"`](../../../packages/agent-app/tests/claude-skills-729.test.ts) |
| [MUS-SPEC-14-729C](14-agents-skills-plugins-and-automations.md#mus-spec-14-729c) | Entries from the user folder show in every chat folder; a folder's own entries only there, and another folder's entry is refused. | [`~/.claude entries show in every folder; a folder's .claude skills and commands only in that folder`](../../../packages/agent-app/tests/claude-skills-729.test.ts) |
| [MUS-SPEC-14-729D](14-agents-skills-plugins-and-automations.md#mus-spec-14-729d) | A command turned off in Skills & plugins leaves the picker and a send that still names it is refused. | [`a command turned off in Skills & plugins leaves the picker and a send that still names it is refused`](../../../packages/agent-app/tests/claude-skills-729.test.ts) |
| [MUS-SPEC-14-729E](14-agents-skills-plugins-and-automations.md#mus-spec-14-729e) | Tool rows from connector and plugin servers draw that plugin's logo under every name they arrive with, and read the tool, not the server plumbing. | [`tool rows from connector and plugin servers draw that plugin's logo and read the tool, under every name the coding clients give them`](../../../packages/agent-app/tests/claude-skills-729-components.tsx) |
| [MUS-SPEC-14-729F](14-agents-skills-plugins-and-automations.md#mus-spec-14-729f) | In the `/` picker a Claude Code command reads `/bar` under Commands, after the built-ins, with a Claude Code badge and its argument hint; skills stay under Skills. | [`the / picker lists a Claude Code command as /name under Commands with a Claude Code badge and its argument hint`](../../../packages/agent-app/tests/claude-skills-729-components.tsx) |
| [MUS-SPEC-14-729G](14-agents-skills-plugins-and-automations.md#mus-spec-14-729g) | Transcript MCP tool rows show the providing plugin's icon and read "GitHub / search issues"; unbranded servers keep the thin glyph. | [`MCP tool rows show the providing plugin mark; built-in servers keep the generic glyph`](../../../packages/agent-app/tests/claude-skills-729-components.tsx) |
| [MUS-SPEC-14-729H](14-agents-skills-plugins-and-automations.md#mus-spec-14-729h) | A picked Claude Code skill on a Claude Code chat is sent as `/foo <request>` and reads "Used foo skill". | [`a picked Claude Code skill on a Claude Code chat is invoked by name too and reads "Used foo skill"`](../../../packages/agent-app/tests/claude-skills-729.test.ts) |
| [MUS-SPEC-14-729I](14-agents-skills-plugins-and-automations.md#mus-spec-14-729i) | On a chat that does not run Claude Code, a picked command's expansion is inlined with numbered arguments filled. | [`the same command on a chat that does not run Claude Code gets its expansion inlined, with numbered arguments filled`](../../../packages/agent-app/tests/claude-skills-729.test.ts) |
| [MUS-SPEC-14-729J](14-agents-skills-plugins-and-automations.md#mus-spec-14-729j) | Picking /bar makes a chip that reads `/bar`, closes the picker, and the send carries the command. | [`picking /bar inserts a chip that reads /bar and sends the command structurally`](../../../packages/agent-app/tests/claude-skills-729-components.tsx) |
| [MUS-SPEC-14-729K](14-agents-skills-plugins-and-automations.md#mus-spec-14-729k) | Typing `/bar the signup flow` without picking makes the same chip and send; a built-in `/status` keeps its meaning. | [`a hand-typed /bar is recognised as the Claude Code command and sent with it; a built-in /status keeps its own meaning`](../../../packages/agent-app/tests/claude-skills-729-components.tsx) |
| [MUS-SPEC-14-729L](14-agents-skills-plugins-and-automations.md#mus-spec-14-729l) | Connectors & MCP rows for plugin servers, apps and user servers named after a plugin show its logo, and the `@mcp` chip leads with it. | [`Connectors & MCP rows carry the plugin mark: a plugin server, its app and a user server named after the plugin`](../../../packages/agent-app/tests/claude-skills-729-components.tsx) |
| [MUS-SPEC-14-729M](14-agents-skills-plugins-and-automations.md#mus-spec-14-729m) | Each server in Settings › MCP servers shows its plugin logo or a neutral tile, with the health dot on it. | [`Settings › MCP servers shows each server with its plugin mark or a neutral tile, with the health dot on the mark`](../../../packages/agent-app/tests/claude-skills-729-components.tsx) |
| [MUS-SPEC-14-729N](14-agents-skills-plugins-and-automations.md#mus-spec-14-729n) | Opening `/` in a folder chat lists that folder's `.claude` commands even after skills were loaded for another scope. | [`opening / in a folder chat lists that folder's .claude commands even when skills were already loaded for another scope`](../../../packages/agent-app/tests/claude-skills-729-components.tsx) |
| [MUS-SPEC-14-729O](14-agents-skills-plugins-and-automations.md#mus-spec-14-729o) | A skill installed for both clients with the same `SKILL.md` is listed once, as the Claude Code skill, and still runs natively; different same-named skills both stay. | [`a skill installed for both clients (~/.agents/skills and ~/.claude/skills, same SKILL.md) is listed once, as the Claude Code skill; a same-named but different skill stays listed twice`](../../../packages/agent-app/tests/claude-skills-729.test.ts) |
| [MUS-SPEC-14-729P](14-agents-skills-plugins-and-automations.md#mus-spec-14-729p) | A "Ran /bar" row reads like the typed command, carries the picker's slash glyph, and says where the command came from instead of repeating its arguments as raw JSON. | [`a "Ran /bar" row reads like the typed command, carries the slash glyph and says where the command came from`](../../../packages/agent-app/tests/claude-skills-729-components.tsx) |
| [MUS-SPEC-14-729Q](14-agents-skills-plugins-and-automations.md#mus-spec-14-729q) | A plugin logo over the icon budget is scaled down and shown, in Skills & plugins and on its MCP server, instead of a monogram | [`a plugin whose logo file is over the icon budget (Computer Use ships a 900 KB, 1024px PNG) still shows its logo, scaled down, in Skills & plugins and on its MCP server`](../../../packages/agent-app/tests/claude-skills-729.test.ts) |
| [MUS-SPEC-14-729R](14-agents-skills-plugins-and-automations.md#mus-spec-14-729r) | A connector app known only by an opaque id reads as its plugin in the + menu, on its chip and in the message | [`an app known only by an opaque id reads as its plugin in the + menu, on its chip and in the message the agent gets`](../../../packages/agent-app/tests/claude-skills-729-components.tsx) |
| [MUS-SPEC-14-729S](14-agents-skills-plugins-and-automations.md#mus-spec-14-729s) | A remote plugin that ships no logo shows the logo Codex lists for it, cached locally, and keeps its monogram when nothing safe is available | [`an installed remote plugin with no logo on disk (Atlassian) shows the logo Codex lists for it, kept in a local cache; unsafe or non-image downloads keep the monogram`](../../../packages/agent-app/tests/claude-skills-729.test.ts) |
| [MUS-SPEC-14-729T](14-agents-skills-plugins-and-automations.md#mus-spec-14-729t) | A plugin from another marketplace that ships no logo shows the logo an OpenAI catalog lists under its exact name | [`a marketplace plugin with no logo (the Claude marketplace’s linear) shows the logo an OpenAI catalog lists under the same name; other marketplaces, other names and skills keep their monogram`](../../../packages/agent-app/tests/claude-skills-729.test.ts) |
| [MUS-SPEC-14-729U](14-agents-skills-plugins-and-automations.md#mus-spec-14-729u) | An open + menu redraws a plugin row with its logo when the background refresh caches it. | [`an open + menu redraws Atlassian with its logo when the background refresh caches it`](../../../packages/agent-app/tests/claude-skills-729-components.tsx) |
| [MUS-SPEC-14-729V](14-agents-skills-plugins-and-automations.md#mus-spec-14-729v) | An open Skills & plugins screen redraws a catalog card with its borrowed logo when it is cached. | [`an open Skills & plugins screen redraws Linear with the logo borrowed from the OpenAI catalog when it is cached`](../../../packages/agent-app/tests/claude-skills-729-components.tsx) |
| [MUS-SPEC-14-729W](14-agents-skills-plugins-and-automations.md#mus-spec-14-729w) | The New chat + menu lists MCP servers and plugin apps with their marks, as a chat's composer does. | [`the New chat + menu lists MCP servers and plugin apps with their marks, and a pick inserts the connector chip`](../../../packages/agent-app/tests/claude-skills-729-components.tsx) |
| [MUS-SPEC-14-732A](14-agents-skills-plugins-and-automations.md#mus-spec-14-732a) | A command file swapped for a symlink right after it is checked is not read through the link, in the picker or when a run attaches it. | [`a command file swapped for a symlink right after it is checked is not read through the link, in the picker or when a run attaches it`](../../../packages/agent-app/tests/claude-skills-729.test.ts) |
| [MUS-SPEC-14-732B](14-agents-skills-plugins-and-automations.md#mus-spec-14-732b) | A logo URL that redirects to plain http is never fetched over http; an https to https redirect still brings the logo. | [`a logo URL that redirects to plain http is never fetched over http; an https to https redirect still brings the logo`](../../../packages/agent-app/tests/claude-skills-729.test.ts) |
| [MUS-SPEC-14-732C](14-agents-skills-plugins-and-automations.md#mus-spec-14-732c) | An entry Claude Code would not reach by its name (a project command under a personal one, a command under a same-named skill) runs as picked, inlined, not as `/name`. | [`an entry Claude Code would not reach by its name (a project command under a personal one, a command under a same-named skill) runs as picked, inlined, not as /name`](../../../packages/agent-app/tests/claude-skills-729.test.ts) |
| [MUS-SPEC-14-732D](14-agents-skills-plugins-and-automations.md#mus-spec-14-732d) | A folder whose `.claude/skills` is a link to its `.agents/skills` lists the skill as Claude Code's, and a Claude Code run invokes it by name. | [`a folder whose .claude/skills is a link to its .agents/skills lists the skill as Claude Code's and a Claude Code run invokes it by name`](../../../packages/agent-app/tests/claude-skills-729.test.ts) |
| [MUS-SPEC-14-732E](14-agents-skills-plugins-and-automations.md#mus-spec-14-732e) | A logo download that fails for a reason that may pass (offline, a 5xx or 429, a timeout) is tried again after six hours, not a week later. A 404 or a non-image is not retried before the weekly refresh. | [`a logo download that fails is tried again after six hours, not a week later`](../../../packages/agent-app/tests/claude-skills-729.test.ts) |
| [MUS-SPEC-14-732F](14-agents-skills-plugins-and-automations.md#mus-spec-14-732f) | A logo the browser cannot draw falls back to the monogram on its row; a light and dark pair keeps the variant that still draws. | [`a logo the browser cannot draw falls back to the monogram on its row; a pair keeps the variant that still draws`](../../../packages/agent-app/tests/claude-skills-729-components.tsx) |
| [MUS-SPEC-14-732G](14-agents-skills-plugins-and-automations.md#mus-spec-14-732g) | A hand-typed /name shared by a Claude Code skill and a command attaches the skill, as Claude Code would run it | [`a hand-typed /foo, when a Claude Code skill and a command share the name, attaches the skill Claude Code would run`](../../../packages/agent-app/tests/claude-skills-729-components.tsx) |
| [MUS-SPEC-14-732H](14-agents-skills-plugins-and-automations.md#mus-spec-14-732h) | When only the dark-theme logo draws, light theme gets the monogram instead of a logo it cannot show | [`when only the dark-theme logo still draws, it shows in dark theme and the light theme gets the monogram`](../../../packages/agent-app/tests/claude-skills-729-components.tsx) |
| [MUS-SPEC-14-732I](14-agents-skills-plugins-and-automations.md#mus-spec-14-732i) | A command folder swapped for a link to an outside folder while a command is read is refused, even if every check sees it restored | [`a command folder swapped for a link to an outside folder while it is read is refused, even if every check sees the folder restored`](../../../packages/agent-app/tests/confined-read-729.test.ts) |
| [MUS-SPEC-14-732J](14-agents-skills-plugins-and-automations.md#mus-spec-14-732j) | A command's arguments reach the run as typed: a quoted argument stays whole in $0, $1…, its spacing and the command's own name inside it are kept, inlined and native | [`an inlined command keeps a quoted argument whole, splitting its arguments the way Claude Code does`](../../../packages/agent-app/tests/claude-skills-729.test.ts) |
| [MUS-SPEC-14-732K](14-agents-skills-plugins-and-automations.md#mus-spec-14-732k) | The app's real image scaler shrinks a large plugin logo so it shows; an undecodable one keeps the monogram | [`a plugin logo over the icon budget is scaled by the app's real image scaler and shown; one it cannot decode keeps the monogram`](../../../packages/agent-app/tests/large-logo-729.electron.ts) |
| [MUS-SPEC-14-756A](14-agents-skills-plugins-and-automations.md#mus-spec-14-756a) | On a router model without tool search, a chat that names Figma (then Google Drive) loads only those connectors, keeps sub-agents on and never loads the whole connector catalog; no connector asked means none load; a model with tool search is scoped the same way (#1323). | [`a router chat that asks for Figma loads only the Figma connector and keeps sub-agents on, turn after turn`](../../../packages/agent-app/tests/router-subagents-756.test.ts) |
| [MUS-SPEC-14-1323A](14-agents-skills-plugins-and-automations.md#mus-spec-14-1323a) | With 18 connectors (835 tools) cached, a first request that names none turns connectors off on models with and without tool search, keeps sub-agents on, offers the lookup and its note; a Figma request then loads only Figma’s 46 tools, and a later turn keeps them. | [`with 835 connector tools enabled and none used, the first request carries no connector schema; a named connector brings only its own tools`](../../../packages/agent-app/tests/connector-packs-1323.test.ts) |
| [MUS-SPEC-14-1323B](14-agents-skills-plugins-and-automations.md#mus-spec-14-1323b) | An unmatched app link still loads the catalog; after the agent used a Figma tool the next turn loads only Figma; after a restart a chat whose history named Google Drive loads only Drive. | [`a connector the chat used stays loaded, alone, and a chat that named one keeps it after a restart`](../../../packages/agent-app/tests/connector-packs-1323.test.ts) |
| [MUS-SPEC-14-1323C](14-agents-skills-plugins-and-automations.md#mus-spec-14-1323c) | find_connectors lists GitHub by name, id and one-line description, filtered by the query; load_connector loads it; Muster starts one next turn itself, with only GitHub and sub-agents on. | [`the agent finds and loads a connector through the lookup, and its next turn starts with only that connector’s tools`](../../../packages/agent-app/tests/connector-packs-1323.test.ts) |
| [MUS-SPEC-14-1323D](14-agents-skills-plugins-and-automations.md#mus-spec-14-1323d) | An unknown name and an empty catalog are refused; a second load says it is already loaded; a load is reported once; history counts a named, a loaded and a used connector and nothing from prose or replies; the lookup never blocks the Messages lane and neither other lane gets its server or note. | [`the lookup refuses an unknown connector and says when one is already loaded; history counts names, uses and loads; other lanes never get it`](../../../packages/agent-app/tests/connector-packs-1323.test.ts) |
| [MUS-SPEC-14-772B](14-agents-skills-plugins-and-automations.md#mus-spec-14-772b) | The person's own skills and plugins stay linked; another app's docx skill and documents/pdf plugins are left out; Muster's four skills are installed; the person's home is untouched. | [`Muster's home links the person's own skills and plugins but not another app's office ones, and installs Muster's`](../../../packages/agent-app/tests/office-skills-772.test.ts) |
| [MUS-SPEC-14-772C](14-agents-skills-plugins-and-automations.md#mus-spec-14-772c) | Only agent chats get muster_office and a note naming Muster's four skill files; the Messages route drops both and router chats keep their route. | [`agent chats get the muster_office server and a note naming Muster's skills; router chats are not forced off their route`](../../../packages/agent-app/tests/office-skills-772.test.ts) |
| [MUS-SPEC-14-772D](14-agents-skills-plugins-and-automations.md#mus-spec-14-772d) | With office_setup's command, ES module imports and require() of the office libraries work from any folder; a project's own copy still wins. | [`the office libraries resolve from an agent script's own working folder, by import and by require`](../../../packages/agent-app/tests/office-skills-772.test.ts) |
| [MUS-SPEC-14-776A](14-agents-skills-plugins-and-automations.md#mus-spec-14-776a) | Every plugin Muster ships lists Muster's version next to installed ones | [`with another app's plugin cache and Muster's built-ins, every plugin lists Muster's version next to the installed one`](../../../packages/agent-app/tests/plugin-choice-776.test.ts) |
| [MUS-SPEC-14-776B](14-agents-skills-plugins-and-automations.md#mus-spec-14-776b) | Choosing a version links only that one into the chat's home | [`choosing the installed version links only that one into the chat's home, and choosing Muster's links only Muster's`](../../../packages/agent-app/tests/plugin-choice-776.test.ts) |
| [MUS-SPEC-14-776C](14-agents-skills-plugins-and-automations.md#mus-spec-14-776c) | Removing the installed app falls back to Muster's version | [`when the chosen installed app is removed the next turn falls back to Muster's version and says so once`](../../../packages/agent-app/tests/plugin-choice-776.test.ts) |
| [MUS-SPEC-14-776D](14-agents-skills-plugins-and-automations.md#mus-spec-14-776d) | Old whole-folder links get the defaults; the person's own skills are never removed | [`old whole-folder links get the defaults and a person's own unrelated skill is never removed`](../../../packages/agent-app/tests/plugin-choice-776.test.ts) |
| [MUS-SPEC-14-776E](14-agents-skills-plugins-and-automations.md#mus-spec-14-776e) | Computer use follows the choice too | [`choosing installed or off for computer use leaves Muster's computer-use server out of the turn`](../../../packages/agent-app/tests/plugin-choice-776.test.ts) |
| [MUS-SPEC-14-776F](14-agents-skills-plugins-and-automations.md#mus-spec-14-776f) | Each plugin row in Skills & plugins has a version picker | [`#776 each plugin row picks Muster's version, an installed one or off`](../../../packages/agent-app/tests/plugin-choice-776-components.tsx) |
| [MUS-SPEC-14-845A](14-agents-skills-plugins-and-automations.md#mus-spec-14-845a) | Nothing runs before the set time; one run at 3:00 PM New York (19:00 UTC); days later still one run, kept and marked done with no next run, its chat linked; renaming it does not run it again. | [`a once automation runs at its local date and time, then shows as done with its run linked`](../../../packages/agent-app/tests/automations-once-845.test.ts) |
| [MUS-SPEC-14-845B](14-agents-skills-plugins-and-automations.md#mus-spec-14-845b) | Create and move-to-past are refused with a message to choose a future time; impossible or malformed dates are refused; the preview shows no run and says the time has passed. | [`a once time that has already passed is refused at save, and the preview says so`](../../../packages/agent-app/tests/automations-once-845.test.ts) |
| [MUS-SPEC-14-845C](14-agents-skills-plugins-and-automations.md#mus-spec-14-845c) | After a restart past the time, catch-up on runs once with trigger catch-up and a "Ran late. It was due …" reason; catch-up off records one missed entry and sends nothing; both read done. | [`closed at the set time: it runs once at the next start and says it ran late, or records one missed entry when catch-up is off`](../../../packages/agent-app/tests/automations-once-845.test.ts) |
| [MUS-SPEC-14-845D](14-agents-skills-plugins-and-automations.md#mus-spec-14-845d) | Editing the target from chat A to chat B keeps the set time; at that time the run goes to chat B only and chat A gets nothing. | [`a scheduled once automation moved to another chat before its time runs in the new chat only, at the same time`](../../../packages/agent-app/tests/automations-once-845.test.ts) |
| [MUS-SPEC-14-845E](14-agents-skills-plugins-and-automations.md#mus-spec-14-845e) | Kolkata, New York summer and winter, a DST-skipped 02:30 (runs 03:30) and a repeated 01:30 (runs the first) all resolve; nothing after the time; summaries name the zone; malformed and impossible dates are refused. | [`once times are wall-clock times in their zone, DST included, and malformed ones are refused`](../../../packages/agent-app/tests/automations-once-845.test.ts) |
| [MUS-SPEC-14-987D](14-agents-skills-plugins-and-automations.md#mus-spec-14-987d) | Approvals stay bound to the reviewed version. | [`editing an automation retires the previous approval without running the replacement`](../../../packages/agent-app/tests/automations-once-845.test.ts) |
| [MUS-SPEC-14-987A](14-agents-skills-plugins-and-automations.md#mus-spec-14-987a) | The original approval survives restart without claiming completion and one acceptance dispatches once. | [`a once run stays awaiting approval across restart and dispatches once after the decision`](../../../packages/agent-app/tests/automations-once-845.test.ts) |
| [MUS-SPEC-14-987B](14-agents-skills-plugins-and-automations.md#mus-spec-14-987b) | Pending work stays visible beyond eight skips and a queued automatic run requires its own approval. | [`queued automatic occurrences wait for separate approvals even beyond eight later skips`](../../../packages/agent-app/tests/automations-once-845.test.ts) |
| [MUS-SPEC-14-987C](14-agents-skills-plugins-and-automations.md#mus-spec-14-987c) | The automation list reads Waiting for approval before opening the history. | [`an approval is visible before opening the automation history`](../../../packages/agent-app/tests/automations-once-845-dom.tsx) |
| [MUS-SPEC-14-845F](14-agents-skills-plugins-and-automations.md#mus-spec-14-845f) | Repeat lists "Once at a date and time"; picking it shows a date and time control (9:00 tomorrow) and the time zone; the preview says "Runs at"; a refused past time shows in the editor; the save sends the once schedule; a run once automation reads Done with its chat linked. | [`#845 the editor schedules a once run with a date and time in a named zone, and a run once automation reads Done with its chat linked`](../../../packages/agent-app/tests/automations-once-845-dom.tsx) |
| [MUS-SPEC-14-44A](14-agents-skills-plugins-and-automations.md#mus-spec-14-44a) | The tool answers with the child's status ("finished" on Beta One) and its final reply; the child chat is on beta/beta-1, titled as asked, in the parent's folder with Workspace access, and got the prompt; it reads "Started by Planner"; the parent shows "Started Summarise README on Beta One" then "Summarise README finished"; the parent has no extra turn. | [`delegate_task with wait starts a child chat on another provider in the parent's folder and returns its final reply`](../../../packages/agent-app/tests/delegation-44.test.ts) |
| [MUS-SPEC-14-44B](14-agents-skills-plugins-and-automations.md#mus-spec-14-44b) | With the parent idle, the first child's finish starts one parent turn whose prompt says a delegated chat finished, with its reply and id; with the parent busy, the second report waits in the parent's queue and starts one turn after the parent's turn; each result wakes the parent once; both "finished" rows show. | [`an idle parent wakes with the child's result when an async child finishes; a busy parent gets it after its turn`](../../../packages/agent-app/tests/delegation-44.test.ts) |
| [MUS-SPEC-14-44C](14-agents-skills-plugins-and-automations.md#mus-spec-14-44c) | On a working child message_task answers "Steered Tests" and the provider got exactly that text as a steer; on the finished child it answers "Sent to Tests" and the child runs a second turn with the text; read_task with last 2 returns both replies in order. | [`message_task steers a working child, and gives an idle child a new turn`](../../../packages/agent-app/tests/delegation-44.test.ts) |
| [MUS-SPEC-14-44D](14-agents-skills-plugins-and-automations.md#mus-spec-14-44d) | interrupt_task answers "Stopped 2 chats (Refactor and the chats it started)"; the provider was told to stop the child and the grandchild; both read interrupted; the parent gets no new turn; the parent shows "Refactor was stopped"; list_tasks lists both as stopped, the grandchild indented. | [`interrupt_task stops a child and the chat it started, and a stop does not wake the parent`](../../../packages/agent-app/tests/delegation-44.test.ts) |
| [MUS-SPEC-14-44E](14-agents-skills-plugins-and-automations.md#mus-spec-14-44e) | While the child works read_task says running with no reply; after it finished, read_task returns finished, "Seeded SEEDS.md." and "Changed files: SEEDS.md"; the report queued while the parent worked is withdrawn, so the parent has one turn and an empty queue. | [`read_task returns status, the final reply and changed files, and reading a result first withdraws its queued report`](../../../packages/agent-app/tests/delegation-44.test.ts) |
| [MUS-SPEC-14-44F](14-agents-skills-plugins-and-automations.md#mus-spec-14-44f) | A read-only chat's turn carries no muster_delegation server or token and a call without its token gets 403; a Full access parent's child is Full access; a chain stops at 3 deep with "at most 3 chats deep"; every child in the chain has Workspace like its root; the fifth concurrent child is queued ("at most 4 at once", so it waits), has its chat and no turn, and finishes once a slot frees; an unknown model, an unknown provider and a folder outside the chat's are refused with what is set up; refused calls create no chat. | [`children get the parent's access and never more; read-only chats get no tools; depth and unconfigured models are refused, and a fifth working child waits in the queue`](../../../packages/agent-app/tests/delegation-44.test.ts) |
| [MUS-SPEC-14-44H](14-agents-skills-plugins-and-automations.md#mus-spec-14-44h) | A sibling chat's read_task, message_task, wait_task and interrupt_task on the child are refused with "is not a chat you started"; the child cannot interrupt its parent; nothing was steered or stopped; the sibling lists no tasks; the root may read its grandchild. | [`only a parent or its ancestors may control a child; a sibling or the child itself is refused`](../../../packages/agent-app/tests/delegation-44.test.ts) |
| [MUS-SPEC-14-44I](14-agents-skills-plugins-and-automations.md#mus-spec-14-44i) | After a restart delegation.children still returns the child; the parent's list_tasks shows it finished and read_task returns "42 files."; another chat is still refused; the child still reads "Started by Lead". | [`links survive a restart: the parent still lists, reads and controls its child, and others still cannot`](../../../packages/agent-app/tests/delegation-44.test.ts) |
| [MUS-SPEC-14-44J](14-agents-skills-plugins-and-automations.md#mus-spec-14-44j) | delegation.children lists both working children with title, status, model and depth; delegation.stopChildren answers {stopped: 2}; both read interrupted. | [`stopping a parent's children stops every working chat below it`](../../../packages/agent-app/tests/delegation-44.test.ts) |
| [MUS-SPEC-14-44K](14-agents-skills-plugins-and-automations.md#mus-spec-14-44k) | The parent's transcript shows "Started Audit API on Beta One", "Started Audit UI on Beta One" and "Audit UI finished", each opening its chat; the child shows "Started by Lead", opening the parent; the sub-agents pane lists both chats as Working and Done with a count of 2 and opens them; the parent's approval copy reads "From Audit API, a chat this one started" and Approve answers the copy. | [`#44 started chats show as compact linked rows in both transcripts, in the sub-agents pane and on the parent's approval copy`](../../../packages/agent-app/tests/delegation-44-dom.tsx) |
| [MUS-SPEC-14-44L](14-agents-skills-plugins-and-automations.md#mus-spec-14-44l) | Stop on Lead (Audit API still working) opens the app's dialog naming "Audit API" with Cancel, Stop this chat only and Stop all; Stop all stops Lead then its children; Stop this chat only stops Lead; Cancel and Esc stop nothing; window.confirm is never used. | [`#44 Stop on a chat with working children offers Stop all, Stop this chat only and Cancel; Cancel and Esc stop nothing`](../../../packages/agent-app/tests/delegation-44-dom.tsx) |
| [MUS-SPEC-14-44M](14-agents-skills-plugins-and-automations.md#mus-spec-14-44m) | The report's row is a delegation-row notice "Audit UI finished · The UI is clean. · Open" whose Open opens the child; no user bubble starts with "Muster: a chat you delegated"; the user's own message stays a bubble. | [`#44 a wake-up report shows as a compact notice row with the child's first line and Open, never as a user bubble`](../../../packages/agent-app/tests/delegation-44-dom.tsx) |
| [MUS-SPEC-14-44N](14-agents-skills-plugins-and-automations.md#mus-spec-14-44n) | The provider still gets the report as the wake turn's message; the transcript row carries kind delegation-report with the child id, title, state finished and the first line of the reply; the user's own message is not marked. | [`the wake-up report is marked as a delegation report in the parent's transcript, not as the user's message`](../../../packages/agent-app/tests/delegation-44.test.ts) |
| [MUS-SPEC-14-44O](14-agents-skills-plugins-and-automations.md#mus-spec-14-44o) | The delegation tool server alone does not keep a Full access router chat on the Codex client; the Messages route drops it; a Workspace chat stays on Codex. | [`the delegation tool server does not keep a Full access router chat off its Claude route; that route drops it`](../../../packages/agent-app/tests/delegation-44.test.ts) |
| [MUS-SPEC-14-1266A](14-agents-skills-plugins-and-automations.md#mus-spec-14-1266a) | A delegate_task retried with the same client_request_id, and a repeat of the same request in the same turn, name the same `dlg-` child (the id derived from parent and request); the retry says it was not started again; 2 children, not 4; each child got its task once; two "Started" rows. | [`#1266 a retried delegate_task returns the same child: its id comes from the request, and the child gets its task once`](../../../packages/agent-app/tests/delegation-1266.test.ts) |
| [MUS-SPEC-14-1266B](14-agents-skills-plugins-and-automations.md#mus-spec-14-1266b) | With a crash after the child chat was created and before its task was sent, the tool answers "could not send it the task" and the child has no turn; after a restart the sweep sends the task once, the parent is woken once with the report, a retry with the same client_request_id returns the same child without a new turn, and "Started by" shows once. | [`#1266 a restart between creating a child and sending its task: the startup sweep sends it once, the parent is woken once, and a retry reuses the child`](../../../packages/agent-app/tests/delegation-1266.test.ts) |
| [MUS-SPEC-14-1266C](14-agents-skills-plugins-and-automations.md#mus-spec-14-1266c) | With a crash after two children settled and before any report was sent, the parent has no new turn; after a restart it gets exactly one turn reading "2 chats you delegated finished" with both replies; each "finished" row shows once; the wake is marked delivered. | [`#1266 a restart after children settled but before their reports were sent resumes the parent once with both reports`](../../../packages/agent-app/tests/delegation-1266.test.ts) |
| [MUS-SPEC-14-1266D](14-agents-skills-plugins-and-automations.md#mus-spec-14-1266d) | After a report was counted but not sent and three restarts that each crashed while resuming the parent, a fourth restart does not resume it; read_task still returns the child's reply. | [`#1266 resuming a parent after restarts is capped: after three resumes that crashed, the next start does not resume it`](../../../packages/agent-app/tests/delegation-1266.test.ts) |
| [MUS-SPEC-14-1266E](14-agents-skills-plugins-and-automations.md#mus-spec-14-1266e) | With a limit of 2 and an upper bound of 5, six requests give 2 Started, 3 Queued ("at most 2 at once, so it waits") and 1 refused ("at most 5"); queued children have no turn; a freed slot starts the first in line; under memory pressure a freed slot stays empty while a child works and fills when it clears; interrupt_task on a queued child stops it and it never starts ("stopped before it started"). | [`#1266 children past the working limit wait in a queue gated on machine load, start in order, and only past the upper bound is one refused`](../../../packages/agent-app/tests/delegation-1266.test.ts) |
| [MUS-SPEC-14-1266F](14-agents-skills-plugins-and-automations.md#mus-spec-14-1266f) | With a parent whose provider cannot steer, three children that finish while it works leave one queued wake; after its turn the parent gets one more turn reading "3 chats you delegated finished" with all three replies; one report row lists the three children and "also Types finished, Unit finished"; the wake is delivered and names the three ids. | [`#1266 reports that arrive while the parent works are one queued wake when the provider cannot steer, delivered once`](../../../packages/agent-app/tests/delegation-1266.test.ts) |
| [MUS-SPEC-14-1266G](14-agents-skills-plugins-and-automations.md#mus-spec-14-1266g) | A child that finishes while its parent works is steered into the parent's running turn with its report; nothing is queued; the parent has no extra turn; the steered row is a delegation report with the child id and first line; the wake is delivered. | [`#1266 a report that arrives while the parent works is steered into its running turn when the provider allows it`](../../../packages/agent-app/tests/delegation-1266.test.ts) |
| [MUS-SPEC-14-1266H](14-agents-skills-plugins-and-automations.md#mus-spec-14-1266h) | With machine pressure high throughout, a parent waits on a child that waits on its own child; the grandchild starts and the chain returns "Plan ready (7 tables.)." without error. | [`#1266 under machine pressure a child that waits on its own child is not deadlocked: the grandchild still starts`](../../../packages/agent-app/tests/delegation-1266.test.ts) |
| [MUS-SPEC-14-1280A](14-agents-skills-plugins-and-automations.md#mus-spec-14-1280a) | While the parent's turn runs its provider's own sub-agent "Scout" is listed with its task; after the turn the list reads Audit API and Audit UI (sub-agents, one working and one queued), "#7 Add search" (pr-watch with +120 −8 and pending checks), build (command) and health watch (monitor), each waiting with a start time, and a waitsChanged event carries it; after a restart the queued child and the watch are listed, the command and monitor are not, the watch ends when its checks pass, and the list empties when the child finishes. | [`#1280 a chat's wait list holds its sub-agents, commands, monitors and pull request watches, and survives a restart`](../../../packages/agent-app/tests/waits-1280.test.ts) |
| [MUS-SPEC-14-1280B](14-agents-skills-plugins-and-automations.md#mus-spec-14-1280b) | Two commands that end 40 ms apart give the idle parent one turn reading "2 things you were waiting on ended or need an answer" with both exits and "Still waiting on: #7 Add search (pr-watch)."; no second turn; the watch's failed checks are steered into the running turn ("+120 −8): its checks failed.") with no extra turn; a report counted but not sent before a restart reaches the parent in exactly one turn afterwards. | [`#1280 entries that end close together wake the chat once with their results, a result steers into a running turn, and a report a restart cut off is delivered once`](../../../packages/agent-app/tests/waits-1280.test.ts) |
| [MUS-SPEC-14-1280C](14-agents-skills-plugins-and-automations.md#mus-spec-14-1280c) | The parent's next turn reads "needs an answer" and "Sub-agent "Deploy" (dlg-…) asks: Which region should I deploy to?"; its entry reads question and the child's question is in snapshot.attention; after the answer the approval wakes it with "waits for the user's approval: … terraform apply … Only the user can approve it" and the card stays pending until the user approves; after a failed turn the watch's result waits in the paused queue with no turn until chat.queue.resume, then arrives ("its checks passed."). | [`#1280 a sub-agent's question or approval wakes its parent, only the user may approve, and a wake waits while the queue is paused`](../../../packages/agent-app/tests/waits-1280.test.ts) |
| [MUS-SPEC-14-1280D](14-agents-skills-plugins-and-automations.md#mus-spec-14-1280d) | waits.stop on the build command answers {stopped: 1} and emits waitStop for process:build-1; on the Lint sub-agent it answers {stopped: 1} and the provider was told to stop that child; the list then holds #7 Add search, Docs, Types and health watch; chat.stop on the idle parent stops the other two children and the monitor (waitStop for process:health-1) and empties the list; the parent gets no new turn. | [`#1280 stopping one entry leaves the chat waiting on the rest; Stop on the chat stops every entry and nothing wakes it`](../../../packages/agent-app/tests/waits-1280.test.ts) |
| [MUS-SPEC-14-1280E](14-agents-skills-plugins-and-automations.md#mus-spec-14-1280e) | After its turn completes while a build command is registered, the parent's snapshot carries waits {count: 1, kinds: {command: 1}} and the settle tracker gives no "Finished" notice; when the build fails the parent wakes, its snapshot has no waits, and snapshot.attention lists one "Background work failed" request for it (questionCount 1) until the chat is selected. | [`#1280 a chat with a non-empty wait list is working, not done, and a failed entry reaches the Inbox until the chat is opened`](../../../packages/agent-app/tests/waits-1280.test.ts) |
| [MUS-SPEC-14-1280F](14-agents-skills-plugins-and-automations.md#mus-spec-14-1280f) | NO_PROMISE_RULE says to register what a turn waits on so Muster wakes it, names delegate_task, run_background (monitor: true) and watch_pull_request, says the next turn starts with the result, and keeps waiting inside the turn with a tool call for what cannot be registered; it no longer forbids ending a turn while waiting; it is in agent mode only; a turn that ends "I'll report back when it finishes" still classifies as advanced, not completed. | [`#1280 agent mode tells the agent to register what it waits on, or wait in the turn when it cannot; a promise nothing keeps is still not a finished run`](../../../packages/agent-app/tests/waits-1280.test.ts) |
| [MUS-SPEC-14-1372A](14-agents-skills-plugins-and-automations.md#mus-spec-14-1372a) | For a folder with code-reviewer.md (front matter name and description), planner.md (no front matter), a .txt file, a hidden .md and a link to a file outside, the list is exactly code-reviewer with its description and planner; a folder without .claude/agents lists none. | [`#1372 claudeAgents.list reads the folder's .claude/agents: front matter names and descriptions, file names otherwise, nothing outside it`](../../../packages/agent-app/tests/claude-agents-1372.test.ts) |
| [MUS-SPEC-14-1371A](14-agents-skills-plugins-and-automations.md#mus-spec-14-1371a) | A chat still named "New chat" is woken by a finished command: its transcript row carries origin muster-report and starts "Muster: background work you were waiting on ended."; the title stays "New chat" during and after the wake turn and titleSource stays default; the user's next message names the chat; a failed command steered into that running turn is also a muster-report row (origins read muster-report, user, muster-report) and the name is unchanged. | [`#1371 a wake is sent as Muster's report, queued or steered, and never names the chat`](../../../packages/agent-app/tests/waits-1371.test.ts) |
| [MUS-SPEC-14-1371B](14-agents-skills-plugins-and-automations.md#mus-spec-14-1371b) | With waits {count: 1} and waits.list giving "sleep 45" started 23 s ago, the chat's one working row reads "Waiting on sleep 45" and "· 0:23" (to 0:25), and the timer moves a second later; the chat's sidebar row has the running status dot labelled Working and data-running, a finished chat keeps completed and no data-running, and the chat header says Working. | [`#1371 after its turn, a chat waiting on a background command shows "Waiting on sleep 45" with a timer, the working spinner, and counts as working`](../../../packages/agent-app/tests/waits-1371-dom.tsx) |
| [MUS-SPEC-14-1371C](14-agents-skills-plugins-and-automations.md#mus-spec-14-1371c) | A user row with origin muster-report renders as a role=note row headed "Background work ended" (with no "Muster" prefix), outside any user row; its fenced output is a code block reading "done" with no literal fences; the "not a message from the user" line and the instructions for the agent ("Continue the task from here…", "Nothing else is running for you.") are not shown; only the exit line and the output label remain as text; the stored row and the agent's text keep every line; the only user bubble is the user's own message. | [`#1371 the wake report reads as Muster's event row on the left with its markdown, never as the user's bubble`](../../../packages/agent-app/tests/waits-1371-dom.tsx) |
| [MUS-SPEC-14-1371D](14-agents-skills-plugins-and-automations.md#mus-spec-14-1371d) | Every instruction for the agent is dropped by its exact wording, and what ended, its exit code and its output stay. The output block is shown as printed. The text sent to the agent still tells it to continue. | [`#1371 the rendered note drops every line meant for the agent, and keeps what ended, its exit code and its output`](../../../packages/agent-app/tests/waits-1371.test.ts) |
| [MUS-SPEC-14-147A](14-agents-skills-plugins-and-automations.md#mus-spec-14-147a) | Every server in the CLI’s config is the relay script in `~/.muster-remote` on the host with the forwarded port. | [`Muster’s tools reach the CLI on the host through the reverse-forwarded relay`](../../../packages/agent-app/tests/ssh-agents-147.test.ts) |
| [MUS-SPEC-14-117A](14-agents-skills-plugins-and-automations.md#mus-spec-14-117a) | The provider receives the current bearer only in secret overrides. The grant stays out of settings and is removed on revoke. | [`HTTP MCP signs in with PKCE, renews while idle and revokes`](../../../packages/agent-app/tests/mcp-client.test.ts) |
| [MUS-SPEC-14-117B](14-agents-skills-plugins-and-automations.md#mus-spec-14-117b) | Neither case opens the browser or accepts a grant. | [`MCP OAuth rejects mismatched metadata and insecure destinations before sign-in`](../../../packages/agent-app/tests/mcp-client.test.ts) |
| [MUS-SPEC-14-117C](14-agents-skills-plugins-and-automations.md#mus-spec-14-117c) | One refresh is in flight. Transient errors keep valid access; invalid grants require sign-in without surfacing response bodies. | [`MCP renewal keeps a grant during outages but clears a rejected refresh`](../../../packages/agent-app/tests/mcp-client.test.ts) |
| [MUS-SPEC-14-117D](14-agents-skills-plugins-and-automations.md#mus-spec-14-117d) | Desktop HTTP settings preserve OAuth inputs, wait for browser sign-in before testing, support cancellation and revoke access. | [`HTTP MCP settings open sign-in and let the user cancel, retry and revoke`](../../../packages/agent-app/tests/mcp-oauth-settings-dom.tsx) |
| [MUS-SPEC-14-1228A](14-agents-skills-plugins-and-automations.md#mus-spec-14-1228a) | Only the first agent's own inbox routine gets runs; the other agent and the routine get none; a wrong secret is refused; a body cannot choose its destination; the ordinary routine refuses inbox events; no turn starts before approval. | [`an event for one agent never starts or queues work for another agent, a project chat or an ordinary routine`](../../../packages/agent-app/tests/assistant-wake-scope-1228.test.ts) |
| [MUS-SPEC-14-1228B](14-agents-skills-plugins-and-automations.md#mus-spec-14-1228b) | An event waits (is kept, not dropped and not woken) until that agent's watcher reports that exact account connected; a revoked event is dropped; restoring needs a fresh heartbeat; a held event never blocks a later event for a connected account. | [`an agent only wakes for accounts it was given: nothing connected, disconnected or revoked-and-restored is woken until its watcher reports in`](../../../packages/agent-app/tests/assistant-wake-scope-1228.test.ts) |
| [MUS-SPEC-14-1228C](14-agents-skills-plugins-and-automations.md#mus-spec-14-1228c) | Paused delivers nothing and shows it cannot receive; resume accepts one approval and one queued run and keeps the other 58 in the watcher; declining one promotes the queued run and makes room for exactly one more; pausing again closes everything waiting; no turn starts without approval. | [`pause really stops wakes and resume gives a bounded catch-up: one approval waiting, one queued, the rest kept, never a flood`](../../../packages/agent-app/tests/assistant-wake-scope-1228.test.ts) |
| [MUS-SPEC-14-1228D](14-agents-skills-plugins-and-automations.md#mus-spec-14-1228d) | An ordinary chat removes no profile; deleting an agent removes its inbox routine, secret, connection records and private browser profile; the other agent keeps its routine; the old hook wakes nothing. | [`deleting an agent removes its inbox routine, secret, connection records and browser profile, and its old hook wakes nothing`](../../../packages/agent-app/tests/assistant-wake-scope-1228.test.ts) |
| [MUS-SPEC-14-1228E](14-agents-skills-plugins-and-automations.md#mus-spec-14-1228e) | Each agent has its own profile and session (never the shared project or personal one); a tab cannot be repointed at another profile; an unsafe id is refused rather than merged. | [`two agents get different profiles and sessions, never the shared project or personal one`](../../../packages/agent-app/tests/agent-browser-profile-1228.test.ts) |
| [MUS-SPEC-14-1228F](14-agents-skills-plugins-and-automations.md#mus-spec-14-1228f) | Its tabs close and its storage, cache, auth cache and saved sessions are cleared; the other agent's tab and cookies are untouched; an invalid profile id is refused. | [`removing an agent erases only its own profile: its tabs close, its storage, cache and saved sessions go, the other agent keeps everything`](../../../packages/agent-app/tests/agent-browser-profile-1228.test.ts) |
| [MUS-SPEC-14-1228G](14-agents-skills-plugins-and-automations.md#mus-spec-14-1228g) | Only the project the member can write to can be routed; viewer and no-grant projects, org scope and another person's connector are all refused. | [`nobody can register a wake route into a project they cannot write to, or manage another person’s connector`](../../../packages/server/tests/connector-wake-scope-1228.test.ts) |
| [MUS-SPEC-14-1228H](14-agents-skills-plugins-and-automations.md#mus-spec-14-1228h) | A wake lands only in the routed project and agent for the linked writer; a linked member without write access, and a stranger, start nothing; disabling stops wakes at once and re-enabling replays nothing; losing the grant or removing the connector stops the next message. | [`a wake lands only in the routed project and agent for the linked owner; pause, removal and lost access stop delivery at once, with no catch-up flood`](../../../packages/server/tests/connector-wake-scope-1228.test.ts) |
| [MUS-SPEC-14-1233A](14-agents-skills-plugins-and-automations.md#mus-spec-14-1233a) | The duplicate starts no second turn and is noted as duplicate-ignored (also after the restart); a new id runs; old records are pruned after the retention window and the table stays bounded. | [`a redelivered chat message never runs a second turn, and the record survives a restart`](../../../packages/server/tests/connector-hardening-1233.test.ts) |
| [MUS-SPEC-14-1233B](14-agents-skills-plugins-and-automations.md#mus-spec-14-1233b) | A bot message is held with a visible bot-held reason (and the command that allows it) unless the route allows bots; the loop stops at the hop cap of 4 with a bot-blocked reason, a human message resets it, a fast pair cools down for five minutes, and a refusal is never sent to a bot. | [`a bot message wakes an agent only through a route that allows bots, and says why when it does not`](../../../packages/server/tests/connector-hardening-1233.test.ts) |
| [MUS-SPEC-14-1233C](14-agents-skills-plugins-and-automations.md#mus-spec-14-1233c) | The burst beyond the bucket is shed with a rate-limited event and one notice reply, the sender may send again after the refill, and the other sender is unaffected. | [`one sender cannot flood a connector: a token bucket sheds the burst, one notice is sent, and others are unaffected`](../../../packages/server/tests/connector-hardening-1233.test.ts) |
| [MUS-SPEC-14-1233D](14-agents-skills-plugins-and-automations.md#mus-spec-14-1233d) | The messages run as one turn after the quiet gap; the maximum wait and the cap release a batch; zero turns collecting off; a shutdown never leaves a waiter hanging. | [`rapid messages from one sender in one thread become one turn after a quiet gap, with a max wait and a cap`](../../../packages/server/tests/connector-hardening-1233.test.ts) |
| [MUS-SPEC-14-1233E](14-agents-skills-plugins-and-automations.md#mus-spec-14-1233e) | The text sits between fixed untrusted-message markers after a fixed instruction line; template tokens, control, zero-width and bidirectional characters are removed; the text cannot close its own block; ordinary text is unchanged. This is defence in depth, not a guarantee. | [`chat text reaches the agent as a labelled untrusted block with template tokens and control characters removed`](../../../packages/server/tests/connector-hardening-1233.test.ts) |
| [MUS-SPEC-14-1233F](14-agents-skills-plugins-and-automations.md#mus-spec-14-1233f) | The stored sender and excerpt have the structure removed and keep their words; ordinary text is stored unchanged. | [`inbox text loses template tokens, control and hidden characters before it is stored; ordinary text is unchanged`](../../../packages/agent-app/tests/assistant-inbox-untrusted-1233.test.ts) |
| [MUS-SPEC-14-1236A](14-agents-skills-plugins-and-automations.md#mus-spec-14-1236a) | The first two wakes run; the next is held with a reason naming the cap, the reset time and the fix; no model call is made; the owner gets one notice however many wakes are dropped; the hold is visible on the automation; the window resets after an hour. | [`an agent over its hourly turn cap is held: no model call, a visible reason with the fix, one notice, and the window resets`](../../../packages/agent-app/tests/unattended-safety-1236.test.ts) |
| [MUS-SPEC-14-1236B](14-agents-skills-plugins-and-automations.md#mus-spec-14-1236b) | The fourth wake and its retries are held with the daily reason; only the owner raising the cap lets the next wake run before the window rolls over. | [`the daily turn cap holds across hours, and only the owner raising the cap continues early`](../../../packages/agent-app/tests/unattended-safety-1236.test.ts) |
| [MUS-SPEC-14-1236C](14-agents-skills-plugins-and-automations.md#mus-spec-14-1236c) | Cost is read from the existing turn ledger by run id; the third wake is held with a reason naming the cap; the owner is told once; the window resets after a day. | [`the daily dollar cap counts real ledger cost, and a held agent asks its owner instead of silently dropping work`](../../../packages/agent-app/tests/unattended-safety-1236.test.ts) |
| [MUS-SPEC-14-1236D](14-agents-skills-plugins-and-automations.md#mus-spec-14-1236d) | The defaults are 6 turns an hour, 40 a day, $5 a day, a 30 minute approval expiry and a breaker of 3 failures in 60 minutes; bad values fall back to the defaults; a value equal to the default is not stored, except a turn cap the owner set, whose default follows the schedule (#1294). | [`defaults are conservative, bad values fall back, and only non-default limits are stored`](../../../packages/agent-app/tests/unattended-safety-1236.test.ts) |
| [MUS-SPEC-14-1236E](14-agents-skills-plugins-and-automations.md#mus-spec-14-1236e) | The card expires, the provider is answered with a decline (never an approval), the run ends as interrupted with an "approval expired" reason naming the minutes, and the late approve is refused with a clear message. An ordinary chat keeps its two hour window. | [`a pending approval from an unattended run expires after the configured minutes, cancels the run as "approval expired" and a late click is refused`](../../../packages/agent-app/tests/unattended-safety-1236.test.ts) |
| [MUS-SPEC-14-1236F](14-agents-skills-plugins-and-automations.md#mus-spec-14-1236f) | The third failure pauses the wake path (no model call, a reason with the fix), the owner is told once, time passing does not lift it, Resume does; failures outside the window and manual runs do not trip it. | [`three failed wake runs in the window pause the wake path and alert the owner once; only an explicit resume continues`](../../../packages/agent-app/tests/unattended-safety-1236.test.ts) |
| [MUS-SPEC-14-1236G](14-agents-skills-plugins-and-automations.md#mus-spec-14-1236g) | Reads and edits inside the folder pass; sends, spends, deletes and credential reads are named; a command that cannot be shown to be read-only is "unverified" and treated as risky (fail closed). | [`the classifier names send, spend, delete and credential calls and lets read-only calls through`](../../../packages/agent-app/tests/unattended-taint-1236.test.ts) |
| [MUS-SPEC-14-1236H](14-agents-skills-plugins-and-automations.md#mus-spec-14-1236h) | The read passes without a card; each risky call shows a card saying it came from outside text and what it would do; approve-for-session is downgraded to this one call; manual runs and ordinary chats are unchanged. | [`a webhook-started run in Full access still needs a person for a send, a delete and a credential read, and reads freely`](../../../packages/agent-app/tests/unattended-taint-1236.test.ts) |
| [MUS-SPEC-14-1237A](14-agents-skills-plugins-and-automations.md#mus-spec-14-1237a) | A sender flooding across many threads gets one rate-limited event and one notice; a second flooding sender gets their own. | [`a flood spread over many threads gets one rate-limit notice for the sender, not one per thread`](../../../packages/server/tests/connector-real-1237.test.ts) |
| [MUS-SPEC-14-1237B](14-agents-skills-plugins-and-automations.md#mus-spec-14-1237b) | After a reconnect the adapter delivers the human posts it missed (since the first connection, last ten minutes at most, not its own, not system posts) exactly once, and nothing on first connect or an empty gap. | [`after a dropped connection the adapter fetches what was posted while it was down, once, newest window only, and not on first connect`](../../../packages/server/tests/connector-real-1237.test.ts) |
| [MUS-SPEC-14-1239A](14-agents-skills-plugins-and-automations.md#mus-spec-14-1239a) | A webhook- or schedule-started run that makes the same call and gets the same error is given one fixed note on the second time and stopped on the third, with a reason naming the call and the error; the run is recorded as failed, never completed. | [`an unattended run that repeats the same failing call is told once, then stopped as stopped:repeat naming the call and its error`](../../../packages/agent-app/tests/unattended-repeat-1239.test.ts) |
| [MUS-SPEC-14-1239B](14-agents-skills-plugins-and-automations.md#mus-spec-14-1239b) | Eight tool steps in a row with an identical result stop the run (a note at five); one different result in between starts the count again. | [`an unattended run whose steps keep returning the same result is stopped for making no progress, and a different result starts the count again`](../../../packages/agent-app/tests/unattended-repeat-1239.test.ts) |
| [MUS-SPEC-14-1239C](14-agents-skills-plugins-and-automations.md#mus-spec-14-1239c) | The same repeated failing call in an ordinary chat or a manual Run now is left alone: no note, no stop. | [`a person typing in a chat, or pressing Run now, is never stopped by the repeat breaker`](../../../packages/agent-app/tests/unattended-repeat-1239.test.ts) |
| [MUS-SPEC-14-1241A](14-agents-skills-plugins-and-automations.md#mus-spec-14-1241a) | After the fifth failure the automation is paused (not deleted) with a hold that names five failures in a row and the last error and says how to resume; the owner gets one notice; the sixth wake makes no model call. The crash-loop rule (3 in an hour) did not fire because the failures were spread out. | [`a routine that fails five times in a row, however far apart, is paused once with the last error, and the next wake makes no model call`](../../../packages/agent-app/tests/automation-fatigue-1241.test.ts) |
| [MUS-SPEC-14-1241B](14-agents-skills-plugins-and-automations.md#mus-spec-14-1241b) | No pause in either case: the success starts the count again, and manual runs are the owner acting and are neither counted as failures nor as successes. | [`failures broken by a success, or caused by Run now, never reach the fatigue count`](../../../packages/agent-app/tests/automation-fatigue-1241.test.ts) |
| [MUS-SPEC-14-1241C](14-agents-skills-plugins-and-automations.md#mus-spec-14-1241c) | The hold lifts, the next wake runs, and only failures after the resume count toward a new pause (two failures do not pause it again). | [`resume lifts the fatigue pause and failures before it no longer count`](../../../packages/agent-app/tests/automation-fatigue-1241.test.ts) |
| [MUS-SPEC-14-1241D](14-agents-skills-plugins-and-automations.md#mus-spec-14-1241d) | The third create and the enabling resume are refused with a message that names the cap and how to fix it; automations already over the cap keep running; pausing one makes room; a cap outside 1 to 50 is rejected; the default is 20. | [`creating or resuming past the enabled cap is refused with a clear message, existing ones are left alone, and the cap is configurable`](../../../packages/agent-app/tests/automation-fatigue-1241.test.ts) |
| [MUS-SPEC-14-1241E](14-agents-skills-plugins-and-automations.md#mus-spec-14-1241e) | Before the end it runs; after it the webhook is skipped with an "ended" reason, Run now is refused, the view says ended and an ended automation does not count toward the cap; the invalid and past values are refused with a clear message; the end time survives an edit and a restart of the service. | [`after its end time an automation never fires, shows as ended, and bad end times are refused`](../../../packages/agent-app/tests/automation-fatigue-1241.test.ts) |
| [MUS-SPEC-14-1294A](14-agents-skills-plugins-and-automations.md#mus-spec-14-1294a) | Unset turn caps leave room for the schedule: 7 an hour for every 10 minutes and the cron, 13 for every 5 minutes, and at least 24 times that a day; rarely firing schedules keep 6. The owner’s 3 and 6 stay 3 and 6. Six scheduled turns of a 10-minute automation in an hour are not held. | [`turn caps the owner never set follow the schedule, and explicit limits are kept exactly as set`](../../../packages/agent-app/tests/automation-limits-approvals-1294.test.ts) |
| [MUS-SPEC-14-1294B](14-agents-skills-plugins-and-automations.md#mus-spec-14-1294b) | One catch-up run covers the missed firing; the hourly usage still reads 4; the next scheduled run goes, nothing is skipped or held, and the catch-up still counts toward the day. | [`a catch-up run after a restart does not use up the hourly window, so the next scheduled run still goes`](../../../packages/agent-app/tests/automation-limits-approvals-1294.test.ts) |
| [MUS-SPEC-14-1294C](14-agents-skills-plugins-and-automations.md#mus-spec-14-1294c) | After the restart the card is pending (not unavailable) and counts as a live request; nothing ran meanwhile. Approving it runs the same event once with its own values; the approved action goes through without a second card. The same answer again is applied once and a different one is refused (MUS-SPEC-14-1316E); a second restart runs nothing more. | [`a pending approval of an unattended run survives a restart, and approving it runs its webhook event once`](../../../packages/agent-app/tests/automation-limits-approvals-1294.test.ts) |
| [MUS-SPEC-14-1294D](14-agents-skills-plugins-and-automations.md#mus-spec-14-1294d) | The restored card expires on its stored deadline, the late approve is refused naming the 10 minutes, and the event never runs again; a card whose deadline passed while closed comes back expired. | [`a restored approval still expires on its stored deadline, resolves to "don't act", and a late yes runs nothing`](../../../packages/agent-app/tests/automation-limits-approvals-1294.test.ts) |
| [MUS-SPEC-14-1294E](14-agents-skills-plugins-and-automations.md#mus-spec-14-1294e) | The expired gate is no longer offered, its run is skipped as "approval expired" naming the minutes with nothing approved or run, a late approve is refused and a late decline is accepted; a new event is not blocked behind it; a gate stored before the restart expires at start; no gated run ever reaches the model. | [`a pre-run approval gate expires on the approval window, also across a restart, and approving it late runs nothing`](../../../packages/agent-app/tests/automation-limits-approvals-1294.test.ts) |
| [MUS-SPEC-14-1316A](14-agents-skills-plugins-and-automations.md#mus-spec-14-1316a) | The same key appended twice keeps the first delivery and is a duplicate while pending and after it ran; it can be claimed once. A key released by a consumer that refused before acting is accepted again. An event a crash left being processed is marked interrupted at the next start, is not pending and stays a duplicate. Rows past the retention window are dropped, the table is capped at its limit (oldest settled rows first) and a pending event is never dropped by the cap. | [`the log appends each idempotency key once, processes it at most once, never re-runs a crashed one, and stays bounded`](../../../packages/agent-app/tests/inbound-events-1316.test.ts) |
| [MUS-SPEC-14-1316B](14-agents-skills-plugins-and-automations.md#mus-spec-14-1316b) | The first delivery starts a run. A retry carrying the same `idempotency-key` header (new timestamp and signature) answers duplicate, also after a restart, and no second run or model turn happens. A delivery with a new key runs. | [`a webhook event delivered twice with the same idempotency key runs once, also across a restart`](../../../packages/agent-app/tests/inbound-events-1316.test.ts) |
| [MUS-SPEC-14-1316C](14-agents-skills-plugins-and-automations.md#mus-spec-14-1316c) | While asleep, a delivery is answered queued and nothing runs. After a quit and a start it runs once, with its own values. An event a crash left being processed does not run. A further restart runs nothing more. | [`an event accepted while its consumer was asleep is replayed after the next start, once, and a crashed one is not re-run`](../../../packages/agent-app/tests/inbound-events-1316.test.ts) |
| [MUS-SPEC-14-1316D](14-agents-skills-plugins-and-automations.md#mus-spec-14-1316d) | The first poll starts nothing. A pull request that opened while Muster was closed starts one repository run after the start, whose reason names it. Another restart finds it in the kept read and in the log and starts nothing. | [`a pull request opened while Muster was closed starts one run after the start, and a second start does not repeat it`](../../../packages/agent-app/tests/inbound-events-1316.test.ts) |
| [MUS-SPEC-14-1316E](14-agents-skills-plugins-and-automations.md#mus-spec-14-1316e) | The first approve answers the provider. The same approve sent again (a surface retrying) succeeds without answering again, and a deny after it is refused as already answered; the provider got exactly one accept. | [`an approval answer delivered twice from another surface is applied once; a conflicting second answer is refused`](../../../packages/agent-app/tests/inbound-events-1316.test.ts) |
| [MUS-SPEC-14-1290A](14-agents-skills-plugins-and-automations.md#mus-spec-14-1290a) | A correctly signed, fresh Slack event wakes the routed agent once, and an unsigned, stale or wrongly signed one wakes nothing (simulated Slack). | [`SIMULATED Slack Events API: only a correctly signed, fresh request wakes the routed agent; the reply goes back to the thread with the bot token`](../../../packages/server/tests/connector-slack-sim-1290.test.ts) |
| [MUS-SPEC-14-1290B](14-agents-skills-plugins-and-automations.md#mus-spec-14-1290b) | A redelivered Slack event, a message-plus-mention pair and a re-sent signed body each run one turn, and the dedupe survives a restart (simulated Slack). | [`SIMULATED Slack: a redelivered event, the message-plus-mention pair and a re-sent signed body each run one turn, and the dedupe holds across a stop and start`](../../../packages/server/tests/connector-slack-sim-1290.test.ts) |
| [MUS-SPEC-14-1290C](14-agents-skills-plugins-and-automations.md#mus-spec-14-1290c) | A Slack event from a channel outside the route, a guest, an unlinked person, a person without write access, or the bot itself wakes nothing (simulated Slack). | [`SIMULATED Slack scope: a channel outside the route, a guest, an unlinked person, a person without write access and the bot itself wake nothing`](../../../packages/server/tests/connector-slack-sim-1290.test.ts) |
| [MUS-SPEC-14-1290D](14-agents-skills-plugins-and-automations.md#mus-spec-14-1290d) | Slack Socket Mode events are acknowledged and run once, a disconnect envelope reconnects, and a bad app token ends in "unauth" instead of a loop (simulated Slack). | [`SIMULATED Slack Socket Mode: events are acknowledged and run once, a disconnect envelope reconnects, and a bad app token ends in "unauth", not a loop`](../../../packages/server/tests/connector-slack-sim-1290.test.ts) |
| [MUS-SPEC-14-1290E](14-agents-skills-plugins-and-automations.md#mus-spec-14-1290e) | No Slack token or signing secret appears in any log, event, audit row, health record or posted message, and removing the connector stops delivery (simulated Slack). | [`SIMULATED Slack: no bot token, app token or signing secret appears in any log, connector event, audit row, health record or posted message, and removing the connector stops delivery`](../../../packages/server/tests/connector-slack-sim-1290.test.ts) |
| [MUS-SPEC-14-1255A](14-agents-skills-plugins-and-automations.md#mus-spec-14-1255a) | An automation run working when Muster quits is failed with "Interrupted by a restart." at the next start, and its chat gets no new turn. | [`an automation run in flight when Muster quits is failed as interrupted by a restart at the next start, never replayed`](../../../packages/agent-app/tests/restart-safeguards.test.ts) |
| [MUS-SPEC-14-1289A](14-agents-skills-plugins-and-automations.md#mus-spec-14-1289a) | Eight counted read failures stop a repository watch once; a rate limit is not counted, a success resets, a stopped watch reads nothing, and restart reads again. | [`a repository trigger stops after 8 failed reads in a row; rate limits are not counted, success resets, restart polls again`](../../../packages/agent-app/tests/restart-safeguards.test.ts) |
| [MUS-SPEC-14-1289C](14-agents-skills-plugins-and-automations.md#mus-spec-14-1289c) | A repository automation whose reads all fail gets one skipped history entry saying it stopped watching, starts no run, stops reading, and reads again after Resume. | [`service: a repository automation whose reads keep failing says so once in its history and stops polling`](../../../packages/agent-app/tests/restart-safeguards.test.ts) |
| [MUS-SPEC-14-1289B](14-agents-skills-plugins-and-automations.md#mus-spec-14-1289b) | An Inbox watcher ignores rate limits, resets on success and stops after 8 failed reads; the stop heartbeat adds one notice to the chat and no question, approval or run. | [`an Inbox watcher stops reading an account after 8 failed reads in a row and the chat gets one notice, never a question`](../../../packages/agent-app/tests/restart-safeguards.test.ts) |
| [MUS-SPEC-14-1299A](14-agents-skills-plugins-and-automations.md#mus-spec-14-1299a) | A scheduled run of an automation in a Project over its monthly budget ends skipped with the budget reason and makes no model call; the same occurrence makes no second run. A task target is skipped the same way before any task is made. Three webhook events refused by the budget each answer skipped with the reason and leave one skipped run, not three. | [`an automation in a Project whose budget is used up is skipped with the budget reason, with no model call and no retry loop`](../../../packages/agent-app/tests/automation-budget-1299.test.ts) |
| [MUS-SPEC-14-1299B](14-agents-skills-plugins-and-automations.md#mus-spec-14-1299b) | The due run stays queued while the only agent slot is taken, with no model call, and waits in the resource scheduler’s queue. When the slot frees the same run starts and completes with one model call. A run paused while it waits is skipped and leaves the scheduler’s queue. | [`with the resource scheduler at its limit a due run stays queued, then starts when a slot frees`](../../../packages/agent-app/tests/automation-budget-1299.test.ts) |
| [MUS-SPEC-14-1299C](14-agents-skills-plugins-and-automations.md#mus-spec-14-1299c) | The automation outside the Project runs on schedule and completes with one model call; the Project’s budget stop does not apply to it. | [`an automation outside a Project still runs while a Project’s budget is used up`](../../../packages/agent-app/tests/automation-budget-1299.test.ts) |
| [MUS-SPEC-14-1338A](14-agents-skills-plugins-and-automations.md#mus-spec-14-1338a) | The tick enqueues one deduplicated long-queue job per rule with a timeout, runs none inline, and skips an order awaiting approval. | [`#1338 automatic orders run one deduplicated job per rule on the long queue`](../../../packages/agent-app/tests/enterprise-budgets-1338.test.ts) |
| [MUS-SPEC-14-1338B](14-agents-skills-plugins-and-automations.md#mus-spec-14-1338b) | 429, 5xx, timeouts and lost connections retry with a doubling backoff up to 8 attempts and log ids only; 401, 422, permission refusals and requested changes block; a spent allowance waits a day. | [`#1338 temporary provider and code host errors retry with backoff; only refusals block`](../../../packages/agent-app/tests/enterprise-budgets-1338.test.ts) |
| [MUS-SPEC-14-1338C](14-agents-skills-plugins-and-automations.md#mus-spec-14-1338c) | No merge call without the owner's approval of the same head; the model review stays the first gate; only the admin opt-out merges without a person. | [`#1338 nothing merges to the default branch without a person unless an admin opts the rule out`](../../../packages/agent-app/tests/enterprise-budgets-1338.test.ts) |
| [MUS-SPEC-14-1338D](14-agents-skills-plugins-and-automations.md#mus-spec-14-1338d) | The owner's Inbox card shows the merge with the pull request link, checks and review; approve records owner and head and queues the job; others see nothing; decline stops without merging. | [`#1338 the merge request reaches the rule owner on the existing Inbox approval card`](../../../packages/agent-app/tests/enterprise-budgets-1338.test.ts) |
| [MUS-SPEC-14-1362E](14-agents-skills-plugins-and-automations.md#mus-spec-14-1362e) | A sub-agent that names `fable` on a router chat does not fail, and every request the router gets is for the chat's model. | [`#1362 a sub-agent that names another model runs on the chat's router model`](../../../packages/agent-app/tests/claude-mcp-startup-1362.test.ts) |
| [MUS-SPEC-14-1362F](14-agents-skills-plugins-and-automations.md#mus-spec-14-1362f) | On the sign-in row with a model id chosen, the sub-agent runs on that id and every request uses it; on a family alias no other name is pinned. | [`#1362 on the Claude Code sign-in row, a chosen model id also runs sub-agents, and a family alias is left to Claude Code`](../../../packages/agent-app/tests/claude-mcp-startup-1362.test.ts) |

<a id="mus-spec-14-1031a"></a>
#### MUS-SPEC-14-1031A: host refusal returns an inbox event to pending for a later drain

- Precondition: A watcher has queued an inbound event and the local host is unavailable.
- Action: Drain the event.
- Expected result: A connection refusal returns the event to pending for a later drain.
- Test: `packages/agent-app/tests/inbox-recovery.test.ts::host refusal returns an inbox event to pending for a later drain`
- Environment: Local SQLite inbox with a refused loopback fetch.
- Known gaps: Hosted delivery requires an owner-configured assistant.
- Evidence: UNVERIFIED

<a id="mus-spec-14-1031b"></a>
#### MUS-SPEC-14-1031B: ambiguous delivery can be acknowledged without exposing its body

- Precondition: A request may have reached the host but its response was lost.
- Action: Inspect and acknowledge the held event.
- Expected result: The event remains held until explicit reconciliation, and the command prints only state counts.
- Test: `packages/agent-app/tests/inbox-recovery.test.ts::an ambiguous response remains held and can be reconciled without exposing its body`
- Environment: Local SQLite inbox with a dropped response.
- Known gaps: Human review of the assistant routine is required before retrying.
- Evidence: UNVERIFIED

### Claude Code background sub-agents

<a id="mus-spec-14-382a"></a>
#### MUS-SPEC-14-382A: A background sub-agent is not cut off after 30 minutes

- Precondition: A chat on the Claude Code route. Claude Code launches a background sub-agent and the parent's turn ends while the sub-agent is still working.
- Action: Let 31 minutes pass without the sub-agent reporting back, then press Stop.
- Expected result: After 31 minutes the sub-agent still reads as running, the chat still counts as working, and Claude Code's input is still open so the sub-agent can report back. After Stop, Claude Code is interrupted, the sub-agent's row reads interrupted and the run ends as stopped.
- Test: `packages/agent-app/tests/claude-background-382.test.ts::Claude Code background sub-agent: no 30 minute cut-off while it is still running`
- Environment: Node test runner; a fake Claude Code process replaying a recorded background run; mocked timers.
- Known gaps: A sub-agent that hangs forever keeps the chat working until the user presses Stop. Does not show a real Claude Code process exiting on the interrupt signal. The Stop half already worked before this change; it is kept so the removed time limit never leaves a run that cannot be ended.
- Evidence: UNVERIFIED

### Installing a plugin while a chat is open (#480)

<a id="mus-spec-14-480a"></a>
#### MUS-SPEC-14-480A: A chat working on a new plugin restarts and re-sends its message

- Precondition: A chat is running a turn whose message names the plugin "fake_tools" ("triage the bug backlog in fake_tools"). The plugin is not installed yet.
- Action: Add the MCP server "fake_tools" while the turn is running.
- Expected result: The provider is stopped for that chat once. The same message is sent again on a fresh session whose tool settings include the new server's address. The queue is empty and not paused afterwards, and the chat shows one notice "fake_tools installed — restarted the session and re-sent your last message".
- Test: `packages/agent-app/tests/plugin-reload.test.ts::an MCP server added mid-run restarts the running chat once and re-sends its prompt through the queue with the new tools`
- Environment: Node test runner; the agent service with a fake provider that holds each turn open until told to finish; no network.
- Known gaps: Adds an MCP server. A plugin from the marketplace goes through the same hook but only its parsing is tested (MUS-SPEC-14-480E). The fake provider does not load real tools, so it shows the tool settings sent, not that the model used them.
- Evidence: UNVERIFIED

<a id="mus-spec-14-480b"></a>
#### MUS-SPEC-14-480B: An idle chat that just asked for the plugin is re-sent; other chats are left alone

- Precondition: Four chats: one running a turn about "fake_tools", one idle whose last message was "list my open issues with fake_tools", one idle that wrote a haiku, and one running a turn about refactoring a parser.
- Action: Add the MCP server "fake_tools".
- Expected result: The idle chat that asked for the plugin is re-sent on a fresh session with the new server in its tool settings. The haiku chat and the parser chat get no stop, no re-send and no notice. The provider is stopped for the one running chat about the plugin and for no other.
- Test: `packages/agent-app/tests/plugin-reload.test.ts::an MCP server added mid-run restarts the running chat once and re-sends its prompt through the queue with the new tools`
- Environment: Node test runner; the agent service with a fake provider; no network.
- Known gaps: The 30-minute limit for idle chats is tested on its own in MUS-SPEC-14-480D, not through the service.
- Evidence: UNVERIFIED

<a id="mus-spec-14-480c"></a>
#### MUS-SPEC-14-480C: One install restarts a chat only once

- Precondition: The chats from MUS-SPEC-14-480A have been re-sent and have finished their turns.
- Action: Add a second MCP server "other_tools" that no chat mentioned.
- Expected result: No chat is re-sent and the provider is not stopped again.
- Test: `packages/agent-app/tests/plugin-reload.test.ts::an MCP server added mid-run restarts the running chat once and re-sends its prompt through the queue with the new tools`
- Environment: Node test runner; the agent service with a fake provider; no network.
- Known gaps: Does not install the same plugin twice. The once-per-chat rule for one install is checked only in MUS-SPEC-14-480D.
- Evidence: UNVERIFIED

<a id="mus-spec-14-480d"></a>
#### MUS-SPEC-14-480D: A turn counts as about a plugin only if it names it, and an idle one only if it was recent

- Precondition: A plugin named "linear" and a chat whose last message is "summarise my Linear issues", followed by a steering message.
- Action: Check whether the turn is about the plugin: just ended, ended 30 minutes and 1 ms ago, and for a plugin named "slack". Check "a nonlinear problem". Claim the install for the same chat twice.
- Expected result: The recent turn is about "linear". The old turn, the "slack" plugin and the word inside "nonlinear" are not. The steering message is not taken as the last message. The first claim for a chat is true and the second is false; another chat can still claim it.
- Test: `packages/agent-app/tests/plugin-reload.test.ts::a turn is about a plugin only when it names it and ended recently`
- Environment: Node test runner; pure functions, no service or network.
- Known gaps: Unit test of the matching rules, not a running chat. It is added to the service-level cases above and not instead of them.
- Evidence: UNVERIFIED

<a id="mus-spec-14-480e"></a>
#### MUS-SPEC-14-480E: Only a finished install is read as a new plugin

- Precondition: The results of the install commands: a Notion marketplace install that has connector apps, an enabled MCP server "linear", a disabled MCP server, an uninstall and an empty result.
- Action: Read each result as an installed plugin.
- Expected result: The first two give a plugin with its names; the marketplace one is marked as having connectors. The disabled server, the uninstall and the empty result give nothing.
- Test: `packages/agent-app/tests/plugin-reload.test.ts::installedPlugin reads marketplace installs and added MCP servers, nothing else`
- Environment: Node test runner; pure function, no service or network.
- Known gaps: Unit test of the parser. The service-level test drives only the MCP command.
- Evidence: UNVERIFIED

<a id="mus-spec-14-290a"></a>
#### MUS-SPEC-14-290A: No scheduler tick or wake after start-up fails or the app is disposed

- Precondition: The scheduler's first tick is due within a few milliseconds. One start-up fails part-way (two domains register the same command), and a second start-up is disposed normally.
- Action: The database closes, the machine wakes from sleep, and time passes beyond several scheduler ticks.
- Expected result: No scheduler tick runs, nothing is logged as "automations: tick failed", and the wake-up does nothing.
- Test: `packages/agent-app/tests/domain-seam.test.ts::a domain set that fails to start or is disposed leaves no scheduler tick or wake behind`
- Environment: Node test runner with an in-memory SQLite database.
- Known gaps: Uses a short real timer, not a slow runner. A dispose in the middle of a running automation run is not covered.
- Evidence: UNVERIFIED

### Sub-agent names and counts (#651)

<a id="mus-spec-14-651a"></a>
#### MUS-SPEC-14-651A: A sub-agent is named from its task, not from the location clause

- Precondition: Three prompts that all start "In the repository at /private/tmp/…," and then ask for different jobs (count lines, list files, summarize a README), plus prompts that open with "You are …", "Please", "Task:" or a Windows path.
- Action: Work out the display name of each sub-agent from its prompt, role and provider name.
- Expected result: The three names are "Count the lines in data/lines.txt", "List the files in assets/" and "Summarize README.md in 5 words". Boilerplate is skipped, long tasks are cut at a word with an ellipsis, a prompt that is only a location or a path gives no task name, a provider name wins over the prompt, the task wins over a generic role, and a thread id becomes "Agent N".
- Test: `packages/agent-app/tests/subagent-names-651.test.ts::a sub-agent is named from its task, not from the location clause the prompt opens with`
- Environment: Node test runner; pure functions, no service or network.
- Known gaps: Prompt shapes are the ones seen in QA plus a few common openings; other phrasings fall back to the first clause of the prompt.
- Evidence: UNVERIFIED

<a id="mus-spec-14-651b"></a>
#### MUS-SPEC-14-651B: Sub-agent names are unique within a chat

- Precondition: Three sub-agents in one chat whose prompts give the same task, and agents with no prompt or only a path.
- Action: Work out the display names of the whole chat together.
- Expected result: Repeats get " (2)" and " (3)" in order, case ignored. An agent with no readable task is "Agent N", numbered by its place in the chat.
- Test: `packages/agent-app/tests/subagent-names-651.test.ts::names stay unique within a chat, and an unreadable prompt falls back to Agent N plus its first distinctive words`
- Environment: Node test runner; pure functions, no service or network.
- Known gaps: None known.
- Evidence: UNVERIFIED

<a id="mus-spec-14-651c"></a>
#### MUS-SPEC-14-651C: Three parallel sub-agents show three distinct rows in the transcript

- Precondition: A chat whose timeline holds three spawn reports and one wait report that finishes all three; every prompt starts "In the repository at /private/tmp/…,".
- Action: Build the transcript rows for that timeline.
- Expected result: One "started working" row names all three agents by their tasks. Three separate "finished" rows follow, one per agent, each with its own task name.
- Test: `packages/agent-app/tests/subagent-names-651.test.ts::three parallel sub-agents with the same location clause show three distinct rows in the transcript`
- Environment: Node test runner; the real transcript grouping code on a timeline of tool reports; no service or network.
- Known gaps: Uses timeline reports in the shape the Codex provider sends. The Claude Code adapter names its children from the task description it gives.
- Evidence: UNVERIFIED

<a id="mus-spec-14-651e"></a>
#### MUS-SPEC-14-651E: The Subagents panel reads finished agents as completed

- Precondition: A chat whose three sub-agents all finished, each with a reported result, and whose prompts all open with the same location clause. The Subagents panel is open.
- Action: Read the card names and the count line in the panel header.
- Expected result: The three cards show the three task names. The header count line reads "0 running" and "3 completed" and shows no separate "reported back" count.
- Test: `packages/agent-app/tests/subagent-components.tsx::three finished sub-agents with one location clause list three distinct names and read three completed`
- Environment: DOM suite built with esbuild and run with Node and linkedom; the real panel component and store; the bridge is a fixture.
- Known gaps: The card still tells "Reported back" from "Completed" on its own badge; only the header folds them.
- Evidence: UNVERIFIED

### Muster computer use (#721)

<a id="mus-spec-14-721e"></a>
#### MUS-SPEC-14-721E: An agent drives a desktop app with Muster alone, one small answer per step

- Precondition: macOS with Accessibility allowed for the runner. No other desktop app's computer-use plugin is involved. A fixture app with a notes field, an "Add one" button and a "Count 0" label is built from `tests/fixtures/computer-use/fixture-app.swift`.
- Action: Over stdio, start the shipped `dist/main/computer-mcp.cjs` with the shipped `dist/main/muster-computer` helper. Read the app, click "Add one" by element number, type into Notes, click again, then click element 9999.
- Expected result: The server names itself muster_computer and lists twelve tools. Reading the app shows the button and "Count 0". The click answers within 3 s, after the app settles, with "Changed:" followed only by the label's new line ("Count 1"). It does not repeat the old value or the unchanged button line. The transcript names the step "Clicked “Add one” in MusterFixture", not an element number or the app's path. The typed text shows in the next answer. The second click with the same number gives "Count 2". Element 9999 is refused with an error.
- Test: `packages/agent-app/tests/computer-mcp.test.ts::MUS-SPEC-14-721E: an agent drives a desktop app with Muster alone and each step answers with only what changed`
- Environment: Node test runner on macOS with a real AppKit app and the real helper. Skipped when Accessibility is not granted, unless `MUSTER_REQUIRE_COMPUTER_E2E=1`.
- Known gaps: Windows and Linux backends are not built yet. CI's hosted macOS runner allows Accessibility, so this also runs there.
- Evidence: UNVERIFIED

<a id="mus-spec-14-721f"></a>
#### MUS-SPEC-14-721F: A read-only chat can look at apps but not change them

- Precondition: The same fixture app and shipped server as 721E, started with `MUSTER_COMPUTER_READ_ONLY=1` (what a read-only chat gets).
- Action: List the tools, read the app, then call click on "Add one".
- Expected result: click and type_text are not in the tool list. The click is refused with a message that the chat is read-only. Reading the full tree again (`full: true`) still shows "Count 0".
- Test: `packages/agent-app/tests/computer-mcp.test.ts::MUS-SPEC-14-721F: a read-only chat can look at apps but not change them`
- Environment: As 721E.
- Known gaps: None.
- Evidence: UNVERIFIED

<a id="mus-spec-14-721g"></a>
#### MUS-SPEC-14-721G: Every agent chat gets Muster computer use, on every MCP route

- Precondition: A computer-use launcher file exists, as main writes it on macOS when the helper ships.
- Action: Build the turn options for a workspace agent chat and a read-only one, pass them through the Claude Code route, check whether a Full access router chat may stay on its route, and build them once more with the launcher missing.
- Expected result: The Codex options register `mcp_servers.muster_computer` with the chat id and the read-only flag (0, then 1). The notes name muster_computer and no longer send the model to another app's plugin. The Claude Code route receives the server. A Full access router chat is still allowed on its own route. A muster_computer tool call shows as computer use in the transcript. Without the launcher the previous note is kept.
- Test: `packages/agent-app/tests/computer-mcp.test.ts::MUS-SPEC-14-721G: every agent chat gets Muster computer use on every MCP route, without forcing router chats onto Codex`
- Environment: Node test runner; no desktop needed.
- Known gaps: OpenCode and Grok get the server through the same overrides but are not checked here.
- Evidence: UNVERIFIED

### Computer use that stays out of the way (#906)

These cases cover the computer-use engine. The workflow tests start the shipped `dist/main/computer-mcp.cjs` over stdio, as agents do. Cases about the person, the lock screen, other Spaces and a dying helper run it with the stand-in helper `tests/fixtures/computer-use/fake-helper.mjs`, because a test cannot safely stage those on a real desktop. The take-control lease is the real one, held by the computer domain and reached over its local endpoint. Cases about what the native helper does to an app run the real helper against the fixture app the test builds and quits itself.

<a id="mus-spec-14-906a"></a>
#### MUS-SPEC-14-906A: A step runs straight away, with no outline or glide

- Precondition: macOS with Accessibility allowed for the runner. The fixture app from `tests/fixtures/computer-use/fixture-app.swift` is running. The shipped helper `dist/main/muster-computer` is started with its pointer on (the default).
- Action: Read the app, then send eight clicks by screen point, alternating between two points 300 points apart, and time each one. Ask the helper for its pointer report. Start the helper again with `MUSTER_COMPUTER_CURSOR=0` and ask again.
- Expected result: The median click takes under 120 ms, so no glide (at least 140 ms each before) holds it up. The pointer report shows no window outline and a glide of 0 ms. With `MUSTER_COMPUTER_CURSOR=0` the report says the pointer is off.
- Test: `packages/agent-app/tests/computer-use-906.test.ts::MUS-SPEC-14-906A: a step runs straight away with no window outline or glide, and the pointer can be turned off`
- Environment: Node test runner on macOS with a real AppKit app and the real helper. Skipped when Accessibility is not granted, unless `MUSTER_REQUIRE_COMPUTER_E2E=1`.
- Known gaps: The look of the pointer and its press ripple is not checked by a picture. CI's hosted macOS runner allows Accessibility, so this also runs there.
- Evidence: local; cd packages/agent-app && node --max-old-space-size=1024 --experimental-transform-types --test --test-concurrency=1 tests/computer-use-906.test.ts tests/computer-mcp.test.ts; exit 0; 18 passed, 0 failed, 1 skipped; commit 5f8beac266cec79c6217858d99bdb20bfd9ed09d

<a id="mus-spec-14-906b"></a>
#### MUS-SPEC-14-906B: While the person has control nothing acts, and Hand back resumes from a fresh read

- Precondition: The computer domain runs with its lease endpoint started. The turn options for an agent chat are built with that endpoint. The shipped server is started with exactly the environment those options give it, plus the stand-in helper.
- Action: Read the app. The person takes control (`computer.control`, owner user). Ask the server to click "Add one". While it waits, read the app and list apps. The person hands back. Click "Add one" again.
- Expected result: The turn options pass the endpoint to the server. The first click does not reach the helper while the person has control. The read and the app list answer during the wait, and the read says the person has control. After Hand back the first click answers without an error, with "Control is back with Muster", says the click was not done, and gives the full tree. It does not reuse element numbers from before the pause. The helper read the app again after Hand back. The second click reaches the helper exactly once and answers "Done".
- Test: `packages/agent-app/tests/computer-use-906.test.ts::MUS-SPEC-14-906B: while the person has control nothing acts, reads still answer, and Hand back resumes from a fresh read`
- Environment: Node test runner; no desktop needed.
- Known gaps: The native helper's own part (posting the click) is covered by 721E, not here.
- Evidence: local; cd packages/agent-app && node --max-old-space-size=1024 --experimental-transform-types --test --test-concurrency=1 tests/computer-use-906.test.ts tests/computer-mcp.test.ts; exit 0; 18 passed, 0 failed, 1 skipped; commit 5f8beac266cec79c6217858d99bdb20bfd9ed09d

<a id="mus-spec-14-906c"></a>
#### MUS-SPEC-14-906C: Control kept past the limit answers that the person still has it

- Precondition: As 906B, with the wait limit set to 1.2 s and the idle hand-back to 0.2 s for the test.
- Action: The person takes control with Take control and keeps it. Ask the server to click.
- Expected result: Within a few seconds the click answers as an error saying the person still has control and to read the app again once they hand it back. No click reached the helper. The lease is still the person's: a manual Take control is never handed back by the idle rule.
- Test: `packages/agent-app/tests/computer-use-906.test.ts::MUS-SPEC-14-906C: when the person keeps control past the limit the step answers that they still have control and does nothing`
- Environment: Node test runner; no desktop needed.
- Known gaps: The default limit (45 s, under the 90 s tool timeout agents give muster_computer) is not waited out in a test.
- Evidence: local; cd packages/agent-app && node --max-old-space-size=1024 --experimental-transform-types --test --test-concurrency=1 tests/computer-use-906.test.ts tests/computer-mcp.test.ts; exit 0; 18 passed, 0 failed, 1 skipped; commit 5f8beac266cec79c6217858d99bdb20bfd9ed09d

<a id="mus-spec-14-906d"></a>
#### MUS-SPEC-14-906D: The person's own input pauses the session, and a short idle hands it back

- Precondition: As 906B, with the idle hand-back set to 0.8 s for the test. The stand-in helper reports the person's last click or key and which app it went to, as the native helper's `human_input` does.
- Action: Read the app. The person clicks in another app, then the agent clicks. The person then clicks in the driven app, the agent clicks again, and the person keeps clicking there for 1.5 s before stopping.
- Expected result: Input in another app does not pause anything: that click reaches the helper. Input in the driven app sets the lease to the person: the computer domain emits `computerControl` with owner user, so the picture-in-picture shows Hand back. No click reaches the helper while the person keeps clicking. About 0.8 s after they stop, the lease goes back to the agent by itself (owner agent is emitted) with no typing. The waiting click then answers without an error, says the person stopped using the app and that the click was not done, and gives the full tree.
- Test: `packages/agent-app/tests/computer-use-906.test.ts::MUS-SPEC-14-906D: the person's own input in the driven app pauses the session as theirs and a short idle hands it back`
- Environment: Node test runner; no desktop needed.
- Known gaps: The native helper tells the person's input from Muster's own: posted events do not move the system's input counters. That was checked by hand on a developer Mac, not in this test, because a test cannot click as the person.
- Evidence: local; cd packages/agent-app && node --max-old-space-size=1024 --experimental-transform-types --test --test-concurrency=1 tests/computer-use-906.test.ts tests/computer-mcp.test.ts; exit 0; 18 passed, 0 failed, 1 skipped; commit 5f8beac266cec79c6217858d99bdb20bfd9ed09d

<a id="mus-spec-14-906e"></a>
#### MUS-SPEC-14-906E: A window on another Space keeps the run going

- Precondition: The shipped server with the stand-in helper reporting the app's window on another Space: no windows here, one elsewhere, the menu bar and a screenshot.
- Action: Read the app, press a key in it, then bring the window back to this Space and read again.
- Expected result: The read is not an error. It says the window is on another Space in calm words, keeps the menu bar items and carries the screenshot image. It does not tell the agent to stop. The key press goes through. The first read after the window is back is the full tree, not a list of changes.
- Test: `packages/agent-app/tests/computer-use-906.test.ts::MUS-SPEC-14-906E: a window on another Space keeps the run going with a screenshot, the menu bar and a calm note`
- Environment: Node test runner; no desktop needed.
- Known gaps: Checked by hand on a developer Mac: for a window on another Space, ScreenCaptureKit still captures it and its menu bar still reads, but accessibility lists no windows (focused and main window are empty), and posted keys and clicks reach the process with no window to take them. Whether element numbers read before a Space switch still act while the window is away is unverified: a test cannot move the person's Space.
- Evidence: local; cd packages/agent-app && node --max-old-space-size=1024 --experimental-transform-types --test --test-concurrency=1 tests/computer-use-906.test.ts tests/computer-mcp.test.ts; exit 0; 18 passed, 0 failed, 1 skipped; commit 5f8beac266cec79c6217858d99bdb20bfd9ed09d

<a id="mus-spec-14-906f"></a>
#### MUS-SPEC-14-906F: An element replaced by a re-render keeps its number

- Precondition: As 721E. The fixture app's "Rebuild" button replaces the "Add one" button and the count label with new objects in the same place.
- Action: Read the app and note the numbers of "Add one" and the count label. Press "Rebuild". Click "Add one" by its old number. Read the full tree.
- Expected result: The click is not refused as gone: it presses the new button and the count reads "Count 1". The full tree lists "Add one" and the count label under the same numbers as before the rebuild.
- Test: `packages/agent-app/tests/computer-use-906.test.ts::MUS-SPEC-14-906F: an element replaced by a re-render keeps its number and is found again instead of gone`
- Environment: As 906A.
- Known gaps: Two equally good matches are refused rather than guessed. That rule has no test of its own.
- Evidence: local; cd packages/agent-app && node --max-old-space-size=1024 --experimental-transform-types --test --test-concurrency=1 tests/computer-use-906.test.ts tests/computer-mcp.test.ts; exit 0; 18 passed, 0 failed, 1 skipped; commit 5f8beac266cec79c6217858d99bdb20bfd9ed09d

<a id="mus-spec-14-906g"></a>
#### MUS-SPEC-14-906G: type_text never reports text that did not arrive

- Precondition: As 721E. The fixture app has a "Web field" that ignores text set through accessibility but takes key events, and a read-only "Frozen" field.
- Action: Type into Notes, into Web field and into Frozen, each by element number.
- Expected result: Notes shows the text exactly once. Web field shows the text, which arrived as key events. Frozen answers with an error saying nothing was typed, and never "Done".
- Test: `packages/agent-app/tests/computer-use-906.test.ts::MUS-SPEC-14-906G: type_text checks the field changed, falls back to key events, and never reports text that did not arrive`
- Environment: As 906A.
- Known gaps: A field whose text cannot be read at all gets the key events and an answer that says the text could not be checked. Key events reached the fixture in the background both as a floating panel (this test) and, checked by hand, as an ordinary window; an app that takes keys only while it is frontmost is not covered.
- Evidence: local; cd packages/agent-app && node --max-old-space-size=1024 --experimental-transform-types --test --test-concurrency=1 tests/computer-use-906.test.ts tests/computer-mcp.test.ts; exit 0; 18 passed, 0 failed, 1 skipped; commit 5f8beac266cec79c6217858d99bdb20bfd9ed09d

<a id="mus-spec-14-906h"></a>
#### MUS-SPEC-14-906H: A helper that stops is restarted and an action is never sent twice

- Precondition: The shipped server with the stand-in helper set to exit at chosen moments.
- Action: (1) The helper exits while answering a read. (2) It exits after receiving a click, before answering. (3) It exits between calls, then the agent clicks.
- Expected result: (1) The read answers normally after one retry on a new helper. (2) The click answers that the helper restarted and to read the app again. The click reached a helper once and was not sent again, and the next read is the full tree. (3) A new helper starts and the click reaches it exactly once.
- Test: `packages/agent-app/tests/computer-use-906.test.ts::MUS-SPEC-14-906H: a helper that stops is restarted, a read is retried once, and an action is never sent twice`
- Environment: Node test runner; no desktop needed.
- Known gaps: None.
- Evidence: local; cd packages/agent-app && node --max-old-space-size=1024 --experimental-transform-types --test --test-concurrency=1 tests/computer-use-906.test.ts tests/computer-mcp.test.ts; exit 0; 18 passed, 0 failed, 1 skipped; commit 5f8beac266cec79c6217858d99bdb20bfd9ed09d

<a id="mus-spec-14-906i"></a>
#### MUS-SPEC-14-906I: A locked screen holds the step until unlock

- Precondition: The shipped server with the stand-in helper reporting a locked screen. The lock wait is 4 s, then 0.8 s, for the test.
- Action: Click with a progress token, then unlock while the click waits. Lock again and click once more without unlocking.
- Expected result: While locked, a progress notification says "Waiting for the screen to unlock" and the helper carries out no click (it refuses each one before acting, as the native helper does). After unlock the click is carried out exactly once and answers "Done" with the full tree. Past the wait, the second click answers that it is still waiting for the screen to unlock and to call again, and no further click was carried out.
- Test: `packages/agent-app/tests/computer-use-906.test.ts::MUS-SPEC-14-906I: a locked screen holds the step with "Waiting for the screen to unlock" and carries on after unlock`
- Environment: Node test runner; no desktop needed.
- Known gaps: The picture-in-picture does not show the lock status yet. That comes with the session card.
- Evidence: local; cd packages/agent-app && node --max-old-space-size=1024 --experimental-transform-types --test --test-concurrency=1 tests/computer-use-906.test.ts tests/computer-mcp.test.ts; exit 0; 18 passed, 0 failed, 1 skipped; commit 5f8beac266cec79c6217858d99bdb20bfd9ed09d

<a id="mus-spec-14-906j"></a>
#### MUS-SPEC-14-906J: get_app_state answers with changes by default

- Precondition: The shipped server with the stand-in helper.
- Action: Read the app. Change the count label and read again. Read with no change. Read with `full: true`.
- Expected result: The first read is the full tree. The second answers "Changes since state 1" with only the count's new line, not the unchanged button. The third says nothing changed since state 2. The fourth is the full tree again.
- Test: `packages/agent-app/tests/computer-use-906.test.ts::MUS-SPEC-14-906J: get_app_state answers with only the changes since the last read unless the full tree is asked for`
- Environment: Node test runner; no desktop needed.
- Known gaps: None.
- Evidence: local; cd packages/agent-app && node --max-old-space-size=1024 --experimental-transform-types --test --test-concurrency=1 tests/computer-use-906.test.ts tests/computer-mcp.test.ts; exit 0; 18 passed, 0 failed, 1 skipped; commit 5f8beac266cec79c6217858d99bdb20bfd9ed09d

<a id="mus-spec-14-906k"></a>
#### MUS-SPEC-14-906K: New input tools are offered to agent chats and refused in read-only chats

- Precondition: The shipped server with the stand-in helper, started once as a workspace chat and once as a read-only chat.
- Action: List the tools in both. In the workspace chat, call paste, select_text, drag and scroll with pages. In the read-only chat, call paste, select_text and drag.
- Expected result: The workspace chat is offered paste, select_text and drag, and scroll takes `pages`. Each call reaches the helper with its arguments. The server's instructions mention paste. The read-only chat is not offered them. Each call is refused as read-only and none reaches the helper.
- Test: `packages/agent-app/tests/computer-use-906.test.ts::MUS-SPEC-14-906K: paste, select_text and drag are offered to agent chats and hidden and refused in read-only chats`
- Environment: Node test runner; no desktop needed.
- Known gaps: None.
- Evidence: local; cd packages/agent-app && node --max-old-space-size=1024 --experimental-transform-types --test --test-concurrency=1 tests/computer-use-906.test.ts tests/computer-mcp.test.ts; exit 0; 18 passed, 0 failed, 1 skipped; commit 5f8beac266cec79c6217858d99bdb20bfd9ed09d

<a id="mus-spec-14-906l"></a>
#### MUS-SPEC-14-906L: select_text selects a phrase or puts the caret beside it

- Precondition: As 721E.
- Action: Set Notes to "hello world". Select "world" and type "there". Put the caret after "there" and type "!". Put the caret before "hello" and type ">> ". Set Notes to "a b a" and select "a", then select "a" with suffix " b" and type "A".
- Expected result: Notes reads "hello there", then "hello there!", then ">> hello there!". Selecting "a" alone is refused because it appears twice. With the suffix it selects the first one, and Notes reads "A b a".
- Test: `packages/agent-app/tests/computer-use-906.test.ts::MUS-SPEC-14-906L: select_text selects a phrase or puts the caret beside it so the next typing replaces or extends it`
- Environment: As 906A.
- Known gaps: None.
- Evidence: local; cd packages/agent-app && node --max-old-space-size=1024 --experimental-transform-types --test --test-concurrency=1 tests/computer-use-906.test.ts tests/computer-mcp.test.ts; exit 0; 18 passed, 0 failed, 1 skipped; commit 5f8beac266cec79c6217858d99bdb20bfd9ed09d

<a id="mus-spec-14-906m"></a>
#### MUS-SPEC-14-906M: drag moves a slider and scroll by pages moves a long log

- Precondition: As 721E. The fixture app has a "Level" slider at 0 and a "Log" of 200 lines.
- Action: Read the app and take the window's frame from the answer. Drag from the slider's left end to its right end. Scroll the Log down by two pages.
- Expected result: The drag answers "Done (drag)" or "Done (value)", and the slider's value is above 80. The scroll answers "Done (value)", and the Log's scroll bar has moved from 0.
- Test: `packages/agent-app/tests/computer-use-906.test.ts::MUS-SPEC-14-906M: drag moves a slider and scroll by pages moves a long log`
- Environment: As 906A.
- Known gaps: Which path moves what. A drag is always posted to the app. If it started on a slider and the slider then sits more than 5% of its range away from where the drag ended, the helper sets the slider's value through accessibility and answers "value". On macOS 15 (CI's runner) a slider's tracking reads the real mouse button, which posted events leave up, so tracking ends at the press and the value path moves it; on macOS 27 the posted drag moves it. A scroll, by pages or by lines (a line counts as 16 points), sets the scroll bar of the scroll area under the element or point through accessibility, and posts scroll-wheel events only where no scroll bar takes a value, such as web content and custom views. Scroll-wheel events posted to a process reached the fixture in none of the diagnostic runs on macOS 15 or 27, so that fallback is not proven. Drags on canvas-like targets with no accessibility handle still rely on posted events, which reach a view's mouse handlers but not a control's own tracking loop on macOS 15; steppers and similar controls are better driven with perform_action. That the person's pointer stays where it was was checked by hand for posted clicks, not in this test. AppKit drops a mouse event posted to an app unless it names its window, so the helper sets the window field and the window location (through CGEventSetWindowLocation, which is not in the public headers and is looked up at run time). Without it, clicks and drags by screen point do nothing in a background app, while element actions still work.
- Evidence: ci; https://github.com/musterhq/muster-code/actions/runs/48031275631; exit 0; 2872 passed, 0 failed, 37 skipped; commit 5f8beac266cec79c6217858d99bdb20bfd9ed09d

<a id="mus-spec-14-906n"></a>
#### MUS-SPEC-14-906N: paste puts the person's clipboard back

- Precondition: As 721E, and `MUSTER_COMPUTER_PASTE_E2E=1`, because the test uses the real clipboard. The test saves every clipboard item itself first and puts them back if anything goes wrong.
- Action: Paste HTML with bold text and a plain fallback into Notes.
- Expected result: Notes contains the pasted words. The clipboard has the same types and text as before the paste.
- Test: `packages/agent-app/tests/computer-use-906.test.ts::MUS-SPEC-14-906N: paste puts formatted text into the field and puts the person's clipboard back`
- Environment: As 906A, run only with `MUSTER_COMPUTER_PASTE_E2E=1` on a computer nobody is using at that moment.
- Known gaps: If the person copies something during the paste (under a second), Muster keeps their new copy and does not restore the old one.
- Evidence: UNVERIFIED: passed once on a developer computer with MUSTER_COMPUTER_PASTE_E2E=1 just before the implementation commit; not repeated on the commit, to stay off the person's clipboard

<a id="mus-spec-14-906o"></a>
#### MUS-SPEC-14-906O: Only the person ends a Take control they pressed

- Precondition: The computer domain runs with its lease endpoint started. The test reads the endpoint file the turn options name, as anything running as this user can (an agent's own shell in a Full access chat included), and calls the endpoint over HTTP with its real token.
- Action: The person presses Take control (`computer.control`, owner user). POST `/v1/control` with owner agent, then with owner agent and `onlyIfAuto`. The person hands back in Muster. POST owner user with reason input (an automatic pause, as the server sends it). POST owner agent without `onlyIfAuto`, then with it.
- Expected result: While the person holds a Take control they pressed, owner agent without `onlyIfAuto` is refused with 403, and owner agent with `onlyIfAuto` answers the unchanged lease. The lease stays the person's with no reason, and no `computerControl` event says agent. Hand back through `computer.control` still gives control back. An automatic pause is refused without `onlyIfAuto` and ended with it, and the lease goes back to the agent.
- Test: `packages/agent-app/tests/computer-use-906.test.ts::MUS-SPEC-14-906O: the lease endpoint never ends a Take control the person pressed and ends an automatic pause only when asked to`
- Environment: Node test runner; no desktop needed.
- Known gaps: The token is readable by this user, so a process running as this user can still start an automatic pause, which only holds back its own chat, or end one early while the person is still using the app. It cannot end a Take control the person pressed.
- Evidence: local; cd packages/agent-app && node --max-old-space-size=1024 --experimental-transform-types --test --test-concurrency=1 tests/computer-use-906.test.ts tests/computer-mcp.test.ts; exit 0; 18 passed, 0 failed, 1 skipped; commit 5f8beac266cec79c6217858d99bdb20bfd9ed09d

<a id="mus-spec-14-906p"></a>
#### MUS-SPEC-14-906P: A pause for the person's own input does not stop the in-app browser

- Precondition: As 906O, with the in-app browser bridge reading the chat's whole lease from the runtime's `computer.lease`, as Muster's main process wires it.
- Action: Pause the session for the person's own input (owner user, reason input, through the endpoint) and call a browser tool for the chat. Hand back; the person then presses Take control, and the browser tool is called again.
- Expected result: During the automatic pause the browser tool runs ("No preview is open.") and does not say the person has taken control. During a Take control the person pressed, it is refused with "The user has taken control of the browser".
- Test: `packages/agent-app/tests/computer-use-906.test.ts::MUS-SPEC-14-906P: a pause for the person's own input leaves the in-app browser working and a Take control they pressed stops it`
- Environment: Node test runner; no desktop needed.
- Known gaps: The main process wiring (the bridge gets the whole lease from `computer.lease`) is mirrored in the test, not run, because the test does not start Electron.
- Evidence: local; cd packages/agent-app && node --max-old-space-size=1024 --experimental-transform-types --test --test-concurrency=1 tests/computer-use-906.test.ts tests/computer-mcp.test.ts; exit 0; 18 passed, 0 failed, 1 skipped; commit 5f8beac266cec79c6217858d99bdb20bfd9ed09d

<a id="mus-spec-14-906q"></a>
#### MUS-SPEC-14-906Q: A browser call refused by Take control pauses the run, and Hand back carries it on

- Precondition: The real agent service with a scripted provider (no model). An automation targets a chat; the person has pressed Take control for that chat. The agent's browser calls go through the real browser bridge wired to the runtime's `computer.lease` and `computer.park`, as Muster's main process wires it.
- Action: Press Run now. The agent calls a browser tool and ends its turn. Then the person presses Hand back (`computer.control` owner agent).
- Expected result: The browser call is refused, and the agent is told Muster paused the run and to end its turn. The automation run becomes awaiting with a reason saying the person has control. A pending notice holds the same attention window as an approval (about two hours). Nothing runs while the person has control. After Hand back the run carries on in the same chat and thread with a message that says to read the page or app again first; the browser works again, and the one automation run, with the same id, finishes as completed.
- Test: `packages/agent-app/tests/computer-takeover-pause-906.test.ts::MUS-SPEC-14-906Q: a browser call refused by Take control pauses the run and Hand back carries on the same run`
- Environment: Node test runner; no desktop, browser or model needed.
- Known gaps: No real browser is behind the bridge, and the Electron main process is not started: the test wires the bridge to the runtime the way main does. The session card and other UI are out of scope.
- Evidence: UNVERIFIED

<a id="mus-spec-14-906r"></a>
#### MUS-SPEC-14-906R: A restart during a takeover keeps the person in control and the run paused

- Precondition: As 906Q, in a plain chat: the agent's browser call was refused by Take control and its turn ended paused.
- Action: Close the runtime and start a new one on the same data directory. Sweep expired requests. Then press Hand back.
- Expected result: The lease, read from SQLite, still says the person has control. The pause notice is the same row, still pending, with the same deadline. The sweep expires nothing and nothing carries on by itself. Hand back carries the run on in the new runtime.
- Test: `packages/agent-app/tests/computer-takeover-pause-906.test.ts::MUS-SPEC-14-906R: a restart during a takeover keeps the person in control and the run paused until Hand back`
- Environment: Node test runner; real SQLite in a scratch folder.
- Known gaps: The restart is a clean close and reopen in one process, not a crash.
- Evidence: UNVERIFIED

<a id="mus-spec-14-906s"></a>
#### MUS-SPEC-14-906S: A takeover that outlasts the wait ends the run with the reason

- Precondition: As 906Q: an automation run is waiting for the person to hand control back.
- Action: Move the clock past the approval window and sweep expired requests (the path the expiry timer and the wake sweep take). Then press Hand back.
- Expected result: The pause expires. The automation run ends as interrupted with a reason that says the person kept control of the agent's computer or browser for N minutes without handing it back and nothing more was done. The chat's notice says the same words. The person keeps control. The later Hand back starts no new turn.
- Test: `packages/agent-app/tests/computer-takeover-pause-906.test.ts::MUS-SPEC-14-906S: a takeover that outlasts the wait ends the run with the reason and leaves the person in control`
- Environment: Node test runner; no desktop or model needed.
- Known gaps: The expiry is driven by the sweep with a moved clock, not by waiting two hours for the timer.
- Evidence: UNVERIFIED

<a id="mus-spec-14-906t"></a>
#### MUS-SPEC-14-906T: Computer use that waits out a Take control pauses the run

- Precondition: The real computer domain with its lease endpoint and a stand-in pause; the muster_computer tools with a stand-in helper and lease client.
- Action: Ask the endpoint to park while the agent has control, during a pause for the person's own input, and during a Take control the person pressed. Then call click while the person holds control until the wait runs out, once with a pause that succeeds and once without.
- Expected result: Park pauses nothing while the agent has control or during a pause for the person's own input, and pauses the run during a Take control the person pressed. The click does nothing; when the pause succeeds it answers that Muster paused the run and to end the turn; otherwise it answers as before, to read the app again once they hand it back.
- Test: `packages/agent-app/tests/computer-takeover-pause-906.test.ts::MUS-SPEC-14-906T: computer use that waited out a Take control pauses the run, and a pause for the person's own input does not`
- Environment: Node test runner; no desktop needed.
- Known gaps: The server is called in-process, not over stdio, and no real helper or app is driven.
- Evidence: UNVERIFIED

<a id="mus-spec-14-1244a"></a>
#### MUS-SPEC-14-1244A: An Electron app is asked for its full tree once, before the first read

- Precondition: The enabler block of `src/native/computer-use-macos.swift` (between `BEGIN tree-enabler` and `END tree-enabler`) is compiled on its own with a stand-in accessibility layer that logs every call. The stand-in has an Electron app whose tree grows from 3 to 180 elements a moment after AXManualAccessibility is set, an AppKit app that refuses it, an older Chromium app that only takes AXEnhancedUserInterface, a Chromium app that already has AXEnhancedUserInterface on, and an Electron app whose tree never fills in.
- Action: Read each app as `snapshot()` does (prepare, then read), the Electron app twice.
- Expected result: The first call for the Electron app sets AXManualAccessibility, then waits (less than a second) until the tree has filled in, then reads. Its second read sets nothing, and it never gets AXEnhancedUserInterface. The AppKit app gets one refused AXManualAccessibility and nothing else, with no wait.
- Test: `packages/agent-app/tests/computer-use-tree-enabler.test.ts::MUS-SPEC-14-1244A: the first read of an Electron app sets AXManualAccessibility before reading, once per process, and waits for the tree`
- Environment: Node test runner with `swiftc` (macOS or Linux); skipped when `swiftc` is missing. No desktop and no real app.
- Known gaps: Real Chromium and Electron apps were not driven: whether a given app takes AXManualAccessibility and how long its tree takes to fill in were not measured on a real computer. AXManualAccessibility is left on, as screen readers leave it.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --test tests/computer-use-tree-enabler.test.ts; exit 0; 3 passed, 0 failed, 0 skipped; commit 74a156c0d4fd1b4d44f641fb37d16191c1f975ee

<a id="mus-spec-14-1244b"></a>
#### MUS-SPEC-14-1244B: Older Chromium gets AXEnhancedUserInterface back off, and a thin tree is noted

- Precondition: As 1244A.
- Action: Read the older Chromium app, the app with AXEnhancedUserInterface already on, and the Electron app whose tree never fills in (twice). Ask whether that app is still thin. End the helper.
- Expected result: The older Chromium app gets AXManualAccessibility (refused), a check of AXEnhancedUserInterface, then AXEnhancedUserInterface on; ending the helper turns it off, and that is the only thing ending does. The app that already had it on is neither set nor turned off. The app whose tree never fills in is set once, waited for ten steps of 100 ms once, and reported thin.
- Test: `packages/agent-app/tests/computer-use-tree-enabler.test.ts::MUS-SPEC-14-1244B: older Chromium gets AXEnhancedUserInterface, which is turned off again, and a tree that stays thin is noted`
- Environment: Node test runner with `swiftc` (macOS or Linux); skipped when `swiftc` is missing. No desktop and no real app.
- Known gaps: Chromium is found by its framework (Electron, the embedded framework, or a "<Name> Framework" with helper apps), not by asking the app. The thin-tree limit of 12 elements was not measured on real apps. A helper killed with SIGKILL leaves AXEnhancedUserInterface on in an older Chromium app until it quits.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --test tests/computer-use-tree-enabler.test.ts; exit 0; 3 passed, 0 failed, 0 skipped; commit 74a156c0d4fd1b4d44f641fb37d16191c1f975ee

<a id="mus-spec-14-1244c"></a>
#### MUS-SPEC-14-1244C: The shipped helper prepares each app before reading it

- Precondition: The source of `src/native/computer-use-macos.swift`.
- Action: Read `snapshot()`, the SIGTERM handler, the end of the input loop and the `state` command.
- Expected result: The first line of `snapshot()` prepares the app. The SIGTERM handler (Muster stops the helper with SIGTERM) and the end of input both call `restoreAll()` before exiting. A thin tree sets the `hint` that get_app_state shows.
- Test: `packages/agent-app/tests/computer-use-tree-enabler.test.ts::MUS-SPEC-14-1244C: the shipped helper prepares every app before it reads it and restores on SIGTERM and at the end of input`
- Environment: Node test runner; any platform.
- Known gaps: A check of the source, not of the built helper against a real app; the macOS CI build compiles it.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --test tests/computer-use-tree-enabler.test.ts; exit 0; 3 passed, 0 failed, 0 skipped; commit 74a156c0d4fd1b4d44f641fb37d16191c1f975ee

### Claude Code skills and commands (#729)


<a id="mus-spec-14-1232a"></a>
#### MUS-SPEC-14-1232A: A drag that can't reach the window in the background is refused, never reported as done

- Precondition: The shipped `dist/main/computer-mcp.cjs` runs over stdio with the stand-in helper (`tests/fixtures/computer-use/fake-helper.mjs`). The agent has read the app "Board". The stand-in then plays a Board window behind another window (`needsForeground`).
- Action: Call drag on Board. Then the window is in front again, and the same drag is called.
- Expected result: The first drag is an error. Its text starts "Couldn't drag: Board's window is behind other windows", says "Nothing was moved (needs_foreground)" and "Don't bring Board forward yourself". It never says "Done". The app is not read after it. The second drag answers "Done (drag)" and is not an error.
- Test: `packages/agent-app/tests/computer-use-906.test.ts::MUS-SPEC-14-1232A: a background drag that needs the window in front answers with a refusal, never Done`
- Environment: Node test runner; no desktop needed.
- Known gaps: The stand-in decides when a window is covered; what the native helper checks is 1232B. Muster never brings a window forward by itself, in Full access too, so the agent can only work another way or ask the person. The chat shows the failure in the step's existing error row; there is no new control to bring the window forward.
- Evidence: local; cd packages/agent-app && node --max-old-space-size=1024 --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/computer-use-906.test.ts tests/computer-mcp.test.ts tests/resource-errors.test.ts tests/device-noun.test.ts tests/design-tokens.test.ts; exit 0; 24 passed, 0 failed, 9 skipped; commit c8cb13c24a1e1bcc13172b778832760fe5aac4de

<a id="mus-spec-14-1232b"></a>
#### MUS-SPEC-14-1232B: The helper posts nothing for a drag where the app has no window in front

- Precondition: As 721E. The fixture app is open with its one window.
- Action: Read the app for its window frame. Drag from a point to the right of the window to a point further right.
- Expected result: The drag is an error that starts "Couldn't drag: MusterFixture has no window where the drag starts". The fixture logs no mouse event from it.
- Test: `packages/agent-app/tests/computer-use-906.test.ts::MUS-SPEC-14-1232B: the helper posts nothing for a drag where the app has no window in front and answers needs_foreground`
- Environment: As 906A (macOS with Accessibility granted; skipped elsewhere).
- Known gaps: The helper refuses a drag that does not start on a slider when, at its start or its end, the top window on screen belongs to another app, or the app has no window under its start. Only the "no window" half is staged here: covering the fixture with another app's window in CI is not reliable. Sliders keep their accessibility fallback and are never refused. A drag over a window of the same app that is not the key window is still posted.
- Evidence: UNVERIFIED: macOS with Accessibility only; skipped on Linux, runs in the macOS verify job

<a id="mus-spec-14-729a"></a>
#### MUS-SPEC-14-729A: Claude Code skills and commands are listed in the picker

- Precondition: A temporary HOME with ~/.claude/skills/foo/SKILL.md, ~/.claude/commands/bar.md (argument hint `<flow>`), ~/.claude/commands/fe/comp.md, a ~/.claude/skills/synced folder that holds no SKILL.md, and a project folder with its own .claude/skills/house-style and .claude/commands/ship.md.
- Action: List skills for the project folder.
- Expected result: foo (skill, "Formats the release notes"), bar (command, argument hint `<flow>`) and fe:comp (command) are listed with provenance `~/.claude` and their Claude Code kind. Nothing from the synced folder is listed.
- Test: `packages/agent-app/tests/claude-skills-729.test.ts::the skills picker lists Claude Code skills and commands from ~/.claude with their descriptions, nested commands as fe:comp, and skips folders that are not skills`
- Environment: Node test runner; the real agent service, provider, Claude Code lane and adapter, with a fake `claude` executable that replays the command it was given and answers; a temporary HOME; no network.
- Known gaps: Plugin-provided Claude Code skills come through the plugin inventory, not this scan.
- Evidence: UNVERIFIED

<a id="mus-spec-14-729b"></a>
#### MUS-SPEC-14-729B: A picked command runs as a real Claude Code slash command

- Precondition: As 729A, and a chat on a Claude Code model in the project folder.
- Action: Pick bar and send `/bar the login flow`.
- Expected result: Claude Code is launched with the message `/bar the login flow` and `--replay-user-messages`; Muster does not inline the command body as well. The transcript gets one tool row "Ran /bar the login flow" that opens to the expanded body, followed by the answer.
- Test: `packages/agent-app/tests/claude-skills-729.test.ts::a picked command on a Claude Code chat is sent as /bar with the request as its arguments, Claude Code expands it, and the transcript shows "Ran /bar the login flow"`
- Environment: Node test runner; the real agent service, provider, Claude Code lane and adapter, with a fake `claude` executable that replays the command it was given and answers; a temporary HOME; no network.
- Known gaps: A steer into a running turn, a turn with images and a turn resumed from a fork summary inline the expansion instead. Only the first picked Claude Code entry runs natively.
- Evidence: UNVERIFIED

<a id="mus-spec-14-729c"></a>
#### MUS-SPEC-14-729C: User entries everywhere, folder entries only in their folder

- Precondition: As 729A, plus a second folder.
- Action: List skills for both folders, then send the project folder's command from a chat in the other folder.
- Expected result: foo, bar and fe:comp show in both folders; ship and house-style only in the project folder. The cross-folder send is refused as outside the chat's allowed skill roots.
- Test: `packages/agent-app/tests/claude-skills-729.test.ts::~/.claude entries show in every folder; a folder's .claude skills and commands only in that folder`
- Environment: Node test runner; the real agent service, provider, Claude Code lane and adapter, with a fake `claude` executable that replays the command it was given and answers; a temporary HOME; no network.
- Known gaps: None.
- Evidence: UNVERIFIED

<a id="mus-spec-14-729d"></a>
#### MUS-SPEC-14-729D: A turned-off command leaves the picker and cannot be sent

- Precondition: As 729A.
- Action: Turn bar off in Skills & plugins for the user, list skills, then send with its id.
- Expected result: bar is no longer listed and the send is refused with "The /bar command is disabled here".
- Test: `packages/agent-app/tests/claude-skills-729.test.ts::a command turned off in Skills & plugins leaves the picker and a send that still names it is refused`
- Environment: Node test runner; the real agent service, provider, Claude Code lane and adapter, with a fake `claude` executable that replays the command it was given and answers; a temporary HOME; no network.
- Known gaps: None.
- Evidence: UNVERIFIED

<a id="mus-spec-14-729e"></a>
#### MUS-SPEC-14-729E: Connector and plugin tool calls draw the plugin's logo

- Precondition: A chat whose plugin inventory has GitHub, Slack, Google Drive, Figma and Notion plugins, each with its own logo.
- Action: The transcript shows tool calls from the servers the coding clients and Claude Code report: `mcp__codex_apps__github`, `mcp__codex_apps__slack`, `codex_apps` with `google_drive.list_drives`, `plugin_figma_figma`, `claude_ai_Notion`, plus the built-in `mcp__node_repl` and `muster_browser`.
- Expected result: Each connector or plugin row draws its plugin's own logo and reads "<Plugin> / <tool>" ("GitHub / create pull request", "Slack / read channel", "Google Drive / list drives", "Notion / search"), with no server plumbing on the row. The REPL and browser rows keep their generic glyphs.
- Test: `packages/agent-app/tests/claude-skills-729-components.tsx::tool rows from connector and plugin servers draw that plugin's logo and read the tool, under every name the coding clients give them`
- Environment: Real ToolCard in a DOM suite (linkedom); fake app bridge whose plugin inventory carries image logos; no network. The name resolution behind it is also unit-tested in `tests/claude-skills-729.test.ts`.
- Known gaps: Theme-specific CSS is not evaluated by linkedom; screenshots in both themes cover it.
- Evidence: UNVERIFIED

<a id="mus-spec-14-729f"></a>
#### MUS-SPEC-14-729F: The `/` picker shows Claude Code commands as commands

- Precondition: A Claude Code chat whose skill list holds the command bar (argument hint `<flow>`, "Reviews a flow"), the Claude Code skill foo and a personal skill review.
- Action: Type `/`.
- Expected result: /bar sits under Commands after the built-in commands, with the Claude Code badge, the slash-command glyph and "<flow> · Reviews a flow". foo and review stay under Skills, foo badged Claude Code and review Personal; bar is not listed twice.
- Test: `packages/agent-app/tests/claude-skills-729-components.tsx::the / picker lists a Claude Code command as /name under Commands with a Claude Code badge and its argument hint`
- Environment: Real Composer, ToolCard and McpServers in a DOM suite (linkedom); fake app bridge with a plugin inventory carrying image icons; no network.
- Known gaps: Not checked in the New chat screen, which uses the same helpers.
- Evidence: UNVERIFIED

<a id="mus-spec-14-729g"></a>
#### MUS-SPEC-14-729G: Transcript tool rows show the plugin's own icon and name

- Precondition: A GitHub plugin and a Figma plugin with image icons.
- Action: Render tool rows from `mcp__codex_apps__github` (search_issues), `codex_apps` (figma.get_screenshot), postgres (run_query) and a failed `plugin_figma_figma` (get_metadata).
- Expected result: The GitHub and Figma rows show their logos and read "GitHub / search issues", "Figma / get screenshot" and "Figma / get metadata", with the raw server and tool in the tooltip. postgres keeps the thin glyph and its raw name.
- Test: `packages/agent-app/tests/claude-skills-729-components.tsx::MCP tool rows show the providing plugin mark; built-in servers keep the generic glyph`
- Environment: Real Composer, ToolCard and McpServers in a DOM suite (linkedom); fake app bridge with a plugin inventory carrying image icons; no network.
- Known gaps: Pixel rendering and both themes are checked from screenshots, not in this suite.
- Evidence: UNVERIFIED

<a id="mus-spec-14-729h"></a>
#### MUS-SPEC-14-729H: A picked Claude Code skill runs natively too

- Precondition: As 729B.
- Action: Pick foo and send `Draft the notes $foo`.
- Expected result: Claude Code is launched with `/foo Draft the notes`. The tool row reads "Used foo skill" and opens to the skill body.
- Test: `packages/agent-app/tests/claude-skills-729.test.ts::a picked Claude Code skill on a Claude Code chat is invoked by name too and reads "Used foo skill"`
- Environment: Node test runner; the real agent service, provider, Claude Code lane and adapter, with a fake `claude` executable that replays the command it was given and answers; a temporary HOME; no network.
- Known gaps: As 729B.
- Evidence: UNVERIFIED

<a id="mus-spec-14-729i"></a>
#### MUS-SPEC-14-729I: Other chats get the command inlined

- Precondition: As 729A, and a chat on a model that does not run Claude Code.
- Action: Pick fe:comp and send `/fe:comp Button tailwind`.
- Expected result: Claude Code is not launched. The request carries "Selected command: /fe:comp" and the expansion "Build the Button component with tailwind styling." inside command-instructions.
- Test: `packages/agent-app/tests/claude-skills-729.test.ts::the same command on a chat that does not run Claude Code gets its expansion inlined, with numbered arguments filled`
- Environment: Node test runner; the real agent service, provider, Claude Code lane and adapter, with a fake `claude` executable that replays the command it was given and answers; a temporary HOME; no network.
- Known gaps: None.
- Evidence: UNVERIFIED

<a id="mus-spec-14-729j"></a>
#### MUS-SPEC-14-729J: A picked command becomes a `/bar` chip and is sent with it

- Precondition: As 729F.
- Action: Pick /bar from the picker and press Send.
- Expected result: The chip reads `/bar` (kind skill), the picker closes, and chat.send carries the command's id.
- Test: `packages/agent-app/tests/claude-skills-729-components.tsx::picking /bar inserts a chip that reads /bar and sends the command structurally`
- Environment: Real Composer, ToolCard and McpServers in a DOM suite (linkedom); fake app bridge with a plugin inventory carrying image icons; no network.
- Known gaps: None.
- Evidence: UNVERIFIED

<a id="mus-spec-14-729k"></a>
#### MUS-SPEC-14-729K: A hand-typed `/bar` is recognised

- Precondition: As 729F.
- Action: Type `/bar the signup flow` and send; then type `/status now`.
- Expected result: The chip reads `/bar`; the send text is `/bar the signup flow` with the command's id. `/status` is drawn as the built-in command.
- Test: `packages/agent-app/tests/claude-skills-729-components.tsx::a hand-typed /bar is recognised as the Claude Code command and sent with it; a built-in /status keeps its own meaning`
- Environment: Real Composer, ToolCard and McpServers in a DOM suite (linkedom); fake app bridge with a plugin inventory carrying image icons; no network.
- Known gaps: A Claude Code command named like a built-in (for example review) is only reachable by picking it.
- Evidence: UNVERIFIED

<a id="mus-spec-14-729l"></a>
#### MUS-SPEC-14-729L: Connectors & MCP rows and chips show the plugin's icon

- Precondition: A GitHub plugin (server and app) and a Figma plugin with image icons; user MCP servers github and postgres.
- Action: Open the + menu, then pick github.
- Expected result: github, GitHub and figma show their logos; postgres keeps the server glyph. The `@mcp:github` chip leads with the GitHub logo.
- Test: `packages/agent-app/tests/claude-skills-729-components.tsx::Connectors & MCP rows carry the plugin mark: a plugin server, its app and a user server named after the plugin`
- Environment: Real Composer, ToolCard and McpServers in a DOM suite (linkedom); fake app bridge with a plugin inventory carrying image icons; no network.
- Known gaps: None.
- Evidence: UNVERIFIED

<a id="mus-spec-14-729m"></a>
#### MUS-SPEC-14-729M: Settings › MCP servers shows the plugin's icon

- Precondition: As 729L.
- Action: Open Settings › MCP servers.
- Expected result: github shows the GitHub logo and postgres a neutral server tile, each with the health dot in its corner.
- Test: `packages/agent-app/tests/claude-skills-729-components.tsx::Settings › MCP servers shows each server with its plugin mark or a neutral tile, with the health dot on the mark`
- Environment: Real Composer, ToolCard and McpServers in a DOM suite (linkedom); fake app bridge with a plugin inventory carrying image icons; no network.
- Known gaps: None.
- Evidence: UNVERIFIED

<a id="mus-spec-14-729n"></a>
#### MUS-SPEC-14-729N: The `/` picker reads the chat's own folder

- Precondition: A chat in a folder whose `.claude/commands` holds `deploy.md`; the skills list was already loaded without that folder (at start-up, from Skills & plugins or from another chat).
- Action: Type `/` in that chat's composer.
- Expected result: The picker asks for this chat's folder and lists `/deploy` under Commands. The New chat screen does the same for its selected folder.
- Test: `packages/agent-app/tests/claude-skills-729-components.tsx::opening / in a folder chat lists that folder's .claude commands even when skills were already loaded for another scope`
- Environment: Real Composer and store in a DOM suite (linkedom); fake app bridge whose skill list depends on the folders asked for; no network.
- Known gaps: The New chat screen is covered by the dogfood pass, not by this suite.
- Evidence: UNVERIFIED

<a id="mus-spec-14-729o"></a>
#### MUS-SPEC-14-729O: A skill installed for both clients is listed once

- Precondition: `foo` has the same `SKILL.md` under `~/.agents/skills` and `~/.claude/skills`; `twin` exists in both with different content.
- Action: List skills; send `$foo the notes` on a Claude Code chat with the listed `foo`.
- Expected result: `foo` is listed once, as the Claude Code skill, and Claude Code receives `/foo the notes`. Both `twin` entries stay listed.
- Test: `packages/agent-app/tests/claude-skills-729.test.ts::a skill installed for both clients (~/.agents/skills and ~/.claude/skills, same SKILL.md) is listed once, as the Claude Code skill; a same-named but different skill stays listed twice`
- Environment: Real service, provider adapter, router Claude Code lane and Claude Code adapter with a fake `claude` executable and a temporary home; no network.
- Known gaps: None.
- Evidence: UNVERIFIED

<a id="mus-spec-14-729p"></a>
#### MUS-SPEC-14-729P: A command row reads like the command that was typed

- Precondition: A Claude Code chat whose transcript has the row for `/bar the login flow`, run from the folder's `.claude/commands/bar.md`.
- Action: Look at the row, hover it, then open it.
- Expected result: The row reads "Ran /bar the login flow" with the same slash glyph the picker uses. Hovering shows the command's source and file. Opened, it shows `/bar the login flow`, the expansion under "Expanded prompt", and a Source entry; the arguments are not repeated as raw JSON.
- Test: `packages/agent-app/tests/claude-skills-729-components.tsx::a "Ran /bar" row reads like the typed command, carries the slash glyph and says where the command came from`
- Environment: Real ToolCard in a DOM suite (linkedom) with a recorded command row; no network.
- Known gaps: A skill row keeps the "Used foo skill" wording and the skill glyph.
- Evidence: UNVERIFIED

<a id="mus-spec-14-729q"></a>
#### MUS-SPEC-14-729Q: A large plugin logo still shows

- Precondition: An installed plugin whose manifest logo is a raster file over the 256 KB icon budget (Computer Use ships a 923 KB, 1024px PNG), and an MCP server with the plugin's name.
- Action: Open Skills & plugins (Plugins and MCP tabs), the composer's connector menu, and a transcript with one of the server's tool calls.
- Expected result: Every one of those places shows the plugin's own logo, scaled to 128px, not a "CU" monogram. Raster logos up to 8 MB and 4096px are scaled; anything larger, or a logo that cannot be decoded, still falls back to the monogram. SVG logos keep their own budget and are never rasterised.
- Test: `packages/agent-app/tests/claude-skills-729.test.ts::a plugin whose logo file is over the icon budget (Computer Use ships a 900 KB, 1024px PNG) still shows its logo, scaled down, in Skills & plugins and on its MCP server`
- Environment: Real agent service and plugin discovery against a temporary ~/.codex plugin cache with a 1 MB PNG. The test uses a stand-in scaler; 732K runs the app's real downscaler on Electron's nativeImage. Live check in an isolated Muster instance with the real Computer Use plugin.
- Known gaps: The Node test checks the scaled logo on the plugin and on its MCP server mark; drawing those marks on rows is 729E, 729G, 729L and 729M. The 4096px dimension limit has no fixture (a valid PNG that size is too large to build in the test). The rejection paths are covered: a raster over 8 MB, one the scaler cannot decode, and an SVG over its own budget all keep the monogram, and only the decodable raster reaches the scaler.
- Evidence: UNVERIFIED

<a id="mus-spec-14-729r"></a>
#### MUS-SPEC-14-729R: A connector app reads by name, never by id

- Precondition: An installed remote connector plugin (Atlassian) whose only app is named by its opaque id, `app-6a83901dde988191b3f3cefdcc19acfa`, and which ships no logo.
- Action: Open the composer's + menu, pick the app under Connectors & MCP, then send.
- Expected result: The row reads "Atlassian" with the App badge, the plugin's description ("Jira, Confluence, Loom, & more") and the plugin's mark (its logo once MUS-SPEC-14-729S has cached it, else its monogram). The chip and the message the agent gets read `@app:Atlassian`; the raw id appears nowhere. Apps with real names keep them.
- Test: `packages/agent-app/tests/claude-skills-729-components.tsx::an app known only by an opaque id reads as its plugin in the + menu, on its chip and in the message the agent gets`
- Environment: Real Composer in a DOM suite (linkedom); fake app bridge whose plugin inventory includes the Atlassian app; no network.
- Known gaps: None.
- Evidence: UNVERIFIED

<a id="mus-spec-14-729s"></a>
#### MUS-SPEC-14-729S: A remote plugin without a logo file still shows its logo

- Precondition: An installed remote plugin (Atlassian, `app-6a83901dde988191b3f3cefdcc19acfa@openai-curated-remote`) whose manifest has no `logo` or `composerIcon` and whose cache folder has no images, while Codex's `plugin/list` gives it `composerIconUrl` and `logoUrlDark`.
- Action: Start Muster, wait for the background refresh (20 s after launch), then open the + menu, Skills & plugins, Settings › MCP servers and a transcript with one of its tool calls.
- Expected result: Every one of those places shows Atlassian's logo, with the dark variant in the dark theme, and an open menu redraws when the logo arrives. Only absolute https URLs are fetched, at most 2 MB each; the bytes must be a PNG, JPEG, GIF, WebP or safe SVG, and then go through the same checks and scaling as a logo file on disk. Plugins that are not installed are skipped. Logos are kept under the data dir and shown offline; the list is read again after a week (after six hours when a try failed). A plugin with no usable logo keeps its monogram.
- Test: `packages/agent-app/tests/claude-skills-729.test.ts::an installed remote plugin with no logo on disk (Atlassian) shows the logo Codex lists for it, kept in a local cache; unsafe or non-image downloads keep the monogram`
- Environment: Real agent service and plugin discovery against a temporary ~/.codex plugin cache; an injected `plugin/list` answer and fetch stand in for the Codex app-server and the CDN. Live check in an isolated Muster instance against the real Codex app-server and the installed Atlassian plugin.
- Known gaps: Needs a working Codex CLI (on PATH or bundled with a desktop app) to read `plugin/list`; without one, plugins with no logo file keep their monogram.
- Evidence: UNVERIFIED

<a id="mus-spec-14-729t"></a>
#### MUS-SPEC-14-729T: A marketplace plugin without a logo borrows its brand's logo

- Precondition: A Claude marketplace source lists plugins `linear`, `gitlab` and `firebase` with no logo in their manifests or folders, and Codex's `plugin/list` has `linear@openai-curated-remote` (and the others) with a logo, not installed.
- Action: Open Skills & plugins › Discover and wait a few seconds.
- Expected result: Linear, GitLab and Firebase show their logos, the open screen redraws when they arrive, and an MCP server those plugins bring carries the same mark. Only plugin packages are matched, by their exact name, and only against catalogs whose marketplace is `openai-*`; a name only a third-party catalog lists, and a skill of the same name, keep their monogram. Each name is looked up once and cached with the logos of MUS-SPEC-14-729S (same https, size and image checks, refreshed weekly); names asked for before the first refresh ride along with it, later ones get one short coalesced lookup.
- Test: `packages/agent-app/tests/claude-skills-729.test.ts::a marketplace plugin with no logo (the Claude marketplace’s linear) shows the logo an OpenAI catalog lists under the same name; other marketplaces, other names and skills keep their monogram`
- Environment: Real agent service, a local Claude marketplace and skills folder as sources; an injected `plugin/list` answer and fetch stand in for the Codex app-server and the CDN. DOM check `tests/claude-skills-729-components.tsx` for the open screen redrawing. Live check in an isolated Muster instance against the real Claude marketplace and Codex catalog.
- Known gaps: A plugin whose name differs from its brand's catalog entry (discord, telegram, context7, terraform today) keeps its monogram; so do plugins no catalog lists with a logo.
- Evidence: UNVERIFIED

<a id="mus-spec-14-729u"></a>
#### MUS-SPEC-14-729U: An open + menu picks up a newly cached logo

- Precondition: The + menu is open and lists Atlassian under Connectors & MCP with its monogram.
- Action: The background refresh of MUS-SPEC-14-729S caches Atlassian's logo and the runtime sends `pluginIconsChanged`.
- Expected result: Plugins are read again once; the menu stays open and the Atlassian row now shows the logo.
- Test: `packages/agent-app/tests/claude-skills-729-components.tsx::an open + menu redraws Atlassian with its logo when the background refresh caches it`
- Environment: Real Composer and PluginsScreen in a DOM suite (linkedom); fake app bridge that replays a `pluginIconsChanged` event; no network.
- Known gaps: Pixel rendering and both themes are checked from screenshots, not in this suite.
- Evidence: UNVERIFIED

<a id="mus-spec-14-729v"></a>
#### MUS-SPEC-14-729V: An open Skills & plugins screen picks up a borrowed logo

- Precondition: Skills & plugins › Discover is open and shows the Claude marketplace's linear card with its monogram.
- Action: MUS-SPEC-14-729T caches Linear's logo and the runtime sends `pluginIconsChanged`.
- Expected result: The catalog is read again once and the Linear card shows the logo without leaving the screen.
- Test: `packages/agent-app/tests/claude-skills-729-components.tsx::an open Skills & plugins screen redraws Linear with the logo borrowed from the OpenAI catalog when it is cached`
- Environment: Real Composer and PluginsScreen in a DOM suite (linkedom); fake app bridge that replays a `pluginIconsChanged` event; no network.
- Known gaps: Pixel rendering and both themes are checked from screenshots, not in this suite.
- Evidence: UNVERIFIED

<a id="mus-spec-14-729w"></a>
#### MUS-SPEC-14-729W: The New chat + menu lists connectors with their marks

- Precondition: A user MCP server named after an installed plugin (github), a server no plugin brings (postgres), and plugins that bring a server (figma) and an app known only by an opaque id (Atlassian).
- Action: Open the + menu on the New chat screen, then pick the Atlassian row.
- Expected result: A Connectors & MCP section lists github, postgres, GitHub, figma and Atlassian, in that order. A server a plugin already brings is not listed twice. github and figma show their plugin logos, postgres shows the generic server glyph, and each row has an MCP or App badge. Picking Atlassian closes the menu and inserts an `@app:` chip that wears the Atlassian mark and puts `@app:Atlassian` in the draft.
- Test: `packages/agent-app/tests/claude-skills-729-components.tsx::the New chat + menu lists MCP servers and plugin apps with their marks, and a pick inserts the connector chip`
- Environment: Real NewChatScreen in a DOM suite (linkedom); fake app bridge answering `mcp.servers.list` and `plugins.inventory`; no network.
- Known gaps: Pixel rendering and both themes are checked from screenshots, not in this suite.
- Evidence: UNVERIFIED

<a id="mus-spec-14-732a"></a>
#### MUS-SPEC-14-732A: A command file swapped for a link after it is checked is not read through it

- Precondition: `~/.claude/commands/swap.md` exists, and a file outside the commands folder holds a secret.
- Action: Between the last containment check and the read, the command file is replaced by a symlink to the secret (the test swaps it when the path is resolved for the second time). Then the picker lists commands and a run attaches `swap`.
- Expected result: Neither the picker nor the attached command ever contains the secret: the file is opened without following a link and must still be the file that passed the check. An untouched command still reads normally.
- Test: `packages/agent-app/tests/claude-skills-729.test.ts::a command file swapped for a symlink right after it is checked is not read through the link, in the picker or when a run attaches it`
- Environment: Real discovery and attachment against a temporary home; `fs.promises.realpath` wrapped to swap the file at that moment.
- Known gaps: Swapping a parent folder for a link is closed by 732I on macOS (O_NOFOLLOW_ANY) and Linux (the kernel's path for the opened file must be the checked one; without /proc the read is refused). Windows opens with the containment and same-file checks only; creating a link there needs admin rights or Developer Mode.
- Evidence: UNVERIFIED

<a id="mus-spec-14-732b"></a>
#### MUS-SPEC-14-732B: A logo redirect to plain http is never followed

- Precondition: Two installed remote plugins with no logo on disk: one's logo URL redirects to an `http:` URL, the other's redirects (relative Location) to another https URL.
- Action: The background logo refresh runs.
- Expected result: No request is ever made over http. The plugin behind the http redirect keeps its monogram; the https-redirected one shows its logo.
- Test: `packages/agent-app/tests/claude-skills-729.test.ts::a logo URL that redirects to plain http is never fetched over http; an https to https redirect still brings the logo`
- Environment: Real service and refresh; a fake fetch that follows redirects itself unless asked for `redirect: 'manual'`, as fetch does; no network.
- Known gaps: None.
- Evidence: UNVERIFIED

<a id="mus-spec-14-732c"></a>
#### MUS-SPEC-14-732C: An entry Claude Code would not reach by its name runs as picked

- Precondition: A personal and a project command both named `bar`; a personal skill and a personal command both named `foo`. Claude Code runs a skill over a command of the same name, and a personal entry over a project's.
- Action: On a Claude Code chat, send with each of the four entries picked.
- Expected result: The project `bar` and the `foo` command are inlined with their own text filled in, never sent as `/bar` or `/foo`. The personal `bar` and the `foo` skill, which Claude Code does reach, are still sent as `/bar the API` and `/foo the notes`.
- Test: `packages/agent-app/tests/claude-skills-729.test.ts::an entry Claude Code would not reach by its name (a project command under a personal one, a command under a same-named skill) runs as picked, inlined, not as /name`
- Environment: Real service, provider adapter and router Claude lane with a fake `claude` executable; temporary home and folder.
- Known gaps: Enterprise-managed and plugin-namespaced entries are not listed by Muster, so they are not ranked.
- Evidence: UNVERIFIED

<a id="mus-spec-14-732d"></a>
#### MUS-SPEC-14-732D: A linked .claude/skills folder still runs its skills natively

- Precondition: A folder with `.agents/skills/shared-notes/SKILL.md`, and `.claude/skills` a symlink to `.agents/skills`.
- Action: List the folder's skills, then send `the notes $shared-notes` with it picked on a Claude Code chat.
- Expected result: The skill is listed once, as a Claude Code skill, and Claude Code receives `/shared-notes the notes`.
- Test: `packages/agent-app/tests/claude-skills-729.test.ts::a folder whose .claude/skills is a link to its .agents/skills lists the skill as Claude Code's and a Claude Code run invokes it by name`
- Environment: Real service and Claude lane with a fake `claude` executable; temporary folder.
- Known gaps: None.
- Evidence: UNVERIFIED

<a id="mus-spec-14-732e"></a>
#### MUS-SPEC-14-732E: A failed logo download is retried after six hours

- Precondition: An installed remote plugin with no logo on disk whose listed logo URL answers 503.
- Action: Launch three times: at the start, one hour later (the URL now serves the logo), and seven hours later.
- Expected result: The first launch tries the download once. One hour later nothing is tried again and the monogram stays. Seven hours later the download is tried again, the app is told the marks changed, and the plugin shows its logo.
- Test: `packages/agent-app/tests/claude-skills-729.test.ts::a logo download that fails is tried again after six hours, not a week later`
- Environment: Real service and refresh with an injected clock and fake fetch; no network.
- Known gaps: The 404 and non-image cases are covered by 729S's check that a fresh cache is not refreshed on every launch.
- Evidence: UNVERIFIED

<a id="mus-spec-14-732f"></a>
#### MUS-SPEC-14-732F: A logo that cannot be drawn falls back to the monogram

- Precondition: A tool row whose server's plugin has a logo, and a plugin mark with light and dark variants.
- Action: The browser reports an error loading the tool row's logo, then the dark variant, then the light one.
- Expected result: The tool row shows the plugin's monogram in place of the broken logo. After the dark variant fails, the light logo shows in both themes. After both fail, the monogram shows.
- Test: `packages/agent-app/tests/claude-skills-729-components.tsx::a logo the browser cannot draw falls back to the monogram on its row; a pair keeps the variant that still draws`
- Environment: Real ToolCard and PluginIcon in a DOM suite (linkedom); the error event is dispatched on the image.
- Known gaps: A real undecodable file is not decoded in this suite; screenshots cover the drawn result.
- Evidence: UNVERIFIED

<a id="mus-spec-14-732g"></a>
#### MUS-SPEC-14-732G: A typed /name shared by a skill and a command attaches the skill

- Precondition: A Claude Code chat with the personal Claude Code skill foo and a personal Claude Code command foo, the command listed first.
- Action: Type `/foo the notes` by hand (no pick) and send.
- Expected result: The `/foo` chip attaches the skill foo, the entry Claude Code itself runs for `/foo`, so the native `/foo` and the attached entry agree.
- Test: `packages/agent-app/tests/claude-skills-729-components.tsx::a hand-typed /foo, when a Claude Code skill and a command share the name, attaches the skill Claude Code would run`
- Environment: Real Composer in a DOM suite (linkedom); fake app bridge; no network.
- Known gaps: An explicit pick of the command is 732C (it is inlined, not sent as /foo).
- Evidence: UNVERIFIED

<a id="mus-spec-14-732h"></a>
#### MUS-SPEC-14-732H: A dark-only surviving logo does not vanish in light theme

- Precondition: A plugin mark with light and dark variants.
- Action: The browser reports an error loading the light variant.
- Expected result: The dark logo shows in dark theme only, and the light theme shows the monogram. A white dark-theme mark never sits on the light surface.
- Test: `packages/agent-app/tests/claude-skills-729-components.tsx::when only the dark-theme logo still draws, it shows in dark theme and the light theme gets the monogram`
- Environment: Real PluginIcon in a DOM suite (linkedom); the error event is dispatched on the image.
- Known gaps: linkedom does not apply the theme CSS; the classes that select one per theme are checked, and screenshots cover the drawn result.
- Evidence: UNVERIFIED

<a id="mus-spec-14-732i"></a>
#### MUS-SPEC-14-732I: A command folder swapped for a link while it is read is refused

- Precondition: `~/.claude/commands/team/review.md` and `~/.claude/commands/plain.md` exist, and an outside folder holds a `review.md` with a secret.
- Action: List and attach the untouched command. Then swap `team` for a link to the outside folder, with every containment check before and after still seeing the real folder, and list and attach again.
- Expected result: Untouched, `team:review` is listed and attaches with its own text. During the swap the secret never reaches the picker or a run, and `plain` still reads. macOS opens the file with O_NOFOLLOW_ANY; Linux refuses the read unless the kernel's path for the opened file is the checked one.
- Test: `packages/agent-app/tests/confined-read-729.test.ts::a command folder swapped for a link to an outside folder while it is read is refused, even if every check sees the folder restored`
- Environment: Real discovery and attachment against a temporary home; `realpath` and `lstat` wrapped so the checks see the folder restored while the open sees the link. Runs on macOS and, in CI, on Linux; skipped on Windows.
- Known gaps: Windows is not covered (see 732A).
- Evidence: UNVERIFIED

<a id="mus-spec-14-732j"></a>
#### MUS-SPEC-14-732J: A quoted command argument stays whole

- Precondition: `~/.claude/commands/fe/comp.md` reads `Build the $0 component with $1 styling.`
- Action: On a Codex route send `/fe:comp "Button primary" 'tailwind v4'`, then `/fe:comp "Button  primary" tailwind` (two spaces), then `/fe:comp "say /fe:comp now" tailwind`. On a Claude route send `/fe:comp "say /fe:comp now"  tailwind`.
- Expected result: The first run gets `Build the Button primary component with tailwind v4 styling.`: `$0` is `Button primary` and `$1` is `tailwind v4`, without quotes, as Claude Code splits them (0-based). The second keeps both spaces in `Button  primary`. The third gets `say /fe:comp now`: only the leading invocation is removed. Claude Code receives the fourth message exactly as typed.
- Test: `packages/agent-app/tests/claude-skills-729.test.ts::an inlined command keeps a quoted argument whole, splitting its arguments the way Claude Code does`
- Environment: Real agent service on a Codex route (inlined) and a Claude route (native); the prompt each fake coding client receives is checked.
- Known gaps: None known.
- Evidence: UNVERIFIED

<a id="mus-spec-14-732k"></a>
#### MUS-SPEC-14-732K: The real image scaler shrinks a large logo

- Precondition: An installed plugin whose logo is a 512px PNG of about 1 MB (over the 256 KB budget), and another whose logo is a PNG that cannot be decoded.
- Action: List the installed plugins with the app's own downscaler, as the Electron main process wires it.
- Expected result: The first plugin carries its logo as a 128×128 PNG within 256 KB; the undecodable one keeps the monogram.
- Test: `packages/agent-app/tests/large-logo-729.electron.ts::a plugin logo over the icon budget is scaled by the app's real image scaler and shown; one it cannot decode keeps the monogram`
- Environment: Runs inside Electron (`npm run test:electron`) with the real nativeImage and the real agent service against a temporary ~/.codex plugin cache.
- Known gaps: The 4096px limit has no fixture (see 729Q).
- Evidence: UNVERIFIED

<a id="mus-spec-14-398a"></a>
#### MUS-SPEC-14-398A: Marketplace cards show a concise source with full provenance available

- Precondition: A marketplace source is labelled Codex: local-marketplace and offers an uninstalled Notes plugin.
- Action: Open Skills & plugins and select Discover.
- Expected result: The Notes card shows local-marketplace with the full source label in its tooltip, and offers Install.
- Test: `packages/agent-app/tests/ui-sweep-dom.tsx::marketplace cards show the source name and keep full provenance in a tooltip`
- Environment: Node and linkedom with the real PluginsScreen and fixture bridge; no network.
- Known gaps: Real marketplace sources are not synced; layout is checked in the browser fixture.
- Evidence: UNVERIFIED

<a id="mus-spec-14-756a"></a>
#### MUS-SPEC-14-756A: A router chat that uses a connector keeps its sub-agents

- Precondition: A Codex route on a router model with no tool search; the Codex home's connector cache lists Figma, GitHub and Google Drive.
- Action: Send "Check the latest frames in my Figma file and spawn two sub-agents to review them", then "Now open a draft in Google Drive with the summary", then "Thanks, carry on". Separately, send a request that names no connector, and a Figma request and a plain request on a model with tool search.
- Expected result: Every launch turns sub-agents on. The first loads only Figma (`apps._default.enabled=false` plus Figma's id); the second adds Google Drive; the follow-up keeps both; GitHub never loads. A chat that names no connector loads none, and (#1323) a model with tool search loads only Figma too, or no connector when none is asked.
- Test: `packages/agent-app/tests/router-subagents-756.test.ts::a router chat that asks for Figma loads only the Figma connector and keeps sub-agents on, turn after turn`
- Environment: Node test runner; the real service and provider adapter with a fake Codex core; no network.
- Known gaps: A connector request Muster cannot match to a cached connector (an unknown name, or "Codex apps" in general) still loads the whole catalog, as before.
- Evidence: UNVERIFIED: the tool search leg changed in #1323

### Connector tool packs on demand (#1323)

<a id="mus-spec-14-1323a"></a>
#### MUS-SPEC-14-1323A: Connector tools wait until a chat needs them

- Precondition: An app-server route whose connector cache lists 18 connectors with 835 tools (about the measured catalog), on a model with tool search and on one without.
- Action: Send "Refactor the parser and spawn sub-agents for the tests", then "Check the latest frames in my Figma file", then "Thanks, carry on".
- Expected result: The first launch has connectors off (`features.apps=false`), so no connector schema rides on it, while sub-agents stay on and the muster_connectors lookup and its note are offered; Muster's part of the request stays under a twentieth of the 258k window, where the whole catalog alone is over it. The Figma message loads only Figma (46 tools); the follow-up keeps it.
- Test: `packages/agent-app/tests/connector-packs-1323.test.ts::with 835 connector tools enabled and none used, the first request carries no connector schema; a named connector brings only its own tools`
- Environment: Node test runner; the real service and provider adapter with a fake app-server core; no network. Tool counts and sizes are computed from the launch's overrides and the cached catalog.
- Known gaps: The request the app-server would build is modelled from its overrides, not captured from a real app-server.
- Evidence: UNVERIFIED

<a id="mus-spec-14-1323b"></a>
#### MUS-SPEC-14-1323B: A connector the chat used or named stays loaded after a restart

- Precondition: The same route on a model with tool search.
- Action: Send a message with an app link that matches no cached connector while the agent calls one Figma tool, then "Good, now tidy up the copy". In another chat, send "Open a draft in Google Drive with the summary", restart Muster, and send "and make the title shorter".
- Expected result: The unmatched link loads the catalog, as before; the next turn loads only Figma. After the restart the first turn loads only Google Drive.
- Test: `packages/agent-app/tests/connector-packs-1323.test.ts::a connector the chat used stays loaded, alone, and a chat that named one keeps it after a restart`
- Environment: Node test runner; the real service and provider adapter with a fake app-server core; no network.
- Known gaps: A connector used through the catalog is recognised by its tool name in the cache; a tool the cache does not list is not.
- Evidence: UNVERIFIED

<a id="mus-spec-14-1323c"></a>
#### MUS-SPEC-14-1323C: The agent loads a connector through the lookup

- Precondition: The same route on a model without tool search; the real muster_connectors tool host.
- Action: During the first turn ("Triage the open issues in our tracker") the agent calls find_connectors with "git" and load_connector with GitHub.
- Expected result: The first turn runs without connectors. find_connectors lists GitHub by name, id and one-line description, and no unmatched connector; load_connector answers that GitHub (91 tools) is loaded. When the turn completes Muster starts one more turn itself, saying the connector is loaded, with only GitHub loaded and sub-agents on, and no further turn.
- Test: `packages/agent-app/tests/connector-packs-1323.test.ts::the agent finds and loads a connector through the lookup, and its next turn starts with only that connector’s tools`
- Environment: Node test runner; the real service, provider adapter and tool host over loopback HTTP with a fake app-server core; no network.
- Known gaps: The connector reaches the agent on the next turn, not the same one: the app-server reads its tool list when a session starts.
- Evidence: UNVERIFIED

<a id="mus-spec-14-1323d"></a>
#### MUS-SPEC-14-1323D: The lookup refuses what it cannot load

- Precondition: A catalog of the 18 connectors and a fresh connector record.
- Action: Load an unknown name, list with an empty catalog, load Figma twice, then read the loads back; read connector needs from a chat history; build a run with the lookup for the two other lanes.
- Expected result: An unknown name and an empty catalog give tool errors; the second Figma load says it is already loaded; Figma is reported once as loaded during the turn. History counts Slack (named), Linear (loaded) and Stripe (a used tool), and nothing from prose or an assistant reply. A run carrying the lookup may still go to the Messages lane, and neither that lane nor the coding-CLI lane gets the lookup server or its note.
- Test: `packages/agent-app/tests/connector-packs-1323.test.ts::the lookup refuses an unknown connector and says when one is already loaded; history counts names, uses and loads; other lanes never get it`
- Environment: Node test runner; pure functions.
- Known gaps: None.
- Evidence: UNVERIFIED

### Muster office skills (#772-#775)

<a id="mus-spec-14-772b"></a>
#### MUS-SPEC-14-772B: Muster's home keeps the person's skills and plugins but not another app's office ones

- Precondition: A person's home with skills (their own, a pdf and a docx skill, .system) and a plugin cache where one marketplace has documents, pdf and another plugin. Muster's home still has the old whole-folder links for skills and plugins.
- Action: Prepare Muster's home; remove one of the person's skills and add another; prepare again; prepare a home whose source has no skills folder.
- Expected result: skills and plugins become real folders. The person's own skill, .system, plugins/data, a marketplace with no office plugin and the other plugin are links. The docx skill and the documents and pdf plugins are not linked in. documents, spreadsheets, presentations and pdf are Muster's own copies. The person's home is unchanged. A removed skill disappears and a new one appears. A source with no skills folder still gets Muster's four skills.
- Test: `packages/agent-app/tests/office-skills-772.test.ts::Muster's home links the person's own skills and plugins but not another app's office ones, and installs Muster's`
- Environment: Node test runner; temp folders.
- Known gaps: When a chat runs in the person's own home (shared-home mode or a Keychain sign-in), their office skills stay visible; the note still points at Muster's and says they win. The plugins' enabled entries in the shared config are left as they are; the coding client finds no plugin to load. Not run against a real coding client here.
- Evidence: UNVERIFIED

<a id="mus-spec-14-772c"></a>
#### MUS-SPEC-14-772C: Agent chats get the office tools and a note that names Muster's skills

- Precondition: The office domain with a stub context.
- Action: Ask for run options for a plan chat and an agent chat; strip the note for the Messages route; check whether a Full access router chat with the office server may stay on its route.
- Expected result: A plan chat gets nothing. An agent chat gets mcp_servers.muster_office with its chat id and a timeout of at least 10 minutes, and a note naming the four skill files in the shipped skills folder that says they take precedence. Each skill has a name, a description, mentions office_setup and office_render, and names no other product or Python. The Messages route drops the note and the server, and the chat may stay on its route.
- Test: `packages/agent-app/tests/office-skills-772.test.ts::agent chats get the muster_office server and a note naming Muster's skills; router chats are not forced off their route`
- Environment: Node test runner.
- Known gaps: OpenCode and Grok get the server through the same overrides but are not checked here.
- Evidence: UNVERIFIED

<a id="mus-spec-14-772d"></a>
#### MUS-SPEC-14-772D: The office libraries resolve from an agent script's own working folder

- Precondition: Office libraries linked from the checkout into a temp Muster data folder; a script folder with a space in its path and no node_modules.
- Action: Run an ES module that imports all six libraries and a CommonJS script that requires five of them with the command office_setup returns; add a project copy of jszip and import it; remove the libraries.
- Expected result: Both scripts load every library. The project's own jszip wins over Muster's. Remove deletes Muster's links and leaves the checkout's packages alone.
- Test: `packages/agent-app/tests/office-skills-772.test.ts::the office libraries resolve from an agent script's own working folder, by import and by require`
- Environment: Node test runner; node stands in for Muster's Electron-as-Node.
- Known gaps: Not run inside the coding client's sandbox on a packaged build.
- Evidence: UNVERIFIED

### Choosing Muster's or an installed version (#776)

For each plugin Muster ships (documents, spreadsheets, presentations, PDF, visualize, computer use) the person picks Muster's version, an installed one or none. Only the chosen one is loaded into a chat's home.

<a id="mus-spec-14-776a"></a>
#### MUS-SPEC-14-776A: Every plugin Muster ships lists Muster's version next to installed ones

- Precondition: Another app's plugin cache with documents, pdf and visualize plugins (two marketplaces), the person's own docx and pdf skills, and Muster's shipped skills.
- Action: List the plugin choices through the extensions domain.
- Expected result: Documents, spreadsheets, presentations, PDF, visualize and computer use are listed. Each has Muster's version (name, source, version, path) and every installed version found, each with name, source, version and path. No choice was made, so each with a Muster version is set to Muster's. Nothing found is run: the folders are only read.
- Test: `packages/agent-app/tests/plugin-choice-776.test.ts::with another app's plugin cache and Muster's built-ins, every plugin lists Muster's version next to the installed one`
- Environment: Node test runner; temp folders; the real extensions domain in an agent service.
- Known gaps: Only the coding client's home is searched (skills and plugins/cache); skills under ~/.agents/skills are not offered as an installed version.
- Evidence: UNVERIFIED

<a id="mus-spec-14-776b"></a>
#### MUS-SPEC-14-776B: Choosing a version links only that one into the chat's home

- Precondition: The same person's home and Muster's home prepared for a chat.
- Action: Choose the installed documents plugin, then the installed pdf skill, prepare the home the way a turn does; then choose Muster's for both and prepare again; then choose off for spreadsheets.
- Expected result: With installed chosen, the installed documents plugin is linked and Muster's documents skill is gone from the home; the other app's docx skill stays out; the pdf skill link points at the person's pdf skill. With Muster's chosen, Muster's copies are back and neither installed one is linked. Off leaves both out. The turn's key changes with each choice, so a warm session restarts on the next turn.
- Test: `packages/agent-app/tests/plugin-choice-776.test.ts::choosing the installed version links only that one into the chat's home, and choosing Muster's links only Muster's`
- Environment: Node test runner; temp folders.
- Known gaps: A chat already running a turn keeps what it loaded until its next turn. Choices are per person, not per chat or folder. Muster's render_html and office tools stay on whatever is chosen; only the skills and plugins in the home follow the choice.
- Evidence: UNVERIFIED

<a id="mus-spec-14-776c"></a>
#### MUS-SPEC-14-776C: Removing the installed app falls back to Muster's version

- Precondition: The installed visualize plugin is chosen and linked.
- Action: Delete the other app's plugin cache folder, then prepare the home and ask for the turn's run options twice.
- Expected result: Preparing does not throw; the broken link is gone, nothing of the other app is linked, and the plugin row reports Muster's version in use with the installed one missing. The first turn's notes say once that Muster's version is used; the second turn's do not.
- Test: `packages/agent-app/tests/plugin-choice-776.test.ts::when the chosen installed app is removed the next turn falls back to Muster's version and says so once`
- Environment: Node test runner; temp folders.
- Known gaps: The note goes to the agent as turn context; the app itself shows no banner, only the row's badge in Skills & plugins.
- Evidence: UNVERIFIED

<a id="mus-spec-14-776d"></a>
#### MUS-SPEC-14-776D: Old whole-folder links get the defaults; the person's own skills are never removed

- Precondition: Muster's home from before #772 with skills and plugins as single links into the person's home, which has their own skill and another app's office plugins.
- Action: Prepare the home with no saved choices; change every choice to off and back; prepare after each.
- Expected result: The old links are replaced by real folders with Muster's versions in place and the other app's office plugins left out. The person's own skill stays linked through every change, and the person's home keeps every file it had.
- Test: `packages/agent-app/tests/plugin-choice-776.test.ts::old whole-folder links get the defaults and a person's own unrelated skill is never removed`
- Environment: Node test runner; temp folders.
- Known gaps: Not run against a real coding client.
- Evidence: UNVERIFIED

<a id="mus-spec-14-776e"></a>
#### MUS-SPEC-14-776E: Computer use follows the choice too

- Precondition: Muster's computer-use launcher is present.
- Action: Ask the computer domain's run options for an agent chat with Muster's chosen, then installed, then off.
- Expected result: With Muster's, the turn gets muster_computer. With installed or off it does not, and the installed plugin is linked only for installed.
- Test: `packages/agent-app/tests/plugin-choice-776.test.ts::choosing installed or off for computer use leaves Muster's computer-use server out of the turn`
- Environment: Node test runner; temp folders.
- Known gaps: The Claude Code route keeps its own tools and does not read this choice.
- Evidence: UNVERIFIED

<a id="mus-spec-14-776f"></a>
#### MUS-SPEC-14-776F: Each plugin row in Skills & plugins has a version picker

- Precondition: The Installed tab with Muster's documents and visualize plus installed versions of both, one installed version missing.
- Action: Open the Installed tab, read the plugin rows, pick the installed documents version, then off.
- Expected result: A Muster's plugins group shows one row per plugin with the usual row look: name, which version is in use and a picker with Muster's, each installed version and Off. Muster's is selected by default. Picking sends the choice and the row updates. The missing one shows a badge that Muster's is in use.
- Test: `packages/agent-app/tests/plugin-choice-776-components.tsx::#776 each plugin row picks Muster's version, an installed one or off`
- Environment: Renderer DOM suite (linkedom); stubbed bridge.
- Known gaps: Not a screenshot of the real app.
- Evidence: UNVERIFIED

### Run once at a set time (#845)

An automation can run once at a date and time instead of repeating. The time is a wall-clock time in the automation's time zone, shown with the zone. Once it has run (or been missed) it stays in the list as done, with its run linked.

<a id="mus-spec-14-845a"></a>
#### MUS-SPEC-14-845A: A once automation runs at its local date and time, then shows as done

- Precondition: An automation set to "Once at" 3:00 PM on 18 Sep 2026 in America/New_York, created at 10:00 UTC that day, opening a new chat.
- Action: Move the clock to one minute before, then just after, the set time; then three days on; then rename it.
- Expected result: Nothing runs before 19:00 UTC. One scheduled run starts at the set time in a new chat and completes. Days later it has still run exactly once. The automation is kept, reads as done with no next run, and its last run links the chat. Its summary reads "Once on Fri, Sep 18, 2026 at 3:00 PM (America/New_York)". Renaming it is allowed and does not run it again.
- Test: `packages/agent-app/tests/automations-once-845.test.ts::a once automation runs at its local date and time, then shows as done with its run linked`
- Environment: Node test runner; the real service with its scheduler clock (automationTiming.now) moved by the test; a fake provider.
- Known gaps: Runs only while Muster is open, like every automation.
- Evidence: local; ~/.muster-work/review/845/green-workflow.log; exit 0; 5 passed, 0 failed, 0 skipped; commit f9ec3210c81cb85a725b81e73ce5d8b4ce170f89

<a id="mus-spec-14-845b"></a>
#### MUS-SPEC-14-845B: A once time that has already passed is refused at save

- Precondition: Clock at 10:00 UTC on 18 Sep 2026; the automation time zone is America/New_York.
- Action: Save a once automation for 05:59 local (one minute ago), for 30 Feb, and for free text; preview a past and a future time; move a pending one into the past.
- Expected result: Saving a past time is refused: "That time has already passed. Choose a time in the future." An impossible or malformed date is refused with a request for a date and time. The preview lists no next run and warns that the time has passed; a future time previews its one run and no warning. Moving a pending one into the past is refused and it keeps its time.
- Test: `packages/agent-app/tests/automations-once-845.test.ts::a once time that has already passed is refused at save, and the preview says so`
- Environment: Node test runner; the real service; the scheduler clock moved by the test.
- Known gaps: A time a few seconds ahead can still pass before the first tick; it then runs on that tick as a normal on-time run.
- Evidence: local; ~/.muster-work/review/845/green-workflow.log; exit 0; 5 passed, 0 failed, 0 skipped; commit f9ec3210c81cb85a725b81e73ce5d8b4ce170f89

<a id="mus-spec-14-845c"></a>
#### MUS-SPEC-14-845C: Closed at the set time: it runs once at the next start and says it ran late

- Precondition: Two once automations for 3:00 PM New York on 18 Sep 2026, one with "After sleep: Run once to catch up" (the default) and one with "Skip missed runs". Muster closes before the time.
- Action: Start Muster again at 22:30 UTC, three and a half hours late, and let it run until the next morning.
- Expected result: The catch-up one runs once, as a catch-up run for 19:00 UTC, with the reason "Ran late. It was due Fri, Sep 18, 2026 at 3:00 PM (America/New_York) …". The other gets one missed entry saying it did not run, and sends no prompt. Neither runs again; both read as done. This is the same missed-run rule every other schedule follows.
- Test: `packages/agent-app/tests/automations-once-845.test.ts::closed at the set time: it runs once at the next start and says it ran late, or records one missed entry when catch-up is off`
- Environment: Node test runner; two real service instances on one data folder; the scheduler clock moved by the test; a fake provider.
- Known gaps: A run is "late" after the scheduler grace (150 seconds); a run within the grace counts as on time.
- Evidence: local; ~/.muster-work/review/845/green-workflow.log; exit 0; 5 passed, 0 failed, 0 skipped; commit f9ec3210c81cb85a725b81e73ce5d8b4ce170f89

<a id="mus-spec-14-845d"></a>
#### MUS-SPEC-14-845D: A scheduled once automation can be moved to another chat before it runs

- Precondition: A once automation for 3:00 PM New York that continues chat A, and another chat B.
- Action: Before the time, edit the automation to continue chat B instead; then let the time pass.
- Expected result: The edit keeps the next run at 19:00 UTC. At that time one run starts in chat B, which gets the run notice and the prompt; chat A gets nothing.
- Test: `packages/agent-app/tests/automations-once-845.test.ts::a scheduled once automation moved to another chat before its time runs in the new chat only, at the same time`
- Environment: Node test runner; the real service; the scheduler clock moved by the test; a fake provider.
- Known gaps: Moving uses the existing Edit form; there is no drag between chats. The same applies to every automation, not only once.
- Evidence: local; ~/.muster-work/review/845/green-workflow.log; exit 0; 5 passed, 0 failed, 0 skipped; commit f9ec3210c81cb85a725b81e73ce5d8b4ce170f89

<a id="mus-spec-14-845e"></a>
#### MUS-SPEC-14-845E: Once times are wall-clock times in their time zone

- Precondition: Once schedules in Asia/Kolkata, America/New_York and UTC, including the 2026 DST changes.
- Action: Ask the schedule math for the run time and the summary, and validate malformed values.
- Expected result: 09:00 in Kolkata is 03:30 UTC; 09:00 New York is 14:00 UTC in December; 02:30 on 8 Mar 2026 in New York (skipped by DST) runs at 03:30 EDT, and 01:30 on 1 Nov 2026 (repeated) runs at the first one, as daily schedules do. There is nothing after the time. The summary is "Once on Mon, Sep 21, 2026 at 9:05 AM (Asia/Kolkata)". A date without a time, 24:00, month 13, 29 Feb in a non-leap year, empty and padded values are refused.
- Test: `packages/agent-app/tests/automations-once-845.test.ts::once times are wall-clock times in their zone, DST included, and malformed ones are refused`
- Environment: Node test runner; pure schedule functions.
- Known gaps: None.
- Evidence: local; ~/.muster-work/review/845/green-workflow.log; exit 0; 5 passed, 0 failed, 0 skipped; commit f9ec3210c81cb85a725b81e73ce5d8b4ce170f89

<a id="mus-spec-14-845f"></a>
#### MUS-SPEC-14-845F: The editor offers Once in its Repeat picker, and a run once automation reads Done

- Precondition: The Automations list with one once automation that already ran in "Release notes chat".
- Action: Read its row and open it; then start a new automation, pick Once, set 1 Dec 2026 9:00, save while the runtime refuses, then save again.
- Expected result: The row is kept, reads Done, and its summary names the time and zone; opened, its history links "Release notes chat". The existing Repeat picker offers "Once at a date and time"; picking it shows an "On" date and time field defaulting to 9:00 tomorrow and the Time zone field with this computer's zone. The preview asks for the once schedule and reads "Runs at". No repeating preset reads as picked. A refused save shows the message in the editor; the next save sends {kind: once, at: 2026-12-01T09:00} with the zone.
- Test: `packages/agent-app/tests/automations-once-845-dom.tsx::#845 the editor schedules a once run with a date and time in a named zone, and a run once automation reads Done with its chat linked`
- Environment: Renderer DOM suite (linkedom); stubbed bridge.
- Known gaps: Not a screenshot of the real app; the native date and time picker is not opened.
- Evidence: local; ~/.muster-work/review/845/green-dom.log; exit 0; 1 passed, 0 failed, 0 skipped; commit f9ec3210c81cb85a725b81e73ce5d8b4ce170f89

### Agents start and control agents (#44)

An agent can hand a task to a child chat on any provider and model the user has set up, follow it, steer it and stop it, through the `muster_delegation` tools (delegate_task, message_task, wait_task, read_task, interrupt_task, list_tasks). A child is a real Muster chat linked to the chat that started it.

<a id="mus-spec-14-44a"></a>
#### MUS-SPEC-14-44A: Delegate_task with wait starts a child chat on another provider and returns its final reply

- Precondition: An agent chat "Planner" on provider Alpha with Workspace access in a folder; a second configured provider Beta with model beta-1.
- Action: The parent's turn calls delegate_task with a prompt, provider "Beta", model beta-1, title "Summarise README" and wait true; the child's turn replies "README says hello."
- Expected result: The call blocks until the child finishes and returns its status and final reply. The child is a real chat: on Beta One, titled "Summarise README", in the parent's folder, with the parent's access, and its first message is the prompt. The child shows "Started by Planner". The parent's transcript has "Started Summarise README on Beta One" and then "Summarise README finished", each linking the child. A parent that waited for the result is not woken again with it.
- Test: `packages/agent-app/tests/delegation-44.test.ts::delegate_task with wait starts a child chat on another provider in the parent's folder and returns its final reply`
- Environment: Node test runner; the real service; a fake provider with two routes whose turns call the real muster_delegation loopback host with the run's chat token.
- Known gaps: A real provider's own MCP timeout is not exercised; the bound is 10 minutes and the provider is told 11.
- Evidence: local; ~/.muster-work/review/44/green-workflow.log; exit 0; 11 passed, 0 failed, 0 skipped; commit 09558d095da37f8c76cd6c5ac337ee2cedb276e9

<a id="mus-spec-14-44b"></a>
#### MUS-SPEC-14-44B: An idle parent wakes with the child's result; a busy parent gets it after its turn

- Precondition: A parent that started two children without waiting; both children block until released.
- Action: Release the first child while the parent is idle; then send the parent a message that keeps it busy and release the second child; then let the parent finish.
- Expected result: The idle parent starts a turn at once with the first child's report (marked as a report, not the user's words, with the child's reply and id). While the parent works, the second report waits in its queue and does not interrupt it; when the parent's turn ends, the report starts one more turn. No result wakes the parent twice.
- Test: `packages/agent-app/tests/delegation-44.test.ts::an idle parent wakes with the child's result when an async child finishes; a busy parent gets it after its turn`
- Environment: Node test runner; the real service and queue; a fake provider; the real tool host.
- Known gaps: Only a completed or failed child turn reports back; a stopped one does not (MUS-SPEC-14-44D). The parent's provider here cannot take a message mid-turn; one that can gets the report steered into its turn (MUS-SPEC-14-1266G).
- Evidence: UNVERIFIED

<a id="mus-spec-14-44c"></a>
#### MUS-SPEC-14-44C: Message_task steers a working child and gives an idle child a new turn

- Precondition: A parent with one child that is still working.
- Action: Call message_task while the child works; let it finish; call message_task again; then read_task with last 2.
- Expected result: A message to a working child steers its current turn (the same path as the composer's Steer, #839); when the turn cannot take it, it is queued. A message to an idle child starts a new turn in it. read_task returns the last replies, oldest first.
- Test: `packages/agent-app/tests/delegation-44.test.ts::message_task steers a working child, and gives an idle child a new turn`
- Environment: Node test runner; the real service; a fake provider that accepts steers while a turn runs.
- Known gaps: A route that refuses steering mid-turn falls back to the child's queue; that branch is not driven here.
- Evidence: local; ~/.muster-work/review/44/green-workflow.log; exit 0; 11 passed, 0 failed, 0 skipped; commit 09558d095da37f8c76cd6c5ac337ee2cedb276e9

<a id="mus-spec-14-44d"></a>
#### MUS-SPEC-14-44D: Interrupt_task stops a child and the chats it started; a stop does not wake the parent

- Precondition: A parent whose child started a grandchild; both are working.
- Action: The parent calls interrupt_task on the child.
- Expected result: The child and every working chat below it are stopped. A stop is the parent's (or the user's) own act, so it does not start a report turn in the parent; the parent's transcript says the child was stopped.
- Test: `packages/agent-app/tests/delegation-44.test.ts::interrupt_task stops a child and the chat it started, and a stop does not wake the parent`
- Environment: Node test runner; the real service; a fake provider whose stop ends the running turn as cancelled.
- Known gaps: None known.
- Evidence: local; ~/.muster-work/review/44/green-workflow.log; exit 0; 11 passed, 0 failed, 0 skipped; commit 09558d095da37f8c76cd6c5ac337ee2cedb276e9

<a id="mus-spec-14-44e"></a>
#### MUS-SPEC-14-44E: Read_task returns status, the final reply and changed files; reading first withdraws the queued report

- Precondition: A parent that starts a child and keeps working while the child edits SEEDS.md and finishes.
- Action: The parent calls read_task while the child works, and again after it finished, in the same turn.
- Expected result: read_task gives the child's status, its final reply and the files its turns changed (folder-relative). A parent that read a result itself is not woken with it again: the queued report is removed.
- Test: `packages/agent-app/tests/delegation-44.test.ts::read_task returns status, the final reply and changed files, and reading a result first withdraws its queued report`
- Environment: Node test runner; the real service; a fake provider that reports a fileChange item.
- Known gaps: Changed files come from the child's own edit rows; a file a command changed without an edit row is not listed. The parent's provider here cannot take a message mid-turn, so the report waits in its queue (MUS-SPEC-14-1266F).
- Evidence: UNVERIFIED

<a id="mus-spec-14-44f"></a>
#### MUS-SPEC-14-44F: Children never get more access than the parent; read-only gets no tools; depth and models are bounded; a fifth working child waits

- Precondition: Chats with Read only, Full access and Workspace access; providers Alpha and Beta.
- Action: Run a read-only turn; delegate from the Full access chat; delegate down a chain until it is refused; start five children at once; ask for model gpt-unknown, provider gamma and folder /etc.
- Expected result: Delegation is offered only to agent chats with more than read-only access. A child has exactly its parent's effective access, never more. Delegation goes at most 3 chats deep and at most 4 of a chat's children work at once; a fifth is created and waits in the queue (MUS-SPEC-14-1266E). The model must be one a configured, available provider offers (no new credentials); the folder must be the parent's or one of its project's. A refusal says why and what is allowed, and creates no chat.
- Test: `packages/agent-app/tests/delegation-44.test.ts::children get the parent's access and never more; read-only chats get no tools; depth and unconfigured models are refused, and a fifth working child waits in the queue`
- Environment: Node test runner; the real service; a fake provider; the real tool host and chat-token binding.
- Known gaps: The 403 shows the host refusing a call without the run's token; the per-chat token itself is covered by tests/agent-tool-chat-binding.test.ts.
- Evidence: UNVERIFIED

<a id="mus-spec-14-44h"></a>
#### MUS-SPEC-14-44H: Only a parent or its ancestors may control a child

- Precondition: A parent with a child that started a grandchild, and an unrelated chat in the same folder.
- Action: The unrelated chat calls every control tool on the child; the child calls interrupt_task on its parent; the parent reads the grandchild.
- Expected result: Only the chat that started a child, or a chat above it, may read, message, wait for or stop it. Anyone else is refused and nothing happens to the child.
- Test: `packages/agent-app/tests/delegation-44.test.ts::only a parent or its ancestors may control a child; a sibling or the child itself is refused`
- Environment: Node test runner; the real service; a fake provider; the real tool host.
- Known gaps: None known.
- Evidence: local; ~/.muster-work/review/44/green-workflow.log; exit 0; 11 passed, 0 failed, 0 skipped; commit 09558d095da37f8c76cd6c5ac337ee2cedb276e9

<a id="mus-spec-14-44i"></a>
#### MUS-SPEC-14-44I: Links survive a restart

- Precondition: A parent whose child finished, then Muster restarts on the same data folder.
- Action: After the restart the parent calls list_tasks and read_task, and another chat calls read_task.
- Expected result: The parent-child link is stored, so after a restart the parent still sees, reads and controls its children and others still cannot.
- Test: `packages/agent-app/tests/delegation-44.test.ts::links survive a restart: the parent still lists, reads and controls its child, and others still cannot`
- Environment: Node test runner; two real service instances on one data folder; a fake provider.
- Known gaps: A child that was working when Muster closed follows the usual restart rules (#449). Repairing a delegation a restart cut short is MUS-SPEC-14-1266B..D.
- Evidence: local; ~/.muster-work/review/44/green-workflow.log; exit 0; 11 passed, 0 failed, 0 skipped; commit 09558d095da37f8c76cd6c5ac337ee2cedb276e9

<a id="mus-spec-14-44j"></a>
#### MUS-SPEC-14-44J: Stopping a parent's children stops every working chat below it

- Precondition: A parent with two working children.
- Action: Ask for the parent's children, then stop them (what Stop on the parent does when the user chooses to stop its children too).
- Expected result: The parent's children are listed with their state; stopping them stops every working chat below the parent.
- Test: `packages/agent-app/tests/delegation-44.test.ts::stopping a parent's children stops every working chat below it`
- Environment: Node test runner; the real service; a fake provider.
- Known gaps: The Stop dialog itself is covered by MUS-SPEC-14-44K.
- Evidence: local; ~/.muster-work/review/44/green-workflow.log; exit 0; 11 passed, 0 failed, 0 skipped; commit 09558d095da37f8c76cd6c5ac337ee2cedb276e9

<a id="mus-spec-14-44k"></a>
#### MUS-SPEC-14-44K: Started chats are visible and reachable from both sides

- Precondition: Chat "Lead" is working; it started "Audit API" (working) and "Audit UI" (finished) on Beta One; "Audit API" asked to run `rm -rf build`.
- Action: Look at Lead's transcript and click its rows; look at Audit API's transcript and click "Started by"; open Lead's sub-agents pane and click a card; approve the copied card.
- Expected result: Lead's transcript has one compact row per event: "Started Audit API on Beta One", "Started Audit UI on Beta One", "Audit UI finished"; each names the chat and opens it. The child's transcript starts with "Started by Lead", which opens Lead. The existing sub-agents pane lists the started chats next to provider sub-agents (Audit API Working, Audit UI Done; count 2) and a card opens its chat. Lead's copy of the approval says "From Audit API, a chat this one started" and Approve answers it. (Stop is MUS-SPEC-14-44L.)
- Test: `packages/agent-app/tests/delegation-44-dom.tsx::#44 started chats show as compact linked rows in both transcripts, in the sub-agents pane and on the parent's approval copy`
- Environment: Renderer DOM suite (linkedom); stubbed bridge; the real Timeline, SubagentsTab, ApprovalCard and store.
- Known gaps: Not a screenshot of the real app. The summary card's Subagents row also counts started chats; that is not asserted here.
- Evidence: local; ~/.muster-work/review/44/green-dom.log; exit 0; 3 passed, 0 failed, 0 skipped; commit 09558d095da37f8c76cd6c5ac337ee2cedb276e9

<a id="mus-spec-14-44l"></a>
#### MUS-SPEC-14-44L: Stop on a chat with working children asks with three explicit choices

- Precondition: Chat "Lead" is working and started "Audit API", which is still working.
- Action: Press Stop on Lead and choose Stop all; again and choose Stop this chat only; again and choose Cancel; again and press Esc.
- Expected result: Stop opens the app's own confirmation sheet (not the system confirm), saying "“Lead” started a chat that is still working: “Audit API”." with three buttons: Cancel, Stop this chat only and Stop all (the default). Stop all stops Lead and then every working chat below it. Stop this chat only stops Lead and leaves its children working. Cancel, Esc and a click outside stop nothing. A chat with no working children stops at once, without asking, and a second press while a chat is already stopping never asks.
- Test: `packages/agent-app/tests/delegation-44-dom.tsx::#44 Stop on a chat with working children offers Stop all, Stop this chat only and Cancel; Cancel and Esc stop nothing`
- Environment: Renderer DOM suite (linkedom); stubbed bridge; the real store, ConfirmSheet and host.
- Known gaps: Not a screenshot of the real app. A window with no mounted host (none today) stops only the chat without asking.
- Evidence: local; ~/.muster-work/review/44/green-dom.log; exit 0; 3 passed, 0 failed, 0 skipped; commit 09558d095da37f8c76cd6c5ac337ee2cedb276e9

<a id="mus-spec-14-44m"></a>
#### MUS-SPEC-14-44M: A wake-up report shows as a notice, not as the user's message

- Precondition: Chat "Lead" started a child that finishes while Lead is idle (or the report arrives after Lead's turn).
- Action: Let the child finish so the report wakes Lead; look at Lead's transcript.
- Expected result: The provider still receives the report as the wake turn's message. In the transcript that row carries `kind: 'delegation-report'` with the child's id, title, state and the first line of its reply, and is shown as a compact notice in the delegation-row style: "<title> finished · <first line of its reply> · Open", where Open opens the child chat. No user bubble starts with "Muster: a chat you delegated". The user's own messages are unchanged.
- Test: `packages/agent-app/tests/delegation-44-dom.tsx::#44 a wake-up report shows as a compact notice row with the child's first line and Open, never as a user bubble`
- Environment: Renderer DOM suite (linkedom); stubbed bridge; the real Timeline. The runtime marking is MUS-SPEC-14-44N.
- Known gaps: While it waits in the composer's queue (a busy parent), the report still reads as its text in the queue list.
- Evidence: local; ~/.muster-work/review/44/green-dom.log; exit 0; 3 passed, 0 failed, 0 skipped; commit 09558d095da37f8c76cd6c5ac337ee2cedb276e9

<a id="mus-spec-14-44n"></a>
#### MUS-SPEC-14-44N: The runtime marks the wake-up report's transcript row as a delegation report

- Precondition: Chat "Lead" started "Link check", which finishes with "All 12 links work." while Lead is idle.
- Action: Let the report wake Lead; read Lead's transcript.
- Expected result: The provider receives the report as the wake turn's message (so routes that need a user-role message still get one). The transcript row of that message carries `kind: 'delegation-report'`, the child's id, its title, state `finished` and the first line of its reply as `summary`. The user's own message carries no such mark.
- Test: `packages/agent-app/tests/delegation-44.test.ts::the wake-up report is marked as a delegation report in the parent's transcript, not as the user's message`
- Environment: Node test runner; the real service and queue; a fake provider; the real tool host.
- Known gaps: How the row looks is MUS-SPEC-14-44M.
- Evidence: local; ~/.muster-work/review/44/green-workflow.log; exit 0; 11 passed, 0 failed, 0 skipped; commit 09558d095da37f8c76cd6c5ac337ee2cedb276e9

<a id="mus-spec-14-44o"></a>
#### MUS-SPEC-14-44O: Delegation tools do not keep a Claude chat off the router's Messages route

- Precondition: A Full access agent chat on a router gateway with a Claude model; the delegation tool server is added to its run, as it is for every agent chat above read-only.
- Action: Decide the route for its turn.
- Expected result: The turn may still run over the router's Messages API (MUS-SPEC-03-688H): the delegation server is a known Muster server, not user or Project state. The Messages route has no MCP client, so it drops the delegation server. A Workspace chat with the same server stays on the Codex client.
- Test: `packages/agent-app/tests/delegation-44.test.ts::the delegation tool server does not keep a Full access router chat off its Claude route; that route drops it`
- Environment: Node test runner; the real route decision (claudeLaneAllowed) and dropped-server list.
- Known gaps: On the Messages route the agent cannot delegate in that turn. The Claude Code route keeps the delegation server.
- Evidence: local; ~/.muster-work/review/44/green-44O.log; exit 0; 1 passed, 0 failed, 0 skipped; commit e66fd09cf6a78c513681f160f4c0069d0c4e19b7

### Delegation engine: stable ids, restart repair, queue and batched reports (#1266)

<a id="mus-spec-14-1266a"></a>
#### MUS-SPEC-14-1266A: A retried delegate_task returns the same child

- Precondition: A parent turn; providers Alpha and Beta.
- Action: The parent calls delegate_task twice with client_request_id "audit-api-1", then twice with the same prompt and title and no client_request_id, in one turn.
- Expected result: A child's id is derived from its parent and the request: the client_request_id, or else the parent's current turn and the request's content. A repeat names the existing child, says "This request started it already; it was not started again." and creates no chat and sends no task. A different request is a different child.
- Test: `packages/agent-app/tests/delegation-1266.test.ts::#1266 a retried delegate_task returns the same child: its id comes from the request, and the child gets its task once`
- Environment: Node test runner; the real service; a fake provider; the real tool host.
- Known gaps: A repeat without client_request_id is recognised only within the same parent turn.
- Evidence: UNVERIFIED

<a id="mus-spec-14-1266b"></a>
#### MUS-SPEC-14-1266B: A restart between creating a child and sending its task is repaired once

- Precondition: A parent delegates with client_request_id "notes-1"; Muster "crashes" (a test seam throws) after the child chat is ready and before its task is sent.
- Action: Start Muster again on the same data folder; later the parent retries the same request.
- Expected result: At start a sweep finishes what the restart cut short: the child gets its task once (the send's request id is the child's, so a repeat is the same message), it runs, and its report wakes the parent once. The retry returns the same child without starting it again. "Started by" shows once in the child.
- Test: `packages/agent-app/tests/delegation-1266.test.ts::#1266 a restart between creating a child and sending its task: the startup sweep sends it once, the parent is woken once, and a retry reuses the child`
- Environment: Node test runner; two real service instances on one data folder; a fake provider; a crash seam in the delegation domain.
- Known gaps: The crash is a thrown error at a named point, not a killed process.
- Evidence: UNVERIFIED

<a id="mus-spec-14-1266c"></a>
#### MUS-SPEC-14-1266C: Reports counted but not sent before a restart resume the parent once

- Precondition: Two children finish while the parent is idle; Muster "crashes" after their settles were recorded and before any report was sent.
- Action: Start Muster again on the same data folder.
- Expected result: The sweep finds the reports that were never sent and resumes the parent with one wake that holds both. The parent gets one turn; each "finished" row shows once; the wake is marked delivered when that turn settles.
- Test: `packages/agent-app/tests/delegation-1266.test.ts::#1266 a restart after children settled but before their reports were sent resumes the parent once with both reports`
- Environment: Node test runner; two real service instances on one data folder; a fake provider; a crash seam.
- Known gaps: A child turn that a restart cut short follows the usual restart rules (#449); its report comes when that turn settles.
- Evidence: UNVERIFIED

<a id="mus-spec-14-1266d"></a>
#### MUS-SPEC-14-1266D: Resuming a parent after restarts is capped against crash loops

- Precondition: A child's report was counted but not sent; each of the next three starts "crashes" while resuming the parent.
- Action: Start Muster a fourth time without the crash.
- Expected result: Each resume is counted before it is tried. After 3 resumes in 10 minutes the parent is not resumed again until the window passes or a resume completes; the result stays readable with read_task and list_tasks.
- Test: `packages/agent-app/tests/delegation-1266.test.ts::#1266 resuming a parent after restarts is capped: after three resumes that crashed, the next start does not resume it`
- Environment: Node test runner; five real service instances on one data folder; a fake provider; a crash seam.
- Known gaps: Nothing in the transcript says the resume was skipped; a warning goes to the log.
- Evidence: UNVERIFIED

<a id="mus-spec-14-1266e"></a>
#### MUS-SPEC-14-1266E: Children past the working limit wait in a queue gated on machine load

- Precondition: A parent with a working limit of 2 and an upper bound of 5 (set through the test seam; the defaults are 4, settable with MUSTER_DELEGATION_MAX_ACTIVE up to 16, and 32); a stand-in for machine pressure.
- Action: The parent requests six children; one finishes; pressure goes high and another finishes; pressure clears; the parent stops a child that is still waiting.
- Expected result: The first two start. The next three are created and answered "Queued … so it waits (n in line)" and have no turn. The sixth is refused, naming the upper bound, and creates no chat. A freed slot starts the first in line. While memory or CPU pressure is high a freed slot stays empty as long as another child works (one always may run). interrupt_task on a waiting child stops it before it starts.
- Test: `packages/agent-app/tests/delegation-1266.test.ts::#1266 children past the working limit wait in a queue gated on machine load, start in order, and only past the upper bound is one refused`
- Environment: Node test runner; the real service; a fake provider; the real tool host; a stand-in pressure reading (the app reads the shared resource scheduler).
- Known gaps: The limit is per parent; the pressure gate is machine-wide.
- Evidence: UNVERIFIED

<a id="mus-spec-14-1266f"></a>
#### MUS-SPEC-14-1266F: Reports that arrive while the parent works are one queued wake

- Precondition: A parent whose provider cannot take a message mid-turn starts three children and keeps working while all three finish.
- Action: Let the parent finish its turn.
- Expected result: The three reports join one wake in the parent's queue (later reports are added to it while it waits), inlined while a shared 16,000-character budget lasts. The parent gets one more turn with all three. The report row lists every child. The wake is marked delivered when the turn that carried it settles.
- Test: `packages/agent-app/tests/delegation-1266.test.ts::#1266 reports that arrive while the parent works are one queued wake when the provider cannot steer, delivered once`
- Environment: Node test runner; the real service and queue; a fake provider; the real tool host.
- Known gaps: The existing report row names the first child and lists the others in its summary text; a fuller view of a batch is a separate, founder-approved UI step.
- Evidence: UNVERIFIED

<a id="mus-spec-14-1266g"></a>
#### MUS-SPEC-14-1266G: A report is steered into the parent's running turn when its provider allows it

- Precondition: A parent whose provider takes messages mid-turn starts a child and keeps working while it finishes.
- Action: Let the child finish, then the parent.
- Expected result: The report joins the parent's running turn instead of waiting for it to end. Nothing is queued, the parent has no extra turn, and the steered row is marked as a delegation report, not the user's words. The wake is marked delivered when that turn settles.
- Test: `packages/agent-app/tests/delegation-1266.test.ts::#1266 a report that arrives while the parent works is steered into its running turn when the provider allows it`
- Environment: Node test runner; the real service; a fake provider whose steer accepts while a turn runs; the real tool host.
- Known gaps: A provider that refuses the steer gets the report queued instead (MUS-SPEC-14-1266F).
- Evidence: UNVERIFIED

<a id="mus-spec-14-1266h"></a>
#### MUS-SPEC-14-1266H: Under machine pressure a child waiting on its own child is not deadlocked

- Precondition: Memory or CPU pressure stays high; a parent delegates with wait to a child that delegates with wait to its own child.
- Action: Let the chain run.
- Expected result: The pressure gate holds a child only while another delegated chat outside its own line of parents works, so the grandchild starts even though its parent (waiting on it) is working, and the chain finishes.
- Test: `packages/agent-app/tests/delegation-1266.test.ts::#1266 under machine pressure a child that waits on its own child is not deadlocked: the grandchild still starts`
- Environment: Node test runner; the real service; a fake provider; the real tool host; a stand-in pressure reading.
- Known gaps: None known.
- Evidence: UNVERIFIED

### Background waits: what a chat waits on, and waking when it finishes (#1280)

<a id="mus-spec-14-1280a"></a>
#### MUS-SPEC-14-1280A: A chat's wait list holds its sub-agents, commands, monitors and pull request watches, and survives a restart

- Precondition: A parent chat with a working limit of 1 child; a stand-in pull request read (title "Add search", +120 −8, checks pending); a fake provider.
- Action: In one turn the parent delegates two children, calls watch_pull_request for #7 and reports a provider sub-agent of its own; main registers a background command and a monitor; Muster restarts; the checks pass; the remaining child finishes.
- Expected result: waits.list returns everything the chat waits on, oldest first: chats it started that work or wait for a slot, its provider's own sub-agents still running, the commands and monitors its agent started, and the pull requests it watches. Each entry has its kind, a name, the first line of its task, its state and its start time; a pull request watch also carries the title, +/− counts and the checks' state. Every change is published as a waitsChanged event. Commands, monitors and watches are stored, so after a restart the chat still knows them: a watch resumes reading, while a command or monitor, which cannot outlive Muster, ends as failed. An entry leaves the list when it ends.
- Test: `packages/agent-app/tests/waits-1280.test.ts::#1280 a chat's wait list holds its sub-agents, commands, monitors and pull request watches, and survives a restart`
- Environment: Node test runner; two real service instances on one data folder; a fake provider; the real tool host; a stand-in pull request read.
- Known gaps: Main registers commands and monitors from the background tool; the test registers them the same way through waits.register. A provider's own sub-agents are listed only while its turn is open (the provider wakes the chat itself).
- Evidence: UNVERIFIED

<a id="mus-spec-14-1280b"></a>
#### MUS-SPEC-14-1280B: Entries that end close together wake the chat once; a result steers into a running turn; a report a restart cut off is delivered once

- Precondition: An idle parent watching pull request #7 (checks pending) with a registered command and monitor; a fake provider that takes messages mid-turn; a batch window of 200 ms.
- Action: Main reports both exits 40 ms apart as wake-ups; the parent starts another turn and the watch's checks fail meanwhile; then a third command's wake-up is counted, Muster closes before it is sent (a 60 s batch window) and starts again.
- Expected result: An entry that finishes or fails leaves a report. Reports that arrive within the batch window are one wake message, marked as a report and not the user's words, listing what the chat still waits on. It is delivered like a delegation's batched report (#1266): steered into a running turn when the provider takes it, otherwise joined to a wake still in the queue, otherwise queued, which starts a turn at once in an idle chat. A wake is marked delivered when the turn that carried it settles. After a restart a report never sent is offered again once, through the same resume count as delegation (at most 3 per 10 minutes).
- Test: `packages/agent-app/tests/waits-1280.test.ts::#1280 entries that end close together wake the chat once with their results, a result steers into a running turn, and a report a restart cut off is delivered once`
- Environment: Node test runner; two real service instances on one data folder; the real queue; a fake provider; a stand-in pull request read.
- Known gaps: A command's report still follows #472's rules (main decides, so an exit inside the turn that started it wakes nothing). A wake message's transcript row is a plain message row; how it is drawn is a separate, founder-approved step.
- Evidence: UNVERIFIED

<a id="mus-spec-14-1280c"></a>
#### MUS-SPEC-14-1280C: A sub-agent's question or approval wakes its parent; only the user may approve; a wake waits while the queue is paused

- Precondition: A parent that delegated "Deploy the site." to a child that asks a question and then requests approval for terraform apply; a stand-in pull request read; a fake provider.
- Action: The child asks; the user answers; the child requests approval; the user approves; the parent's next turn fails while it watches #7; the checks pass; the user resumes the queue.
- Expected result: A sub-agent that opens a question or an approval wakes its parent once per card, with the question's text. The parent is told only the user can approve; the approval stays the user's (in the Inbox through the existing attention path and on the parent's copy of the card). Wakes go through the chat's queue, so after a turn that did not finish the paused queue holds them until the user resumes it; nothing bypasses the chat's access or approvals.
- Test: `packages/agent-app/tests/waits-1280.test.ts::#1280 a sub-agent's question or approval wakes its parent, only the user may approve, and a wake waits while the queue is paused`
- Environment: Node test runner; the real service, queue and tool host; a fake provider whose child turns open a real question and approval request.
- Known gaps: A sub-agent's finished or failed result is the delegation domain's report (#1266); this case covers its cards.
- Evidence: UNVERIFIED

<a id="mus-spec-14-1280d"></a>
#### MUS-SPEC-14-1280D: Stopping one entry leaves the chat waiting on the rest; Stop on the chat stops every entry

- Precondition: An idle parent waiting on three working children, a pull request watch, a command and a monitor; a fake provider.
- Action: Stop the command and one child from the wait list; then press Stop on the parent chat while no turn runs.
- Expected result: waits.stop with an entry id stops only that entry (a sub-agent with the chats it started, a command or monitor through main, which stops its process on waitStop, or a watch); the chat keeps waiting on the rest. Stop on the chat stops every entry, even when only background work keeps it working, and drops reports not yet sent. A stopped entry never wakes the chat.
- Test: `packages/agent-app/tests/waits-1280.test.ts::#1280 stopping one entry leaves the chat waiting on the rest; Stop on the chat stops every entry and nothing wakes it`
- Environment: Node test runner; the real service and tool host; a fake provider; a stand-in pull request read.
- Known gaps: Main's handling of waitStop (stopping the process) is not run here; the event is asserted. A provider's own sub-agent is stopped through the per-sub-agent Stop of its route (TRN-10), not covered here.
- Evidence: UNVERIFIED

<a id="mus-spec-14-1280e"></a>
#### MUS-SPEC-14-1280E: A chat with a non-empty wait list is working, not done; a failed entry reaches the Inbox until the chat is opened

- Precondition: A parent chat whose turn registers a background command; another chat is selected; a fake provider.
- Action: The parent's turn ends while the command runs; the command fails; the user opens the parent.
- Expected result: Each chat in the snapshot carries `waits` (count and counts by kind) while its wait list is not empty, and chatWorking counts such a chat as working: a turn that completed while it waits is not announced as "Finished" and the chat is never auto-archived as idle. A command, monitor or watch that fails is added to the snapshot's attention summary, which the Inbox and its badge already read, until the chat is next opened. A sub-agent's failure and questions are its own chat's and already reach the Inbox.
- Test: `packages/agent-app/tests/waits-1280.test.ts::#1280 a chat with a non-empty wait list is working, not done, and a failed entry reaches the Inbox until the chat is opened`
- Environment: Node test runner; the real service; a fake provider; the main process's settle tracker.
- Known gaps: The failure is listed with the existing question count, as the attention summary has no failure count; how it is drawn is a separate, founder-approved step.
- Evidence: UNVERIFIED

<a id="mus-spec-14-1280f"></a>
#### MUS-SPEC-14-1280F: Agent mode tells the agent to register what it waits on, or wait in the turn when it cannot

- Precondition: The agent-mode instructions and the run liveness classifier.
- Action: Read NO_PROMISE_RULE and the instructions for agent, ask and plan mode; classify a run that ends on a promise.
- Expected result: Agent mode no longer tells the agent never to end a turn while waiting. It tells it to register what it waits on (a delegated chat, a background command or monitor, a pull request's checks) and end the turn saying so, since Muster starts its next turn with the result. #472's protection stays for promises nothing keeps: what cannot be registered is waited for inside the turn, a run ending on such a promise is not counted as completed, and a background command's exit after the turn still wakes the chat.
- Test: `packages/agent-app/tests/waits-1280.test.ts::#1280 agent mode tells the agent to register what it waits on, or wait in the turn when it cannot; a promise nothing keeps is still not a finished run`
- Environment: Node test runner; the instruction strings and the liveness classifier; no provider.
- Known gaps: Whether a given model follows the instruction is not measured here.
- Evidence: UNVERIFIED

### Claude Code agent types for the @ menu (#1372)

<a id="mus-spec-14-1372a"></a>
#### MUS-SPEC-14-1372A: The @ menu reads a folder's Claude Code agent types

- Precondition: A folder whose .claude/agents holds an agent with front matter, one without, a non-Markdown file, a hidden file and a link to a file outside the folder; and a folder with no .claude/agents.
- Action: Call claudeAgents.list for each folder.
- Expected result: The first lists code-reviewer (with its description) and planner, by name; the other files are left out. The second lists none.
- Test: `packages/agent-app/tests/claude-agents-1372.test.ts::#1372 claudeAgents.list reads the folder's .claude/agents: front matter names and descriptions, file names otherwise, nothing outside it`
- Environment: Node test runner; the real agent service; temporary folders.
- Known gaps: User-level agents in ~/.claude/agents are not listed.
- Evidence: UNVERIFIED

### Background waits look busy and their reports read as Muster's (#1371)

<a id="mus-spec-14-1371a"></a>
#### MUS-SPEC-14-1371A: A wake is Muster's report and never names the chat

- Precondition: A chat nobody renamed ("New chat") with a background command registered in its wait list, on a fake provider.
- Action: The command finishes and wakes the chat; then the user sends a message, and a second command fails while that turn runs.
- Expected result: The wake's transcript row carries `origin: 'muster-report'`. The chat keeps the name "New chat" while the wake's turn runs and after it, and can still be named by the user's first message. The user's message names the chat. The failed command's report is steered into the running turn and its row is also a muster-report row; the name does not change.
- Test: `packages/agent-app/tests/waits-1371.test.ts::#1371 a wake is sent as Muster's report, queued or steered, and never names the chat`
- Environment: Node test runner; the real agent service with a fake provider; a temporary data folder.
- Known gaps: Main's process exit handler is stood in for by `waits.settle` calls with the same request ids main uses.
- Evidence: UNVERIFIED

<a id="mus-spec-14-1371b"></a>
#### MUS-SPEC-14-1371B: A chat waiting on background work shows what it waits on, with a timer and the working spinner

- Precondition: A chat whose turn completed, whose snapshot carries waits for one command, and whose wait list holds "sleep 45" started 23 seconds ago; a second chat that finished.
- Action: Open the waiting chat with the sidebar shown.
- Expected result: The transcript's working row reads "Waiting on sleep 45 · 0:23" and the timer counts up. The sidebar row shows the working spinner (Working) and counts as working; the finished chat does not. The chat header says Working.
- Test: `packages/agent-app/tests/waits-1371-dom.tsx::#1371 after its turn, a chat waiting on a background command shows "Waiting on sleep 45" with a timer, the working spinner, and counts as working`
- Environment: Renderer DOM suite (linkedom) with the real Sidebar and ChatView and a stubbed bridge.
- Known gaps: The shimmer animation and the spinner's motion are CSS and not checked here; the before and after screenshots show them.
- Evidence: UNVERIFIED

<a id="mus-spec-14-1371c"></a>
#### MUS-SPEC-14-1371C: A wake report reads as an event row with its markdown, not as the user's bubble

- Precondition: A transcript with the user's message, a wake row with origin muster-report holding a fenced output block, and the agent's reply.
- Action: Render the transcript, then open the wake row.
- Expected result: The wake is an event row on the left, one glyph and one line ("Command "sleep 45" finished", with no "Muster" prefix). Opened, its report shows with its markdown rendered (the output is a code block, with no literal fences) and without any line meant for the agent: the line that says it is not the user's message, and every instruction ("Continue the task from here…", "Nothing else is running for you.", what it still waits on, how to follow up with a sub-agent or approval, reading failing checks, starting a lost command again). Only what ended, its exit code and its output stay. The stored transcript text and the text sent to the agent keep every line, and older rows render the same way. It is not a user bubble; the user's own message still is.
- Test: `packages/agent-app/tests/waits-1371-dom.tsx::#1371 the wake report reads as Muster's event row on the left with its markdown, never as the user's bubble`
- Environment: Renderer DOM suite (linkedom) with the real Timeline.
- Known gaps: The note's exact look is CSS; the before and after screenshots show it.
- Evidence: UNVERIFIED

<a id="mus-spec-14-1371d"></a>
#### MUS-SPEC-14-1371D: A wake note drops every instruction meant for the agent, in every kind of report

- Precondition: Reports as the runtime composes them: a process exit (its output containing a line that reads like an instruction), several waits with what the chat still waits on and a failed pull request watch, a sub-agent's approval and question, a command lost to a restart, and a delegated chat's report.
- Action: Build the note's heading and body from each report.
- Expected result: Every instruction for the agent is dropped by its exact wording, and what ended, its exit code and its output stay. The output block is shown as printed. The text sent to the agent still tells it to continue.
- Test: `packages/agent-app/tests/waits-1371.test.ts::#1371 the rendered note drops every line meant for the agent, and keeps what ended, its exit code and its output`
- Environment: Unit test of the shared note builder and the process exit text.
- Known gaps: None known.
- Evidence: UNVERIFIED

### Muster tools for agents on an SSH host (#147)

<a id="mus-spec-14-147a"></a>
#### MUS-SPEC-14-147A: Muster’s tools reach a CLI on an SSH host through a reverse-forwarded relay

- Precondition: A Claude Code chat in a remote folder; Muster’s question tool (and the canvas and office tools) are on.
- Action: The CLI starts each tool server from its MCP config, lists its tools and calls ask_user.
- Expected result: Every server in the CLI’s config is the relay script in `~/.muster-remote` on the host with the forwarded port; the question card appears in the chat; the chat token stays on this computer; the run token is in the CLI’s environment and not on its command line; the reverse forward binds 127.0.0.1 on the host.
- Test: `packages/agent-app/tests/ssh-agents-147.test.ts::Muster’s tools reach the CLI on the host through the reverse-forwarded relay`
- Environment: Node test runner with the real agent service (Claude Code, Codex and ACP routes whose local binaries do not exist), a temp data folder and a temp HOME; a stand-in `ssh` on PATH (`tests/fixtures/fake-ssh/`) that runs the remote commands under /bin/sh on this machine with a host PATH of its own, relays reverse forwards over real 127.0.0.1 sockets, and starts each session in its own process group; the fake Claude Code (`fake-ssh/fake-claude.cjs`), the fake Codex app-server and the fake ACP agent "installed on the host". No network, no real host.
- Known gaps: Claude Code passing its environment (or expanding `${MUSTER_RELAY_TOKEN}`) to MCP servers is assumed from its documentation and needs a check against the real CLI.
- Evidence: UNVERIFIED

<a id="mus-spec-14-987a"></a>
#### MUS-SPEC-14-987A: a once run stays awaiting approval across restart and dispatches once after the decision

- Precondition: An automation requires approval before an automatic run.
- Action: A once run stays awaiting approval across restart and dispatches once after the decision.
- Expected result: The original approval survives restart without claiming completion and one acceptance dispatches once.
- Test: `packages/agent-app/tests/automations-once-845.test.ts::a once run stays awaiting approval across restart and dispatches once after the decision`
- Environment: Local service with a controlled clock or a renderer fixture.
- Known gaps: No physical sleep or remote runner.
- Evidence: UNVERIFIED

<a id="mus-spec-14-987b"></a>
#### MUS-SPEC-14-987B: queued automatic occurrences wait for separate approvals even beyond eight later skips

- Precondition: An automation requires approval before an automatic run.
- Action: Queued automatic occurrences wait for separate approvals even beyond eight later skips.
- Expected result: Pending work stays visible beyond eight skips and a queued automatic run requires its own approval.
- Test: `packages/agent-app/tests/automations-once-845.test.ts::queued automatic occurrences wait for separate approvals even beyond eight later skips`
- Environment: Local service with a controlled clock or a renderer fixture.
- Known gaps: No physical sleep or remote runner.
- Evidence: UNVERIFIED

<a id="mus-spec-14-987c"></a>
#### MUS-SPEC-14-987C: an approval is visible before opening the automation history

- Precondition: An automation requires approval before an automatic run.
- Action: An approval is visible before opening the automation history.
- Expected result: The automation list reads Waiting for approval before opening the history.
- Test: `packages/agent-app/tests/automations-once-845-dom.tsx::an approval is visible before opening the automation history`
- Environment: Local service with a controlled clock or a renderer fixture.
- Known gaps: No physical sleep or remote runner.
- Evidence: UNVERIFIED

<a id="mus-spec-14-987d"></a>
#### MUS-SPEC-14-987D: Approvals stay bound to the reviewed version

- Precondition: A scheduled run is waiting for approval.
- Action: Change the prompt and submit the previous approval.
- Expected result: The previous occurrence is skipped with a reason and the replacement prompt never runs under an old decision.
- Test: `packages/agent-app/tests/automations-once-845.test.ts::editing an automation retires the previous approval without running the replacement`
- Environment: Local service and a controlled clock.
- Known gaps: Remote runners have separate policies.
- Evidence: UNVERIFIED

<a id="mus-spec-14-1018a"></a>
#### MUS-SPEC-14-1018A: X and explicitly clicked browser events stay scoped to the configured account and origin and are deduplicated

- Precondition: An assistant has an opted-in X account and browser origin.
- Action: Submit a direct message and active-tab handoff, then replay and use a different sender or origin.
- Expected result: Allowed events enqueue once. Other senders and origins are ignored.
- Test: `packages/agent-app/tests/wave2-automations.test.ts::X messages and an explicitly clicked Chrome tab stay scoped and deduplicated`
- Environment: Isolated local inbox.
- Known gaps: Production X credentials and browser extension installation remain user-configured.
- Evidence: UNVERIFIED

<a id="mus-spec-14-1018b"></a>
#### MUS-SPEC-14-1018B: X polling uses the account identity, cursor and pagination without importing history

- Precondition: An assistant has an X bearer token and sender allowlist.
- Action: Poll the account twice with a paginated response.
- Expected result: The first poll establishes a high-water mark, self messages are skipped, later pages and new messages are delivered once.
- Test: `packages/agent-app/tests/wave2-automations.test.ts::X polling uses the account identity, cursor and pagination without importing history`
- Environment: Mock X API responses with real `sender_id` and `meta.next_token` fields.
- Known gaps: Production X credentials and webhook delivery remain user-configured.
- Evidence: UNVERIFIED

<a id="mus-spec-14-1015a"></a>
#### MUS-SPEC-14-1015A: allowed inbox events reach an assistant approval once across retries and restart

- Precondition: An assistant routine has a signed loopback webhook and an approval gate.
- Action: Submit signed message events, repeat one after restart and check the Gmail account filter.
- Expected result: Only matching events reach review, no duplicate firing and no unsolicited response.
- Test: `packages/agent-app/tests/wave2-automations.test.ts::allowed inbox events reach an assistant approval once across retries and restart`
- Environment: Local agent runtime, simulated provider payloads.
- Known gaps: Live accounts and public ingress need separate verification.
- Evidence: UNVERIFIED

<a id="mus-spec-14-1015b"></a>
#### MUS-SPEC-14-1015B: each Gmail account and personal chat has an independent inbox cursor and message identity

- Precondition: Two connected mailbox accounts and a personal messaging adapter.
- Action: Import messages with overlapping IDs and retry delivery.
- Expected result: Independent cursors, explicit scope and no self-message loops.
- Test: `packages/agent-app/tests/wave2-automations.test.ts::each Gmail account and personal chat has an independent inbox cursor and message identity`
- Environment: Local SQLite and simulated gateway messages.
- Known gaps: Account sign-in is separate.
- Evidence: UNVERIFIED

<a id="mus-spec-14-1018c"></a>
#### MUS-SPEC-14-1018C: browser handoff rejects unknown sites and delivers only approved tab metadata

- Precondition: A local browser watcher has one allowed site and a private token.
- Action: Send unauthorized and authorized browser events to the watcher.
- Expected result: Only the approved site reaches the pending decision. The URL query stays private.
- Test: `packages/agent-app/tests/wave2-automations.test.ts::browser handoff rejects unknown sites and delivers only approved tab metadata`
- Environment: Node 24, child process, loopback and isolated assistant.
- Known gaps: Browser installation is separate.
- Evidence: UNVERIFIED

<a id="mus-spec-14-1023a"></a>
#### MUS-SPEC-14-1023A: LinkedIn notices retain Gmail identity and the original sender restrictions

- Precondition: A connected mailbox opts into LinkedIn notification labels.
- Action: Submit a LinkedIn notice, replay it and submit a similarly named domain.
- Expected result: A single gated event identifies the notice as email. Other domains cannot claim the label or bypass sender restrictions.
- Test: `packages/agent-app/tests/wave2-automations.test.ts::LinkedIn notices retain Gmail identity and the original sender restrictions`
- Environment: Isolated signed listener and synthetic Gmail metadata.
- Known gaps: Native LinkedIn inbox access requires separate authorization.
- Evidence: UNVERIFIED

<a id="mus-spec-14-1058a"></a>
#### MUS-SPEC-14-1058A: Outlook delta polling establishes a baseline, follows safe links and deduplicates through the inbox

- Precondition: An Outlook account has a Graph delta feed.
- Action: Outlook delta polling establishes a baseline, follows safe links and deduplicates through the inbox.
- Expected result: Ignore existing messages and allow only trusted continuation URLs.
- Test: `packages/agent-app/tests/outlook-poll.test.ts::Outlook delta polling establishes a baseline, follows safe links and deduplicates through the inbox`
- Environment: Local automated tests with controlled inputs.
- Known gaps: Live accounts and physical hardware require separate verification.
- Evidence: UNVERIFIED

<a id="mus-spec-14-1058b"></a>
#### MUS-SPEC-14-1058B: Atlassian polling establishes a cursor without importing history and delivers later assigned updates

- Precondition: A Jira account has an existing assigned issue.
- Action: Atlassian polling establishes a cursor without importing history and delivers later assigned updates.
- Expected result: Skip its previous state and deliver its next update.
- Test: `packages/agent-app/tests/atlassian-poll.test.ts::Atlassian polling establishes a cursor without importing history and delivers later assigned updates`
- Environment: Local automated tests with controlled inputs.
- Known gaps: Live accounts and physical hardware require separate verification.
- Evidence: UNVERIFIED

<a id="mus-spec-14-1058c"></a>
#### MUS-SPEC-14-1058C: IMAP poll uses UIDVALIDITY, skips history, filters senders and never writes flags

- Precondition: A mailbox provides stable UID values and a sender filter.
- Action: IMAP poll uses UIDVALIDITY, skips history, filters senders and never writes flags.
- Expected result: Read new matching messages without changing flags.
- Test: `packages/agent-app/tests/imap-poll.test.ts::IMAP poll uses UIDVALIDITY, skips history, filters senders and never writes flags`
- Environment: Local automated tests with controlled inputs.
- Known gaps: Live accounts and physical hardware require separate verification.
- Evidence: UNVERIFIED

<a id="mus-spec-14-1058e"></a>
#### MUS-SPEC-14-1058E: assistant sources show every supported watcher and preserve live account state

- Precondition: Two accounts use the same service.
- Action: Open agent connections.
- Expected result: Preserve each account and distinguish missing services.
- Test: `packages/agent-app/tests/assistant-home-sources.test.tsx::assistant sources show every supported watcher and preserve live account state`
- Environment: Local test harness with controlled inputs.
- Known gaps: Live accounts and packaged releases require separate testing.
- Evidence: UNVERIFIED

<a id="mus-spec-14-1058d"></a>
#### MUS-SPEC-14-1058D: external inbox updates require agent approval and reach the paired phone once after restart

- Precondition: Signed watchers feed a private named agent.
- Action: Restart delivery, accept the request on a paired phone and read the answer.
- Expected result: Reject ungated requests and deliver the approved item once.
- Test: `packages/agent-app/tests/wave2-automations.test.ts::external inbox updates require agent approval and reach the paired phone once after restart`
- Environment: Local test harness with controlled inputs.
- Known gaps: Live accounts and packaged releases require separate testing.
- Evidence: UNVERIFIED

<a id="mus-spec-14-1058f"></a>
#### MUS-SPEC-14-1058F: Mattermost polling skips history, own posts, duplicates and isolates account cursors

- Precondition: A server has a selected channel with existing posts.
- Action: Poll it twice and repeat under another account.
- Expected result: Ignore history and own posts, and isolate channel cursors.
- Test: `packages/agent-app/tests/mattermost-poll.test.ts::Mattermost polling skips history, own posts, duplicates and isolates account cursors`
- Environment: Local test harness with controlled inputs.
- Known gaps: Live accounts and packaged releases require separate testing.
- Evidence: UNVERIFIED

<a id="mus-spec-14-1061a"></a>
#### MUS-SPEC-14-1061A: simultaneous private computer starts respect configured capacity without changing the default

- Precondition: Several independent workspaces start together.
- Action: Compare default, smaller and larger installation limits.
- Expected result: Admit only the configured number of simultaneous computers.
- Test: `packages/agent-app/tests/scoped-computers.test.ts::simultaneous private computer starts respect configured capacity without changing the default`
- Environment: Local test harness with controlled inputs.
- Known gaps: Live accounts and packaged releases require separate testing.
- Evidence: UNVERIFIED

<a id="mus-spec-14-1062a"></a>
#### MUS-SPEC-14-1062A: named assistant avatars persist, map to mobile summaries and reject unsupported values

- Precondition: A person creates a named agent.
- Action: Choose a character, change it, and try an unsupported value.
- Expected result: Preserve valid choices and reject arbitrary paths.
- Test: `packages/agent-app/tests/assistant-avatar.test.ts::named assistant avatars persist, map to mobile summaries and reject unsupported values`
- Environment: Local test harness with controlled inputs.
- Known gaps: Live accounts and packaged releases require separate testing.
- Evidence: UNVERIFIED

<a id="mus-spec-14-1063a"></a>
#### MUS-SPEC-14-1063A: project roster avatar keys persist through add and update and reject unknown values

- Precondition: A project has a specialist.
- Action: Add and update an avatar in the roster.
- Expected result: Keep the selected character and reject unrecognized keys.
- Test: `packages/agent-app/tests/project-team-avatar.test.ts::project roster avatar keys persist through add and update and reject unknown values`
- Environment: Local test harness with controlled inputs.
- Known gaps: Live accounts and packaged releases require separate testing.
- Evidence: UNVERIFIED

<a id="mus-spec-14-1058g"></a>
#### MUS-SPEC-14-1058G: an invalid watcher cannot impersonate a healthy source or display raw diagnostics

- Precondition: A monitor has malformed provider and status data.
- Action: Render its health summary.
- Expected result: Drop unknown services, constrain counters, and replace malformed states with a generic error.
- Test: `packages/agent-app/tests/assistant-monitoring.test.ts::an invalid watcher cannot impersonate a healthy source or display raw diagnostics`
- Environment: Local test harness with controlled inputs.
- Known gaps: Live accounts and packaged releases require separate testing.
- Evidence: UNVERIFIED

<a id="mus-spec-14-117a"></a>
#### MUS-SPEC-14-117A: HTTP MCP signs in with PKCE, renews while idle and revokes

- Precondition: An HTTP server with an OAuth challenge, path issuer and private encrypted storage fixture.
- Action: Authorize on loopback, reopen the database and secret store, rotate while idle, revoke, restart again and switch to manual bearer.
- Expected result: The provider receives the current bearer only in secret overrides. The grant stays out of settings and is removed on revoke.
- Test: `packages/agent-app/tests/mcp-client.test.ts::HTTP MCP signs in with PKCE, renews while idle and revokes`
- Environment: Node 24, loopback fixtures and synthetic keys.
- Known gaps: No production issuer or real keychain.
- Evidence: UNVERIFIED

<a id="mus-spec-14-117b"></a>
#### MUS-SPEC-14-117B: MCP OAuth rejects mismatched metadata and insecure destinations before sign-in

- Precondition: An HTTP MCP server configured for browser sign-in.
- Action: Offer a mismatched issuer, then a non-loopback plain HTTP token endpoint.
- Expected result: Neither case opens the browser or accepts a grant.
- Test: `packages/agent-app/tests/mcp-client.test.ts::MCP OAuth rejects mismatched metadata and insecure destinations before sign-in`
- Environment: Node 24, loopback issuer.
- Known gaps: No public network.
- Evidence: UNVERIFIED

<a id="mus-spec-14-117c"></a>
#### MUS-SPEC-14-117C: MCP renewal keeps a grant during outages but clears a rejected refresh

- Precondition: An authorized server has an expiring token.
- Action: Race renewals through an outage, reopen the store, retry successfully, then reject the rotated grant and restart.
- Expected result: One refresh is in flight. Transient errors keep valid access; invalid grants require sign-in without surfacing response bodies.
- Test: `packages/agent-app/tests/mcp-client.test.ts::MCP renewal keeps a grant during outages but clears a rejected refresh`
- Environment: Node 24, loopback issuer and controlled clock.
- Known gaps: No real provider.
- Evidence: UNVERIFIED

<a id="mus-spec-14-117d"></a>
#### MUS-SPEC-14-117D: HTTP MCP settings open sign-in and let the user cancel, retry and revoke

- Precondition: MCP settings open with an HTTP server and a fixture bridge.
- Action: Select OAuth, save, cancel the browser wait, sign in again, inspect the edited settings and revoke.
- Expected result: Desktop HTTP settings preserve OAuth inputs, wait for browser sign-in before testing, support cancellation and revoke access.
- Test: `packages/agent-app/tests/mcp-oauth-settings-dom.tsx::HTTP MCP settings open sign-in and let the user cancel, retry and revoke`
- Environment: React with linkedom and a recording bridge.
- Known gaps: No browser or live sign-in.
- Evidence: UNVERIFIED

<a id="mus-spec-14-1084a"></a>
#### MUS-SPEC-14-1084A: an agent is ready only with a fresh connection and reading its status starts no run

- Precondition: A new named agent, then a set-up inbox, then signed heartbeats, a stale one and an error.
- Action: Read the agent's status after each step.
- Expected result: Status moves from needs-setup to needs-connection to working, then to attention when the connection goes stale or errors. No run or provider call happens.
- Test: `packages/agent-app/tests/assistant-readiness.test.ts::an agent is ready only with a fresh connection and reading its status starts no run`
- Environment: Local test harness, fake local inbound adapter and a scripted provider; no accounts or network.
- Known gaps: No real provider account, no hosted server and no isolated computer.
- Evidence: UNVERIFIED

<a id="mus-spec-14-1084b"></a>
#### MUS-SPEC-14-1084B: pausing an agent stops wakes for waiting and new events, resume delivers once, and a restart stays paused

- Precondition: An agent has one approval waiting and a second inbound event pending.
- Action: Pause, deliver, resume, then pause again and restart the service.
- Expected result: No approval or run starts while paused, the queued event is kept, resume delivers it once, and the restarted service starts nothing.
- Test: `packages/agent-app/tests/assistant-readiness.test.ts::pausing an agent stops wakes for waiting and new events, resume delivers once, and a restart stays paused`
- Environment: Local test harness, fake local inbound adapter and a scripted provider; no accounts or network.
- Known gaps: No real provider account, no hosted server and no isolated computer.
- Evidence: UNVERIFIED

<a id="mus-spec-14-1084c"></a>
#### MUS-SPEC-14-1084C: two agents keep their own connections, a duplicate event wakes once and revoking one connection stops only that agent

- Precondition: Two agents each have a connected source and the same event reaches both.
- Action: Send a duplicate, revoke one agent's connection, then send another event to both and restore.
- Expected result: Each agent gets its own approval, the duplicate adds none, the revoked event is dropped for that agent, the other agent still receives it, and restoring needs a fresh heartbeat.
- Test: `packages/agent-app/tests/assistant-readiness.test.ts::two agents keep their own connections, a duplicate event wakes once and revoking one connection stops only that agent`
- Environment: Local test harness, fake local inbound adapter and a scripted provider; no accounts or network.
- Known gaps: No real provider account, no hosted server and no isolated computer.
- Evidence: UNVERIFIED

<a id="mus-spec-14-1084d"></a>
#### MUS-SPEC-14-1084D: the agent profile guides setup, shows real readiness, pauses and resumes, and does not poll

- Precondition: An agent profile with a recording bridge for each readiness state.
- Action: Open the profile, set up, pause, resume and wait.
- Expected result: Each state shows its own next step, no state says online unless it can receive work, pause and resume call the runtime, and idle time makes no extra reads.
- Test: `packages/agent-app/tests/assistant-readiness-dom.tsx::the agent profile guides setup, shows real readiness, pauses and resumes, and does not poll`
- Environment: Local test harness, fake local inbound adapter and a scripted provider; no accounts or network.
- Known gaps: No real provider account, no hosted server and no isolated computer.
- Evidence: UNVERIFIED

<a id="mus-spec-14-1228a"></a>
#### MUS-SPEC-14-1228A: an event for one agent never starts or queues work for another agent, a project chat or an ordinary routine

- Precondition: Two named agents and an ordinary routine on a project chat, each with its own signed hook.
- Action: Post an event for the first agent through its inbox watcher, post with the wrong agent's secret, add a body that names another chat, and post an inbox event into the ordinary routine.
- Expected result: Only the first agent's own inbox routine gets runs; the other agent and the routine get none; a wrong secret is refused; a body cannot choose its destination; the ordinary routine refuses inbox events; no turn starts before approval.
- Test: `packages/agent-app/tests/assistant-wake-scope-1228.test.ts::an event for one agent never starts or queues work for another agent, a project chat or an ordinary routine`
- Environment: Local test harness, loopback webhook, in-memory secret store and scripted provider; no accounts or network.
- Known gaps: Synthetic fakes only: not proof against a real Gmail, WhatsApp, Mattermost or Chrome account, or a real isolated computer.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/assistant-wake-scope-1228.test.ts; exit 0; 4 passed, 0 failed, 0 skipped; commit f8e3fac77ccefb29e521b0abe7e1962e84d60fa5

<a id="mus-spec-14-1228b"></a>
#### MUS-SPEC-14-1228B: an agent only wakes for accounts it was given: nothing connected, disconnected or revoked-and-restored is woken until its watcher reports in

- Precondition: Two agents of one person with different accounts; one never connected, one disconnected, one revoked then restored.
- Action: Deliver events for an unconnected account, an account another agent connected, a disconnected account, a revoked account and a restored account, with and without a fresh heartbeat.
- Expected result: An event waits (is kept, not dropped and not woken) until that agent's watcher reports that exact account connected; a revoked event is dropped; restoring needs a fresh heartbeat; a held event never blocks a later event for a connected account.
- Test: `packages/agent-app/tests/assistant-wake-scope-1228.test.ts::an agent only wakes for accounts it was given: nothing connected, disconnected or revoked-and-restored is woken until its watcher reports in`
- Environment: Local test harness, loopback webhook, in-memory secret store and scripted provider; no accounts or network.
- Known gaps: Synthetic fakes only: not proof against a real Gmail, WhatsApp, Mattermost or Chrome account, or a real isolated computer.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/assistant-wake-scope-1228.test.ts; exit 0; 4 passed, 0 failed, 0 skipped; commit f8e3fac77ccefb29e521b0abe7e1962e84d60fa5

<a id="mus-spec-14-1228c"></a>
#### MUS-SPEC-14-1228C: pause really stops wakes and resume gives a bounded catch-up: one approval waiting, one queued, the rest kept, never a flood

- Precondition: A connected agent with 60 events waiting while paused.
- Action: Pause, deliver, resume, deliver until nothing more is accepted, decline one approval, then pause again.
- Expected result: Paused delivers nothing and shows it cannot receive; resume accepts one approval and one queued run and keeps the other 58 in the watcher; declining one promotes the queued run and makes room for exactly one more; pausing again closes everything waiting; no turn starts without approval.
- Test: `packages/agent-app/tests/assistant-wake-scope-1228.test.ts::pause really stops wakes and resume gives a bounded catch-up: one approval waiting, one queued, the rest kept, never a flood`
- Environment: Local test harness, loopback webhook, in-memory secret store and scripted provider; no accounts or network.
- Known gaps: Synthetic fakes only: not proof against a real Gmail, WhatsApp, Mattermost or Chrome account, or a real isolated computer.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/assistant-wake-scope-1228.test.ts; exit 0; 4 passed, 0 failed, 0 skipped; commit f8e3fac77ccefb29e521b0abe7e1962e84d60fa5

<a id="mus-spec-14-1228d"></a>
#### MUS-SPEC-14-1228D: deleting an agent removes its inbox routine, secret, connection records and browser profile, and its old hook wakes nothing

- Precondition: Two named agents and an ordinary chat, with a browser host registered.
- Action: Delete the ordinary chat, then delete the first agent, then post to its old hook.
- Expected result: An ordinary chat removes no profile; deleting an agent removes its inbox routine, secret, connection records and private browser profile; the other agent keeps its routine; the old hook wakes nothing.
- Test: `packages/agent-app/tests/assistant-wake-scope-1228.test.ts::deleting an agent removes its inbox routine, secret, connection records and browser profile, and its old hook wakes nothing`
- Environment: Local test harness, loopback webhook, in-memory secret store and scripted provider; no accounts or network.
- Known gaps: Synthetic fakes only: not proof against a real Gmail, WhatsApp, Mattermost or Chrome account, or a real isolated computer.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/assistant-wake-scope-1228.test.ts; exit 0; 4 passed, 0 failed, 0 skipped; commit f8e3fac77ccefb29e521b0abe7e1962e84d60fa5

<a id="mus-spec-14-1228e"></a>
#### MUS-SPEC-14-1228E: two agents get different profiles and sessions, never the shared project or personal one

- Precondition: Two agents and a project chat open tabs on the same site.
- Action: Open all three, then try to repoint one agent's tab at the other agent's profile and build profiles from unsafe ids.
- Expected result: Each agent has its own profile and session (never the shared project or personal one); a tab cannot be repointed at another profile; an unsafe id is refused rather than merged.
- Test: `packages/agent-app/tests/agent-browser-profile-1228.test.ts::two agents get different profiles and sessions, never the shared project or personal one`
- Environment: Controller with fake Electron views and sessions; no real Chromium cookie store.
- Known gaps: Synthetic fakes only: not proof against a real Gmail, WhatsApp, Mattermost or Chrome account, or a real isolated computer.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/agent-browser-profile-1228.test.ts; exit 0; 2 passed, 0 failed, 0 skipped; commit f8e3fac77ccefb29e521b0abe7e1962e84d60fa5

<a id="mus-spec-14-1228f"></a>
#### MUS-SPEC-14-1228F: removing an agent erases only its own profile: its tabs close, its storage, cache and saved sessions go, the other agent keeps everything

- Precondition: Two agents with open tabs and saved sessions.
- Action: Remove the first agent's profile.
- Expected result: Its tabs close and its storage, cache, auth cache and saved sessions are cleared; the other agent's tab and cookies are untouched; an invalid profile id is refused.
- Test: `packages/agent-app/tests/agent-browser-profile-1228.test.ts::removing an agent erases only its own profile: its tabs close, its storage, cache and saved sessions go, the other agent keeps everything`
- Environment: Controller with fake Electron views and sessions; no real Chromium cookie store.
- Known gaps: Synthetic fakes only: not proof against a real Gmail, WhatsApp, Mattermost or Chrome account, or a real isolated computer.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/agent-browser-profile-1228.test.ts; exit 0; 2 passed, 0 failed, 0 skipped; commit f8e3fac77ccefb29e521b0abe7e1962e84d60fa5

<a id="mus-spec-14-1228g"></a>
#### MUS-SPEC-14-1228G: nobody can register a wake route into a project they cannot write to, or manage another person’s connector

- Precondition: A member with an editor grant on one project, a viewer grant on another and none on a third, plus a second member with no grants.
- Action: Try to route messages into each project, add a viewer-scoped project connector, add an org connector, and change someone else's connector.
- Expected result: Only the project the member can write to can be routed; viewer and no-grant projects, org scope and another person's connector are all refused.
- Test: `packages/server/tests/connector-wake-scope-1228.test.ts::nobody can register a wake route into a project they cannot write to, or manage another person’s connector`
- Environment: In-memory server store, fake connector adapter and scripted turn runner; no workspace, no network.
- Known gaps: Synthetic fakes only: not proof against a real Gmail, WhatsApp, Mattermost or Chrome account, or a real isolated computer.
- Evidence: local; cd packages/server && node --experimental-transform-types --test --test-concurrency=1 tests/connector-wake-scope-1228.test.ts; exit 0; 2 passed, 0 failed, 0 skipped; commit f8e3fac77ccefb29e521b0abe7e1962e84d60fa5

<a id="mus-spec-14-1228h"></a>
#### MUS-SPEC-14-1228H: a wake lands only in the routed project and agent for the linked owner; pause, removal and lost access stop delivery at once, with no catch-up flood

- Precondition: An org connector routed to one project and agent, with two linked members and one stranger.
- Action: Message from each, disable then re-enable the connector, remove the writer's grant, then remove the connector.
- Expected result: A wake lands only in the routed project and agent for the linked writer; a linked member without write access, and a stranger, start nothing; disabling stops wakes at once and re-enabling replays nothing; losing the grant or removing the connector stops the next message.
- Test: `packages/server/tests/connector-wake-scope-1228.test.ts::a wake lands only in the routed project and agent for the linked owner; pause, removal and lost access stop delivery at once, with no catch-up flood`
- Environment: In-memory server store, fake connector adapter and scripted turn runner; no workspace, no network.
- Known gaps: Synthetic fakes only: not proof against a real Gmail, WhatsApp, Mattermost or Chrome account, or a real isolated computer.
- Evidence: local; cd packages/server && node --experimental-transform-types --test --test-concurrency=1 tests/connector-wake-scope-1228.test.ts; exit 0; 2 passed, 0 failed, 0 skipped; commit f8e3fac77ccefb29e521b0abe7e1962e84d60fa5

<a id="mus-spec-14-1233a"></a>
#### MUS-SPEC-14-1233A: a redelivered chat message never runs a second turn, and the record survives a restart

- Precondition: A connector with a route and a person who is allowed to write, and a store that is closed and reopened part way through.
- Action: Deliver one message id twice, deliver it again after a restart, and deliver a message with a new id; age the records past the retention window.
- Expected result: The duplicate starts no second turn and is noted as duplicate-ignored (also after the restart); a new id runs; old records are pruned after the retention window and the table stays bounded.
- Test: `packages/server/tests/connector-hardening-1233.test.ts::a redelivered chat message never runs a second turn, and the record survives a restart`
- Environment: In-memory server store, fake connector adapter, scripted turn runner and an injectable clock; no network, no real chat platform.
- Known gaps: Delivery is at most once: the id is claimed before the turn, so a crash between the claim and the turn loses that one message rather than running it twice. Synthetic fakes only: adapter bot tagging is not exercised against live Slack, Telegram or Mattermost payloads. Limiters and counters are per process, in memory, and reset on restart.
- Evidence: local; cd packages/server && PATH=/opt/homebrew/opt/postgresql@14/bin:$PATH node --experimental-transform-types --test --test-concurrency=1 tests/connector-hardening-1233.test.ts; exit 0; 11 passed, 0 failed, 0 skipped; commit 0781daa6e995159d926ff8bc076e123921ec5d2d

<a id="mus-spec-14-1233b"></a>
#### MUS-SPEC-14-1233B: a bot message wakes an agent only through a route that allows bots, and says why when it does not

- Precondition: A route that does not allow bots, one that does (bots=true), and a human who posts between bot messages.
- Action: Send bot messages with and without a bot-allowing route, run two bots in a loop past four hops, reset with a human message, and send a fast pair of bots.
- Expected result: A bot message is held with a visible bot-held reason (and the command that allows it) unless the route allows bots; the loop stops at the hop cap of 4 with a bot-blocked reason, a human message resets it, a fast pair cools down for five minutes, and a refusal is never sent to a bot.
- Test: `packages/server/tests/connector-hardening-1233.test.ts::a bot message wakes an agent only through a route that allows bots, and says why when it does not`
- Environment: In-memory server store, fake connector adapter, scripted turn runner and an injectable clock; no network, no real chat platform.
- Known gaps: Synthetic fakes only: adapter bot tagging is not exercised against live Slack, Telegram or Mattermost payloads. Limiters and counters are per process, in memory, and reset on restart. The hop count is per process.
- Evidence: local; cd packages/server && PATH=/opt/homebrew/opt/postgresql@14/bin:$PATH node --experimental-transform-types --test --test-concurrency=1 tests/connector-hardening-1233.test.ts; exit 0; 11 passed, 0 failed, 0 skipped; commit 0781daa6e995159d926ff8bc076e123921ec5d2d

<a id="mus-spec-14-1233c"></a>
#### MUS-SPEC-14-1233C: one sender cannot flood a connector: a token bucket sheds the burst, one notice is sent, and others are unaffected

- Precondition: A connector with a route and a per-sender bucket of 8 messages refilled at one every five seconds.
- Action: One sender sends a burst, then waits for a refill; another sender sends at the same time.
- Expected result: The burst beyond the bucket is shed with a rate-limited event and one notice reply, the sender may send again after the refill, and the other sender is unaffected.
- Test: `packages/server/tests/connector-hardening-1233.test.ts::one sender cannot flood a connector: a token bucket sheds the burst, one notice is sent, and others are unaffected`
- Environment: In-memory server store, fake connector adapter, scripted turn runner and an injectable clock; no network, no real chat platform.
- Known gaps: Synthetic fakes only: adapter bot tagging is not exercised against live Slack, Telegram or Mattermost payloads. Limiters and counters are per process, in memory, and reset on restart. The bucket size is a constructor option, not a per-connector setting.
- Evidence: local; cd packages/server && PATH=/opt/homebrew/opt/postgresql@14/bin:$PATH node --experimental-transform-types --test --test-concurrency=1 tests/connector-hardening-1233.test.ts; exit 0; 11 passed, 0 failed, 0 skipped; commit 0781daa6e995159d926ff8bc076e123921ec5d2d

<a id="mus-spec-14-1233d"></a>
#### MUS-SPEC-14-1233D: rapid messages from one sender in one thread become one turn after a quiet gap, with a max wait and a cap

- Precondition: Collecting on with a 1.5 second quiet gap, an 8 second maximum wait and a cap of 20, on an injected clock.
- Action: Send several messages quickly, keep sending past the maximum wait, exceed the cap, switch collecting off, and stop the server with messages waiting.
- Expected result: The messages run as one turn after the quiet gap; the maximum wait and the cap release a batch; zero turns collecting off; a shutdown never leaves a waiter hanging.
- Test: `packages/server/tests/connector-hardening-1233.test.ts::rapid messages from one sender in one thread become one turn after a quiet gap, with a max wait and a cap`
- Environment: In-memory server store, fake connector adapter, scripted turn runner and an injectable clock; no network, no real chat platform.
- Known gaps: Collecting adds about 1.5 seconds before a turn starts and is configured by environment (MUSTER_SERVER_CONNECTOR_COLLECT_MS), not per connector. Synthetic fakes only: adapter bot tagging is not exercised against live Slack, Telegram or Mattermost payloads. Limiters and counters are per process, in memory, and reset on restart.
- Evidence: local; cd packages/server && PATH=/opt/homebrew/opt/postgresql@14/bin:$PATH node --experimental-transform-types --test --test-concurrency=1 tests/connector-hardening-1233.test.ts; exit 0; 11 passed, 0 failed, 0 skipped; commit 0781daa6e995159d926ff8bc076e123921ec5d2d

<a id="mus-spec-14-1233e"></a>
#### MUS-SPEC-14-1233E: chat text reaches the agent as a labelled untrusted block with template tokens and control characters removed

- Precondition: Chat text that contains chat-template tokens, instruction markers, control and zero-width characters and a forged end marker.
- Action: Frame the text for the agent and read the result.
- Expected result: The text sits between fixed untrusted-message markers after a fixed instruction line; template tokens, control, zero-width and bidirectional characters are removed; the text cannot close its own block; ordinary text is unchanged. This is defence in depth, not a guarantee.
- Test: `packages/server/tests/connector-hardening-1233.test.ts::chat text reaches the agent as a labelled untrusted block with template tokens and control characters removed`
- Environment: Node 24, no server.
- Known gaps: Not a defence against a model that follows injected text anyway: the real controls are the person's project access, the route scope and tool permissions.
- Evidence: local; cd packages/server && PATH=/opt/homebrew/opt/postgresql@14/bin:$PATH node --experimental-transform-types --test --test-concurrency=1 tests/connector-hardening-1233.test.ts; exit 0; 11 passed, 0 failed, 0 skipped; commit 0781daa6e995159d926ff8bc076e123921ec5d2d

<a id="mus-spec-14-1233f"></a>
#### MUS-SPEC-14-1233F: inbox text loses template tokens, control and hidden characters before it is stored; ordinary text is unchanged

- Precondition: An assistant inbox with a signed local hook.
- Action: Add events whose sender and excerpt hold template tokens, instruction markers, control and zero-width characters, and ordinary events with accents, quotes and tabs.
- Expected result: The stored sender and excerpt have the structure removed and keep their words; ordinary text is stored unchanged.
- Test: `packages/agent-app/tests/assistant-inbox-untrusted-1233.test.ts::inbox text loses template tokens, control and hidden characters before it is stored; ordinary text is unchanged`
- Environment: Node 24, temporary SQLite file; no network.
- Known gaps: Defence in depth only; the prompt that receives the text already says it is untrusted. The sanitiser is a copy of the server one (the packages share no source).
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/assistant-inbox-untrusted-1233.test.ts; exit 0; 1 passed, 0 failed, 0 skipped; commit 0781daa6e995159d926ff8bc076e123921ec5d2d

<a id="mus-spec-14-1236a"></a>
#### MUS-SPEC-14-1236A: an agent over its hourly turn cap is held: no model call, a visible reason with the fix, one notice, and the window resets

- Precondition: An unattended agent (webhook-started routine) with an hourly cap of 2 turns, nobody watching.
- Action: Wake it three times and more, then move the clock past the hour.
- Expected result: The first two wakes run; the next is held with a reason naming the cap, the reset time and the fix; no model call is made; the owner gets one notice however many wakes are dropped; the hold is visible on the automation; the window resets after an hour.
- Test: `packages/agent-app/tests/unattended-safety-1236.test.ts::an agent over its hourly turn cap is held: no model call, a visible reason with the fix, one notice, and the window resets`
- Environment: Local test harness, loopback webhook, in-memory secret store and scripted provider; no accounts or network.
- Known gaps: Counting is of unattended turns started, recorded at dispatch, so a retried wake cannot slip past. It is not a billing figure. Synthetic fakes only: a scripted provider, loopback webhook and in-memory secret store. Not proof against a real connector, a real model price list or a real device.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/unattended-safety-1236.test.ts; exit 0; 8 passed, 0 failed, 0 skipped; commit 5f82c67aff25b33dee680f008959aa837598e529

<a id="mus-spec-14-1236b"></a>
#### MUS-SPEC-14-1236B: the daily turn cap holds across hours, and only the owner raising the cap continues early

- Precondition: An agent with a daily cap of 3 turns and a high hourly cap.
- Action: Run 3 turns spread over hours, wake it again, retry, then raise the cap through the normal edit.
- Expected result: The fourth wake and its retries are held with the daily reason; only the owner raising the cap lets the next wake run before the window rolls over.
- Test: `packages/agent-app/tests/unattended-safety-1236.test.ts::the daily turn cap holds across hours, and only the owner raising the cap continues early`
- Environment: Local test harness, loopback webhook, in-memory secret store and scripted provider; no accounts or network.
- Known gaps: Rolling 24 hour window, not a calendar day. A manual Run now is counted but never held (it is the owner acting). Synthetic fakes only: a scripted provider, loopback webhook and in-memory secret store. Not proof against a real connector, a real model price list or a real device.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/unattended-safety-1236.test.ts; exit 0; 8 passed, 0 failed, 0 skipped; commit 5f82c67aff25b33dee680f008959aa837598e529

<a id="mus-spec-14-1236c"></a>
#### MUS-SPEC-14-1236C: the daily dollar cap counts real ledger cost, and a held agent asks its owner instead of silently dropping work

- Precondition: An agent with a $5 daily cap and a model price set so a turn costs about $3.
- Action: Run two turns, wake it again, then move the clock a day.
- Expected result: Cost is read from the existing turn ledger by run id; the third wake is held with a reason naming the cap; the owner is told once; the window resets after a day.
- Test: `packages/agent-app/tests/unattended-safety-1236.test.ts::the daily dollar cap counts real ledger cost, and a held agent asks its owner instead of silently dropping work`
- Environment: Local test harness, loopback webhook, in-memory secret store and scripted provider; no accounts or network.
- Known gaps: A model with no known price reports no cost, so the dollar cap cannot see it (turn caps still apply). Cost lands after the turn settles, so one turn can overshoot the cap. Synthetic fakes only: a scripted provider, loopback webhook and in-memory secret store. Not proof against a real connector, a real model price list or a real device.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/unattended-safety-1236.test.ts; exit 0; 8 passed, 0 failed, 0 skipped; commit 5f82c67aff25b33dee680f008959aa837598e529

<a id="mus-spec-14-1236d"></a>
#### MUS-SPEC-14-1236D: defaults are conservative, bad values fall back, and only non-default limits are stored

- Precondition: A new automation with no limits set.
- Action: Read its safety view; pass negative, text and NaN limits to the parser.
- Expected result: The defaults are 6 turns an hour, 40 a day, $5 a day, a 30 minute approval expiry and a breaker of 3 failures in 60 minutes; bad values fall back to the defaults; a value equal to the default is not stored, except a turn cap the owner set, whose default follows the schedule (#1294).
- Test: `packages/agent-app/tests/unattended-safety-1236.test.ts::defaults are conservative, bad values fall back, and only non-default limits are stored`
- Environment: Local test harness, loopback webhook, in-memory secret store and scripted provider; no accounts or network.
- Known gaps: The defaults are a judgement, not measured from real use; the owner can change each limit. Synthetic fakes only: a scripted provider, loopback webhook and in-memory secret store. Not proof against a real connector, a real model price list or a real device.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/unattended-safety-1236.test.ts; exit 0; 8 passed, 0 failed, 0 skipped; commit 1c0259f6dafce5bb1de97300c48a6bfabd12b32f

<a id="mus-spec-14-1236e"></a>
#### MUS-SPEC-14-1236E: a pending approval from an unattended run expires after the configured minutes, cancels the run as "approval expired" and a late click is refused

- Precondition: A webhook-started run whose provider asks for approval, with an approval expiry of 10 minutes; and an ordinary chat as control.
- Action: Let the deadline pass and sweep; then click approve on the expired card. In the control chat, read the deadline.
- Expected result: The card expires, the provider is answered with a decline (never an approval), the run ends as interrupted with an "approval expired" reason naming the minutes, and the late approve is refused with a clear message. An ordinary chat keeps its two hour window.
- Test: `packages/agent-app/tests/unattended-safety-1236.test.ts::a pending approval from an unattended run expires after the configured minutes, cancels the run as "approval expired" and a late click is refused`
- Environment: Local test harness, loopback webhook, in-memory secret store and scripted provider; no accounts or network.
- Known gaps: Applies to approvals and questions raised by a run; the start-the-run gate does not expire. The expiry is checked by the sweep and the timer; a machine asleep past the deadline expires it on wake. Synthetic fakes only: a scripted provider, loopback webhook and in-memory secret store. Not proof against a real connector, a real model price list or a real device.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/unattended-safety-1236.test.ts; exit 0; 8 passed, 0 failed, 0 skipped; commit 5f82c67aff25b33dee680f008959aa837598e529

<a id="mus-spec-14-1236f"></a>
#### MUS-SPEC-14-1236F: three failed wake runs in the window pause the wake path and alert the owner once; only an explicit resume continues

- Precondition: An unattended agent whose provider fails every run.
- Action: Fail three wake runs, wake again, wait three hours, then resume; separately, fail runs spread beyond the window and use Run now.
- Expected result: The third failure pauses the wake path (no model call, a reason with the fix), the owner is told once, time passing does not lift it, Resume does; failures outside the window and manual runs do not trip it.
- Test: `packages/agent-app/tests/unattended-safety-1236.test.ts::three failed wake runs in the window pause the wake path and alert the owner once; only an explicit resume continues`
- Environment: Local test harness, loopback webhook, in-memory secret store and scripted provider; no accounts or network.
- Known gaps: Counts failed non-manual runs of that automation, not provider outages across agents. Synthetic fakes only: a scripted provider, loopback webhook and in-memory secret store. Not proof against a real connector, a real model price list or a real device.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/unattended-safety-1236.test.ts; exit 0; 8 passed, 0 failed, 0 skipped; commit 5f82c67aff25b33dee680f008959aa837598e529

<a id="mus-spec-14-1236g"></a>
#### MUS-SPEC-14-1236G: the classifier names send, spend, delete and credential calls and lets read-only calls through

- Precondition: Commands, app tool calls and file changes of the kinds an agent makes.
- Action: Classify each.
- Expected result: Reads and edits inside the folder pass; sends, spends, deletes and credential reads are named; a command that cannot be shown to be read-only is "unverified" and treated as risky (fail closed).
- Test: `packages/agent-app/tests/unattended-taint-1236.test.ts::the classifier names send, spend, delete and credential calls and lets read-only calls through`
- Environment: Local test harness, loopback webhook, in-memory secret store and scripted provider; no accounts or network.
- Known gaps: A rule list, not a proof: a hostile prompt may find a spelling it misses. It reuses the Auto-access read-only list so there is one definition of safe reads. Synthetic fakes only: a scripted provider, loopback webhook and in-memory secret store. Not proof against a real connector, a real model price list or a real device.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/unattended-taint-1236.test.ts; exit 0; 4 passed, 0 failed, 0 skipped; commit 5f82c67aff25b33dee680f008959aa837598e529

<a id="mus-spec-14-1236h"></a>
#### MUS-SPEC-14-1236H: a webhook-started run in Full access still needs a person for a send, a delete and a credential read, and reads freely

- Precondition: A webhook routine in Full access whose provider asks for a read, a push, a delete and a credential read; a manual run and an ordinary Full access chat as controls.
- Action: Post the webhook; answer each card; run the same calls manually and in a plain chat.
- Expected result: The read passes without a card; each risky call shows a card saying it came from outside text and what it would do; approve-for-session is downgraded to this one call; manual runs and ordinary chats are unchanged.
- Test: `packages/agent-app/tests/unattended-taint-1236.test.ts::a webhook-started run in Full access still needs a person for a send, a delete and a credential read, and reads freely`
- Environment: Local test harness, loopback webhook, in-memory secret store and scripted provider; no accounts or network.
- Known gaps: A deliberate exception to "Full access never asks", for outside-text runs only. Calls a provider trusts on its own never reach this path; Muster cannot gate them. Synthetic fakes only: a scripted provider, loopback webhook and in-memory secret store. Not proof against a real connector, a real model price list or a real device.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/unattended-taint-1236.test.ts; exit 0; 4 passed, 0 failed, 0 skipped; commit 5f82c67aff25b33dee680f008959aa837598e529

<a id="mus-spec-14-1237a"></a>
#### MUS-SPEC-14-1237A: a sender flooding across many threads is told once, not once per thread

- Precondition: A connector with a route and a per-sender bucket of 8 messages; on Mattermost every top-level post is its own thread.
- Action: One sender posts 20 messages, each in a new thread, then a second sender posts 12 the same way.
- Expected result: Eight turns run for the first sender; the rest are shed with one rate-limited event and one notice; the second sender gets their own single notice.
- Test: `packages/server/tests/connector-real-1237.test.ts::a flood spread over many threads gets one rate-limit notice for the sender, not one per thread`
- Environment: In-memory server store, fake connector adapter or a local fake Mattermost server (http plus websocket upgrade) with payload shapes captured from a real Mattermost 12.2.1 server; no external network.
- Known gaps: Found by driving a real Mattermost server (6 notices for one flood before the fix); the real-server run is in the handoff evidence 16-real-mm, not in CI. The throttle is per process and in memory.
- Evidence: local; cd packages/server && PATH=/opt/homebrew/opt/postgresql@14/bin:$PATH node --experimental-transform-types --test --test-concurrency=1 tests/connector-real-1237.test.ts; exit 0; 2 passed, 0 failed, 0 skipped; commit 1683f18c901529b0de2f73c653e2f44e980c2b7b

<a id="mus-spec-14-1237b"></a>
#### MUS-SPEC-14-1237B: after a websocket drop the Mattermost adapter replays the human posts it missed, once

- Precondition: A Mattermost adapter that has connected once, and a post from before that first connection.
- Action: The websocket drops; while it is down a person posts a mention, the bot posts, a system post lands and a mention older than ten minutes exists; the adapter reconnects, then drops and reconnects again with nothing new.
- Expected result: Only the person's recent mention from after the first connection is delivered after the reconnect, exactly once; own, system, too-old, already-seen and pre-connection posts are skipped; an empty gap delivers nothing.
- Test: `packages/server/tests/connector-real-1237.test.ts::after a dropped connection the adapter fetches what was posted while it was down, once, newest window only, and not on first connect`
- Environment: In-memory server store, fake connector adapter or a local fake Mattermost server (http plus websocket upgrade) with payload shapes captured from a real Mattermost 12.2.1 server; no external network.
- Known gaps: Found by cutting the connection to a real Mattermost server (no backfill before the fix). A connector an admin switched off does not replay on re-enable, by design. Only channels the bot is a member of are scanned. Guests, Slack and Telegram are not covered.
- Evidence: local; cd packages/server && PATH=/opt/homebrew/opt/postgresql@14/bin:$PATH node --experimental-transform-types --test --test-concurrency=1 tests/connector-real-1237.test.ts; exit 0; 2 passed, 0 failed, 0 skipped; commit 1683f18c901529b0de2f73c653e2f44e980c2b7b

<a id="mus-spec-14-1239a"></a>
#### MUS-SPEC-14-1239A: an unattended run that repeats the same failing call is told once, then stopped (stopped:repeat), never reported as succeeded

- Precondition: An unattended agent (webhook-started routine) whose scripted provider makes the same failing shell call over and over, then would have gone on to finish.
- Action: Wake the agent; the provider reports the identical failing call three times.
- Expected result: After the second failure one steering note tells the model to change the call; after the third the run is stopped, the run list shows it as failed with a reason starting `stopped:repeat` that names the call and the error, a notice sits in the chat, and the model is never asked for the work that would have followed. It is not recorded as completed.
- Test: `packages/agent-app/tests/unattended-repeat-1239.test.ts::an unattended run that repeats the same failing call is told once, then stopped as stopped:repeat naming the call and its error`
- Environment: Local test harness, loopback webhook, in-memory secret store and a scripted provider that emits tool events; no accounts or network.
- Known gaps: A different error text or different arguments is a different call and starts a new count. The thresholds (2 and 3) are fixed, not a setting. Synthetic fakes only: a scripted provider, not a real model looping on a real tool.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/unattended-repeat-1239.test.ts; exit 0; 3 passed, 0 failed, 0 skipped; commit 1df974ce411d8084b764b6eb6b02856f6dfcaea3

<a id="mus-spec-14-1239b"></a>
#### MUS-SPEC-14-1239B: an unattended run whose steps keep returning an identical result is stopped for making no progress

- Precondition: An unattended agent whose scripted provider polls with changing arguments but always gets the same answer.
- Action: Emit steps with the same result: five, then one different, then eight in a row.
- Expected result: A note arrives at the fifth identical result; the different result resets the count so nothing stops; the eighth identical result in a row ends the run as failed with a reason starting `stopped:repeat` that says no step made progress.
- Test: `packages/agent-app/tests/unattended-repeat-1239.test.ts::an unattended run whose steps keep returning the same result is stopped for making no progress, and a different result starts the count again`
- Environment: Local test harness, loopback webhook, in-memory secret store and a scripted provider that emits tool events; no accounts or network.
- Known gaps: Identity is by the first 2,000 characters of the result with numbers masked, so output that differs only in later text counts as the same. Fixed thresholds. Synthetic fakes only.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/unattended-repeat-1239.test.ts; exit 0; 3 passed, 0 failed, 0 skipped; commit 1df974ce411d8084b764b6eb6b02856f6dfcaea3

<a id="mus-spec-14-1239c"></a>
#### MUS-SPEC-14-1239C: the repeat breaker never touches a run a person is attending

- Precondition: The same scripted provider as above, driven from a plain chat and from a manual Run now of an automation.
- Action: Make the identical failing call five times in each.
- Expected result: No steering note is sent and the run is not stopped; both finish as completed.
- Test: `packages/agent-app/tests/unattended-repeat-1239.test.ts::a person typing in a chat, or pressing Run now, is never stopped by the repeat breaker`
- Environment: Local test harness, loopback webhook, in-memory secret store and a scripted provider that emits tool events; no accounts or network.
- Known gaps: By design the person is the safeguard for attended runs. Synthetic fakes only.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/unattended-repeat-1239.test.ts; exit 0; 3 passed, 0 failed, 0 skipped; commit 1df974ce411d8084b764b6eb6b02856f6dfcaea3

<a id="mus-spec-14-1241a"></a>
#### MUS-SPEC-14-1241A: an automation that keeps failing pauses itself after N failures in a row, however slowly they come

- Precondition: A routine started by a webhook, a scripted provider that fails every run, a fatigue setting of 5 (default) and a crash-loop window of one minute with failures spread ten minutes apart.
- Action: Five automatic runs fail ten minutes apart, then a sixth wake arrives.
- Expected result: After the fifth failure the automation is paused (not deleted) with a hold that names five failures in a row and the last error and says how to resume; the owner gets one notice; the sixth wake makes no model call. The crash-loop rule (3 in an hour) did not fire because the failures were spread out.
- Test: `packages/agent-app/tests/automation-fatigue-1241.test.ts::a routine that fails five times in a row, however far apart, is paused once with the last error, and the next wake makes no model call`
- Environment: Local test harness, loopback webhook, in-memory secret store and a scripted provider; no accounts or network.
- Known gaps: Fixed default 5; the setting accepts 3 to 20 and anything else falls back to 5. Reuses the crash-loop pause state and resume, so there is one pause, one notice and one resume. Synthetic fakes only.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/automation-fatigue-1241.test.ts; exit 0; 5 passed, 0 failed, 0 skipped; commit adc4cb92f6851ada693c2d1cc742e357b9f7825f

<a id="mus-spec-14-1241b"></a>
#### MUS-SPEC-14-1241B: a success resets the count, and skipped runs, held runs and Run now do not count either way

- Precondition: The same routine with a fatigue setting of 3.
- Action: Fail twice, succeed once, fail twice more; separately fail twice then press Run now with a failing prompt twice.
- Expected result: No pause in either case: the success starts the count again, and manual runs are the owner acting and are neither counted as failures nor as successes.
- Test: `packages/agent-app/tests/automation-fatigue-1241.test.ts::failures broken by a success, or caused by Run now, never reach the fatigue count`
- Environment: Local test harness, loopback webhook, in-memory secret store and a scripted provider; no accounts or network.
- Known gaps: Skipped and missed runs are neutral by design. Synthetic fakes only.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/automation-fatigue-1241.test.ts; exit 0; 5 passed, 0 failed, 0 skipped; commit adc4cb92f6851ada693c2d1cc742e357b9f7825f

<a id="mus-spec-14-1241c"></a>
#### MUS-SPEC-14-1241C: the owner resumes a fatigued automation with the existing resume command, and the count starts again

- Precondition: An automation paused by fatigue.
- Action: Call automations.resume, then fail again twice.
- Expected result: The hold lifts, the next wake runs, and only failures after the resume count toward a new pause (two failures do not pause it again).
- Test: `packages/agent-app/tests/automation-fatigue-1241.test.ts::resume lifts the fatigue pause and failures before it no longer count`
- Environment: Local test harness, loopback webhook, in-memory secret store and a scripted provider; no accounts or network.
- Known gaps: The same command lifts a crash-loop pause; there is no separate button and no UI work here. Synthetic fakes only.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/automation-fatigue-1241.test.ts; exit 0; 5 passed, 0 failed, 0 skipped; commit adc4cb92f6851ada693c2d1cc742e357b9f7825f

<a id="mus-spec-14-1241d"></a>
#### MUS-SPEC-14-1241D: at most 20 automations may be enabled at once (configurable); creating or enabling past the cap is refused

- Precondition: A workspace with a cap of 2 set through automations.settings.set, and one more enabled automation than the cap already present from before the cap was lowered.
- Action: Create a third automation, resume a paused one, then pause one and create another; read and set the cap with values 0, 3 and 500.
- Expected result: The third create and the enabling resume are refused with a message that names the cap and how to fix it; automations already over the cap keep running; pausing one makes room; a cap outside 1 to 50 is rejected; the default is 20.
- Test: `packages/agent-app/tests/automation-fatigue-1241.test.ts::creating or resuming past the enabled cap is refused with a clear message, existing ones are left alone, and the cap is configurable`
- Environment: Local test harness, loopback webhook, in-memory secret store and a scripted provider; no accounts or network.
- Known gaps: Counted per workspace (this runtime), not per person: the desktop runtime has one owner, and the hosted server checks people separately. Inbox agent setup does not go through the cap. Synthetic fakes only.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/automation-fatigue-1241.test.ts; exit 0; 5 passed, 0 failed, 0 skipped; commit adc4cb92f6851ada693c2d1cc742e357b9f7825f

<a id="mus-spec-14-1241e"></a>
#### MUS-SPEC-14-1241E: an automation with an end time never fires after it, shows as ended, and an invalid or past end time is refused

- Precondition: A routine with endsAt a few minutes ahead, a warped clock and a webhook.
- Action: Fire before the end time, move the clock past it, fire by webhook and by Run now, then try to save an end time that is not a date or is already past.
- Expected result: Before the end it runs; after it the webhook is skipped with an "ended" reason, Run now is refused, the view says ended and an ended automation does not count toward the cap; the invalid and past values are refused with a clear message; the end time survives an edit and a restart of the service.
- Test: `packages/agent-app/tests/automation-fatigue-1241.test.ts::after its end time an automation never fires, shows as ended, and bad end times are refused`
- Environment: Local test harness, loopback webhook, in-memory secret store and a scripted provider; no accounts or network.
- Known gaps: Time is the runtime clock; a machine asleep past the end time simply never fires it on wake. Extending the end time to a later moment makes it live again. Synthetic fakes only.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/automation-fatigue-1241.test.ts; exit 0; 5 passed, 0 failed, 0 skipped; commit adc4cb92f6851ada693c2d1cc742e357b9f7825f

<a id="mus-spec-14-1294a"></a>
#### MUS-SPEC-14-1294A: turn caps the owner never set follow the schedule, and explicit limits are kept exactly as set

- Precondition: Automations every 10 minutes, every 5 minutes and on a */10 cron with no limits, and two with a turn cap the owner set (3, and 6).
- Action: Save them and read each safety view; evaluate the hourly cap over six scheduled turns in the last hour.
- Expected result: Unset turn caps leave room for the schedule: 7 an hour for every 10 minutes and the cron, 13 for every 5 minutes, and at least 24 times that a day; rarely firing schedules keep 6. The owner’s 3 and 6 stay 3 and 6. Six scheduled turns of a 10-minute automation in an hour are not held.
- Test: `packages/agent-app/tests/automation-limits-approvals-1294.test.ts::turn caps the owner never set follow the schedule, and explicit limits are kept exactly as set`
- Environment: Local test harness: the real service on a scratch data directory, closed and opened again on the same directory for each restart; loopback webhook, in-memory secret store and a scripted provider; no accounts, network or model.
- Known gaps: Only interval and cron schedules have a firing rate; daily, once, watch, repository and webhook automations keep the plain defaults. Synthetic fakes only.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/automation-limits-approvals-1294.test.ts; exit 0; 5 passed, 0 failed, 0 skipped; commit 1c0259f6dafce5bb1de97300c48a6bfabd12b32f

<a id="mus-spec-14-1294b"></a>
#### MUS-SPEC-14-1294B: a catch-up run after a restart does not use up the hourly window, so the next scheduled run still goes

- Precondition: An automation every 10 minutes with an hourly cap of 5 the owner set, four scheduled runs done.
- Action: Close the service across the next firing, open it again five minutes later, then let the next scheduled firing come.
- Expected result: One catch-up run covers the missed firing; the hourly usage still reads 4; the next scheduled run goes, nothing is skipped or held, and the catch-up still counts toward the day.
- Test: `packages/agent-app/tests/automation-limits-approvals-1294.test.ts::a catch-up run after a restart does not use up the hourly window, so the next scheduled run still goes`
- Environment: Local test harness: the real service on a scratch data directory, closed and opened again on the same directory for each restart; loopback webhook, in-memory secret store and a scripted provider; no accounts, network or model.
- Known gaps: The clock is the scheduler clock, moved by the test; a real sleep or crash was not exercised. Synthetic fakes only.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/automation-limits-approvals-1294.test.ts; exit 0; 5 passed, 0 failed, 0 skipped; commit 1c0259f6dafce5bb1de97300c48a6bfabd12b32f

<a id="mus-spec-14-1294c"></a>
#### MUS-SPEC-14-1294C: a pending approval of an unattended run survives a restart, and approving it runs its webhook event once

- Precondition: A webhook routine (new chat per event, workspace access) whose run asks to delete a file and waits on its approval card.
- Action: Quit gracefully while the card waits, start again, approve the card, then answer it again and restart a second time.
- Expected result: After the restart the card is pending (not unavailable) and counts as a live request; nothing ran meanwhile. Approving it runs the same event once with its own values; the approved action goes through without a second card. The same answer again is applied once and a different one is refused (MUS-SPEC-14-1316E); a second restart runs nothing more.
- Test: `packages/agent-app/tests/automation-limits-approvals-1294.test.ts::a pending approval of an unattended run survives a restart, and approving it runs its webhook event once`
- Environment: Local test harness: the real service on a scratch data directory, closed and opened again on the same directory for each restart; loopback webhook, in-memory secret store and a scripted provider; no accounts, network or model.
- Known gaps: Only command, file-change and tool-call cards of unattended runs re-run their event; an elicitation card of an unattended run is restored as an ordinary chat card (MUS-SPEC-05-1316A), so answering it continues its chat, and an app's own tool-call card still comes back unavailable. The re-run goes through the automation’s overlap rule: if its chat still needs a provider status check after the restart, the re-run is queued behind it (or skipped when overlap is skip). Only a new-chat target was exercised. Synthetic fakes only.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/automation-limits-approvals-1294.test.ts; exit 0; 5 passed, 0 failed, 0 skipped; commit 118c598ef230e7402f0bccd7b6a49b50f1d37701

<a id="mus-spec-14-1294d"></a>
#### MUS-SPEC-14-1294D: a restored approval still expires on its stored deadline, resolves to "don't act", and a late yes runs nothing

- Precondition: A webhook routine with a 10 minute approval window whose run waits on an approval card.
- Action: Restart, move the clock past the deadline and sweep; approve late. Then raise a second card and restart after its deadline has passed.
- Expected result: The restored card expires on its stored deadline, the late approve is refused naming the 10 minutes, and the event never runs again; a card whose deadline passed while closed comes back expired.
- Test: `packages/agent-app/tests/automation-limits-approvals-1294.test.ts::a restored approval still expires on its stored deadline, resolves to "don't act", and a late yes runs nothing`
- Environment: Local test harness: the real service on a scratch data directory, closed and opened again on the same directory for each restart; loopback webhook, in-memory secret store and a scripted provider; no accounts, network or model.
- Known gaps: Expiry is checked by the same timer and sweep as other approvals; a machine asleep past the deadline expires it on wake. Synthetic fakes only.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/automation-limits-approvals-1294.test.ts; exit 0; 5 passed, 0 failed, 0 skipped; commit 1c0259f6dafce5bb1de97300c48a6bfabd12b32f

<a id="mus-spec-14-1294e"></a>
#### MUS-SPEC-14-1294E: a pre-run approval gate expires on the approval window, also across a restart, and approving it late runs nothing

- Precondition: A webhook routine with the pre-run approval gate on and a 10 minute approval window.
- Action: Let a gate wait past the window, list the gates, approve and decline it; raise another gate, quit, and start again after its window.
- Expected result: The expired gate is no longer offered, its run is skipped as "approval expired" naming the minutes with nothing approved or run, a late approve is refused and a late decline is accepted; a new event is not blocked behind it; a gate stored before the restart expires at start; no gated run ever reaches the model.
- Test: `packages/agent-app/tests/automation-limits-approvals-1294.test.ts::a pre-run approval gate expires on the approval window, also across a restart, and approving it late runs nothing`
- Environment: Local test harness: the real service on a scratch data directory, closed and opened again on the same directory for each restart; loopback webhook, in-memory secret store and a scripted provider; no accounts, network or model.
- Known gaps: The gate window is the automation’s unattended approval window (30 minutes by default), so an inbox event nobody approves in that time is dropped, not kept. Synthetic fakes only.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/automation-limits-approvals-1294.test.ts; exit 0; 5 passed, 0 failed, 0 skipped; commit 1c0259f6dafce5bb1de97300c48a6bfabd12b32f

<a id="mus-spec-14-1290a"></a>
#### MUS-SPEC-14-1290A: A correctly signed, fresh Slack event wakes the routed agent once, and an unsigned, stale or wrongly signed one wakes nothing (simulated Slack)

- Precondition: A Muster Server connector routed to one workspace and agent, talking to a local fake Slack (Events API over HTTP, Web API, signing secret and bot token held by the fake). No real Slack workspace, account or network.
- Action: Post an event signed with the right secret and a current timestamp; then post the same event unsigned, with a wrong signature, with a stale timestamp and with a future one; read the thread the fake Slack holds.
- Expected result: Only the correctly signed, fresh event starts a turn on the routed agent, and the agent's reply is posted back to the same thread with the bot token. Every other request is rejected before any turn starts.
- Test: `packages/server/tests/connector-slack-sim-1290.test.ts::SIMULATED Slack Events API: only a correctly signed, fresh request wakes the routed agent; the reply goes back to the thread with the bot token`
- Environment: Real server connector code and real signature check against a loopback fake Slack; in-memory secret store.
- Known gaps: This is not Slack. Slack's own retry timing, rate limits, message formats beyond the fields the fake models, and workspace-level app permissions were not exercised. A real signed request from a real workspace is still needed before the pilot.
- Evidence: local; cd packages/server && node --experimental-transform-types --test --test-concurrency=1 tests/connector-slack-sim-1290.test.ts (macOS 27.2, PostgreSQL 14); exit 0; 5 passed, 0 failed, 0 skipped; commit 4f0730345c57ef6710c83c1fdf28488942620a62

<a id="mus-spec-14-1290b"></a>
#### MUS-SPEC-14-1290B: A redelivered Slack event, a message-plus-mention pair and a re-sent signed body each run one turn, and the dedupe survives a restart (simulated Slack)

- Precondition: The same fake Slack and routed connector as 14-1290A.
- Action: Deliver the same event twice; deliver the message event and the app-mention event Slack sends for one post; re-send an identical signed body; stop and start the connector and deliver again.
- Expected result: Exactly one turn runs for each distinct post, and the duplicates are ignored and recorded as duplicates, including after the connector restarts.
- Test: `packages/server/tests/connector-slack-sim-1290.test.ts::SIMULATED Slack: a redelivered event, the message-plus-mention pair and a re-sent signed body each run one turn, and the dedupe holds across a stop and start`
- Environment: Real connector dedupe against a loopback fake Slack.
- Known gaps: The fake redelivers on demand; real Slack's retry headers and timing were not observed.
- Evidence: local; cd packages/server && node --experimental-transform-types --test --test-concurrency=1 tests/connector-slack-sim-1290.test.ts (macOS 27.2, PostgreSQL 14); exit 0; 5 passed, 0 failed, 0 skipped; commit 4f0730345c57ef6710c83c1fdf28488942620a62

<a id="mus-spec-14-1290c"></a>
#### MUS-SPEC-14-1290C: A Slack event from a channel outside the route, a guest, an unlinked person, a person without write access, or the bot itself wakes nothing (simulated Slack)

- Precondition: The fake Slack with a routed channel, a second unrouted channel, a guest user, a user not linked to a Muster account, a user with read-only access to the workspace and the bot's own user.
- Action: Deliver one event from each of those to the connector.
- Expected result: None of them starts a turn or wakes the agent's computer; each is dropped and the drop is recorded with its reason.
- Test: `packages/server/tests/connector-slack-sim-1290.test.ts::SIMULATED Slack scope: a channel outside the route, a guest, an unlinked person, a person without write access and the bot itself wake nothing`
- Environment: Real connector scope mapping against a loopback fake Slack.
- Known gaps: Slack's real user and channel directory (shared channels, Enterprise Grid, other kinds of guest) was not modelled.
- Evidence: local; cd packages/server && node --experimental-transform-types --test --test-concurrency=1 tests/connector-slack-sim-1290.test.ts (macOS 27.2, PostgreSQL 14); exit 0; 5 passed, 0 failed, 0 skipped; commit 4f0730345c57ef6710c83c1fdf28488942620a62

<a id="mus-spec-14-1290d"></a>
#### MUS-SPEC-14-1290D: Slack Socket Mode events are acknowledged and run once, a disconnect envelope reconnects, and a bad app token ends in "unauth" instead of a loop (simulated Slack)

- Precondition: The fake Slack's Socket Mode WebSocket and its connections.open call.
- Action: Connect, deliver events over the socket, send a disconnect envelope, then repeat with a rejected app token.
- Expected result: Each envelope is acknowledged and its event runs once; the disconnect causes one reconnect; the rejected token stops the connector in an unauthenticated state without retrying forever.
- Test: `packages/server/tests/connector-slack-sim-1290.test.ts::SIMULATED Slack Socket Mode: events are acknowledged and run once, a disconnect envelope reconnects, and a bad app token ends in "unauth", not a loop`
- Environment: Real connector WebSocket client against a loopback fake Slack.
- Known gaps: Real Slack rotates sockets on its own schedule and rate limits connections.open; neither was observed.
- Evidence: local; cd packages/server && node --experimental-transform-types --test --test-concurrency=1 tests/connector-slack-sim-1290.test.ts (macOS 27.2, PostgreSQL 14); exit 0; 5 passed, 0 failed, 0 skipped; commit 4f0730345c57ef6710c83c1fdf28488942620a62

<a id="mus-spec-14-1290e"></a>
#### MUS-SPEC-14-1290E: No Slack token or signing secret appears in any log, event, audit row, health record or posted message, and removing the connector stops delivery (simulated Slack)

- Precondition: The fake Slack with recognisable bot token, app token and signing secret values.
- Action: Run a full conversation, a rejected request and a failure; collect every log line, connector event, audit row, health record and the messages the fake holds; then remove the connector and deliver again.
- Expected result: None of the secret values appears anywhere collected; after removal a new event wakes nothing.
- Test: `packages/server/tests/connector-slack-sim-1290.test.ts::SIMULATED Slack: no bot token, app token or signing secret appears in any log, connector event, audit row, health record or posted message, and removing the connector stops delivery`
- Environment: Real server logging and audit code against a loopback fake Slack.
- Known gaps: Only the values the fake issued were searched for. Secrets held by a real Slack workspace and its audit log are outside this test. A connector wake into a PostgreSQL-hosted worker computer is unsupported by the server's turn runner (Connector execution is unsupported for PostgreSQL tasks) and is not covered.
- Evidence: local; cd packages/server && node --experimental-transform-types --test --test-concurrency=1 tests/connector-slack-sim-1290.test.ts (macOS 27.2, PostgreSQL 14); exit 0; 5 passed, 0 failed, 0 skipped; commit 4f0730345c57ef6710c83c1fdf28488942620a62

<a id="mus-spec-14-1178a"></a>
#### MUS-SPEC-14-1178A: returning to an agent shows only its recent attachments, once and newest first

- Precondition: Two agents have different files.
- Action: Open recent attachments for the first agent.
- Expected result: Only files from this agent appear, newest first, without duplicate IDs.
- Test: `packages/agent-app/tests/agent-files-1178.test.ts::returning to an agent shows only its recent attachments, once and newest first`
- Environment: Local isolated component or workflow test.
- Known gaps: No live employee account or physical phone in this test.
- Evidence: local; node --experimental-transform-types --test --test-concurrency=1 tests/{agent-files-1178,assistant-readiness,mobile-326,assistant-monitoring,scoped-computers}.test.ts; exit 0; 88 passed, 0 failed, 0 skipped; commit f92f6a38e76eb49b2d4a2ef6769eedf24abdff3c

### Restart and polling safeguards for automations (#1255, #1289)

<a id="mus-spec-14-1255a"></a>
#### MUS-SPEC-14-1255A: An automation run cut short by a restart is failed, never replayed

- Precondition: An automation run is working in its chat when Muster quits.
- Action: Start Muster again.
- Expected result: The run is recorded as failed with the reason "Interrupted by a restart." Its chat is not continued automatically and the provider receives no new turn.
- Test: `packages/agent-app/tests/restart-safeguards.test.ts::an automation run in flight when Muster quits is failed as interrupted by a restart at the next start, never replayed`
- Environment: Node test runner; the real agent service with a fake provider held open until the quit; no network.
- Known gaps: Covered through a quit; a crash reaches the same startup path (the chat is interrupted at launch) but is not run here. Catch-up of a missed scheduled slot is unchanged and covered by the existing automation tests, not this one.
- Evidence: local; cd packages/agent-app && node --max-old-space-size=1536 --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/restart-safeguards.test.ts; exit 0; 6 passed, 0 failed, 0 skipped; commit dcb4013fc0955415fb830be60817eef1bd38ab68

<a id="mus-spec-14-1289a"></a>
#### MUS-SPEC-14-1289A: A repository trigger stops after 8 failed reads in a row

- Precondition: A repository watch with a scripted reader.
- Action: Fail 7 reads, succeed once, then fail 4, get a rate limit, fail 4 more; then restart the watch.
- Expected result: Seven failures then a success do not stop it. Eight counted failures stop it once, with the rate limit between them not counted. A stopped watch reads nothing and schedules nothing. After restart it reads again.
- Test: `packages/agent-app/tests/restart-safeguards.test.ts::a repository trigger stops after 8 failed reads in a row; rate limits are not counted, success resets, restart polls again`
- Environment: Node test runner; the poller with fake timers; no network.
- Known gaps: None known.
- Evidence: local; cd packages/agent-app && node --max-old-space-size=1536 --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/restart-safeguards.test.ts; exit 0; 6 passed, 0 failed, 0 skipped; commit dcb4013fc0955415fb830be60817eef1bd38ab68

<a id="mus-spec-14-1289c"></a>
#### MUS-SPEC-14-1289C: A repository automation that keeps failing says so once and stops polling until resumed

- Precondition: A repository-triggered automation on a folder whose GitHub reads all fail with HTTP 500.
- Action: Let it poll, then resume the automation.
- Expected result: After 8 failed reads the automation history has one skipped entry "Stopped watching the repository after 8 failed reads in a row. Edit or resume this automation to watch again." No run starts and nothing asks. Reads stop, and start again after Resume.
- Test: `packages/agent-app/tests/restart-safeguards.test.ts::service: a repository automation whose reads keep failing says so once in its history and stops polling`
- Environment: Node test runner; the real agent service with a mocked GitHub transport and short poll timers; no network.
- Known gaps: Editing the automation restarts the watch through the same call as Resume but is not run here.
- Evidence: local; cd packages/agent-app && node --max-old-space-size=1536 --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/restart-safeguards.test.ts; exit 0; 6 passed, 0 failed, 0 skipped; commit dcb4013fc0955415fb830be60817eef1bd38ab68

<a id="mus-spec-14-1289b"></a>
#### MUS-SPEC-14-1289B: An Inbox watcher stops reading an account after 8 failed reads, with one notice and no question

- Precondition: An assistant with a watcher webhook, and a watcher read loop for one account.
- Action: Fail 7 reads, get a rate limit, fail once more. Send the watcher's stop heartbeat to Muster.
- Expected result: Rate limits (429, or 403 with rate-limit headers) are not counted and a success resets the count. The 8th counted failure reports the stop and ends the reads. Muster adds one notice to the assistant's chat, "Stopped checking <source> (work) after 8 failed reads in a row. Resume this agent or reconnect the account to check again.", and no question, approval or run.
- Test: `packages/agent-app/tests/restart-safeguards.test.ts::an Inbox watcher stops reading an account after 8 failed reads in a row and the chat gets one notice, never a question`
- Environment: Node test runner; the watcher read helper with scripted failures and the real agent service with a signed loopback heartbeat; no network.
- Known gaps: The standalone watcher script's timer loop is not started; the test drives the same read helper it calls.
- Evidence: local; cd packages/agent-app && node --max-old-space-size=1536 --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/restart-safeguards.test.ts; exit 0; 6 passed, 0 failed, 0 skipped; commit dcb4013fc0955415fb830be60817eef1bd38ab68

<a id="mus-spec-14-1299a"></a>
#### MUS-SPEC-14-1299A: an automation in a Project whose budget is used up is skipped with the budget reason, with no model call and no retry loop

- Precondition: A Project with a 1,000-token monthly budget and the budget stop on, whose spend one 1,500-token chat turn has used up; a new-chat automation and a task automation in that Project on a 10 minute interval, and a webhook automation in it.
- Action: Let the schedule fire each automation once, wait, and post three signed webhook events.
- Expected result: A scheduled run of an automation in a Project over its monthly budget ends skipped with the budget reason and makes no model call; the same occurrence makes no second run. A task target is skipped the same way before any task is made. Three webhook events refused by the budget each answer skipped with the reason and leave one skipped run, not three.
- Test: `packages/agent-app/tests/automation-budget-1299.test.ts::an automation in a Project whose budget is used up is skipped with the budget reason, with no model call and no retry loop`
- Environment: Local test harness: the real service on a scratch data directory with a plain folder (no git), a loopback webhook, an in-memory secret store, a resource scheduler with a fixed machine sample and one agent slot, and a scripted provider that reports 1,500 tokens a turn; no accounts, network or model.
- Known gaps: The budget is read as the Project's other runs read it (at most once a minute unless a run just ended), so a run that starts right after the spend crosses the limit can still go once. Each later scheduled occurrence while the budget is used up leaves its own skipped run. Run now is refused by the budget too. Synthetic fakes only.
- Evidence: local; cd packages/agent-app && PATH=<node and git only> node --max-old-space-size=1536 --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/automation-budget-1299.test.ts; exit 0; 3 passed, 0 failed, 0 skipped; commit f68248aa00c791bf7dc590ff80c50a7e3eb1ded3

<a id="mus-spec-14-1299b"></a>
#### MUS-SPEC-14-1299B: with the resource scheduler at its limit a due run stays queued, then starts when a slot frees

- Precondition: A resource scheduler with one agent slot, taken by another agent run; an automation outside any Project on a 10 minute interval.
- Action: Let the schedule fire, wait, free the slot; take the slot again, let the next occurrence fire, and pause the automation.
- Expected result: The due run stays queued while the only agent slot is taken, with no model call, and waits in the resource scheduler’s queue. When the slot frees the same run starts and completes with one model call. A run paused while it waits is skipped and leaves the scheduler’s queue.
- Test: `packages/agent-app/tests/automation-budget-1299.test.ts::with the resource scheduler at its limit a due run stays queued, then starts when a slot frees`
- Environment: Local test harness: the real service on a scratch data directory with a plain folder (no git), a loopback webhook, an in-memory secret store, a resource scheduler with a fixed machine sample and one agent slot, and a scripted provider that reports 1,500 tokens a turn; no accounts, network or model.
- Known gaps: Run now is a person acting and is not held for a slot, like a typed message. A queued run shows no wait reason of its own. A run approved at its gate that is still waiting for a slot when Muster quits is not asked about again after the restart; one started from a restored approval card is asked again. Synthetic fakes only.
- Evidence: local; cd packages/agent-app && PATH=<node and git only> node --max-old-space-size=1536 --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/automation-budget-1299.test.ts; exit 0; 3 passed, 0 failed, 0 skipped; commit f68248aa00c791bf7dc590ff80c50a7e3eb1ded3

<a id="mus-spec-14-1299c"></a>
#### MUS-SPEC-14-1299C: an automation outside a Project still runs while a Project’s budget is used up

- Precondition: The used-up Project of 14-1299A, and a new-chat automation with no Project on a 10 minute interval.
- Action: Let the schedule fire.
- Expected result: The automation outside the Project runs on schedule and completes with one model call; the Project’s budget stop does not apply to it.
- Test: `packages/agent-app/tests/automation-budget-1299.test.ts::an automation outside a Project still runs while a Project’s budget is used up`
- Environment: Local test harness: the real service on a scratch data directory with a plain folder (no git), a loopback webhook, an in-memory secret store, a resource scheduler with a fixed machine sample and one agent slot, and a scripted provider that reports 1,500 tokens a turn; no accounts, network or model.
- Known gaps: A chat target counts as in a Project when its chat is in one. Synthetic fakes only.
- Evidence: local; cd packages/agent-app && PATH=<node and git only> node --max-old-space-size=1536 --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/automation-budget-1299.test.ts; exit 0; 3 passed, 0 failed, 0 skipped; commit f68248aa00c791bf7dc590ff80c50a7e3eb1ded3

### Durable inbound event log

<a id="mus-spec-14-1316a"></a>
#### MUS-SPEC-14-1316A: The log appends each idempotency key once, processes it at most once, never re-runs a crashed one, and stays bounded

- Precondition: An empty in-memory log with a one-day window and a five-row cap.
- Action: Append, re-append, claim, settle and release events; leave one claimed and recover; move the clock past the window and append more rows.
- Expected result: The same key appended twice keeps the first delivery and is a duplicate while pending and after it ran; it can be claimed once. A key released by a consumer that refused before acting is accepted again. An event a crash left being processed is marked interrupted at the next start, is not pending and stays a duplicate. Rows past the retention window are dropped, the table is capped at its limit (oldest settled rows first) and a pending event is never dropped by the cap.
- Test: `packages/agent-app/tests/inbound-events-1316.test.ts::the log appends each idempotency key once, processes it at most once, never re-runs a crashed one, and stays bounded`
- Environment: Node test runner; the log on an in-memory SQLite database; no service, provider or network.
- Known gaps: Unit level only; the clock is injected. The real limits are seven days and 5,000 rows.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/inbound-events-1316.test.ts; exit 0; 5 passed, 0 failed, 0 skipped; commit 118c598ef230e7402f0bccd7b6a49b50f1d37701

<a id="mus-spec-14-1316b"></a>
#### MUS-SPEC-14-1316B: A webhook event delivered twice with the same idempotency key runs once, also across a restart

- Precondition: A webhook routine (new chat per event, workspace access) with its secret rotated.
- Action: POST an event with an idempotency key, POST it again with a new timestamp, restart, POST it again, then POST one with a new key.
- Expected result: The first delivery starts a run. A retry carrying the same `idempotency-key` header (new timestamp and signature) answers duplicate, also after a restart, and no second run or model turn happens. A delivery with a new key runs.
- Test: `packages/agent-app/tests/inbound-events-1316.test.ts::a webhook event delivered twice with the same idempotency key runs once, also across a restart`
- Environment: Local test harness: the real service on a scratch data directory, closed (or abandoned, for a crash) and opened again on the same directory; loopback webhook, in-memory secret store, a mocked GitHub transport and a scripted provider; no accounts, gh, network or model.
- Known gaps: A sender that sends no idempotency key is keyed by its signature, so a retry it re-signs is a new event (the 10-minute signature replay memory still applies). Inbox watchers send their event id as the key; their own spool still holds an ambiguous delivery for review rather than retrying it.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/inbound-events-1316.test.ts; exit 0; 5 passed, 0 failed, 0 skipped; commit 118c598ef230e7402f0bccd7b6a49b50f1d37701

<a id="mus-spec-14-1316c"></a>
#### MUS-SPEC-14-1316C: An event accepted while its consumer was asleep is replayed after the next start, once, and a crashed one is not re-run

- Precondition: A webhook routine; Muster told the computer is going to sleep.
- Action: POST an event while asleep, quit before waking, add an event in the processing state to the log (a crash mid-handling), start again, then restart once more.
- Expected result: While asleep, a delivery is answered queued and nothing runs. After a quit and a start it runs once, with its own values. An event a crash left being processed does not run. A further restart runs nothing more.
- Test: `packages/agent-app/tests/inbound-events-1316.test.ts::an event accepted while its consumer was asleep is replayed after the next start, once, and a crashed one is not re-run`
- Environment: Local test harness: the real service on a scratch data directory, closed (or abandoned, for a crash) and opened again on the same directory; loopback webhook, in-memory secret store, a mocked GitHub transport and a scripted provider; no accounts, gh, network or model.
- Known gaps: The crash is simulated by writing the half-handled row directly. Webhooks cannot arrive while Muster is not running at all (the listener is in the app); watchers keep theirs in their own spool until it is up.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/inbound-events-1316.test.ts; exit 0; 5 passed, 0 failed, 0 skipped; commit 118c598ef230e7402f0bccd7b6a49b50f1d37701

<a id="mus-spec-14-1316d"></a>
#### MUS-SPEC-14-1316D: A pull request opened while Muster was closed starts one run after the start, and a second start does not repeat it

- Precondition: A repository automation (pull request opened) on a folder whose GitHub remote is mocked, after its first poll.
- Action: Quit, open a pull request on the mock, start again; then restart once more.
- Expected result: The first poll starts nothing. A pull request that opened while Muster was closed starts one repository run after the start, whose reason names it. Another restart finds it in the kept read and in the log and starts nothing.
- Test: `packages/agent-app/tests/inbound-events-1316.test.ts::a pull request opened while Muster was closed starts one run after the start, and a second start does not repeat it`
- Environment: Local test harness: the real service on a scratch data directory, closed (or abandoned, for a crash) and opened again on the same directory; loopback webhook, in-memory secret store, a mocked GitHub transport and a scripted provider; no accounts, gh, network or model.
- Known gaps: A kept read older than seven days is not used: the first poll after so long a gap is a fresh baseline. After a sleep the first poll is still a fresh baseline, as before, so a change made during a sleep is not replayed.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/inbound-events-1316.test.ts; exit 0; 5 passed, 0 failed, 0 skipped; commit 118c598ef230e7402f0bccd7b6a49b50f1d37701

<a id="mus-spec-14-1316e"></a>
#### MUS-SPEC-14-1316E: An approval answer delivered twice from another surface is applied once; a conflicting second answer is refused

- Precondition: A Workspace chat whose provider waits on an approval card.
- Action: Approve the card, approve it again, then deny it.
- Expected result: The first approve answers the provider. The same approve sent again (a surface retrying) succeeds without answering again, and a deny after it is refused as already answered; the provider got exactly one accept.
- Test: `packages/agent-app/tests/inbound-events-1316.test.ts::an approval answer delivered twice from another surface is applied once; a conflicting second answer is refused`
- Environment: Local test harness: the real service on a scratch data directory, closed (or abandoned, for a crash) and opened again on the same directory; loopback webhook, in-memory secret store, a mocked GitHub transport and a scripted provider; no accounts, gh, network or model.
- Known gaps: An answer that fails (expired, stale) is not logged, so it can be retried or asked again as before.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/inbound-events-1316.test.ts; exit 0; 5 passed, 0 failed, 0 skipped; commit 118c598ef230e7402f0bccd7b6a49b50f1d37701

### Automatic orders: one job per rule, retries, and a person before merge (#1338)

<a id="mus-spec-14-1338a"></a>
#### MUS-SPEC-14-1338A: automatic orders run one deduplicated job per rule on the long queue

- Precondition: Two live work rules and automatic orders turned on.
- Action: The scheduler tick runs.
- Expected result: It enqueues muster_enterprise.automatic_orders.process once per rule on the long queue with a 1,500-second timeout, job id muster-work-rule-<rule> and deduplicate, and runs no rule inline. An order waiting for approval is not reprocessed. Before #1338 tick() ran every rule inline in the scheduler job, so one slow Deliver rule blocked every other rule.
- Test: `packages/agent-app/tests/enterprise-budgets-1338.test.ts::#1338 automatic orders run one deduplicated job per rule on the long queue`
- Environment: Node test runner; the Node test runs the offline Python suite `integrations/frappe/muster_enterprise/tests/automatic_order_jobs.py` against a Frappe module stub and an in-memory budget ledger (`tests/budget_fixture.py`); no bench, database, provider or network.
- Known gaps: The real queue timeout on a bench is for the live integration tests.
- Evidence: UNVERIFIED

<a id="mus-spec-14-1338b"></a>
#### MUS-SPEC-14-1338B: temporary provider and code host errors retry with backoff; only refusals block

- Precondition: An order whose next step fails.
- Action: Fail it with a 503, a 429, a timeout, a lost connection, a code host 502; then with a 401, a code host 422, a permission refusal and a requested change.
- Expected result: Temporary errors set the order to Retrying with a backoff of 60 s doubling to 1 hour, for up to 8 attempts, and frappe.log_error records only the rule, order, error class, status and attempt. Refusals block at once. A spent background allowance waits for the next budget day without using a retry. Before #1338 one 429 or 503 marked the order Blocked for good and failures went to print().
- Test: `packages/agent-app/tests/enterprise-budgets-1338.test.ts::#1338 temporary provider and code host errors retry with backoff; only refusals block`
- Environment: Node test runner; the Node test runs the offline Python suite `integrations/frappe/muster_enterprise/tests/automatic_order_jobs.py` against a Frappe module stub and an in-memory budget ledger (`tests/budget_fixture.py`); no bench, database, provider or network.
- Known gaps: None known offline.
- Evidence: UNVERIFIED

<a id="mus-spec-14-1338c"></a>
#### MUS-SPEC-14-1338C: nothing merges to the default branch without a person unless an admin opts the rule out

- Precondition: A Deliver module order with passing tests, a model review that starts with APPROVE, and an open pull request.
- Action: Publish without an approval, with an approval from someone else, for an older head, declined, with a RETURN review, with the owner's approval, and with the rule listed under "Merge without asking a person (not recommended)".
- Expected result: The order asks once per pull request head and stops in Awaiting approval; no merge call is made until the rule owner approves that exact head, and the model review stays the first gate. The admin opt-out merges after the model review alone. Before #1338 a reply starting with APPROVE from the same provider merged to main.
- Test: `packages/agent-app/tests/enterprise-budgets-1338.test.ts::#1338 nothing merges to the default branch without a person unless an admin opts the rule out`
- Environment: Node test runner; the Node test runs the offline Python suite `integrations/frappe/muster_enterprise/tests/automatic_order_jobs.py` against a Frappe module stub and an in-memory budget ledger (`tests/budget_fixture.py`); no bench, database, provider or network.
- Known gaps: An approval only counts while the rule is live (at most 24 hours); after that the card expires.
- Evidence: UNVERIFIED

<a id="mus-spec-14-1338d"></a>
#### MUS-SPEC-14-1338D: the merge request reaches the rule owner on the existing Inbox approval card

- Precondition: An order awaiting approval for pull request #7.
- Action: Open the owner's Inbox, open the pull request link, approve; repeat as Administrator and another employee; decline.
- Expected result: The Inbox approval card shows "Merge pull request #7 into main" from Automatic order with the pull request, checks and model review; the link opens only a GitHub pull request URL. Approve asks to confirm a merge, records the owner and head, and queues the rule's job. Administrator and other people see no card. Decline stops the order and leaves the pull request open.
- Test: `packages/agent-app/tests/enterprise-budgets-1338.test.ts::#1338 the merge request reaches the rule owner on the existing Inbox approval card`
- Environment: Node test runner; the Node test runs the offline Python suite `integrations/frappe/muster_enterprise/tests/automatic_order_jobs.py` against a Frappe module stub and an in-memory budget ledger (`tests/budget_fixture.py`); no bench, database, provider or network. The card half renders FlowApprovals in linkedom.
- Known gaps: The mobile Inbox does not show Flow approval cards yet.
- Evidence: UNVERIFIED

### Sub-agents run on the chat's model (#1362)

<a id="mus-spec-14-1362e"></a>
#### MUS-SPEC-14-1362E: A sub-agent on a router chat uses the chat's model

- Precondition: A chat on a router model through Claude Code. The router refuses any other model with a 400.
- Action: The model starts a sub-agent with the Agent tool and names the `fable` model for it.
- Expected result: The sub-agent does not fail, and every request the router gets is for the chat's model. Before, the sub-agent asked for a Claude id the router does not have and failed with a 400.
- Test: `packages/agent-app/tests/claude-mcp-startup-1362.test.ts::#1362 a sub-agent that names another model runs on the chat's router model`
- Environment: Node test runner; real Claude Code adapter with the router lane's environment; a stand-in `claude` that resolves a sub-agent's model the way Claude Code 2.1.358 does; a fake router on 127.0.0.1. `MUSTER_TEST_CLAUDE_BIN` runs it against the real Claude Code CLI.
- Known gaps: Claude Code still logs `unrecognized_model` for the session title request; that request goes to the chat's model and succeeds. Web search's own model is not pinned. The test drives the adapter, not the whole agent service.
- Evidence: UNVERIFIED

<a id="mus-spec-14-1362f"></a>
#### MUS-SPEC-14-1362F: On the Claude Code sign-in row, a chosen model id also runs sub-agents

- Precondition: The Claude Code sign-in row, with the user's environment pointing Claude Code at a gateway that has only the chosen model id.
- Action: Start a sub-agent that names `fable`. Then send a turn on the `opus` family alias.
- Expected result: With the model id chosen, the sub-agent does not fail and every request is for that id. On the alias, Claude Code gets `--model opus` and no other model name is pinned, so it resolves the alias itself.
- Test: `packages/agent-app/tests/claude-mcp-startup-1362.test.ts::#1362 on the Claude Code sign-in row, a chosen model id also runs sub-agents, and a family alias is left to Claude Code`
- Environment: Node test runner; as for MUS-SPEC-14-1362E, without the router lane's environment.
- Known gaps: A pin the user set in their own environment is kept. On a family alias, a sub-agent can still ask for a model the account does not have.
- Evidence: UNVERIFIED

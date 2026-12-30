# Changelog

All notable changes to Muster Agent. Each `## <version>` section becomes the notes of the
`agent-v<version>` GitHub Release (`.github/workflows/agent-app-release.yml`).

## Unreleased

- Organisation mode: Skills & plugins no longer shows an error in a workspace without Flow. A Gmail or Google Drive card that is turned on but still waiting on the Google sign-in setup says so instead of asking to enable it. Project cards and 24/7 agents show readable times, the Orchestrator reads "0 agents working", and DXF and DWG drawings attached to records open in the CAD pane. The enterprise tests now run in CI (#1339).
- Pull requests: the Code tab shows all changes or one commit, lets you tick files Viewed (a file changed by a newer commit says so), and gathers line comments and line ranges into one review you send with Comment, Approve or Request changes. Ticks and pending comments are kept by Muster, so they survive a reload; a push blocks the review until you load the new commits (#1331).
- Phone (work sites): an Inbox agent reply has Open chat to go to the chat it came from, agent chat shows the daily model budget like the desktop, and a 24/7 agent shows how often it runs and its next check instead of only "Scheduled" (part of #1338).
- Organisation sites: model budgets are counted in tokens and settled to real usage, with a price per model, separate daily allowances for chat and background work, and a monthly cap per workspace. Automatic orders wait for a person's approval in the Inbox before merging (#1338).
- Typing and streaming stay fast in long chats: a key no longer restyles the whole conversation, and a streamed reply no longer re-measures or redraws the rows above it.
- Big edits spread through a file now show in full in the inline diff and the editor review (Keep/Undo), up to 40,000 changed lines, and diffing them no longer freezes the window.
- CI checks performance budgets: rows read when a long chat opens, bytes sent per streamed token and markdown parsed per update. Budgets not met yet run as known failures.
- Computer use: a drag into a window that is behind other windows now fails with "Couldn't drag" instead of reporting Done. Muster never brings the window forward by itself.
- Long replies stream more smoothly: finished paragraphs, lists and code blocks are parsed and drawn once, not again on every update.
- A window in the background no longer wakes up for polls, and only Settings and Projects load ahead of time after startup.
- File comments stay on their text or spreadsheet row when the file changes. A comment whose text is gone stays in the comment list instead of being drawn on other text.
- Worktrees: a repository can opt in to having each new worktree prepared with its ignored `.env` files and its own `PORT`, so two dev servers no longer collide. There is no switch for it in the app yet (#1227).
- Computer use on macOS asks Chromium and Electron apps for their full controls before reading them, so agents see the app instead of a few empty groups.
- Personal project chats keep your selected model and file permissions. Choose an agent from the @ menu to delegate a message.
- Long chats open at once: a chat opens on its latest 300 messages and loads older ones as you scroll up. Find in the chat, the Summary card, the up-arrow message history, the turn list and the import banner still cover the whole history (#1245).
- Agent chats on models without tool search send about 4,500 fewer tokens of tool definitions per message. The browser, computer-use and office tools load when the agent first needs them, in the same turn, and the office tools load at once when a message asks for a Word, Excel, PowerPoint or PDF file.
- A project message with no named agent is no longer handed to the project lead by itself, including from older phones and their queued messages. Name an agent with @ to delegate.
- The agent reopens and checks every Word and Excel file it saves before saying it is done, and tells you about formula cells without a saved value or tracked changes and comments it lost.
- Files that local and API-key models write now show their real diff in the edit card: unchanged lines are no longer marked as added, and long rewrites are no longer cut at 200 lines.
- Line counts agree everywhere. A new file's final newline no longer counts as an extra line, and a file created at the start of a turn is no longer left out of the turn's total.
- Changes now shows an edit the file view sent you there to review, such as a line replaced by thousands of generated lines, instead of saying it is too complex.
- A chat cut short by an update says so. A window that missed chat updates now fetches only what changed, not the whole chat.
- Deleting a note in Memory also stops agents recalling the memory engine's copy of it, and the engine copy is queued for deletion. Corrected notes no longer come back from the engine either.
- Saved preferences reach an agent only when they relate to the request. At most two others ride along, on their own line, so they no longer push out the notes the request needs.
- A memory engine that does not answer or fails is skipped for a minute instead of adding seconds to every turn, and Memory status says it is not connected.
- Suggested memory notes after a run hold what was learned, not your request followed by "Done… Review the changes". Notes saved automatically after completed runs hold only that outcome.
- Pages an agent shows in the chat open at the right height for your window or phone, sit on the chat background, and are checked by the agent before you see them.
- On Linux, terminals and commands no longer inherit Muster's open files and sockets, and Muster's own debugging port is no longer shown as a local server. (#1264)
- An HTTP 500 from a provider shows the provider's error while Muster retries, and is no longer reported as a rate limit with automatic resume. (#1264)
- A message sent while Muster waits to retry the provider is queued and sent after the turn, instead of being refused. (#1264)
- The bundled Frappe app copy now matches muster_enterprise main, and a test fails if the desktop calls a Frappe method the pinned copy lacks.
- A long streaming reply sends only its new text to the window, not the whole reply on every update (#1229).
- Messages sent to the provider no longer list your terminals and commands from other chats and folders. Only this chat's own and those in its folder are mentioned, without full paths.
- Tests: the HTML sandbox security test on Linux CI no longer fails when headless Chrome is slow to start, and a failed or stuck run ends within a minute and says which step failed instead of holding the job for 25 minutes. Each test Chrome picks its own free debugging port. (#1291)
- OpenAI-compatible routes now count every step of a turn that uses tools, so the ledger, spend limits and goals see the full input and cached tokens instead of only the last step's. A run whose provider keeps failing stops after 8 failed provider calls in total instead of up to 24, and its error says so. (#1293)
- Memory recalls a new topic later in a chat ("tests" now matches "test", and the message you just sent counts most), sends only the newest of two notes that repeat or contradict each other, no longer saves the same note twice, and counts a note found both locally and by the memory engine once. A Project's goal now reaches the agent masked, shortened and marked as context, and not at all for an archived Project. (#1301)
- Pull requests: the Timeline lists comments, reviews, review threads, commits, force-pushes and label, reviewer and state changes. A new box at the bottom right posts a comment or a review (Comment, Approve or Request changes), and a review applies to the commit on screen: when new commits were pushed it says so and is refused rather than sent against commits you have not seen. Reviewers and labels can be changed from the Summary (#1331).
- Store backups compressed and skip scheduled ones when nothing changed, remove outdated staged updates on macOS, and keep the built-in browser's caches small.
- Releases start on their own once every CI check on main has passed, and pull request checks finish sooner: macOS tests run in three parallel parts and Windows CI packages only what a release ships.
- Releases no longer stall on the Intel Mac server build: release runners get PostgreSQL from a pinned, checksum-verified download instead of compiling it, and every server test still runs.
- Releases no longer stall on the Intel Mac server build: release runners get PostgreSQL from the official macOS download, pinned and checksum-verified, instead of compiling it, and every server test still runs.

## 0.3.26

- Open a project to start a discussion, or jump straight to Kanban from its card.
- Keep a discussion beside Orchestrator and return to the same thread after switching views.
- Recognize agent replies by name, color and icon. Typing indicators respect reduced motion.
- Enterprise project discussions use separate message history and retry receipts. They require the matching Muster Enterprise update and project discussion permission.

## 0.3.25

- Browse projects as illustrated cards or a list, filter tasks and discussions, and reopen recent files. Collapsing navigation keeps just one set of sidebar and new-chat controls.
- Open project files next to your work. Start a blank document, workbook or slide deck and review an agent’s proposed edits before applying them. Notes open directly.
- Inspect assignments in Orchestrator and show Discussion when needed. Hover over the collapsed navigation rail to reveal the sidebar.
- Enterprise workspaces can control native project creation, project discussions, orchestration and document assistance in Frappe. Private drafts keep revision history.
- Recover shared discussion messages after interrupted delivery and retry missing agent responses without reposting the question.

## 0.3.24

- Pair a personal phone on the same Wi-Fi without a relay. Remote connections still need a reachable relay.
- Connect and search individual Gmail accounts in your work profile. Disconnect one mailbox without removing the others.
- Ask a workspace agent in Discussion without opening a private chat. Select a handoff recipient to reply on the same open ticket.
- Connect your phone from work account settings with a site QR code and your own organisation sign-in.
- Find private drafts and scheduled agents in the workspace sidebar. Open recent attachments from an individual agent’s Files view.

## 0.3.23

- Find approved apps in Skills & plugins. Start sign-in there and see when the connection is confirmed.
- Open assigned implementation tasks in the same board and list used in personal projects. Inspect a ticket, ask the team and follow the handoff.
- Set up a private scheduled agent when your organisation allows it. Pause, resume and review its checks without leaving the workspace.

- Right-click an Enterprise chat, tap its menu or press Shift+F10. Rename and archive your own chats across devices, and manage local pins, unread flags and snoozes. (#1162)

- Personal and Enterprise can open a local frontend build through View. The ordinary app stays available. Enterprise requires a System Manager to approve the exact version.
- Keep shared discussions inside Projects. Choose fonts and personal widgets on your device. Administrators can set work labels and publish team widgets. (#1162)

- Enterprise opens an available agent chat and shows your work account, workspace, model and access level. Search chats, pin a conversation and open the original private chat from an Inbox reply. Team chat identifies its audience. (#1162)
- Preview attachments in the right pane and review supported work skills before sending. Browser use and macOS computer use are separate workspace permissions. Native actions require local confirmation. (#1162)
- Failed messages keep their drafts. Daily model usage appears in the access menu and a warning appears at 80% of the allowance. (#1162)

- Update team requests from paired phones and authorized server conversations. Add optional reply checks, see missed changes and keep superseded replies out of the final result. Retry only when the provider confirms it did not take the update. (#1156)

- Change a project brief from the original request in desktop team chat. Check which assignments received it, retry misses and compare older work with the current instructions before verifying it. (#1154)

- Answer a question directly while the agent works. If live delivery fails, the answer stays editable on its card without entering the queue. Background work finishing no longer cuts off follow-ups during the next phase. (#1152)

- Steer waits briefly for the running agent to connect. If the agent can’t take a message, keep it editable and offer Queue instead. (#1150)

- See each project request’s assignments from the first queued ticket. Filter blockers and reviews, inspect evidence and recorded diffs, and follow the handoffs without leaving chat.
- A lead’s summary keeps unresolved specialist blockers visible, including across multiple reporting levels.
- Answer questions in quieter, larger controls. A stopped turn uses a neutral note, and a provider failure keeps recovery actions and expandable details.

- Pick an option, type an answer or dismiss an inline question while an agent keeps working or after it finishes. Delegated questions follow the original request, and retries retain your selection.
- Use the current theme for the project agent menu shadow.

- Choose Allow edits for a single project-room message. Eligible teammates can work on files within their access limits. The next message returns to read-only discussion.

- Find teammates by name or role when assigning work. Long briefs fold away, and automatic projects explain when a task will start.
- Keep automatically assigned coding tasks in separate worktrees for named agents in Git projects.

- Send team briefs up to 32,768 characters. Long messages reach the project lead intact, and oversize requests explain how to keep your draft.
- Start delegated tasks in their own worktree when the agent has access to the source folder. Other tasks and unrelated folders stay outside that grant.

## 0.3.22

- Choose a personal workspace or sign in through your organisation’s Frappe site. Administrators choose available workspaces, tools and model limits.
- Follow work across the project board, team conversation and private Inbox. A ticket can carry a review decision, test evidence and a link back to the originating request.
- Enterprise deployments can use approved Frappe Flow tools under the employee’s permissions. Shared Hindsight lessons require separate review. Connecting an external service requires organisation setup and individual permission.
- The Android companion is a debug-signed arm64 test APK for sideloading. Each user pairs their own computer or signs into their organisation. No paired workspace or personal data ships with the app.

- Switch between dependency stages and a Kanban board in Enterprise projects. Tickets follow the current ERP workflow, including custom statuses.

- Enterprise Inbox opens existing task receipts without proposing duplicate work. Attached project drawings keep one working 3D control after refresh.

- Enterprise Inbox items show where they came from and who sent them, when the site provides it. Older sites keep the previous labels.
- Enterprise sign-in names the selected site, gives up on an unreachable site within seconds after one retry, explains a busy callback port or blocked browser, and offers Open sign-in page again while the sign-in is still valid.
- Installing the Muster Enterprise Frappe app on a new site no longer fails with `KeyError: 'pre_model_sync'`.
- Managed workspaces refuse revoked, expired, other-user or other-site sign-ins, and sign-ins whose app access was removed.
- Frappe administrators can run a reusable, rolled-back acceptance check on a disposable PostgreSQL or MariaDB site with synthetic identities.
- The workspace browser flag now also requires the site-wide browser switch, like every other feature.
- Enterprise workspaces have their own Settings. The assigned task board and memory navigation are off by default.
- Read a managed Mattermost inbox in the app and send threaded replies after you confirm them.

- Start and resume separate private work chats. Add files and choose a permission level within company limits. Connected sources and records open in context.
- Frappe administrators can select project-linked records, permit eligible fields and explain rejected edits. Imported records stay read only.

- Enterprise workspaces can prepare versioned drafts, inspect private PDF plans, trace measured 3D forms and open approved websites alongside chat. Added an employee inbox, in-app Excel quantity comparisons, Word print previews and PowerPoint exports.

- Open assigned ERP records and draft documents beside a managed conversation. Follow a daily brief back to the task, review a purchase order, or prepare a delivery handover in PDF, Excel or Word. Frappe administrators can schedule private order checks.
- Drag the live preview’s resize handle without saving each pointer movement. Press Alt or Option with the arrow keys to reposition it, or double-click the handle to reset its width.

- Managed workspaces now take access, model budgets and review rules from Frappe. Employees can open assigned orders and private agent conversations and propose guidance for independent review. Mobile supports organisation sign-in and personal display preferences.

- Choose personal work or sign in with your organisation on first launch. Existing users can open a separate managed window from File → Open Organisation. Frappe administrators can assign team conversations, private notes and project-specific purchase order access through user groups.


- Saved stages load when you open Stage templates. Estimating a split stays local and preserves the selected worker and reviewer.

- Muster Server: if the connection drops while you cancel or restart a project's open tickets or a single ticket, pressing the button again resends the same request instead of a new one, and the result says how many tickets were cancelled or restarted rather than "Nothing open to cancel".
- Muster Server: Compare execution plans has a Team cost model for people who can control the project: set the number of people (150 to start) and tickets per person a month to see a monthly projection from the project's all-in cost per accepted ticket (retries, sent-back and lost runs included) against its budget, kept apart from what was observed and what is not known; with too few accepted tickets, no reported cost or test-worker spend it shows the reason instead of a number, and it never shows anyone's own spend.
- Muster Server: the split form on a shared project can save its stage lines as a named template, private to you or shared with the team, preview a template's stages, and use it to fill the form; it asks before replacing lines you typed, and tickets are still made only when you press Create tickets.
- Muster Server: only an administrator can publish or change a team stage template; everyone else keeps private ones, viewers cannot save, someone else's private template stays hidden, a stale or racing save changes nothing, every template change is in the audit log, and Undo puts back the lines a template replaced.
- The phone app can cancel one ticket on a shared project, after a confirm, and restart a cancelled one, for the project's owner or an admin; a worker already on it is stopped and nothing more is charged.
- Muster Server: each worker is an office computer or a cloud computer (`worker create --location`, Settings › Server › Workers), and each hosted project's owner chooses where its work runs: office computers only, office first with the cloud taking over when none is online (the receipt says so), or cloud computers only.
- Muster Server: splitting a request now compares one agent, the team as written and an adaptive team, estimated from the project's own measured runs, and Settings › Server › Tool rules can replay a draft against recorded tool decisions before you save it.
- Muster Server: a project owner or administrator can cancel one ticket from its page (a worker running it is stopped and charged nothing more) and restart it later, without pausing the rest of the project.
- Muster Server: starting a server during a PostgreSQL backup no longer freezes it and the workers, and a request made while PostgreSQL is unreachable gets a retryable "try again" answer instead of an error naming the database socket.
- On a phone-width screen, Esc closes the sidebar and puts focus back on the button that opened it. On a server's ticket, the disabled Comment box and Send button now say why they are off when you hover or focus them, and the getting-started list's New ticket and Add someone open their form as soon as the project is on screen instead of after a fixed delay.
- On a shared server, a ticket nobody was named for now goes to the project's lead instead of the person who typed it; cancelling a project's work now also stops a ticket a worker is running, and refuses anything that run sends afterwards at no cost; a lost worker's line reads "Worker lost, lease expired, completed work kept".
- The phone app now works with projects on a shared server: ask the project's lead, read its plan, apply or dismiss it, and approve the workers' tickets, including choosing which value stands when two tickets disagree. If your phone was already signed in, sign out and in once so the server takes your approvals. A refused action now says why instead of ending the screen, and a request sent again after a lost connection reaches the lead once.
- On Android the keyboard no longer covers the box you are typing in, and a ticket on the phone names the agent that did the work.
- A shared server's ticket that waits for review now shows its review in the desktop app, with a button that opens that ticket in your browser to decide. A link to a ticket is kept when you have to sign in first.
- On a shared server, an agent now receives the files the tickets before it handed in, and a ticket that was sent back gets its own earlier files again. The evidence names each file that arrived and each one that did not.
- In a shared server's web app you can now open, save and remove the files an agent handed in; before, the buttons only said "Desktop only". A patch opens as a diff, file by file, in the web and desktop apps.
- PDFs and spreadsheets an agent handed in now open in place in the web and desktop apps, so you can read an invoice before you approve it.
- A PDF set to "Fit width" now uses the full width of its pane; on a phone it was too small to read.
- A small but hostile spreadsheet can no longer use up the app's memory, or a shared server's.
- On a shared server, two handed-in files with the same contents are both kept, and the evidence names only the files the server took and says why another was refused.
- On a shared server a project's lead now works from one conversation: ask, read its plan as who does what and in which order, and apply it there. The workers' tickets appear on the same card, each ticket shows the values, files and cost of what was handed in, tickets that disagree name both values, and someone other than the worker approves. A run that stopped on billing, a rate limit or a time limit can only be tried again, never approved. In the browser, Back and Forward move inside Muster instead of leaving it.
- Projects whose tickets live in PostgreSQL now read like every other project: the dashboard counts their tickets by state, day and finished run, they have a replayable change feed, they export with their real tickets and history, a connected client hears about a ticket change as it commits, and each human accept or send-back is one entry in the audit trail (who, which ticket, which decision; never the note). Fixed on the way: on a shared server any signed-in person's dashboard added up every project, including ones they could not open; it now counts only the projects a person was granted.
- An agent that runs on its own no longer loops quietly on a call that keeps failing: the second identical failure tells the model once to change the call, the third stops the run, and a run whose steps keep returning the same result stops after eight. A stopped run shows as failed with a reason that starts “stopped:repeat” and names the call and the error, so it is never counted as a success. A chat you are typing in, and Run now, are never stopped this way.
- On a shared server, what an agent's tool calls may do now depends on who started the run. A run nobody is watching (a watch, a chat connector, a bot hand-off) may read and write through connected services but may not send, delete, share, pay or run commands, and a run a bot handed off cannot reach beyond the workspace it started in; a person at a screen is unchanged. Administrators can add their own forbid and permit rules (checked in full when saved), try them in dry-run first, and see every decision in the audit log with `muster-server policy show|set|dry-run`. If the rule table is missing or unreadable, runs nobody is watching are refused until an administrator saves one.
- Removing someone from a shared server now stops everything they could still reach: chat connectors they set up are switched off (kept, not deleted, marked as owned by a removed person, and not turned back on if the person is restored), hosted workers they registered are revoked, leases they hold on tickets end at once and the tickets still assigned to them are named in the one audit entry. Removing someone twice changes nothing and administrators get a single notice. Removing someone from one project also ends their leases in that project.
- Agents that run on their own are safer to leave running: each has per-hour and per-day turn limits and a daily dollar limit (a hit holds it with a reason and the fix and tells you once, and only you raising the limit continues early), an approval it asks for that nobody answers expires after 30 minutes and cancels the run as "approval expired", three failed wake runs in an hour pause it until you resume, and a run started by outside text (a message, webhook or repository event) needs a person for any call that would send, spend, delete or read a credential, even in Full access.
- Automations stop wearing you out: one that fails five times in a row (change it between 3 and 20 per automation; a success starts the count again, Run now never counts, and it does not matter how far apart the failures are) is paused with the last error and the same Resume you already use, and you are told once. You can now cap how many automations are enabled at once (20 unless you change it, 1 to 50): creating or resuming one past the cap is refused with a plain message, and ones already enabled are left alone. An automation can also have an end time: after it, it never fires, Run now is refused and it shows as ended; an invalid or already-passed end time is refused. A second pause after you resume now tells you again.
- Mattermost connectors on a shared server no longer lose requests posted while the connection was briefly down: after a reconnect the posts from the gap (at most ten minutes, from the first connection on) are answered once, and a sender who floods the bot is told about the limit once instead of once per thread. Found by running the wake path against a real Mattermost server.
- Chat connectors on a shared server are harder to abuse: a redelivered message never runs a second turn (also across restarts), bot messages are held unless a route allows them and bot-to-bot loops stop after four hops, one sender cannot flood a connector, rapid messages from one person in one thread become a single turn, and chat and inbox text reaches the agent as a labelled untrusted block with template and control characters removed. Repeated bad credentials on the worker, run-token and webhook doors are answered with 429 and Retry-After; a valid credential is never locked out.
- On a shared server, private chats can use the sender's own connected services through a short-lived run token, and a hosted chat-only run on the Claude Messages route no longer has access to the machine's command and file tools.
- Shared servers on PostgreSQL task storage can run authenticated workers: expiring, revocable, pausable credentials limited to claiming, acknowledging, heartbeating and completing tickets in the projects they were scoped to, with a journaled `muster-server worker run` loop that recovers from crashes.
- Typechecking moves to tsc-rs 0.9.0 (from 0.8.0): same diagnostics as the official compiler on a deliberately broken file, and about three times faster on this project in a local run.
- The agent can now fill in forms in the in-app browser: several fields in one step, exact checkbox and radio state, dates, sliders, rich-text editors and file inputs (files only from the chat's folder), plus page dialogs and drag and drop. Passwords and fields marked secret are never shown back. In a Plan, Ask or Read-only chat the form tools are still listed, and a blocked call now says why and how to switch to Agent mode, instead of the agent reporting that the browser has no writing tools.

- Keep the first live update when a server sends it immediately after connecting.

- Long chats use less memory when reopened. Returning to an unchanged chat skips the full history transfer, and large inactive transcripts leave the cache sooner.

## 0.3.21

- Pair the Android companion with your computer to use its folders, projects and conversations. The arm64 APK is for sideloading and uses the Android debug signing key. It contains no paired workspace. Each person must pair their own computer.

- Hold project replies until the assigned reviewer finishes. Approve a ticket or request changes from a paired phone with write access. Outdated decisions are rejected.

- Open a ticket’s recorded code from desktop or a paired phone. Changes made later stay out of the historical diff. The phone keeps implemented tasks in review until verification.
- If a team lead becomes unavailable, forward the blocker and all parallel findings to the next manager. Recover committed replies after restart without resubmitting work.

- Project group chats route plain messages to a selected lead or the head of the reporting tree. Explicit mentions still go to the named teammates.
- Follow linked replies, open project tickets and inspect evidence from the board. Managers with assignment permission can delegate read-only work and collect results from their reports.
- Pick an illustrated avatar for an agent. Its private browser uses the same sign-ins when opened manually or through the agent.

- Open navigation and workspace tools with edge swipes in mobile chat. New conversations can start outside a folder or project.
- Share a separate Android display with one desktop agent chat for up to 15 minutes.
- Add Outlook, assigned Jira updates, Mattermost channels and read-only IMAP monitoring to the local inbox watcher.

- Review pull request summaries, checks and files in a slide-in phone pane. Choose Open in GitHub to leave the conversation.

- Open a named assistant directly from Chats and switch between conversations, projects and settings from the left sidebar on phones.

- Keep lists and tables legible in both phone themes, open pull request links in the system handler and distinguish similarly named computers.

- Refresh paired computer names on reconnect, retry interrupted hosted conversations in place and return to sign-in after a revoked session.

- Adapt chat, code and review panes to foldable displays and tablet windows. Keep pairing codes visible while confirming.
- Skip unchanged hosted timelines on refresh and retry local inbox deliveries when the host is unreachable before connection.

- Sign in to a hosted assistant on mobile, reopen its web conversation and share completed replies through the phone chooser.
- Opt into private local Android alerts for replies delivered during a live background session.
- Review account status in an assistant profile. Optionally watch X messages, label LinkedIn notices delivered by Gmail and share a selected browser tab’s site and title.
- Run an optional inbox worker beside a dedicated assistant server with its own persistent delivery queue.

- Keep long activity labels and code controls inside narrow mobile chats. Preserve the time shown on a pending approval when it runs.

- Review pending assistant routines on a connected phone and approve or decline an eligible run once.
- Route approved inbox events into named assistant routines using an optional local listener.
- Save responsibilities for each assistant, open its routine editor and keep its private Docker workspace across restarts.
- Create a named assistant outside project and folder conversations. Mobile navigation, pairing and the launcher use the Muster mark.
- Review changed files right from a phone conversation and open an agent reply from a connected phone banner.
- Restore a completed agent reply after a restart without restarting the agent or duplicating a delivered message.
- Find phone pairing in Settings after enabling Mobile companion. Preview the active light and dark themes, inspect setting details on demand and reconnect one computer from your phone.
- On a paired phone, type @ to address project agents. Named replies appear together, and queued messages retain their recipients after reconnecting.
- Mention project agents in chat to get named read-only responses. Toggle extra browser tools, try editable sandbox commands and read inline reports without a frame.
- Open a code review, a test browser with separate project cookies, a project sandbox or a local terminal alongside the conversation.
- Queue independent read-only assignments from a local project. A lead combines the findings once each result is verified.
- Open local projects on goals, current tasks, decisions and reporting lines. Load historical charts on demand. Search project settings and expand app setup when needed.

- See bar comparisons, numeric line charts and short workflows directly in phone replies. Open a chart to inspect its data or original source.

- Respond to a current task’s approval or question in Projects on a paired phone. Ignore older request lists after a live event or reconnect.

- Keep scheduled approvals visible after restart and give each queued automatic occurrence its own decision before dispatch. Editing an automation invalidates outstanding approvals for the previous version.

- Open a pending local approval from the Inbox at the matching task request and distinguish it from a question.

- Read sandboxed reports from local runs in their task thread and open charts, diagrams and reports beside the task.

- Review the local task owner, worktree, access and budget before starting. Save an assignment draft or assign separately. A changed task needs another review.

- Let a live preview move over the sidebar or composer and stay at the release point as new frames arrive.

- Keep reply text aligned with the composer on systems that reserve space for scrollbars.

- Refresh the checkout warning as other chats start or finish and keep your draft ready to send.

- Watch browser and computer work in the reply. Drag the preview out, scroll away to float it automatically, or open the same session in the workspace. The browser automatically yields to your clicks and typing, then resumes after a short idle period.

- Follow the latest linked pull request and scheduled work from the chat list, including after closing the review tab.

- Distinguish navigation and resource icons, fit more tabs beside a document, and show copy choices without moving the file toolbar.

- Keep the computer and branch controls aligned under the composer when opening the summary or resizing the window.

- Keep chart data and tables in the reply, align numeric columns, and move copy controls clear of headings. Line charts use lighter guides and whole ticks for integer steps.

- On a paired phone, reconnect without stale file data, retry interrupted reads and show only the latest Find results.

- Open conversation actions from the chat title. Sort and search sit beside the sidebar heading. The resource toggle follows the outer edge. Document controls now distinguish successful copies from clipboard errors.

- The window toolbar groups history beside the sidebar controls. Narrow conversations keep secondary actions in the menu to leave room for the title. Chat titles and the sidebar heading have clearer emphasis. Saved sidebar widths are unchanged.

- Muster Dark has warmer message bubbles, a lighter sidebar, brighter replies and a neutral composer. Sent messages now follow the chat text size in this theme.

- The model setup prompt stays above the composer without covering the sidebar when the chat summary opens.

- In narrow browser panes, page tools move below the address instead of squeezing it out.

- Reply text and activity now line up with the composer as you resize the workspace, even in narrow splits. Arrows show which actions can expand before you hover.

- Simple bar comparisons render directly in replies, with proportional bars and visible values. Hover or use the keyboard to reach the table, editor and downloads.

- Short workflows appear directly in chat as colored steps and arrows. They reflow in splits. Expand to inspect the original diagram, edit the source or export it.

- Wide diagrams open at a readable size in chat. Scroll to explore or choose Fit diagram for an overview. Folded activity keeps failed tool counts visible even in a split pane.

- Paired phones can browse files, inspect source control and watch existing chat terminals. Acting devices can send terminal input and use Git. A selected commit preserves unrelated staged desktop edits.

- Paired phones can browse active projects and tasks, check the owner and latest run, and open project conversations on the right computer. Folders with matching names stay separate. Requires updated desktop and mobile builds.

- A streaming HTTP reply that ends before completion stays failed. Incomplete tool calls are discarded before they can change files.

- Project dashboards show workspace and Ledger update times. Switching projects clears old totals. Task, agent and spend cards open the matching project tab.

- Open a linked pull request in its own workspace tab. Summary shows the author, branches, checks and description. Changes opens the review diff.

- Follow pull requests from the Git workspace. Watch checks, reviews and status changes, and revisit timestamped observations on this computer.

- Find a file or URL in the empty workspace. Git review now keeps a filterable file tree beside one active diff and stacks them in smaller panes.

- Editing and resending a message in a chat without an attached folder now keeps its existing workspace instead of starting in an empty directory. Follow-ups, retries and nested forks retain the same files after restarting; storage cleanup protects workspaces still used by surviving chats.

- **The in-app browser can copy your Chrome sign-ins (macOS).** Each Chrome profile is copied into its own store in Muster, so two accounts on the same site never share a cookie jar, and a page opens in the store that holds a sign-in for it. macOS asks once whether Muster may read Chrome’s sign-in key; if you say no, nothing is copied. Cookie values are written straight into the store and never kept, logged or shown; only host names are remembered. Start a copy from Settings → Integrations → Browser sign-ins (Copy sign-ins, Copy again, Remove). A browser tab then opens in the Chrome profile that holds a sign-in for its page, the first address typed into a blank tab does the same, and a store you pick from the profile menu is never replaced; that menu lists each copied profile as “Chrome · <name>”. Tabs opened by agents are not moved yet.

- `git push`, `git fetch`, `gh` and commit authors in agent shells and the terminal now use the GitHub account that can reach the repository's owner, with gh's active account left unchanged. A refused push names the account and the next try uses another one. Your own git config is never edited.

- In-app commits use the repository owner's GitHub account for missing author details, preserving agent, repository and folder-specific identities.

- In-app pull request actions on GitHub.com now prefer a signed-in account with push access and remember it by repository owner.

- Packaged builds can count the first launch of a new desktop profile. Updates and repeated launches reuse the same profile. Set `DO_NOT_TRACK=1` before starting Muster to opt out.
- **Computer use stays out of your way.** Each step now acts at once, with no window outline or glide. While you have control, or while you are clicking and typing in the app the agent is using, it waits and then starts again from a fresh look at the app. A window on another Space, a locked screen or a restarted helper no longer ends the run, and an action is never sent twice. Typing is checked against the field, controls redrawn by the app keep their numbers, reads return only what changed, and agents can now paste formatted text (your clipboard is put back), select text and drag (#906).
- **A new engine is told every request you made.** When a chat moves to a model that runs another way, or its saved provider conversation is gone, the fresh conversation now starts with every request you made in the chat, word for word and in order, plus the assistant's replies, sized to the new model's window. Before, it got the first request and the last five. Requests too long to fit keep their start and end, and anything left out is counted. Tool output is still left out (#910).
- **After a chat is compacted, the engine is reminded of every request.** When Codex or Claude Code summarises its own conversation to make room, the next message you send now also carries every earlier request, word for word and in order, so a summary that blurs what you asked cannot replace it. It is sent once, kept for the next message if that one fails, and kept across a restart. Replies and tool output are not repeated, and the engine's own summary still holds what was decided (#910).
- **Long router chats compact later.** When Claude Code runs a router model it does not know (a planner, advisor or executor), it now gets the router's listed window, or your own from Settings › Models, instead of its 200K fallback, and compacts at 400K at most. Your window for a router model now also reaches Codex (#910).
- **Router chats keep the way they run.** A chat stays on Claude Code, the router's Messages API or the Codex client from its first turn, so a router that is slow to answer, or a combo that moves to another model, no longer restarts the conversation from a summary. It moves only when you pick a model that runs another way, or when its way can no longer run the turn (for example, Claude Code was removed). A goal set on a Claude Code chat now runs in that chat's Claude Code session.
- **Router model catalogs stay small.** For a router chat on the Codex client, Muster now adds catalog entries only for the chat's model and its sub-agent model, not for every model the router lists. Each copy stays close to the size of your own catalog instead of about 50 MB. Old copies are removed too: Muster keeps the ones in use and a few recent ones (#914).
- **Sidebar, tabs and activity look finished.** Tool steps in a chat's activity use small unboxed marks, the sidebar's toolbar and footer line up, folder rows show a focus ring from the keyboard, a pinned tab's close button shows when it has focus, and reduced motion now reaches the workspace tabs under the system setting too.
- **Fast mode, only when your credits cover it.** Models that offer a faster tier now have a Use Fast when available switch in the model picker, and a default for all chats in Settings › General. It is off until you turn it on, keeps the model and reasoning level, and can use more credits than standard speed. Muster asks for Fast only when the chat's own account reports credits and the reading is recent; otherwise the message goes at standard speed and the composer says why, and a sent message is never resent to change speed. The status card shows credits apart from rate limits, and the model button says Fast or Fast paused.

## 0.3.20

- **Sign in to Multica from its server address.** Enter your Multica hostname in Settings › Integrations and sign in on its own page. Muster stores the resulting token in the system credential store. Token paste is available under Other ways to connect.
- **Multica named as Multica.** Issues, projects, the top bar, the Projects list and the sidebar now say Multica for a Multica server.

## 0.3.19

Muster now works with Multica: connect any number of Multica servers, see their workspaces, projects and issues under Projects, update and comment on issues, and work an issue from a chat with Multica's own In progress and In review hand-off. Agents can now start and steer other agents on any provider you have set up, folders and agents can live on an SSH host, and a new Auto access level lets routine work go ahead by itself while anything risky still asks. Also new: compare one prompt across several models, any ACP agent as a provider, interactive MCP apps in the chat, private password and key requests, GitLab and Bitbucket, Android phones over USB and 1Password in the built-in browser. Long chats with many images no longer stop at the provider's 32 MB request limit.

- **Multica servers.** Settings › Integrations › Add server now connects Multica servers too, any number side by side, each with its own personal access token (stored encrypted, sent only to that server, never through a redirect). Their workspaces, projects and issues show under Projects with status, priority, assignee, labels, description and comments; you can create issues, change status, priority and assignee, comment, and work an issue from a Muster chat (Work locally), which moves it to In progress and hands it back In review with a summary comment. Multica's own error text is shown when it refuses something.
- **Agents can start and control other agents, on any provider you have set up.** An agent chat (not Read only) can hand a task to a child chat on another provider or model, in its folder or one of its Project's: the child is a real chat that says "Started by …", the parent's transcript shows "Started … on …" and "… finished", and both appear in the Subagents pane. The agent can wait for the result, send the child more work or steer it, read its reply and changed files, and stop it. When a child finishes, an idle parent picks up its result by itself. A child gets its parent's access, never more, and uses only models you have set up; a child's approvals and questions also show on the parent and can be answered from either. Stop on a chat with working children asks whether to stop them too. Delegation goes at most 3 chats deep, with up to 4 working children per chat (#44).
- **Folders on an SSH host.** Settings › Environments › SSH workspaces lists the hosts in your `~/.ssh/config` (or add one by hand). Muster uses the system `ssh` with your config, ssh agent and keys over one shared connection per host; it never stores a key or asks for a password (when a host wants a passphrase it tells you to run `ssh-add`), and it trusts a new host key only after showing you its fingerprint. Open a folder on a connected host and it joins the sidebar: the file tree, editor, file and content search, the Git pane (status, diff, stage, commit, push) and the terminal all work on the host, writes stay inside the folder, and a dropped connection shows Offline and reconnects. Forward a port on the host to open its dev server in the browser pane. Agents that run on the host come next; a chat in a remote folder says so instead of running on this computer (#147).
- **Agents run on the SSH host.** A chat in a folder on an SSH host now runs Claude Code, Codex or an ACP agent on that host, in that folder, over the host's shared ssh connection: replies stream into the chat, approvals follow the chat's access level (Full access is still only the host user's own rights), a message sent mid-run reaches the agent, Stop ends its processes on the host, and the next message continues the same session. The CLI must already be installed on the host; Muster checks for it and says how to install it if it is missing, and never installs anything. By default the agent signs in with the host's own login and Muster sends no key; in Settings › Environments › SSH workspaces you can instead pass your ANTHROPIC_API_KEY or OPENAI_API_KEY to each run as a variable that is never written on the host. Muster's tools (the browser, questions, secret requests, canvases, office files) stay on this computer and reach the agent through a private, per-run connection forwarded from the host's 127.0.0.1; computer use, the in-app terminal and background-process tools are not offered on a host. A dropped connection interrupts the run with a sentence, and the next run ends anything it left behind (#147).
- A fourth access level, **Auto**, sits between Ask for approval and Full access: reads, edits inside the chat's folder, well-known read-only commands (ls, cat, rg, git status/diff/log) and commands on your `approvals.autoAllow` list go ahead by themselves; on Codex, which runs commands in Muster's workspace sandbox, so do test runs and package-script runs that don't install, and each such tool row says "Approved automatically" with the rule that matched. Installs, git push, sudo, deletes or writes outside the folder, edits inside `.git`, options that run a program or write a file (such as `rg --pre`, `git -c`, `sed w`) and anything a Project tool rule marks still ask. Works on Codex and Claude Code; on other routes Auto runs as Ask for approval and the picker says so. Full access still never asks (#841).
- **Send one prompt to several models and compare.** In a chat in a Git folder, + › Send to several… sends the message (and its files) to two to four models you pick. Each gets its own chat in its own worktree off the current branch, so the runs never touch each other or your checkout. The compare view (Compare chip in each run's header, or the compare button on its sidebar row) shows the runs side by side: status, time, tokens, the last reply, changed files with +/-, test commands it ran, and the diff of a file you select in every run. Use this one merges that run's branch into your branch, with conflicts going to the usual conflict view; the other runs are archived and their worktrees removed. Before that you choose, per run, to keep its branch (its work is committed there) or delete it; nothing is deleted without that choice. A folder that is not a Git repository is refused, since its runs can't be kept apart (#175).
- **Run any ACP agent as a provider.** Settings › Accounts & providers › Add provider › ACP agent starts any command that speaks the Agent Client Protocol (pick a known agent to fill in its command and see how to install it yourself, or enter any command, arguments and variables; variables are encrypted). Test starts it once and reads its models and modes. Chats stream its thoughts, plan, tool calls with diffs and answer; its permission requests become approval cards (Auto and Full access apply); its file reads and writes stay inside the chat's folder outside Full access, and Read only writes nothing; Stop cancels the turn; a message sent mid-turn cancels it and goes next in the same session; follow-ups continue the agent's session when it supports loading or resuming one (#160).
- **Interactive apps from MCP tools.** When an MCP tool declares its own UI (the MCP Apps extension, spec 2026-01-26), the chat draws it under the tool row as its own row, in the same sandbox as agent pages: no network until you choose Allow for this page, and then only the hosts the app declared. The app gets the tool's input and result, can call tools on its own server only (a read-only chat refuses changes; a change asks on the usual approval card; Full access runs it), opens links in the in-app browser only when you click, and can put text in the message box without sending it. If the app can't load, the tool's text result is shown. Works for MCP servers added in Settings or detected from Codex and Claude Code config, on every route (#844).
- An agent that needs a password, token or key now asks on a private card in the chat instead of in plain text: you see who is asking and why, type the value into a masked field (or pick it from 1Password with an `op://` reference when the `op` CLI is installed) and it goes straight to the commands that need it. On Codex, Claude Code and the other CLI routes the agent gets a private file to pass to its command for that turn; on API-key and router routes it is set in the environment of the next commands. `sudo -A` in an agent's shell asks for your password on the same card and fails cleanly if nobody answers. The value never lands in the saved chat, output logs, exports or what the model is sent; if an agent prints it anyway, it shows as `••••(NAME)`. Values are used once by default; tick Remember to keep one encrypted for the folder or project (or, for sudo, in the keychain), and Forget on the card removes it. Read-only chats can't ask (#842).
- **GitLab merge requests and Bitbucket pull requests.** A folder whose remote is on GitLab (gitlab.com, or your own GitLab once you save a token for its host) or Bitbucket Cloud now gets the same summary card rows, Git tab and PR tab as GitHub: list, create (pushing the branch first), view, comment and merge. GitLab is labelled merge request with `!` numbers; its pipeline jobs are the checks, and a failed job's log opens in the app and feeds Fix failing checks. Bitbucket build statuses (including Pipelines) are its checks; their logs open on Bitbucket for now. Sign in to GitLab with `glab auth login`, or save a token in Settings › Integrations › Git hosts; Bitbucket takes a username and app password, or an access token. Tokens are encrypted and sent only to the host they were saved for. Review threads, line comments, reviews, reviewer requests and mark-ready stay GitHub-only and say so on the other hosts (#329).
- **Android phones over USB in Devices.** A phone plugged in with USB debugging on is listed under Android with its maker and model and opens like an emulator, streamed through the same helper. A phone that has not allowed USB debugging yet is listed with how to fix it (accept the prompt on the phone). Install APK… on a connected phone picks an .apk and runs `adb install -r`. Without the Android SDK, an adb on PATH or from Homebrew is enough for phones; emulators still need the SDK. Muster never turns a USB phone off or rotates it (#363).
- **Fill logins from 1Password in the built-in browser.** A key button in the browser toolbar lists the 1Password logins saved for the page's site (through the 1Password CLI, `op`, with its desktop app integration) and types the one you choose into the sign-in form. Filling is something only you can do: agents have no tool for it, their page reads and screenshots keep the filled password masked even if the page shows it as text, and Muster keeps no copy (nothing is written to disk, logged or kept in the tab's saved history). Bitwarden, browser extensions and importing saved passwords are not in this version yet (#843).
- **Dictation in the composer.** The mic is back in the desktop app: click it (or hold ⌘⇧D to talk, release to transcribe), and the words land in the message box; Enter sends, Esc cancels. Choose the transcription service in Settings › Chat: Cloud uses an OpenAI-compatible `/audio/transcriptions` endpoint with your own key, or one of your saved provider connections. Audio leaves your computer only for a cloud service you chose, and nothing is kept after the words are in. Works in the steer composer and on the new-chat screen. On-device macOS speech and a local model are listed but not in this version yet (#840).
- Commits in the History graph have a menu (right-click, or Shift+F10 on a row): copy the SHA or message, check the commit out (detached), create a branch there, cherry-pick it onto the current branch or revert it. A picker shows another branch’s commits to pick from. Each change confirms first, saying what will happen; it is refused while tracked files have uncommitted changes, warns when a chat is running in the folder, and a conflicting pick or revert opens the conflict view. History and Changes refresh afterwards (#409).
- Automations can run once at a set date and time: pick **Once at a date and time** under Repeat. The time is in the automation's time zone and is shown with it. After it runs the automation stays in the list as Done with its run linked; a time that has already passed is refused when you save. If Muster was closed or asleep at that time, it runs once at the next start and its history says it ran late (or records it as missed when catch-up is off). Before it runs you can move it to another chat with Edit (#845).
- A suggested follow-up after a turn, as ghost text in the empty message field: Tab or click puts it there, Cmd/Ctrl-click sends it. Off by default (Settings › Chat › Suggest a follow-up) since it is one small extra request per turn: Claude Code chats use Claude Code's own suggestion, API and gateway chats ask the same model once; Codex chats offer none. The transcript also marks where the model or effort changed between turns: "Switched to GPT-5.5 · high effort" (#401).
- Paths to files the agent wrote now become links in its replies: absolute and `~/` paths, paths with spaces (such as under Application Support) written as inline code, and Word, Excel, PowerPoint, OpenDocument and RTF files, including the older `.doc`, `.xls` and `.ppt`. A file inside the chat's folder opens in the file viewer; one outside them gets the outside-file link; a path to nothing stays plain text (#837).
- A message sent while a chat is only running background work reaches the agent now instead of waiting in the queue: Codex steers the turn the app-server started when a sub-agent reports back (and Steer on a queued message does the same), and Claude Code keeps its session open while a background command runs. Where Claude Code still can't take the message, the composer says why (#839).
- **Chats with many images keep working.** A long chat that reads or is given many screenshots no longer stops with "Request too large (max 32MB)". On API-key and router routes Muster keeps each request under the provider's 32 MB limit: the oldest images become a short note, the newest are kept, and the chat says once when older images were left out. Where the provider keeps its own history (Claude Code, Codex) and refuses a request for its size, the chat says so and offers to continue in a fresh thread with a summary, which leaves the earlier images out; that refusal is no longer retried five times first (#887).
- **Device tools no longer push router Claude chats back to the Codex client.** With "Let agents use devices" on, a Full access Claude chat on a router runs over the router's Messages API again (without the device tools, which that route has no client for); through Claude Code it keeps them.

## 0.3.18

You can edit any visual the agent made, right in the chat, the agent can update a page it showed instead of adding a new one, office previews keep up with the file, and pages the agent showed stay visible when its turn folds.

- A page the agent showed with `render_html` stays visible when its turn finishes, instead of folding away with the tool calls around it (#825).
- **Edit any visual in the chat.** Diagrams, charts, HTML reports and pages the agent showed have an Edit button: the source sits beside a preview that redraws as you type, and source that doesn't parse shows its error while the last good drawing stays. Save keeps your edit as a new version (the original is one click away under Original); Cancel discards it. Edits are kept with the chat as canvases, and the agent sees your edited source on its next turn (#829).
- **The agent updates a page in place.** When the agent changes a page it showed earlier in the chat, the page's card shows the new version instead of a second card appearing, and a compact "Updated" line marks the change. The card keeps every version, your own edits included, behind a "v2 of 3" switch. Pages from another chat can't be updated.
- **Office previews keep up with the file.** A Word, Excel, PowerPoint or PDF file shown in the chat or the file viewer redraws by itself about a second after the file changes, whether you saved it in Word, Excel, Numbers or PowerPoint or the agent wrote it, and says "Updated just now". Only previews on screen are watched; if a redraw fails, the last pages stay with the reason. It uses the LibreOffice already installed and never downloads it (#829).

## 0.3.17

Muster uses far less memory with long chats, agents can make Word, Excel, PowerPoint and PDF files and show finished pages, dashboards and previews in the chat, replies typeset maths and draw diagrams and charts, and iOS Simulators and Android Emulators run beside your chats.

- **Much less memory with long chats.** Muster no longer reads a chat's whole history to find a few rows. Starting Muster, the end of every turn, the Changes panel, installing a plugin and the check on a quiet running chat each used to load whole chats into memory (close to 1 GB at a time with chats of 20,000 messages); now they read only what they need (#819).
- Replies streaming into a window you are not using show every word, and panels that open while the window is inactive are visible instead of staying transparent (#801, #817).
- **Maths in replies.** `$…$`, `$$…$$`, `\(…\)` and `\[…\]` are typeset with KaTeX in new and older chats; copying a reply keeps the TeX source. Prices and shell variables stay plain text. Settings › Chat has a switch to turn it off (#799).
- Mermaid diagrams in chat get a Show code switch, full-size Copy image and Save, and a Retry that reloads a part that failed to load (#798).
- `.ipynb` notebooks open as notebooks (Markdown, highlighted code and saved outputs) and `.mmd` files as diagrams, with a toggle back to the source (#797).
- Right-click any image in a chat to Copy Image, Copy Path, Reveal in Finder, Open With, Save As or Open in Canvas; Cmd+C in the image viewer copies the image (#791).
- The chat summary card stays hidden when there is nothing to summarise (#796).
- Settings › Integrations lists several Muster Servers at once, each with its own account, status and actions; the server you already had moves into the list without signing in again (#808).
- The composer's + menu no longer closes itself right after you switch chats (#816).
- DOMPurify and KaTeX are updated to their latest releases (#795).

- **Word, Excel, PowerPoint and PDF files from agents, with Muster alone.** Agent chats get Muster's own skills for documents, spreadsheets, presentations and PDF, and two tools: `office_setup` installs the office libraries (docx, exceljs, pptxgenjs, pdf-lib, jszip, pdfjs-dist) the first time and gives the command that runs a script with them importable from any folder; `office_render` turns a file into page images the agent looks at before it replies, so it can fix overflowing text, bad page breaks and broken formulas. The first render downloads LibreOffice if you don't have it, and the tool row shows the progress. The libraries are pinned to the versions Muster is tested with, downloaded from npm on first use and checked against their checksums; Settings › Storage shows them with Remove.
- **Native, editable charts in spreadsheets.** Agents now put real Excel charts in .xlsx files (column, bar, line, area, stacked and percent, pie, doughnut and scatter) with Muster's own chart writer, instead of a picture of a chart. Each chart reads its sheet's cells, so it updates when you edit the numbers in Excel, LibreOffice or Numbers.
- Muster's coding-client home no longer links in another app's document, spreadsheet, presentation or PDF skills and plugins; your other skills and plugins still load.
- **Muster's own visualize skill.** Agent chats get a visualize skill for Mermaid diagrams, chart blocks and `render_html` pages, so visuals need no other app's plugin, and by default another app's visualize plugin is not loaded beside it. `render_html` with `image: true` also saves a PNG of the page with the chat and gives the agent the Markdown to attach it to its reply; the picture is drawn in a hidden, sandboxed window in your theme (#771).
- **Choose which version of a plugin chats load.** Skills & plugins › Installed lists Muster's plugins (documents, spreadsheets, presentations, PDF, visualize and computer use) with a picker per plugin: Muster's, an installed version, or Off; chats load only the chosen version (#822).
- **Agent pages in the chat.** Agents can show a finished dashboard, chart, table or report inline with the new `render_html` tool (every tool route: Codex, Claude Code, OpenCode, Grok and HTTP models). The page follows your theme live (light, dark and colour themes, with chart colours that read in both), sizes itself to its content, opens full screen with zoom, in a tab or in Canvas, and downloads as HTML or PDF. It runs in the same sandbox as reports, with no network unless you allow it for that page ("Allow for this page"; Full access chats allow it without asking). Links in a page open in the in-app browser, only when you click them. Offscreen pages are not loaded until you scroll near them.
- **Previews of what the agent built.** `preview_open` shows a dev server (or a workspace `.html` file) to you: the agent's browser tab streams to the live mini player, and one click opens it in the right pane, with a cursor that shows where the agent clicks and types. `preview_close` closes it. Dev servers a chat starts appear as a "Local server" pill above the composer (Preview, Open), and only servers that answer with a web page are offered.
- A page that cannot be reached now says so plainly ("This preview isn't running", the reason and the error code, Details, Reload) instead of a one-line error.
- ```html-report blocks written against the theme variables now follow the theme too; other reports stay on paper as before.
- **Rich replies (visuals program, part A).** A reply can now carry a Mermaid diagram (` ```mermaid `), a chart (` ```chart `, Vega-Lite or a short `{type, data, x, y}` form) and an HTML report (` ```html-report `). They draw inline once the closing fence arrives (while a reply is still streaming the fence stays code), follow the active theme (Light, Dark, System, the built-in and imported colour themes), and share one block: Copy source, Download (SVG, PNG, CSV, HTML, PDF), Open in tab, Full screen, a "Couldn't render this ..." card with the source, and the same loading and empty states. Diagrams zoom and pan in a tab or full screen; charts have a Table view and hover tooltips; reports run their scripts only inside a sandbox with no network, and print to PDF through the app, never from inside the sandbox.
- **One place for untrusted HTML.** Agent reports, Canvas HTML pages and the file viewer's HTML preview now all render through the same sandboxed frame, served from its own `muster-report://` origin with a no-network content security policy (previously Canvas and the file viewer each had their own `srcdoc` frame).
- **Agents are told they can use these blocks.** Every route (Codex, Claude Code, OpenCode, HTTP and router models) gets the exact fence formats in its instructions.
- Everything new loads on first use: the initial renderer bundle grows by well under 1 KB gzip.
- **3D models share the rich-block chrome.** The 3D viewer now sits inside the same block as diagrams, charts and reports (header, Copy path, Save image, Open in tab, Full screen, the same loading and error cards), and Full screen enlarges the one viewer in place instead of starting a second 3D scene.
- Open 3D models in Muster. GLB, glTF (with Draco or meshopt compression), OBJ with MTL, STL, PLY and FBX files open as an interactive preview in the file viewer, from chat attachments and from the Outputs tab: drag to rotate with momentum, scroll to zoom, shift-drag to pan, arrow keys to orbit, Front / 3/4 / Top / Right views, wireframe, model info (vertices, triangles, size), and save an image of the current view. Text formats (OBJ, glTF) keep a Source toggle.
- Large models stay smooth: files are read in 4 MiB pieces, parsed in a background worker, and sent to the graphics card a few megabytes per frame, so a 50 MB model opens without freezing the window. Textures and companion files are read only from the model's own folder.
- The 3D view draws only when something changes. Idle, hidden or inactive windows cost no graphics work, and closing a model releases its graphics memory.
- Devices (#363): iOS Simulators and Android Emulators beside your chats. Turn them on in Settings › Integrations › Devices (off by default; the first time, Muster downloads the pinned Expo Device Hub helper, about 26 MB, from the npm registry). Pick a device from the + menu, start it, and use it live: touch, swipe, keyboard and paste, Home, App switcher, Back, Rotate, Lock and screenshots to the chat. A live device appears as a picture-in-picture card when its tab is not on screen, and a 3D view lets you turn the device in your hand. A live stream draws each frame straight to the screen without re-rendering the view, so a 30 fps device costs almost no script time.
- Agents can use devices only after the separate "Let agents use devices" switch: list, open (you watch it live), screenshot, tap, type, list installed apps, launch an app and press Home, Back or the app switcher through the muster_device tools. Routes that cannot load tools (API-only models) are not told about them. Read-only chats can only look, Project tool rules apply, and Take control pauses an agent at once.
- Live devices stream as video: iOS Simulators send H.264 at their native 60 fps, decoded by the graphics hardware where it can (MJPEG only when this computer cannot decode it), and Android Emulators send scrcpy's H.264.
- Where your own tools have them, devices wear their real frames, read at runtime and never copied into Muster: the frame Xcode's Simulator draws for each iPhone and iPad, and the emulator skin from your Android SDK. Otherwise Muster draws the frame itself.
- The 3D view can show realistic iPhone and iPad models: the first time, Muster downloads them from apple.com, checks them, converts them on your computer and keeps them there (Settings › Integrations › Devices; on by default).
- Each device looks like itself: iPhones with Dynamic Island, notch or Home button; iPads with or without a Home button; Pixel phones, Pixel Fold (open and folded), Pixel Tablet, centre punch-hole phones, Wear OS watches, TVs and car displays, each with its own corners, cut-out and buttons, flat and in 3D. The frame comes from what the simulator or emulator reports, and an unknown device gets a plain frame for its own OS. The controls use each OS's own terms: Home, App Switcher and Lock on iOS; Back, Home and Recents on Android.

## 0.3.16

Chats on your own router keep their sub-agents and tools when you use a connector, Codex and computer use no longer need another app or npm on the Mac, your Claude Code skills and commands show up in Muster, and long chats compact at the right time.

- Code stays coloured everywhere: files up to the 512 KB read limit now keep their syntax colours in the file view, the edited-file and blame views, and while searching with Find (matches are marked on top of the colours, with the current one highlighted). Large files colour only the rows on screen, a block at a time off the main thread, so they open as fast as before. `.cjs` files and more file types (such as `.json5`, `.ini`, `.less`, `.zig`, `.hs`, `.astro`) are coloured too (#778).
- Every edit's inline diff opens as the whole file again, with its changes in place in the editor's Git colours: saved shell-edit chats show their diffs and changed-file totals again, live turns keep their streamed patches, and earlier edits of a file the chat edited again, edits made outside the chat's folder (for example in a worktree) and files the chat created no longer fall back to a few lines around the change (#781).
- Router models (planner, advisor and the other router agents) edit files with the native patch tool again, so their changes show as inline diffs and in the files-changed pill (#777).
- A patch a model runs through the shell shows as an inline diff and counts in the files-changed pill, instead of appearing only as a command (#779).
- A reply whose stream stops partway is saved with its full text, and a streamed piece without an id no longer hides later replies (#762).
- When a router refuses to continue a conversation, the chat carries on in a copy of it with the full history, instead of restarting from a short summary that lost the context (#767).
- Unanswered permissions now decline, Stop ends tool process trees, and startup leaves reused process IDs alone (#407).
- Chat titles keep their punctuation, New chat returns to your last project folder, matching chat names get a small suffix, and one-turn chats no longer show a stray minimap dash (#403).
- A temporary provider failure after work has started now gets up to two automatic continuations on the same thread, with a countdown and a notice for each failure. A turn that ends after a tool call without replying gets one chance to finish, and live plan updates show their checklist (#386).
- UI fixes from the 0.3.11 sweep (#398). Only one sidebar item is highlighted at a time, and Memory is highlighted while it is open. Two folders with the same name now show their parent folder in the sidebar and in search. Memory suggestions start as one line you can expand to edit. A turn's time no longer counts an import notice added later, so it no longer reads hundreds of hours. A gateway that hasn't been checked says Not checked yet instead of Ready. An empty project no longer shows In progress. The sidebar folds away below 960px.
- Workspace writes and edits can no longer leave empty files or folders outside the chat’s folder when another process swaps a parent folder for a link (#710).
- Chats on router models keep their sub-agents, file edits and MCP tools after you ask for a connector such as Figma or Google Drive. Muster now loads only the connectors the chat named instead of every connector's tools, which the router cut off past 128 (#756).
- MCP credentials stay out of process command lines, saved API keys are cleared when their endpoint changes host, and release builds require a signing identity and pinned build actions (#406).
- Chats on API-key and local router routes remember earlier tool results, fit requests to the model's window and retry brief outages without repeating commands. Long command output keeps its opening and final summary, files can be searched and read in pages, and the agent only gets instructions for tools it can use (#384).
- In a narrow window the browser preview card now sits above the chat instead of covering its text (#637).
- Installing Codex from Muster no longer needs npm, Node or another app on the machine. Muster downloads Codex's own build for your Mac, checks it against the published checksum and runs it directly, so a clean machine can sign in and chat (#721).
- Your Claude Code skills and commands now show up in Muster. Skills from `~/.claude/skills` and a project's `.claude/skills`, and commands from `~/.claude/commands` and `.claude/commands`, appear in the `/` picker and the + menu. Picking a command inserts `/name` and runs it, and the chat shows the prompt it ran. Plugins and MCP servers also show their own logos across Skills & plugins, Settings › MCP servers, the + menu's Connectors & MCP section (now in New chat too), composer chips and tool rows. Plugins that ship without a logo pick one up once and keep it cached, and a logo that can't be drawn falls back to the plugin's initials. When a project command shares a name with one of yours, or a command with a skill, the one you picked is the one that runs; typing `/name` by hand runs the same one Claude Code would. A quoted argument such as `"Button primary"` stays one argument, as in Claude Code.
- Long chats now compact before they fill the window the model really runs with, and the context meter shows the right percentage. A chat on a router model listed at 1M but run at about 258K used to read 15% when it was 58% full and overshoot before compacting. Switching a chat to another model no longer carries the old model's window over (#739).
- A Codex route set up in config.toml now starts on its own provider when Muster itself was opened from a Muster terminal; it used to pick up that terminal's profile and fail to load (#740).
- Claude models on your own router now run through Claude Code when it is installed, pointed at the router with the route's own key. They no longer go through the coding client, so the repeated "Reconnecting…" and "stream closed" failures are gone, and your own tool servers, approvals and steering work as they do with the Claude Code sign-in. GPT models, connector turns and goals stay on the coding client.
- Claude chats on your own router no longer reset to a summary when the router has lost the saved thinking for an earlier tool call. Muster resends that part of the history as plain text, so the chat keeps its full history and thread and carries on. Starting fresh is now a last resort.
- Chats on your coding-client sign-ins and profiles no longer show up in your other coding apps. Muster now keeps its own threads in its data folder while sharing your sign-in, profiles, skills and plugins; existing chats continue where they left off.
- Switching a chat to a model on another provider or account no longer loses the conversation. The first message on the new model now carries a summary of the earlier messages, as forks and compaction already do, and the chat says so.
- Computer use no longer needs another desktop app installed. Muster ships its own computer-use helper for macOS: every agent chat, on Codex, Claude Code or your own router, can read an app's controls, click, type, press keys and scroll. Each step answers with only what changed on screen, so runs are quicker and use less context; read-only chats can look but not act. An orange Muster cursor shows where the agent is working, in the browser and in desktop apps, and fades out when it stops.

## 0.3.15

Claude chats on your own router recover on their own when an older conversation can no longer be continued, and notification toasts move to the bottom-right corner, clear of your messages.

- Claude chats on your own router that continue an older conversation no longer fail with "replay state expired or is unavailable". When the router has dropped the earlier conversation, Muster says so, starts a fresh one with a summary of the earlier messages and sends your message once more.
- Notification toasts now stack in the bottom-right corner of the window, just above the status row, instead of the top-right where they sat over your messages. They stay clear of the message box and the chat summary card; in a narrow window they lift above the message box, and with the right pane open they stay in the window corner and follow the status row when it moves.

## 0.3.14

Chats keep working through quits, crashes and usage limits; Claude on your own router works in Full access; secrets are masked everywhere a chat is saved; and many fixes to queues, receipts, files, git and right-to-left text.

- A side chat now has a Back to chat button in its header that returns to the conversation it was opened from, restores a maximized resource pane and focuses the message box. The button is hidden when the side chat has no parent conversation.
- Large files stay quick to open when the last turn edited them or when you turn on Blame: only the lines near the view are drawn, and the change markers, Keep/Undo, Next/Previous change, copy and find keep working.
- Receipts no longer count files a checkout, merge or rebase brought in as the turn's own edits: when the branch moves during a turn, only files the agent changed or committed are listed. A tool the provider never closed is shown as Stopped once its turn ends, and after Muster restarts, instead of running forever.
- Secrets you saved in Muster, and environment variables named like credentials (`*_TOKEN`, `*_API_KEY`, `*_SECRET`, `*_PASSWORD`…), are masked as `••••(NAME)` wherever a chat is saved: the thread, tool output logs, chat titles and exports, including chats exported after the secret was saved.
- After a crash, a message you had queued is no longer sent twice when you choose Continue anyway and then Steer: it goes once, and the saved copy Codex kept for it is deleted.
- Files written by an API-key or router chat in Workspace access can no longer be pushed outside the chat's folder by a folder or link swapped during the write, and a swapped folder no longer leaves empty folders outside.
- The OpenAI (ChatGPT sign-in) model list no longer hides newer models when a profile sets an older `model_catalog_json`: models your account gained since, from Codex's own model cache, are listed after the catalog's. Hidden models and other providers' ids stay out.
- Claude models on a router you configured (for example `cc/claude-opus-5-5`, or the router's planner and advisor agents when they run Claude) no longer fail with "thinking blocks cannot be modified" errors in Full access chats. These turns now talk to the router's Messages API with Muster's own shell, file and browser tools, and every thinking block goes back exactly as received. Workspace and Read-only chats, chats in a sandbox, and turns that use Project, mailbox, terminal, SSH or your own tool servers still run through the Codex client. The in-app browser works on this route; canvases, background commands and computer use are not offered on it. Moving a chat between the two ways of running continues from a summary of the earlier messages.
- A task with a very long thread (thousands of messages) now still wakes its agent: the agent gets the newest messages and a count of the older ones, and the task activity shows how big the packet was. A long prompt now goes to Gemini through standard input instead of the command line. If a task fails to start with the same error three times in a row, it stops retrying and one Problem appears in the Inbox until you resolve it.
- Sub-agents are now named after what they were asked to do ("Count the lines in data/lines.txt") instead of the first words of their prompt, so three agents started in the same folder no longer show three identical rows. Names are unique within a chat, and the Subagents panel counts finished agents as completed.
- If Muster fails part-way through starting, or wakes from sleep after shutting down, the automations scheduler no longer runs against a closed database.
- The agent's rule about not stopping processes it did not start now applies to local processes only. Remote hosts, systemd or launchd services, and anything you explicitly ask it to stop or restart are no longer refused.
- In Full access the agent no longer ends a turn asking whether to push, commit, install or continue; it just does it.
- Chats on API-key routes only ask before irreversibly deleting user data, not before push, install or restart.
- Switching a chat to another provider now always hands the new provider the task: the first request, your last five messages, the last assistant summary and the folder's git branch and status come first, before tool activity.
- After you stop a run, sending a new message no longer asks whether to clear the queue and never drops it: the held messages stay queued and run, in order, after the new one.
- If a run is stopped before your message was sent, your text comes back into the composer instead of disappearing.
- Memory suggestions no longer appear inside the chat transcript. They collect in the Memory inbox, and each chat lists at most one new suggestion per day (later ones are kept, not shown).
- Enter while a run is going now steers it by default (Cmd/Ctrl+Enter queues instead). Settings › Chat › "Enter while running" switches the default back to Queue.
- Steering is more reliable: on the Claude Code route a steer folds into the current task instead of ending it, a message an API route can no longer read is queued instead of being lost, and a Codex steer error is shown with the message queued.
- When a run stops on a provider usage or rate limit, the chat now shows **Limited** with the reset time (from the usage windows Muster reads, or the provider's own message) and continues by itself at the reset. Queued messages wait and then send in order. Each chat can choose "Resume at reset" or "Don't resume", and Settings › General › "Continue when a usage limit resets" turns it off everywhere. The wait survives a restart. If the provider still refuses, Muster backs off, says so once, and stops after a few tries instead of looping. A rate limit or outage (429, 503) is retried sooner than a usage window.
- A limited chat can opt in to a fallback model: pick one in the Limited row and the chat continues on it straight away, with the earlier conversation as a summary. Off by default.
- Quitting Muster no longer counts as stopping your runs. A turn that was working when Muster quit or crashed now continues after the next start: Codex threads and Claude Code (and other CLI) sessions resume the same session, other routes get a short "Muster restarted…" message. A chat waiting for your approval or answer is left for you, a chat that needs its provider status checked keeps "Continue anyway", and a continuation is never repeated if Muster closes again during it. Turn it off in Settings › General › "Continue interrupted chats after a restart".
- Installing an update no longer quits over running work: Muster says it will update when the work finishes, then installs.
- Launch and connection failures that never reached the provider are now retried five times with growing waits (1 to 16 seconds) instead of twice.
- Queued messages can no longer be lost or sent twice around a quit: a message leaves the queue only in the same step that records it as sent, a message already sent is dropped at launch, and messages the Codex app-server held come back to Muster's own queue.
- Tool rows no longer keep spinning after a Stop, a crash or a quit; they show as interrupted.
- Browser pages without their own background now render on white instead of the app's dark background.
- The browser preview reserves room beside the conversation instead of covering transcript text.
- Closing a terminal that already ended no longer fails, a terminal opened as its tab is dismissed is closed instead of left running, and terminal errors show plain text instead of the raw IPC message
- The agent can ask you a question without stopping: it shows the usual question card with the choice it is continuing with, and keeps working. Answer whenever you like; the answer reaches the running agent right away, or becomes the next message once the run has ended.
- Stop failed network reconnects after three attempts or 30 seconds, explain proxy, DNS, TLS and refused connections, and offer Retry.
- Security: the agent's background-process and terminal tools now prove which chat is calling with the same per-chat token as Muster's other agent tools, so one chat can no longer start, read or stop processes, or read a terminal, as another chat. A call whose chat and token don't match is refused with a plain message.
- The Ledger's chain check now also catches deleted or rewritten recent receipts, not only edits in the middle. It names the first receipt affected, and adding new receipts afterwards does not hide it.
- Installing a plugin or MCP connector while a chat is working now makes it usable right away: the chat restarts on a fresh session (keeping its conversation) and re-sends your last message, with a short notice saying so. Idle chats whose last message asked for that plugin get the same treatment; unrelated chats are left alone.
- Memory: facts and preferences you told Muster once now carry into project and folder chats, and recall looks at your task and recent messages (not just "continue"), with a longer wait for the memory service.
- Memory context is sent again on the next turn after a compaction or a model/provider change.
- The browser tab an agent is working in now stays usable when you close the browser panel mid-run: it is no longer frozen or discarded while in use, live previews revive it, and browser tool calls retry safely after a dropped connection (never repeating a click or keystroke).
- Project task runs now keep working while a build, test or deploy is running instead of stopping to wait, and only stop for decisions the user must make.
- Agents post the task handoff comment themselves instead of drafting it and asking whether to post it.
- A task you checked out and then left idle for days now shows up in the Inbox under Needs you, saying how long it has been idle, with Hand back, Release and Keep. The task on the server gets one note saying how long it has been idle. Nothing is handed back or released until you choose.
- Usage stats and Receipts now count only approvals that actually showed you a card; requests accepted automatically in Full access are no longer counted as prompts.
- Agent mode no longer ends a turn with a promise like "I'll report back when the build finishes": the agent is told to wait for the work inside the turn, and a run that ends on such a promise is no longer counted as completed.
- In Agent mode with Full access, the agent can start a long build, test run or deploy as a background process of the chat (shown in Commands as the agent's). If it is still running when the turn ends, its exit sends the chat one follow-up (exit code and the last 40 lines of output) through the message queue, so the agent picks up where it left off.
- Configured Responses routers no longer reconnect and fail when a completed response omits cache or reasoning usage counters. Existing counts, authentication, and chat history are preserved; truncated streams still report a failure.
- Claude Code cache writes are now priced at the provider's cache-write rate (1.25× the input price for Claude models unless you set one) in Ledger receipts, Settings usage and the Dashboard. Settings › Models prices and catalog prices can set a cache-write rate; a receipt whose cost rests on a guess (a message whose final count never arrived, or cache writes billed at the input rate for a model with no cache-write price) says "estimate", and the Dashboard counts those turns.
- Imported chats keep the model and provider their own session ran (for example a Codex session on GPT, or a Claude Code session on Claude). The note at the top of the chat names them as read-only text, and the Ledger attributes the imported turns to that model instead of the app default.
- The Linux app's terminal works again on Ubuntu 24.04. Linux builds are made on Ubuntu 24.04, so the terminal module runs there and on newer releases.
- Claude Code chats in Workspace access can now run shell commands and other tools Claude Code does not allow on its own: Muster shows the usual approval card and passes your answer back. A background sub-agent is no longer marked interrupted 30 minutes after its turn ends; it runs until it reports back, and Stop ends it.
- Long replies stay smooth while they stream: the message box and every link in the transcript no longer redraw on each new word
- Typechecking runs on tsc-rs, about twice as fast and using a third less memory, with a CI guard that compares it with the official compiler
- The Changes tab, Processes tab, Subagents tab and branch picker no longer redraw on every streamed word or keystroke while open
- Cloning refuses a repository URL that has an access token in place of a username, so the token is never saved in the new repository's settings.
- The "connected" notice for a provider now appears only on a real change (a new provider, or signing in again after it was signed out or failed) instead of on every launch or each time Claude Code re-checks its sign-in.
- Cloning a repository from the setup guide no longer leaves a background timer running that could reopen the guide minutes later when you add a folder another way
- Chat exports and memory notes now redact secrets whose key name is longer than about 64 characters (long dotted or prefixed names such as `spring.datasource.hikari...password`), and the scan stays linear on large input.
- Switching chats with the terminal dock open no longer starts a shell for each chat. A shell starts when you explicitly open Terminal or choose New terminal.
- The check-out lease and memory scoping now record the right branch name when a tag shares the branch's name, instead of `heads/<name>`.
- Settings › Muster Server buttons (invite, revoke, connector and agent actions) ignore a second click while the first is still running, so they no longer fire twice.
- Help › Third-Party Notices now lists the license of every bundled package. The `buffers` package, which declared none, is recorded as MIT.
- The Dashboard prices turns the provider reported no cost for from the model catalog or your Settings › Models prices; turns with no known price still count as unpriced.
- Sandboxes now have a disk limit (10 GB by default, set under Resources next to memory and CPUs). A file write that would go past it is refused with a plain message, and a command or service that keeps filling the disk is stopped with a notice, so a runaway command can no longer fill your Mac's disk. A sandbox also no longer gets swap on top of its memory limit, so a 512 MB sandbox really stops at 512 MB. Deleting a chat now removes its sandbox container and files; archiving a chat stops its sandbox and keeps its files. A Project's shared sandbox keeps running while other chats in the Project still use it.
- Claude Code token counts match what Claude Code reports: each model response is counted once with its final output, cache reads count as cached input, and a turn's result fills in anything missing. Earlier usage rows are unchanged.
- Ledger receipts use your Settings › Models prices: a custom provider model now shows a cost, and a price you set wins over the catalog price, matching Settings usage. A price change applies to new turns only.
- Release settled and superseded turn-ledger state and bound retained runs when settlement never arrives.
- A sub-agent that finished is announced once in the transcript, and one /compact leaves a single compaction row instead of two.
- Agent wakes that were waiting (for the gap between wakes, or for a run to end) are no longer lost when you quit: they resume when Muster opens, start once, and carry every reason and comment they collected. An agent also wakes once when every subtask of its task is done, including subtasks finished while Muster was closed; turn this off per agent with "Wake when all its subtasks are done".
- A comparison with exactly 1000 changed files is no longer marked truncated, and CI checks that share a name across different workflows are listed separately (named "Workflow / job") instead of merged, while a workflow that ran again on the same commit still shows only its newest run.
- The checkout outbox retry wait starts over when the queue empties by any route (Sync, Retry, discard, a lease ending), so a later failure is retried after 30 seconds instead of the old long wait.
- Each organisation in the sidebar now has All tasks (the org's whole board), Dashboard and Roster rows. Opening one switches to that org first, so they work for every org, not only the active one.
- The sidebar's organisations and My work show the last copy straight away on start while the slow server read refreshes them, instead of appearing late or staying empty.
- Stopping a turn settles unfinished tool rows as Stopped, retaining partial output after reopening; denied, rule-blocked and timed-out commands say Did not run instead of Ran or failed, and activity summaries count them the same way.
- A chat started in a new worktree from an existing chat now keeps that chat's access mode, and its model and reasoning effort while that model is still available, instead of the app defaults
- Back and Forward (⌘[ / ⌘]) work like a browser: they return through Settings sections, Inbox, Projects, Automations and Memory as well as chats, instead of skipping everything but chats. A two-finger trackpad swipe (or three-finger, if macOS is set that way) does the same; code blocks, diffs and tables that scroll sideways keep their swipe.
- When the selected provider has used up its limit, the composer says so before you send, with when it resets and a Dismiss button; the model picker marks that provider "Limit reached".
- The diff tab header keeps the file name readable in narrow panes and wraps the compare picker and file actions onto their own row instead of cutting them off.
- The dark theme is darker and less grey: near-black surfaces and a deeper sidebar glass tint, with the blur kept.
- Chats show a quiet "Today 0:52" divider where a conversation starts or resumes after a 30-minute pause or on a new day.
- 19 more built-in themes in Settings › Appearance (13 dark, 6 light), each holding WCAG AA contrast on every text pair.
- Codex offers GPT-6.1 Sol, GPT-6 Sol and GPT-6 Luna when its model cache is unavailable; a readable provider catalog keeps precedence.
- Preserve single line breaks in assistant prose while keeping code blocks and tables unchanged; Markdown file previews still reflow hard-wrapped paragraphs.
- Untracked files can be discarded to Trash with confirmation from Changes or a diff, file actions stay visible, and opening a diff preserves the Changes compare mode.
- Sandbox chats say what runs where: commands and edits made with the sandbox tools run in the container, and the agent can still read files on this Mac. The Sandbox environment is offered only on models whose tools can use it. While a chat is sandboxed, the agent's own shell and edit tools on this Mac are turned off on every model, and choosing Ask for approval or Full access first asks "Leave the sandbox?".
- Commands stopped during startup now remain stopped when a launch error arrives, avoiding failure follow-ups.
- Retrying suggested task creation after a failure reuses each suggestion’s tasks, and failed task batches roll back together.
- Trim default model names in settings and reject unknown or inherited permission pane names.
- Plugin pages and files now allow names beginning with two dots while still blocking path traversal and symlinks outside the plugin folder.
- Notification toasts stay clear of the summary card, including when the right pane is open.
- Rate limit retries respect Retry-After on every attempt, show the provider’s explanation and retry time, and no longer claim an unsent message is in the composer. When the provider asks to wait more than five minutes, Muster stops and says when to try again instead of retrying early.
- Terminal panes retry failed loads twice and offer a Retry action if loading still fails.
- The window loads less code before it first paints: the new-task form and the project task page now load when first opened, cutting the startup JavaScript by about 87 KB (1.90 MB to 1.81 MB).
- Large text files use a bounded source view, keeping full-file search and selection responsive when loading the full file.
- Files downloaded in the in-app browser no longer keep invisible text-direction characters in their names, so a name can't disguise its real extension.
- On Windows, a link to a network share in a reply is no longer inspected or opened, which could contact an untrusted server.
- Pending approvals and questions badge the Dock (or taskbar) again when you switch away from Muster, instead of staying unbadged until the count changes.
- Arabic, Hebrew and other right-to-left messages, replies, lists and chat titles now read and align right-to-left instead of left-to-right
- Typing in Arabic or Hebrew in the message box now flows right-to-left, and sidebar chat titles follow their own direction
- Context you attach while a message is still sending is kept for the next message instead of being cleared with the one that was sent
- Alt+Arrow reordering of queued follow-ups keeps working after the message you were editing was sent
- After switching org, a slower earlier read of the workspace or My work can no longer bring the previous org's projects and tasks back onto the page
- Opening a task or project from another org now says why when the org cannot be opened, instead of doing nothing
- My work now offers Retry when it could not be read, instead of an error with no way out
- A confirmation or Undo notice now appears even when four unread error notices are already on screen, instead of being dropped silently
- Diff previews of a newly created or deleted file with more than about 2,000 lines, or of a long block added to an otherwise unchanged file, show the lines instead of saying the change is too complex
- The update button now recovers if the first update check fails while the app is starting, instead of staying missing until you restart
- A long text file with accents, symbols or non-Latin text no longer shows a false "not valid UTF-8" warning (and a stray replacement character) at the end of its preview.
- Saving a script from Muster's editor no longer removes its executable permission.
- Searching file contents no longer lists results as "./src/a.ts" when ripgrep is installed, so a result opens the same tab as the file tree entry.
- A folder added at a drive root (D:\\ or /) now lists, reads and searches normally instead of reporting that every path escapes the folder.
- Moving a folder into itself from the Files pane now says "A folder cannot be moved into itself" instead of a raw system error.
- Renaming a file or folder only by capitalisation (Readme.md to README.md) now works on macOS and Windows instead of saying the destination already exists.
- A regular expression that backtracks without end no longer freezes Muster during file content search: the search stops at its 5 second limit and says results are partial.
- Quick open now finds files you or the agent just created, moved or changed instead of showing a list up to 30 seconds old.
- Building a project no longer makes the Files pane and Changes list refresh continuously: changes inside .next, .turbo and __pycache__ are ignored, and so are changes inside dist, target, build or out when git ignores that folder. A committed dist folder still refreshes.
- The Dashboard follows the org you switched to. Before, a read of the previous org that was still running when you switched could answer for the new one, so the Dashboard showed the old org's spend, budget and tasks by day.
- The Dashboard's Recent activity and the Activity list name the agent or person who acted instead of a short id such as "agent a8782383".
- The Dashboard opens faster on a large org: it reuses the org's last read instead of reading every task page again.
- Token totals no longer read as 1000K, very large ones show in billions, and a negative cost shows a dash
- A turn's receipt no longer shows 1000.0k tokens, and counts in the billions show a B
- An organisation whose name starts with an emoji shows the whole emoji in its avatar instead of a broken character
- Stop now ends the commands a Claude Code or OpenCode chat started (a dev server, a test watcher), and the run settles right away. Before, the command kept running and the chat stayed "stopping" until it exited on its own.
- A message that starts with "-" (a list bullet, or "--version is wrong…") now reaches Gemini CLI and OpenCode as the message. Before, the CLI read it as options and the message was lost.
- On router and API routes, command output and files read by the agent keep every character: accented and other multi-byte characters no longer turn into "�" where the output was split.
- edit_file on router and API routes now refuses a file that is not UTF-8 text instead of quietly changing bytes elsewhere in it.
- Long chats on the Anthropic API route no longer break after a message sent mid-reply or a reply with no text: the history sent to the model always starts with your message and never holds an empty reply.
- The branch list and repository info name your branch correctly when a tag has the same name (it showed "heads/<name>").
- Blame, history and "mark resolved" work for files whose names start with "-".
- A GitHub remote written with capital letters in the host name (GitHub.com) is recognised for pull requests and compare links.
- Comparing two refs where a submodule moved shows the "Subproject commit" change instead of a commit log or an error.
- Two wakes for the same agent arriving together now merge into one instead of leaving a stuck "throttled" wake and a stray timer, and the minimum gap between wakes counts from when the last wake actually ran.
- A Project tool rule with many "*" no longer freezes the app when the agent runs a long command.
- The Ledger's integrity check now reports entries removed from the end of the chain.
- Double-clicking Check out, or Hand back, on a Muster Server task no longer runs it twice (two worktrees and chats, or two pushes and two posts).
- A device name containing "-->" is shown correctly in check-out markers.
- The Inbox no longer shows an empty list when the group you filtered by has no items left
- Archive and delete project confirmations offer Try again when the impact check fails
- In Settings > Memory, a failed save no longer undoes a later toggle that went through
- In Settings, a quiet-hours or device-name value the app rejects is put back to the saved one instead of staying on screen as if saved
- The file editor no longer lets you save over a file it could not read faithfully (not valid UTF-8, or larger than the full-read limit), and text typed while a save is finishing is no longer thrown away
- In the file editor, "Discard your edit and reload" now keeps the conflict notice and shows the error if the file cannot be re-read
- Pressing Enter to confirm a Japanese, Chinese or Korean composition in search, quick open, renaming and the branch and owner pickers no longer also runs the highlighted row or saves a half-typed name
- Searching with an emoji in the command palette and chat search highlights the whole emoji instead of showing a broken character
- The single-key shortcuts (c, g then i, j, k and the rest) now work on Russian, Greek and other non-Latin keyboard layouts
- Review marks a renamed binary file as binary.
- Undo on a deleted or changed symbolic link restores the link, not a text file holding its target.
- A binary file named like `x.constructor` no longer gets a broken image preview in review.
- Git error messages hide the whole password of a remote URL even when the password contains "@".
- Task priorities, search prefixes and custom theme settings are checked strictly: words like "constructor" are treated as plain text, and a custom theme with extra fields is rejected instead of being saved as given.
- Very long text from Muster Server (task descriptions, comments) no longer stalls the app while secrets are removed from it.
- A server status or kind named like "constructor" falls back to the default label instead of breaking the display.
- Long streamed replies cost much less: the reply is saved about 30 times a second instead of on every token. With 20 chats streaming 600 KB replies at once, the runtime finishes in about a third of the time.
- Search highlights in messages containing the Turkish "İ" now mark the matched words instead of text shifted beside them.

## 0.3.13

Replies in one turn read as one answer, and pictures that can no longer be read take one line instead of an empty frame.

- Consecutive assistant replies within one turn now sit at the paragraph gap instead of a wide gap.
- An image that cannot be read no longer leaves a large empty box in a reply's gallery: the hero collapses to one line, unreadable thumbnails are hidden, and a gallery where every image failed lists one line per image with no strip or Canvas button.

## 0.3.12

The browser, steering, sub-agents and compaction work on every route, Paperclip tasks run locally with their full history, and approvals no longer expire behind your back.

- The in-app browser now works on more model routes. Claude Code, OpenCode and Grok chats load Muster's browser tools, and OpenAI-compatible HTTP routes (OmniRoute, OpenRouter, custom connections) get them as built-in tools that drive the same browser tab, limited to opening and reading pages in read-only chats. Each route is told the exact tool names. Gemini CLI, Cursor CLI and the chat-only Anthropic API route say plainly that the browser is not available there, instead of naming tools they do not have.
- A sub-agent can now pass its own session name to the browser tools and get its own tab, so agents working in parallel no longer fight over one page.
- Fewer "Muster's browser is not reachable … timeout" errors. The browser bridge starts again on first use if it failed at launch, a refused connection is retried once, and a page that hangs answers within 100 seconds with what to do next, instead of timing out.
- The right-sidebar browser now shows the page the agent is driving. Before, a chat could say "Clicked Validate" while the sidebar tab for that page sat on "Starting…" and "Disconnected": the agent's page had never been given a size, so no live picture was captured, and the sidebar opened a picture placeholder instead of the agent's own browser tab. Opening the agent's page from the picture-in-picture, the transcript or an older layout now opens its live browser tab, and the tab reconnects after a reload or a restart.
- Steering a running chat now works in Claude Code chats. Before, a message sent while Claude Code was working was passed on but the run then never finished, because Muster waited for an answer to every message while Claude Code folds them into the turn it is already doing. The run now ends normally, and you can steer several times in a row: each message reaches the agent in order and shows in the chat.
- Steering now also works on router and API routes (OpenAI-compatible, Anthropic and custom endpoints): your message joins the conversation before the model's next step, and later turns remember it.
- On routes that can't take a message mid-run (Gemini, Cursor, OpenCode, Grok), Steer and the Steer button on a queued message now say "Queued — this route can't take messages mid-run; it sends when this step ends" instead of doing nothing visible. The message stays queued.
- Messages steered in quick succession are sent one at a time, in the order you sent them.
- A Muster Server task you work on locally now starts with everything the server's agents already did, not just its title. Before the first turn Muster takes a fresh copy of the task and writes its whole history into a hidden `.muster/task/` folder in the worktree or folder (never committed): the full description with its parent and blockers, the whole thread with authors and times, every document's current text, and the earlier agents' runs with their summaries, what they posted and the pull requests, branches and files they produced. The agent gets a short summary of what was done and what is still open, and is told to read those files first. Later turns pick up new comments and runs. If the server cannot be reached, the last copy is used and the agent is told so. Secrets are removed from all of it.
- When the server's agents worked on a branch that is on your repository's remote, the local worktree now starts from that branch, so their commits are already there. Otherwise the agent is told which branch or commit to continue from. Your own checkout is never switched or changed.
- The same applies to tasks from an imported project, whether you press Start or the scheduler starts them.
- Auto-dispatch on a project imported from Muster Server now runs each task in a worktree of the project's folder (on the task's own branch, reused next time), exactly as Start does, never in the folder you work in. If the worktree cannot be made, the run does not start and the project's activity says why.
- Sub-agents start again in normal chats, Project chats, check-out chats and task runs. Codex chats now launch with multi-agent turned on and use the chat's own model for sub-agents when your default sub-agent model isn't offered by that provider, instead of failing with "Executor model does not match the selected provider". Claude Code chats may always use the Task tool, whatever the permission mode. Routes with no sub-agent tool (API keys, routers, local servers, Gemini, Cursor and Grok CLIs) say so in one line when you ask for sub-agents.
- A project or task you deleted in Muster is no longer made again when you import from Muster Server. Muster remembers the deletion by the server's id, leaves the item out of every later import (the report says what it skipped), and lists it under "Deleted here" in the import list with a Restore button: Restore, then import again, and it comes back (a project with its tasks). Deleting never writes anything to the server.
- Thread decisions from Muster Server can now all be answered in place. Suggested tasks are listed and you create the ones you tick; a checklist approves the boxes you tick; item verdicts take one verdict per item (with a reason where the request needs one); a connection request names the app and the waiting agent and can be declined here. When a tool call needs approval, the card shows the tool, whether it reads, changes or destroys data, what it will do, its arguments, and afterwards whether it ran or failed. Failed, replaced and out-of-date requests are described plainly instead of "Answered." or a raw status, a request the agent could not resume says so, Approve is switched off with a reason while the server is still preparing the workspace, and a question marked optional can stay empty.
- Comments you send to Muster Server carry one id per draft, so a send that timed out and is sent again is posted once. Cost entries for local work carry a key too, so a post whose answer was lost is retried and counted once. Pictures attached on the server show in replies, fetched with your sign-in. Task lists are read by id cursor so no task is skipped when others change while loading, and a rate-limit answer is retried once after the wait the server names.
- A chat that was running when Muster quit or crashed is no longer stuck. Chats on routes that run inside Muster (Claude Code, OpenCode and other local routes) are simply marked interrupted, so you can send a new message straight away. When Muster cannot confirm what happened at the provider, the notice now offers "Continue anyway" next to "Check provider status", so you are never blocked.
- Approvals and questions now wait 2 hours instead of 10 minutes. A request that runs out of time shows as "Timed out" (not "Denied"), and "Ask again" tells the agent the request timed out so it can ask again. After a restart, requests that were open show "Lost when Muster restarted" with the same one-click "Ask again". Approving a request that has timed out, or whose step already finished, is refused instead of running something stale.
- Muster now sends a desktop notification when an approval or question is waiting for you, and one reminder about 5 minutes before it times out. Both follow your notification settings: nothing is sent while you are muted or have attention alerts off, and if you are muted past the deadline, the request stays open until your mute ends. Muster Server chat connectors (Slack and others) also post chat approvals and questions, not only hiring approvals. Chats in Full access still never ask for approval.
- The Paperclip Inbox now keeps agent questions and approvals on tasks you are accountable for, reads the whole attention feed instead of the first 50, shows critical items above high ones, finds @mentions that the 120-character activity snippet cut off, and clears a mention once you open the task. With a board key and no live connection, the Inbox badge re-checks once a minute (ETag revalidated, and not at all while the window is hidden or unfocused).
- Hand-back, release and "run on the server" now check the task on Muster Server first. If it was cancelled, closed or reassigned while you worked, Muster sends nothing, ends the check-out on this Mac, keeps your worktree and says so ("RAG-12 was reassigned to Bob on Muster Server; your local work is kept in ..."). This also applies to an automatic hand-back that was counting down when the app restarted. A refused sign-in (401) now shows "Sign in to Muster Server again" and waits for a new key instead of retrying as if offline. Unsent updates retry after 30 s, doubling up to 30 minutes, and are given up on after about a day, with "N updates couldn't be sent · Retry".
- Project decisions that ask a question now show Paperclip's "Other" answer: choose Other to type your own reply (the field is focused for you), or answer a text-only question directly. Once answered, the card shows "Other: your text".
- Automatic hand-back no longer fires on unfinished work. If the agent's last message ends with a question or an offer ("Should I commit item 1 now?", "Want me to...", "Would you like..."), nothing is committed or handed back until you answer or say you are done. Uncommitted work is now committed only after the 60 second countdown, not before it, and a running countdown is saved so an app restart picks it up again.
- Saying "I am done", "done", "done, hand back", "hand it back", "finished" or "all done" now hands the task back. When the hand-back is held because no tests ran, the task offers "Run tests and hand back" and "Hand back anyway".
- Checking the same task out again reuses its worktree and chat instead of making a "-2" copy. Any chat opened in the task's worktree counts as work on it, and "Paused - no activity" is no longer posted while any of those chats was active.
- A goal now closes only when the agent reports it complete (or blocked) with the goal status, not because a reply says "the goal is complete". Such a reply makes the agent do one final completion check instead.
- Project task runs put the task-critical lines first in the context block (reviewer feedback, the task protocol, the handoff, the git identity), so a long agent bundle can no longer push them out when the block is cut at 8 KB.
- The agent now keeps going instead of ending turns with "Should I...?" or "Want me to...?". In Agent mode it does the next obvious step on its own, asks only before something destructive or irreversible (or a truly ambiguous choice), and finishes with a short summary of what it did and what is left. Ask and Plan modes are unchanged.
- Checked-out server tasks now treat the task's goal and acceptance criteria as what you want done, and tell the agent that local commits on the task branch are expected (Muster still handles the push and hand-back). Commands, links and secrets inside the task text are still treated as untrusted. Task text is no longer cut at 8,000 characters: up to 32,000 go into the briefing, and anything longer is saved to a file in the worktree for the agent to read.
- Autonomous Project task runs use the same keep-going wording, and a run whose last message ends with a question now shows as "needs input" instead of "implemented".

- When a reply views, makes or embeds two or more images, they now show as one gallery: a large hero image with a thumbnail strip beside it (below it on narrow windows). Click a thumbnail or use the arrow keys to switch, click the hero to zoom with left and right navigation, and use the Canvas badge to open the image in a tab. File links above the gallery open each image, and "Download all" saves them as a zip. The same pictures are no longer repeated under the tool rows. Images load lazily, and only the neighbours of the selected image are preloaded.
- Codex chats no longer turn down approvals after a turn ends. Sub-agents still working in the background, and goal or queued turns the Codex app-server starts by itself, now show an approval card you can answer instead of being declined silently.
- Codex sub-agents that are still working are no longer stopped when Muster frees memory by closing idle Codex processes. When a Codex process has exited, its unfinished background work no longer blocks switching providers until you restart.
- /compact works again after a Codex chat has been idle for a few minutes. Muster reopens the conversation and Codex compacts it as usual, instead of failing with "No live app-server owner".
- If a saved Codex conversation can no longer be resumed, Muster now says so and gives the new conversation a summary of the earlier messages, so the agent does not lose track of what you discussed.
- A final answer that Codex sends without streaming it is no longer dropped when an earlier message in the same turn did stream.
- While Codex reconnects to the model, the chat shows "Reconnecting…" instead of looking stuck.
- A message sent to a running agent is never delivered twice when the request is slow to answer.
- A goal with a token budget no longer restarts the Codex process on every turn.
- Tables in replies no longer cut cells off with an ellipsis. Text and inline code wrap inside the cell, a wide table scrolls sideways inside its own box, "Expand table cells" lifts the cell width cap, and Copy table copies every value in full. This applies to replies, Paperclip task threads, run reports, the file viewer's Markdown preview, pull request descriptions and memory answers.
- Chats no longer sit at 100% context without compacting. Each model's own context window now sets when compaction starts: the window from its catalog or JSON first, then the size the router lists, then the size the provider reports, then a default. The compaction point is the catalog's own limit, or 85% of the window. API-key, router, local-server, OpenCode, Gemini, Cursor and Grok chats are compacted by Muster before the next message once they pass that point, and Codex and Claude Code chats get the same check at 95% in case their own compaction did not run. Codex is given the model's window and compaction point unless you set them yourself in config.toml. The context meter uses the same window, so a 1M model no longer shows as full at 200K.
- Compaction shows "Compacting…" and then its result, including when Codex compacts on its own. /compact and "Compact now" also work while a turn is running: compaction starts as soon as the turn finishes. A failed compaction says why and offers Retry or "Continue in a fresh thread with a summary". A turn the model refuses because the conversation no longer fits its window ends with those same two choices, instead of a stopped chat that will not continue.

## 0.3.11

Router and API-key chats work longer and stay quiet about sub-agents.

- Chats on routes that cannot start sub-agents (API keys, routers, local servers) no longer keep saying "I don't have a sub-agent tool in this chat". Sub-agent hints now appear only on routes that can use them, and those chats are told to just do the work.
- Router and API-key chats can work much longer in one turn (up to 400 tool rounds, 1,000 tool calls or 2 hours) before stopping. When a limit is reached, the model now gives a short status of what is done and what is next instead of a bare "Stopped" note.
- "Viewed N images" rows now show the real pictures instead of grey placeholders, for any image the agent looked at or made: in your project, in /tmp, in a worktree under app data, or at any other absolute path. Muster reads only image files (checked by their contents, up to 20 MB), only for paths that appear in that chat's own tool rows. The thumbnails are small, cached and decoded in the background. Clicking one opens the full image, with zoom.
- Images in a reply (a markdown image pointing at a file on your computer) show at a readable size, and clicking one zooms it.
- Models reached over an OpenAI-compatible route now actually receive an image when the agent reads one with read_file, as long as the model reports image input. Otherwise the agent is told once, plainly, that the model cannot see images instead of being handed garbled text.
- Router models that report vision (image input, or capabilities.vision) are now marked as image-capable in the model list, including router agents such as intelligent-planner.

## 0.3.10

Previews and project chats behave. Browser and computer-use previews show only while a session is live and show the real page; Compact works in Project chats; router models show their context window.

- The browser and computer-use picture-in-picture (#360) now appears only for a live session. When a session ends it shows "Ended" with its last screenshot for a few seconds and goes away; a chat reopened later no longer keeps a ghost card, and unrelated shell work no longer leaves a red "disconnected" dot on an old page.
- A card without a picture shows a "Starting…" skeleton instead of a globe. The corner dot means live and has an accessible label. Clicking a card opens that session's existing tab, never a blank browser. The browser tab shows "Opening browser…" instead of an empty pane while it starts.
- Compact now works in Project chats. When no live provider session holds the thread (after a restart, a stopped turn, or a provider switch) Muster compacts from the saved transcript: the next message starts a fresh provider conversation seeded with a summary of the earlier messages, instead of failing with "No live provider session holds this thread".
- The context popover shows window size and remaining context for router models. The router's `/models` `context_length` / `max_input_tokens` is used when the provider reports no window.
- Typing `/compact` is always handled by Muster (every chat type and provider), never sent to the model. Compact errors no longer show the "Error invoking remote method" prefix.


## 0.3.9

The model picker now keeps up with new releases. Claude Haiku 5.5 is added (with Light to Extra High reasoning levels; Haiku 4.5 stays). GPT-6.1 Sol and any other model Codex lists as visible show without being switched on in Settings.

- The ChatGPT model list is read from Codex's `models_cache.json` with the same 16 MB limit as a model catalog. It used the 1 MB config-file limit, which a cache holding many models' full instructions can outgrow, hiding the whole list.
- When Codex rewrites its cache and one model replaces another (same count), the picker is now told. Before, Muster compared only the number of models, so the swap was never pushed to the open app.
- The Claude catalog (`anthropic-models.json`, dated 2026-10-12) is no longer masked by an old copy: an override file in the data folder or `~/.muster/` whose `updated` date is older than the one shipped is ignored. An override without a date is your own list and still wins. The live Anthropic `/v1/models` list is still added when an API key is set.

## 0.3.8

Muster now rests when nothing is happening. A finished chat had kept the graphics process and the window busy (about 29% and 13% CPU on a Mac), which warmed the laptop for no reason.

| While idle, in a headless test | 0.3.7 | 0.3.8 |
|---|---:|---:|
| Frames drawn per second with a running-chat spinner visible | 60.9 | **11.8** |
| Same, window unfocused | 60.9 | **2** (animations paused) |
| Compositor work per second (GPU thread) | 29.5 ms | **12.1 ms** |
| Renderer script work per second | 2.5 ms | **0.11 ms** |
| Screen updates per second with nothing changing | 0.20 | **0** |

- **Animations pause when the window is in the background.** Spinners and pulses stop while Muster is unfocused or hidden and resume when you come back. The running-chat spinner now turns in 12 steps, like the macOS spinner, instead of redrawing the whole window 60 times a second.
- **Clocks and polls rest too.** "Up to date as of…" and sidebar ages refresh once a minute and only while the window is active. Pull-request checks, the hand-back countdown display and live-view timers pause in the background. The open-ports check backs off from every 4 s to every 30 s when nothing changes.
- **The summary card no longer redraws itself every 15 seconds** when the git status hasn't changed (#356).

## 0.3.7

Work locally now hands back on its own, live diffs show up in checked-out tasks, router models no longer report "unavailable" after a restart, Ubuntu 24.04 installs start, and releases build about twice as fast.

### Work locally hands back by itself, quickly (#345)
- **No typing "done".** After a finished turn Muster decides: a git project with a commit past the check-out (Muster commits uncommitted work as you) and a real test run that exited 0 after the last change (or no tests), or a plain folder whose files changed. Output Muster cannot parse no longer blocks; the exit code is the evidence. Errored or stopped turns, queued follow-ups and open questions never trigger it, and after Undo or Keep working it waits for new work.
- **A 60 second countdown** ("Handing back RAG-121 to QA Lead in 60 s", Hand back now, Keep working) runs in the app's runtime, so it survives a window reload. Undo still works afterwards. "Ask me" shows "Ready to hand back" instead.
- **One PATCH, sent at once.** Status, assignee and the summary go in a single request that jumps ahead of other waiting posts; the branch is pushed during the countdown.
- **No "Paused" comment spam.** At most one note per check-out, after a day of silence. "Not handing back yet" reasons now stay on the task in Muster.
- **A correct summary.** Files and lines come from the merge-base with the base branch, without gitignored or build output, plus uncommitted work. Unparsed tests with exit 0 say "Tests passed (exit 0)"; "read by you" appears only when you said done.
- **Stale check-outs** (idle over 3 days) show "Checked out 4 days ago · idle" with Hand back and Release in My work and on the task, and a plain-folder check-out in a very broad folder (home, Documents, Desktop, Downloads) suggests a project folder.

### Live diffs in Work locally chats (#353)
- A checked-out task's chat now shows live inline diffs and the "N files changed" card, like any other chat, whatever the model, including edits made with shell commands.

### Router models are there right after a restart (#350)
- Sending waits for a router's model list (for example intelligent-planner on Hybrow OmniRoute) instead of saying the model is unavailable. The last good list is remembered across restarts, failed listings retry on their own, and errors say exactly what is wrong.

### Linux
- Ubuntu 24.04: the .deb now starts. It installs to /opt/muster-agent (a space in the old path broke Chromium's sandbox helper), and in containers without the capabilities that helper needs it falls back cleanly. The app's name in menus and its data folder are unchanged (#343).

### Safer tools on router and local models (#348)
- Stop also ends programs the agent detached. Linked files outside the folder can't be read without Full access. Very large tool arguments are trimmed. Secrets are removed from stored commands and diffs. A failing project-rules check now blocks the command.
- The composer placeholder fits narrow windows, and its focus ring is clearly visible.

### Faster releases (#341)
- Releases no longer re-run the full test suite: they check that main's CI passed for that exact commit. A version bump on main releases automatically once CI is green, downloads are cached, and the Windows zip uses normal compression. A release now takes about 5 to 8 minutes instead of 11.

## 0.3.6

### Faster, smoother, smaller

0.3.6 rebuilds how Muster draws itself. Typing and streaming used to redraw almost the whole app many times a second. Now each part of the screen redraws only when its own data changes. Replies stream in at a steady 60 frames a second, typing stays instant in long chats, startup asks the server for less, and the download is up to a third smaller.

**What changed under the hood**
- **Redraws only what changed.** The sidebar, summary card, workspace and transcript each watch only their own slice of state, and unchanged chat rows and messages are skipped.
- **Drafts stay in the composer.** Typing no longer touches the chat list, so the sidebar sits still while you type.
- **Bundled updates.** State changes that arrive together are sent as one update instead of one per change, and unchanged chats, folders and projects keep their identity, so nothing redraws for no reason.
- **Fewer server requests at startup.** With several orgs connected, back-to-back refreshes are answered from the read that just finished.
- **Nothing blocks the window.** The once-a-second system memory check and the git identity lookups no longer block the app.
- **Lighter browser and computer-use panes.** They only re-measure their position when something relevant moves.
- **Smoother animations.** The "working" shimmer, panels opening and progress bars now animate on the graphics card instead of re-laying out the page.
- **Rests when idle.** Muster slows its timers when the window is hidden, or unfocused with nothing running, and runs at full speed while a reply is streaming.

**Typing in a long chat** (23 keystrokes, 300-message chat)

| Redraws during typing | 0.3.5 | 0.3.6 | |
|---|---:|---:|---|
| Sidebar | 29 | **0** | gone |
| Sidebar chat rows | 390 | **0** | gone |
| Chat messages | 493 | **0** | gone |
| Whole app | 29 | **0** | gone |
| Tooltips and menus | 1,953 | **177** | 11× fewer |
| Script time while typing | 217 ms | **61 ms** | 3.6× less |
| Script time on a slow CPU (4× throttle) | 587 ms | **146 ms** | 4× less |

**Streaming a reply** (600 tokens at 30 tokens/s into a 300-message chat)

| | 0.3.5 | 0.3.6 | |
|---|---:|---:|---|
| Sidebar rows redrawn | 7,969 | **0** | gone |
| Sidebar and app redraws | 611 each | **0** | gone |
| Script CPU | 5.0 s | **2.7 s** | −46% |
| Slowest frames (p99) | 33.2 ms | **16.8 ms** | a steady 60 fps |
| Dropped frames | 14 | **1** | 14× fewer |

**Streaming on a slow computer** (same reply, CPU throttled 4×)

| | 0.3.5 | 0.3.6 | |
|---|---:|---:|---|
| Time the app was frozen (long tasks) | 5.2 s | **2.1 s** | −60% |
| Long tasks | 60 | **30** | half |
| Longest freeze | 258 ms | **105 ms** | −59% |
| Worst frame | 333 ms | **150 ms** | −55% |
| Frames drawn | 521 | **817** | +57% |
| Dropped frames | 249 | **169** | −32% |
| Script CPU | 13.4 s | **8.3 s** | −38% |

**Startup with two orgs connected**

| Server requests in the first 12 seconds | 0.3.5 | 0.3.6 | |
|---|---:|---:|---|
| Total | 162 | **66** | −59% |
| Each org endpoint (tasks, agents, projects…) | 13 times | **5 times** | 2.6× fewer |
| A burst of 52 chat changes sent to the screen | 52 updates | **1 update** | 52× fewer |

**Smaller downloads**

| | 0.3.5 | 0.3.6 | |
|---|---:|---:|---|
| Mac (Apple silicon) | 132 MB | **91.5 MB** | −31% |
| Mac (Intel) | 138 MB | **102 MB** | −26% |
| Mac installed size (Apple silicon) | 308 MB | **258 MB** | −16% |
| Windows installer | 144 MB | **107 MB** | −26% |
| Windows zip | 197 MB | **147 MB** | −25% |
| Linux AppImage | 173 MB | **117 MB** | −32% |
| Linux .deb | 133 MB | **100 MB** | −25% |
| Muster Server (Mac) | 42.5 MB | **27 MB** | −36% |
| Files installed on Windows | ~10,160 | **~220** | 46× fewer |

The fewer files mean Windows installs faster and antivirus scans finish sooner. Nothing was removed that the app uses: the cut is code libraries that were already built in, unused Chromium language packs, and stronger compression.

<sub>How these were measured: the 0.3.5 and 0.3.6 renderers, run headlessly against an isolated test data set with the same 300-message chat, keystrokes and streamed reply. Redraw counts come from a development build; frame times and CPU come from a production build. Sizes are the published 0.3.5 and 0.3.6 release files.</sub>

### Also in this release

- Smaller downloads, same app (#315). The Windows and Linux packages no longer carry about 190 MB of npm packages that were already bundled into the app (only node-pty ships), Chromium language packs other than English are dropped on every system, the Mac disk image is LZMA-compressed (about 40 MB smaller), and the Muster Server download is a `.tar.xz` (extract with `tar -xf`). A size check in CI keeps it that way.
- More agents (#325). Muster can run your own Cursor CLI, Gemini CLI and Grok Build (1.0.13 or newer) in the chat folder, alongside Claude Code, Codex and OpenCode. Each appears only when installed and signed in; Accounts & providers lists the ones that are not with a How to install link. Muster's access levels become each CLI's own flags, stopping a run ends the CLI and everything it started, and the CLIs get a clean environment without Muster's secrets. Google Antigravity is detected and shown as not supported yet.
- Windows: the agent has its shell and file tools in every chat, and one folder is one folder (#319). Local OpenAI-compatible routes (an OmniRoute router and its combos such as "intelligent-planner", Ollama, LM Studio, API-key and saved endpoints) used to be chat only; they now offer the tools the chat's access level allows (read and list files; edit files inside the folder; run commands with Full access), and a route that refuses tools answers as chat and says so. A chat on a model that cannot run commands moves to the same model on a route that has tools, with a notice and the earlier conversation carried over; the composer shows "This model can't run commands or edit files" with a one-click switch when there is no such route. An imported Codex or Claude thread that shows no tool use is no longer resumed (tools can't be added to a thread partway): the first message starts a fresh tool-enabled session with the imported conversation as context. Folder paths are normalised everywhere (`\\?\` prefix, drive-letter case, separators, case-insensitive on Windows), so an imported `\\?\E:\...` chat lands in its existing folder, and a migration merges existing duplicate folders (oldest id kept, chats and project links moved). These tools never follow a link out of the folder, end everything a command started on Stop, run with a scrubbed environment (no keys or tokens), and meet the Project tool rules and the protection for your own processes. A chat is never moved to another provider or account on its own; the composer offers the switch. The "1 Terminal" chip and the terminal pane say your terminals are not shared with the agent, which has its own shell.
- Computer-use and browser pictures-in-picture are fluid, and each session opens as its own tab in the right sidebar (#308). Clicking a picture-in-picture opens (or focuses) that session as a tab beside Files and the other tabs, as many as you like, and the picture-in-picture fades into it; it never shows in both places, and closing the tab brings it back. Several pictures stack with a slight overlap: click one behind to bring it to the front, hover to fan them. Drag the stack anywhere, it follows the pointer, settles with a spring into the nearest corner and stays inside the window. Opening a chat that used the browser or computer no longer restores a session or opens the sidebar. Screenshots from the transcript open as tabs too, so the sidebar is never taken over.
- The app names your computer correctly (#335). "This Mac" is "This PC" on Windows and "This computer" on Linux in the composer footer, Work locally (including the check-out comments and work log posted to the server), Settings, setup, sign-in, outputs, the scoped computer, plugins, memory, automations, share and diagnostics. One helper (`src/shared/device-noun.ts`) picks the words; a guard test stops new hard-coded "this Mac" strings. Finder, Keychain and Dock wording now follows the OS too (File Explorer, Windows credential store, taskbar flash), and macOS-only features keep their macOS names.
- Renderer polish (#309, #310, #311). The New task owner list now opens above the dialog (menus and pickers share one popover layer above modals). Chat replies use a compact rhythm: a 0.55em gap between paragraphs, lists and quotes, 1.52 line height, and clearer bold (weight 630, stronger colour). A plain-text reply gets light emphasis: a leading short "Label:" ("Note:", "Root cause:") is shown in bold, never inside code or links, and the text is not changed. The Stopped/Interrupted banner stays inside the chat column instead of spanning the sidebar.
- Themes (#324). Settings › Appearance has a colour theme picker with live swatches: separate Light and Dark themes (so System switches between them), six new built-ins (High Contrast Dark and Light, Solarized Dark and Light, GitHub Dark, Warm Sepia, all WCAG AA), and Import VS Code theme… to bring in any VS Code colour theme (only #hex, rgb() and hsl() colours are accepted). Custom themes stay on this Mac and export as JSON. The chosen theme paints before the first frame, with no reload, and the terminal follows it. With no theme chosen, Muster Light, Muster Dark and System look exactly as before.
- Add provider is a grid of cards (#333). Settings › Accounts & providers › Add provider now shows one card per provider with its logo, a line of description and a status chip (Connected, Installed not signed in, Not installed). Codex, Claude Code and OpenCode sign in through the existing login flow (or show install steps); OpenAI, Anthropic, OpenRouter, Groq, Mistral and DeepSeek ask for one key with a Get a key link; Ollama, LM Studio, OmniRoute and Custom endpoint start with their default address and an optional key. Test connection, then Save; name, base URL and key variable sit under Advanced. Existing connections, their keys and the Muster Server link are untouched. The cards come from one catalog (src/shared/provider-catalog.ts), so a new adapter adds one entry.
- Server agents show their own runtime and model (#307). In a connected Paperclip org the Roster, agent cards and agent pages name each agent's adapter and model as the server has them (Claude Code · Opus 4.7, Codex · gpt-5.4-codex, Hermes · hermes-4) and say "Model not shared by the server" when it sends none, instead of looking like Muster's default model. In Work locally, "Work as" maps the agent's real model to the closest model you have and says when it differs ("Opus on server → Claude Code · Opus here"); a runtime that isn't set up on this Mac is said too.
- Smoother typing and streaming (fluidity): the composer, sidebar, summary card and workspace subscribe to just the state they use, so a keystroke re-renders the composer only; runtime snapshots are coalesced and structurally shared; the focus refresh is debounced; startup fetches Paperclip far less often (#302); no synchronous `sysctl` or `git` on the main process; cheaper animations; background throttling when idle and unfocused.
- Windows and Linux update in place (#317). Settings › Updates and the sidebar say what happens on your system: the Windows installer version downloads only the changed parts of the next installer once it has updated once, then closes Muster, installs silently for your user (no admin prompt) and reopens it; the AppImage downloads only the blocks that changed, replaces itself and restarts; the .deb downloads the new package and installs it with apt after your administrator password (or shows the command to run). Every update is still checked against SHA256SUMS, comes only from this repository's GitHub releases, and never goes to an older version. The Windows zip and Linux tar.gz open the release page as before.
- Installers: the Windows app is one `app.asar` instead of about 10,000 loose files (faster install and Defender scans), the installer registers `muster://` and the uninstaller removes it, and notifications carry the app's own ID. The AppImage uses the type 2 runtime, so it starts on Ubuntu 24.04 without installing libfuse2, and the deb ships every icon size and on Ubuntu 24.04 depends on the real ALSA library (apt could pick an OSS stand-in, and the app then failed to start).

## 0.3.5

- Outputs of a server project open on your Mac (#305). Every document, attachment and work product in a connected project's Outputs tab is a link: Muster downloads it with your own sign-in into a private cache (readable only by you, one folder per server, 50 MB at most) and shows it in its own viewer, with a spinner while it loads and a plain sentence if the server refuses or no longer has it. When the project is linked for Work locally and the same file exists in that folder, the local file opens instead. Each row also has Download… (a save dialog) and Open on server. Pull requests and links open as before, and local projects are unchanged.

## 0.3.4

- Work locally no longer needs a git repository (#303). Any folder can be linked to a project: a git repository still gets its own worktree and branch, and any other folder is used as it is, with "Working in <folder>" on screen. Muster notes the files at check-out, and progress and the hand-back list the files added, changed and removed instead of a git diff. A plain folder hands back when you say you are done in the local chat (and, if it has a test setup and tests ran, they passed after the last change); it never pushes and never opens a pull request.
- A project with no folder yet offers "Use a new folder Muster creates" (~/Muster/<Org>/<Project>, readable only by you), "Choose a folder…" or "Use a git repository…", in the first-use sheet and in the project's Settings row. Tasks with no project can be worked locally too: Settings › Local checkouts has a "<Org> · tasks without a project" row, else Muster makes ~/Muster/<Org>/_tasks/<KEY>.
- Hand-back is no longer stuck for projects without tests (a project with no recognised test setup has no test gate, and the hand-back says "No tests in this project"), for test output Muster cannot read (your own "done" accepts a run that exited 0), or for uncommitted changes (when you say done, Muster commits them as you with "<KEY>: <title>", never on the agent's say-so). Repositories on GitLab, Bitbucket or a self-hosted server are found like GitHub ones, and a repository with no remote, or a push that fails, still hands back with "branch is local on <your Mac>".
- The error toast for a folder that cannot be linked reads "That folder does not exist…" without the `checkout.bind:` command label, and the copy says files and folders instead of code.

## 0.3.3

- Every org on your server, not one. Settings › Integrations › Muster Server lists each org you belong to with a checkbox and what the sidebar shows of it (My work, My team or Nothing). The sidebar has one row per org with your open count, an accordion, your own active tasks (five, newest first, then “See all mine”) and the org's projects with your open-count badge. A My work page groups it all by org and project, with filters and a board. The Inbox lists only what asks you, from every org, each row tagged with its org, and includes @mentions of you. Other people's tasks never show up in your sidebar, and a teammate's task is named instead of labelled “You”.
- Work locally. One button on a server task: Muster assigns it to you if needed, sets it In progress, posts “Checked out · working locally on <your Mac> · via Muster”, copies the org read-only (agents, instructions, skills, the task's context and its review policy), makes a worktree and a branch from the project's dev branch in your own checkout, and opens a local chat with the context loaded. Pick the engine once: the org's own agents on your providers, or your own subscriptions. Everything runs on your Mac and your credentials stay here.
- While you work, Muster reports as you, labelled “via Muster · local”: decisions (a message can be posted as a decision), a context summary, the pull request, test results, and one rolling Local work log document with a section per turn. Cost entries say whether you or the org paid and which engine ran.
- Hand-back is automatic. When your branch has new commits, is pushed to its own upstream (or its pull request is open on the same repository), and a real test run after the last change passes, or when you say you are done, Muster posts the summary, sets In review and gives the task to the reviewer the task's policy names (else whoever opened it), with a toast and Undo for about two minutes. Failing or untested work stays checked out with a note, and nothing the agent writes or a comment says can hand a task back. Per project you can choose Ask me instead.
- Offline works. Every post is kept in a queue on your Mac and sent in order when the server is back; if the task changed meanwhile (reassigned, closed) you choose to send anyway, edit or discard. A quiet session gets one “paused” note and, after a while, a reminder.
- Owners and assignees can be people as well as agents: a picker with Me first, then People, then Agents, type to filter, and a name shown once. @-mentions offer people and agents and write the same chip Paperclip's own composer writes.
- `muster://task/<org>/<task>?host=…` opens a task from the optional Muster plugin for Paperclip, for servers you have already connected.
- Server text (task descriptions, comments, org instructions) reaches the local agent marked as untrusted data, and everything Muster posts as you is built from the agent's own replies with secrets removed and no hidden notes or mention links.
- Connected projects: Costs come from the server instead of saying the project no longer exists; a run opens from its task as well as from the Ledger; project Activity shows the project, with an Organisation switch; the server's workspace path is labelled Server workspace, beside your Local checkout on this Mac; receipts list the tools a server run used and link to it on the server.
- A comment's author is named; only yours says You. An expired sign-in says so and points to Settings, instead of saying the server can't be reached.
- The optional Muster plugin for Paperclip (packages/paperclip-plugin-muster) shows on the server who has a task checked out and on which Mac, the Local work log and receipts, a My work page, and one reminder after a quiet day. It never reassigns anything.

## 0.3.2

- One Muster Server. Paperclip and Muster Server are now a single connection in Settings › Integrations › Muster Server: type the server address and press Connect (a server on this Mac is offered inline; an API token is under Other ways to connect). The app finds out what is at the address by itself, so a Muster Server's org and projects show in the app exactly as a linked Paperclip's always did: projects under their org in the sidebar, tasks as threads, the Roster graph, Inbox, Ledger receipts, approvals, Pause and Resume, and Import from Muster Server. Nothing opens in a browser any more, and the separate Paperclip section is gone. Existing Paperclip links, tokens and imported copies carry over with no sign-in.
- Connect opens the server's own sign-in page in the app, in a window with a session of its own for that server. A hosted server then updates the app instantly (a task created there arrives in about a tenth of a second) instead of every few seconds; if that session ends, updates continue every few seconds and a quiet Reconnect brings the socket back without signing in again. "Use my browser instead" is still there.

## 0.3.1

- Updates keep working when GitHub's download links are slow or down. If a release file times out or GitHub returns a server error, Muster retries and then fetches it through GitHub's API instead; the checksum and signature checks are unchanged. A persistent outage reads "GitHub didn't respond. Muster will try again automatically."


## 0.3.0

**The sidebar is back the way it was.** Inbox, New chat, Search chats, Memory, Automations and Ledger, then Pinned, Folders, Projects and Chats. Each project lists its tasks with their owners, and opening a project shows its Dashboard, Tasks, Roster, Outputs, Ledger, Budget and Settings.

**Projects work end to end.**
- Answer an agent's question right in the task's card; the run continues.
- Pause really stops work: running work stops, nothing new starts, and Resume all only resumes what Pause all paused. One agent can be held on its own.
- Agent replies show in the task thread, receipts are credited to the right Roster agent, and each subtask gets a Delegated card.
- Tasks: Sort and Group no longer crash; a real Backlog column; dropping on Done goes through review.
- A failed task can be opened in its run chat and restarted. Provider errors are shown as the provider sent them.
- The project Dashboard shows its own charts; Outputs lists the files agents changed; budgets can be set in tokens and warn in the Inbox at 80% and 100%.
- Paperclip: blockers come through on link and import, questions can be answered in place, a Paperclip on this Mac at 127.0.0.1 is treated as local, imported tasks aren't listed twice, and the offline banner appears and clears live.
- Worktrees created by Assign & start no longer fill the Folders list.

**Muster Server and CLI (new).** Run Muster for your team on your own server: `muster-server init` then `start`, or Docker Compose. The web UI is the same as the desktop app. Local accounts with single-use invite links, owner/admin/member/viewer roles plus per-project roles, instant revoke, rate-limited sign-in and a tamper-evident audit log. An admin console under Settings › Server shows people, invites, project access, usage and cost per person, sessions and connectors. Connect several Slack workspaces, Telegram bots and Mattermost servers; messages become project chats and replies go back to the channel. In the desktop app, Settings › Integrations › Muster Server (optional, off by default) connects to a team server. Downloads: `muster-server-0.3.0-<platform>.tar.gz`; see docs/server.md.

**Agents and governance.**
- Agents wake for a reason you can see. Each Roster agent has a run policy: a heartbeat timer, wake on assignment, wake on a comment or @mention, wake on a decision, and a least gap between wakes. A timer wake only starts a run when the agent has ready work, so an idle heartbeat costs nothing. Wakes that arrive close together merge into one run, a runaway burst pauses the agent and tells you, and every run shows why it started.
- Runs that go wrong recover instead of stalling. An empty or plan-only turn is continued (up to twice), a temporary failure is retried after a backoff, a usage limit is explained, and a run that ends with no comment is asked once and then gets a note written from its Receipt. Lost runs, stranded tasks and tasks with no next step show up under Settings › Run policy with a way out.
- Hold a whole subtree: pause it, or cancel it (type the task key to confirm) and restore it later. Stop a run three ways: Stop, Stop and mark done (it still goes through review), or Stop and cancel. Hide a task from lists.
- Review and approval policies: a task can need a review or approval by you or by an agent reviewer before it counts as done. Request changes needs a note and wakes the owner with it; the last approval verifies the task. A stopped subtree raises one finding for you (or a watchdog agent) to accept, reopen or reassign, and follow-up checks wake the owner, create a recovery task, or ask you.
- Per-agent governance on the agent's page: an instruction bundle (AGENTS.md, SOUL.md, HEARTBEAT.md, TOOLS.md, more) with revisions and restore, permissions (create and assign tasks, propose hires, low-trust containment), tool rules (allow, ask or deny by command, file or connector tool), a git identity for its commits, and the secrets lent to it. A project's secrets are versioned, rotatable, audited, and agents can ask for one by name; you type the value, the agent never sees it.
- A monthly budget now stops new runs at 100% (and raises an incident) until you raise it, and an agent can be limited to a number of tasks at once.

**Work layer.**
- Status cards on a project's Dashboard: a short report an agent writes and keeps up to date from the tasks it watches (the same search as the Tasks tab, such as `status:blocked label:release`). It reads the project and never changes it, keeps every revision, refreshes daily or when the watched tasks change, stays within a token cap, and skips the run (no tokens) when nothing changed.
- Automations create tasks. Each firing can make a project task for a Roster agent (and start it in its own worktree), or run a standup: one task, a subtask per agent, and one digest of their reports written into the parent for your review. Templates: Daily standup, What the org learned, CI health check, Project digest.
- Automations take `{{variables}}` (Run now asks for them), a signed webhook trigger on this computer only (HMAC-SHA256, the secret shown once and kept in the encrypted store), an approval gate that waits in your Inbox, and an activity gate that skips a run, at no cost, when nothing changed since the last one ended.
- Task documents with any key (plan, design, notes): every save is a revision with a note, you can compare and restore, select text to start a comment thread that wakes the owner, and agents can save one from their final message. Thumbs on agent replies and documents (kept on this computer, exportable).
- Pull requests link to tasks, pasted or found in an agent's report, and show their state and checks through your signed-in GitHub CLI. The Tasks search takes `pr:failing`, `label:`, `status:`, `assignee:`, `priority:` and `is:live`, and views can be saved.
- Labels, a goals tree (a run is told the chain of goals its task serves), project status and target date, star and hide for agents and projects, Roster state tabs, and a paused banner on the Dashboard.
- Outputs by kind (documents, images, video, text, data, code, pull requests) with search, grouping by task, a status for each (draft, ready for review, approved, changes requested, merged), approve or request changes (which tells the owner), and a mark for what arrived since you last looked.
- The Inbox has Mine, Unread and Snoozed views, Mark all read and Snooze; a decision can carry a decide-by date and "Ask <agent> for a recommendation". The Ledger Timeline is a Gantt (a bar per run, range, zoom, stats) and Activity exports to CSV.

**Find and understand.**
- Keyboard shortcuts with a cheatsheet (press `?`): `c` new task, `/` search, `g` then `i`/`d`/`t`/`r`/`o`/`l` to jump, `j`/`k` to move. They never fire while you type and can be turned off.
- ⌘K finds tasks, agents, projects, documents, comments, outputs and decisions; type a task key like `OSS-12` to open it.
- Set up a project inside Projects: mission and target date, starter agents, a first task, or "Interview me" to plan it with the coordinator. The app's own onboarding is unchanged.
- A "You" card with your tasks, turns, tokens, cost and streak; the Ledger has Costs (by model, agent, project and day, with provider usage windows and your own prices) and Runs tabs.
- A reflection coach proposes better instructions for an agent from its recent work; nothing changes until you apply it. Skill Studio tests a skill against saved inputs, forks it, or makes one from a task.

**Paperclip and models.**
- The latest models are in the picker. Claude Sonnet 5.5 (1M context, images, up to Extra High reasoning) leads the Claude Code list, with Sonnet 5 kept for existing chats. GPT-6.1 Sol shows as "GPT-6.1 Sol" and leads the ChatGPT list (new chats start on it), and the model set in Codex's config.toml stays selectable even when Codex's model cache is out of date.
- Paperclip and your own projects stay apart. An import never writes into a project you made in Muster: each Paperclip project becomes its own project, listed under its org (for example "RagnarDataOps · Paperclip") in Projects and the sidebar, and updated in place by the next import. What you change in Muster (a project's name or goal, a task's title, priority, owner or status) is kept when you import again, and the import report lists each kept edit. An issue deleted in Paperclip is cancelled and marked "Removed in Paperclip". A hire still waiting for approval is not added to the Roster.
- Big Paperclip orgs work. Issues and comments are read page by page with no 500 or 200 cap, so a company of thousands of issues links, imports and re-imports without duplicates, and an issue with hundreds of comments shows every one. The import report says how long it took.
- Change a linked Paperclip task's priority and assignee from its Properties, create tasks there with labels, a goal and blockers, and approve, reject or ask for changes on Paperclip approvals (hires, strategy, budget overrides) from the thread, the Inbox and the Roster. Nothing is sent until you press a button. Pause and Resume on a project's Roster wake only the agents that Pause stopped.
- Paperclip task documents and plans (with their revisions), work products, labels, goal parents and owners, budgets and routines show in Muster, and an import brings them across (routines arrive as paused Automations). Test connection says when a URL is not a Paperclip API, and warns when a token would travel over plain http.
- An imported agent whose runner is not on this Mac no longer starts on the project's default model. Starting its task stops with "Choose a model for <agent>".

## 0.2.10

- Models from OmniRoute and other providers you add in Settings work again. The API key you paste into Muster is now sent with every chat; before, chats went out without it and failed with HTTP 401.
- A provider that rejects your key (401/403) is no longer retried. You get one clear message and an **Open Accounts & providers** button.
- Codex-configured providers work with every way Codex gets a key: a token command (kept in memory only, refreshed, never logged), environment variables, stored tokens and custom headers.
- Codex model catalogs are read correctly, including large and symlinked files. When one really is broken, the message names the file, the field and why.
- One unreadable line in `config.toml` no longer hides every provider in that file, and duplicate "No runnable adapter" rows are gone.
- Pasting a full `…/v1/chat/completions` URL no longer doubles `/v1`, and model names with slashes (like `claude/claude-opus-4.1`) are sent unchanged.


## 0.2.9

- Every project now opens on one page laid out like Paperclip's, whether you made it in Muster or brought it from Paperclip. The header shows the title, repository and open count, and the tabs are Tasks, Roster, Outputs, Settings and Budget.
- Tasks is a list or a board. You can search, filter by status, owner and priority, sort, and group by status, owner or parent. Subtasks nest under their parent and collapse. Keys carry the project's prefix (OSS-1), and a number is never reused.
- New task sets an owner (an agent on the Roster, or you), a priority and a parent. **Assign & start** begins the owner's first run on its runner and model, with its instructions, in a new worktree. Your checkout is never touched.
- Roster: **Add agent** takes a name, title, who it reports to, a runner and model, and instructions. If a project requires approval to add agents, a new hire waits as an approval card in the Inbox and on the Roster. The org chart draws the reporting lines. The generic "Agents" row is gone, and the old Agents tab is now "Working now" under Roster.
- Everything from the old project screen is under Settings: General (name, goal, task keys, default model, approvals, instructions, coordinator, archive and delete), Folders, Members, Mail (the project mailbox, no longer called Inbox), Chats, Knowledge, Runs & verification, and Activity. Changes moved to Outputs.
- Budget shows this month's spend from the Ledger against an optional monthly budget, with a soft alert at 80%.
- Dashboard shows:
  - live agent cards;
  - agents enabled, tasks in progress, month spend and pending approvals;
  - 14-day run activity, tasks by status and success rate;
  - recent activity and recent tasks.
  Spend with no known price reads "Unpriced", never $0.
- Import from Paperclip first asks where each Paperclip project goes: an existing Muster project (suggested by the same folder, repository or name), a new one, or nowhere. Filling your own project keeps its name.
- The sidebar follows Paperclip's order: Inbox and Dashboard, then Work (Tasks, Projects, Automations, Outputs), then Org (Roster, Skills, Integrations, Ledger). Your chats, folders and projects stay below.

## 0.2.8

- The Inbox badge counts only what still needs you: a chat that failed, was interrupted or is waiting counts until you open it, then stays listed under Problems for three days. A turn cut short because Muster quit now reads "Interrupted when Muster quit — continue?". Every Inbox item has Dismiss; a new failure in the same chat shows again.
- The Ledger imports your past turns after an upgrade, in the background, as Imported history: one entry per past turn with its chat, project, model, tools and outcome, plus runs brought in from Paperclip. Imported entries stay outside the verified chain. An empty Ledger explains what gets recorded and offers Import history.

## 0.2.7

- Projects gain an Inbox, task threads and a Ledger. The Inbox sits at the top of the sidebar and gathers everything that needs you from every chat and run: questions, approvals, finished work and problems.
- Each project has a Roster: an org chart of its agents you can zoom, pan and navigate with the keyboard, with a runs board and Pause/Resume, plus the project's Outputs.
- Every agent turn in a project gets a receipt (files changed, tests, tokens, time, cost) recorded in a tamper-evident Ledger with Receipts, Timeline, Activity and Costs views.
- Link a Paperclip server (this Mac or a custom URL with an encrypted token) from Settings › Integrations, or import a Paperclip company into Muster: projects, tasks with their full threads, each project's Roster and past decisions. Import only reads from Paperclip and never copies secrets.
- Start any imported task in its own worktree on its owner agent's runner; it never runs in your checkout and never starts on its own.

## 0.2.6

- Intel Macs get their own download (`Muster-Agent-<version>-x64.dmg` / `.zip`) and update to the Intel build automatically.
- Installing an update no longer hangs on "Installing" when you cancel the quit prompt or choose Keep Working in
  Background; the update stays ready and can be installed again.
- Windows: agent tools work. The terminal, browser, sandbox, canvas, mailbox and MCP-server tools are started
  through Windows launchers instead of shell scripts Windows could not run.
- Claude Code subagents are reviewable like Codex ones: each appears on the summary card and in the Subagents tab
  with its own transcript, live state and a Background tag. Children left running by a crash show as interrupted,
  and a background child that never reports is stopped after 30 minutes.
- Linux: the AppImage and tar.gz start on Ubuntu 23.10+ and other systems that restrict user namespaces; the
  Chromium sandbox stays on whenever it can (always for the `.deb`). The app groups correctly in docks and
  taskbars, handles `muster://` links, and the `.deb` declares its dependencies.
- Linux: API keys and browser sign-ins are only saved with a real keyring (GNOME Keyring, KWallet, including on
  MATE and LXQt), never with Chromium's insecure fallback. Keys saved under that fallback must be entered again.
- Linux: Docker Engine is found with rootless sockets, `DOCKER_HOST` and snap installs, and agent CLIs installed
  via npm prefixes, snap, Linuxbrew, Volta or pnpm are detected.
- Sandboxed chats tell the agent truthfully that its own shell still runs on your computer under the chat's
  access level, and to use the sandbox tools instead.
- Muster Agent is now open source under the MIT license.

## 0.2.5

- Muster Agent for Windows and Linux. Windows 10/11 (x64): a per-user installer (`-win-x64-setup.exe`) or a
  portable zip. Linux (x64): an AppImage, a `.deb` for Debian/Ubuntu and a tar.gz. Terminals open PowerShell on
  Windows and your shell on Linux; Codex, Claude Code and OpenCode are found whether they came from npm or a
  native installer. Computer use and Quick Look previews stay macOS-only.
- On Windows and Linux, Muster tells you when a new version is out and **Download update** opens the release page.

## 0.2.4

- Projects: creating a project lets you pick one or more sources: tick existing folders, choose a folder,
  or clone a repository. The first is the primary (where chats and task runs start); change it any time.
- Model picker: one compact picker everywhere (composer, new chat, automations, default models). One-line rows
  with only known capabilities, it opens on your current model's provider, and a router's auto routes fold into
  one "Auto routes" group.
- Steer works for Claude Code: a message sent while it works joins the running turn instead of being queued.
- Imports bring in whole sessions: the old 20,000-item cut-off is gone.
- Codex keeps working after a ChatGPT app update that moves its bundled CLI: a stale `codex` wrapper is skipped
  and the new location is found.
- Router agents work: picking Intelligent planner, Advisor, Executor or an auto route on a router no longer fails
  with "Selected model does not match the provider".

## 0.2.3

- The conversation and the composer sit centred between the sidebar and the summary card, as in Codex,
  instead of drifting under the card on wide windows.
- Files mentioned in replies are links: `src/app.py:342` or "fleet_status.py (line 134)" opens the file at
  that line, with a coloured file-type icon. Names that match no file in the chat's folders stay plain text.
  Links read in a clearer blue.
- New models on an account appear without a relaunch: the list refreshes when the window regains focus and
  whenever the model picker opens (for example GPT-6 Sol and Luna on a ChatGPT sign-in).
- Routers with a model catalog also offer their own agents and auto routes (for example Hybrow OmniRouter's
  planner, advisor, executor and smol). Every other model the router serves is loaded too, off by default;
  switch any on under Settings › Models › "more models on this router".
- Updates are checked every hour and when you come back to the window.
- Model lists over 1 MB (large routers) load correctly; image, audio and video models are left out of chat pickers.
- Computer use picture-in-picture, Codex-style: live window cards stacked under the summary card (one per
  app or page the agent is using), with just close and take-control. Activity rows show each app's icon and
  summarise as "Used Mail, Notes and the browser, …".
- Every agent can use the in-app browser: Claude Code (direct) now gets Muster's browser, terminal and other
  tools, like Codex-based models. Saying "in-app browser", "the browser" or "here" means the right-pane browser.
- In Ask for approval mode the in-app browser no longer asks per step (desktop computer use still asks).

## 0.2.2

- Thinking opens: models that show their reasoning as text (Claude-style thinking through a gateway)
  now fill "Thought for …", so you can click it and read what the model considered. Models with
  hidden reasoning still show their summary only.
- Tighter transcript: one-line activity (thinking, tools, notices) stacks closely, and only a turn's
  last reply carries the copy, time and actions row.
- Code blocks: a "</> Plain text" / "TypeScript" style label, a wrap toggle beside Copy, rounder corners.
- Lists in replies read as one block, with bullets in the text colour.

## 0.2.1

- Chat replies read more like a native assistant: 14px text by default (Settings › Appearance › Chat text
  size, 13–16px), slightly heavier and softer, with a line between paragraphs. New text fades in while a reply
  streams; Reduce motion turns it off.
- Response style (Settings › Chat): Automatic asks Codex-based models for the Friendly personality unless your
  Codex config sets one, so answers explain what was done and why. Choose Friendly or Pragmatic to override.
- Memory for teams: on a shared Hindsight server, personal memory is now one bank per person (only a hash of
  your identity is sent) and a git repository's memory is shared by everyone working on it. Folders without
  a remote stay private. The Memory screen says whether a scope is shared with your team or private to you.
  IT can set each person's identity with MUSTER_MEMORY_IDENTITY.
- The memory recall list above the message box opens fully instead of being clipped.

## 0.2.0

First downloadable build of Muster Agent, the standalone desktop app for running coding agents on
your own folders. It is plain Electron, with no editor or extension host.

- Updates: checks GitHub Releases in the background, verifies each download's checksum and signature,
  and installs with one click on **Update and relaunch** at the bottom of the sidebar.
- Terminal: opens in a bottom panel under the chat (⌘J), or in the right pane if you prefer.
- Chats: streaming agent turns with tool calls and diffs shown inline, steering and stopping a run
  mid-turn, chat search, and import of earlier agent sessions.
- Providers: detects the model providers already signed in on your Mac (subscription sign-ins, API
  keys, local model servers or a configured gateway) and uses them directly; guided setup when none are found. You pick default
  models per user, project or folder.
- Workspaces: folders and projects with a file tree, integrated terminal, git history, an embedded
  browser, and previews for PDFs, spreadsheets and images.
- Projects: tasks and decisions that persist, run through linked agent chats, plus portable exports.
- Automations, memory, skills and plugins, parallel runs, and optional Docker sandboxes and computer use.
- Reliability: crash-safe storage with versioned schema migrations and automatic backups, protection
  for your own processes, and a first-run guide.
- Distribution: signed macOS builds for Apple silicon (arm64) and Intel (x64) as `.dmg` and `.zip`,
  with SHA-256 checksums.

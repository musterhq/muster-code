# MUS-SPEC-23: Mobile app and phone access

People pair a phone with their desktop Muster and see and steer their agents from it, at home or away. The design is in [docs/mobile/DESIGN.md](../../mobile/DESIGN.md) (issue #326).

What the user can do:
- pair a phone by scanning a QR (or pasting its link) from Settings › Integrations › Phone on the desktop;
- see the desktop's chats, open one and watch its turn stream live;
- send a message, steer a running turn, approve or decline a request and answer a question, once the desktop allows the phone to act;
- see everything that needs them across chats in one feed;
- revoke a phone, or change it between read only and act, from the desktop;
- start a new chat from the phone in a folder or Project with a provider and model, and send photos and files (phase 2);
- connect straight to the desktop when both are on the same network, with the relay as the fallback (phase 2);
- pair several computers and switch between them or see all at once, read the last known state with no connection, write messages that go out on reconnect, read replies as native Markdown, and use the app on tablets and in landscape (phase 4);
- review a chat’s changed files and their diffs and keep or undo each file or change, and stop a running turn (phase 5);
- browse and read the chat’s folder, see its branch and commit, push, switch branches and open a pull request, and watch and type into its terminals (phase 6).

Boundaries:
- The phone talks to the desktop through a relay, or directly on the same network, with end-to-end encryption (Noise IK) either way; the relay and the network see only ciphertext.
- A new phone is read-only. The phone can never raise a chat's access level or approve for a whole session.
- Pairing needs secure storage on the desktop and a one-time code that expires.
- Each computer keeps its own keys and its own cached data; the phone caches only what it was shown and wipes a computer’s cache when that computer revokes it or is unpaired. Approvals are never queued offline.
- Keeping, undoing, stopping, committing, pushing, switching branches, opening pull requests and typing into a terminal need act access, checked again right before the desktop runs them; the phone sees folder-relative paths only and gets diffs already highlighted, in pages.
- Production relay hosting, push notifications, Projects and dictation are later phases (see the design).
- Phone access is off until the phone app ships: a setting (`integrations.phoneAccess`, off by default) turns it on. While it is off, Settings shows no Phone section, the relay link and the same-network listener never start, and pairing commands refuse. Phones paired earlier keep their records.

## Acceptance cases

| Case | What the assertions check | Test |
|---|---|---|
| [MUS-SPEC-23-1182D](23-mobile.md#mus-spec-23-1182d) | Run an independent relay with bounded admission. | [`an isolated relay advertises health and refuses excess sessions without interrupting an existing one`](../../../packages/relay/tests/service.test.ts) |
| [MUS-SPEC-23-1182C](23-mobile.md#mus-spec-23-1182c) | Add a second Gmail account from the work library. | [`Skills and plugins connects a second mailbox without changing the first account`](../../../packages/agent-app/src/enterprise/WorkLibrary.test.ts) |
| [MUS-SPEC-23-1182B](23-mobile.md#mus-spec-23-1182b) | Pair on the same network without a relay. | [`a phone can pair over local Wi-Fi without a relay and loses access when direct connections stop`](../../../packages/agent-app/tests/mobile-326.test.ts) |
| [MUS-SPEC-23-1182A](23-mobile.md#mus-spec-23-1182a) | Select the second mailbox. | [`a second Gmail search selects only that mailbox and disconnects its exact grant`](../../../packages/mobile/tests/enterprise.test.tsx) |
| [MUS-SPEC-23-1178A](23-mobile.md#mus-spec-23-1178a) | Scan personal, malformed and valid organisation codes. | [`work QR previews the site and waits for employee OAuth`](../../../packages/mobile/tests/enterprise.test.tsx) |
| [MUS-SPEC-23-1156O](23-mobile.md#mus-spec-23-1156o) | Editing is available while queued. Invalid lists cannot be sent. A check-only change reaches the same request, and the receipt explains the text mismatch separately from delivery. | [`a phone edits answer checks before the first reply`](../../../packages/mobile/tests/group-thread.test.tsx) |
| [MUS-SPEC-23-1156N](23-mobile.md#mus-spec-23-1156n) | Identical attempts reuse a change ID, a conflict preserves the draft and requires explicit comparison, per-agent receipts distinguish misses from unknown delivery, and the earlier answer opens before review. View-only phones cannot edit, retry or keep. | [`a phone compares a draft with newer instructions before updating the team`](../../../packages/mobile/tests/group-thread.test.tsx) |
| [MUS-SPEC-23-1156M](23-mobile.md#mus-spec-23-1156m) | The computer resolves the user row in the watched chat. View access allows reading alone. Replay delivers once, invalid checks are refused, a matching reply gets a text receipt, retry targets the miss, review requires the right task revision and switching chats invalidates the old row. | [`a paired phone updates only the open group request`](../../../packages/agent-app/tests/mobile-326.test.ts) |
| [MUS-SPEC-23-1100H](23-mobile.md#mus-spec-23-1100h) | Toggle the Chat grant and try unexpected OAuth scopes and callback URLs. | [`Google Chat is a separate read-only grant gated by the live flag, exact scope and callback`](../../../packages/mobile/tests/enterprise.test.tsx) |
| [MUS-SPEC-23-1338A](23-mobile.md#mus-spec-23-1338a) | An Inbox agent reply opens its own private chat; record rows, other sources, malformed ids and workspaces without an agent get no link. | [`a managed inbox reply opens its private agent chat, and only a valid agent reply links`](../../../packages/mobile/tests/enterprise.test.tsx) |
| [MUS-SPEC-23-1338B](23-mobile.md#mus-spec-23-1338b) | Agent chat shows the site's daily model budget at 80% or more, says when it is used up, and hides it below 80%, when malformed and outside agent chat. | [`managed agent chat shows the daily model budget the site returns, and only in agent chat`](../../../packages/mobile/tests/enterprise.test.tsx) |
| [MUS-SPEC-23-1338C](23-mobile.md#mus-spec-23-1338c) | A 24/7 agent card shows its interval and next check to the minute, and falls back to Scheduled or Paused. | [`a 24/7 agent card shows its interval and next check in minutes, and falls back without them`](../../../packages/mobile/tests/enterprise.test.tsx) |
| [MUS-SPEC-23-1227A](23-mobile.md#mus-spec-23-1227a) | The managed Inbox shows the permitted origin and a plain sender name, falls back without them, and shows nothing stale after a workspace switch or revocation. | [`managed inbox shows permitted sender and origin, falls back without metadata and drops stale or revoked rows`](../../../packages/mobile/tests/enterprise.test.tsx) |
| [MUS-SPEC-23-1112D](23-mobile.md#mus-spec-23-1112d) | The drawer is quota bound: Start agent is disabled at the limit and resident turns stay apart from chats. | [`resident agents have a separate quota-bound drawer and isolated turns`](../../../packages/mobile/tests/enterprise.test.tsx) |
| [MUS-SPEC-23-1113C](23-mobile.md#mus-spec-23-1113c) | Permissions show the current ceiling without enabling Full access, hiding personal connections and keeping the draft. | [`the composer explains current access without changing permissions or losing text`](../../../packages/mobile/tests/enterprise.test.tsx) |
| [MUS-SPEC-23-1115B](23-mobile.md#mus-spec-23-1115b) | Files stay local until send; removal and cancellation drop them and the send respects the access mode. | [`the managed plus picker keeps files local until send and respects removal and cancellation`](../../../packages/mobile/tests/enterprise.test.tsx) |
| [MUS-SPEC-23-1113B](23-mobile.md#mus-spec-23-1113b) | Only the allowed changes go to MCP. A rejected save leaves the input in place. | [`the signed-in employee corrects a rejected site field without losing the draft`](../../../packages/mobile/tests/enterprise.test.tsx) |
| [MUS-SPEC-23-1112B](23-mobile.md#mus-spec-23-1112b) | The phone opens a chat first and never mixes threads or stale data. | [`managed chat starts blank, searches history and isolates drafts across threads and assigned contexts`](../../../packages/mobile/tests/enterprise.test.tsx) |
| [MUS-SPEC-23-1111D](23-mobile.md#mus-spec-23-1111d) | Phone restores current rights and shares only requested documents. | [`managed inbox refreshes on return and private draft revisions export only by request`](../../../packages/mobile/tests/enterprise.test.tsx) |
| [MUS-SPEC-23-1110B](23-mobile.md#mus-spec-23-1110b) | The configured identity and only the notes for this source appear. | [`the assigned agent portrait appears on replies and private notes stay with the exact document`](../../../packages/mobile/tests/enterprise.test.tsx) |
| [MUS-SPEC-23-1100G](23-mobile.md#mus-spec-23-1100g) | Only permitted repositories, folders and source URLs are opened. | [`GitHub and Autodesk Docs follow personal grants and block untrusted links`](../../../packages/mobile/tests/enterprise.test.tsx) |
| [MUS-SPEC-23-1107B](23-mobile.md#mus-spec-23-1107b) | The in-app preview opens beside the conversation or as a sheet. Late exports are discarded. | [`filled documents open on completion, reopen from chat, and export only while authorised`](../../../packages/mobile/tests/enterprise.test.tsx) |
| [MUS-SPEC-23-1100F](23-mobile.md#mus-spec-23-1100f) | Only consented services appear, and stale search results disappear. | [`personal Gmail and Drive searches require a tap and clear on switching or revocation`](../../../packages/mobile/tests/enterprise.test.tsx) |
| [MUS-SPEC-23-1100E](23-mobile.md#mus-spec-23-1100e) | Personal display choices do not change enterprise policy. | [`reading preferences stay on this phone and are scoped to the site and account`](../../../packages/mobile/tests/enterprise.test.tsx) |
| [MUS-SPEC-23-1100D](23-mobile.md#mus-spec-23-1100d) | Late replies do not appear after changes to grants or identity. | [`refresh and sign-out discard revoked content and late replies across sites`](../../../packages/mobile/tests/enterprise.test.tsx) |
| [MUS-SPEC-23-1100C](23-mobile.md#mus-spec-23-1100c) | Private notes, agent replies and team conversations stay separate. | [`assigned workspaces isolate private notes, team chat, orders, agent and approved memory`](../../../packages/mobile/tests/enterprise.test.tsx) |
| [MUS-SPEC-23-1100B](23-mobile.md#mus-spec-23-1100b) | Only a matching PKCE grant opens the site. | [`browser sign-in binds the mobile grant to the enrolled site and one callback`](../../../packages/mobile/tests/enterprise.test.tsx) |
| [MUS-SPEC-23-1100A](23-mobile.md#mus-spec-23-1100a) | Existing personal profiles and their data are preserved. | [`a fresh phone can continue individually and an existing phone can enter from Settings`](../../../packages/mobile/tests/enterprise.test.tsx) |
| [MUS-SPEC-23-1078A](23-mobile.md#mus-spec-23-1078a) | Show an invitation to a team workspace and pairing a local computer as two separate first-run choices. | [`first-run separates a team workspace invitation from pairing a computer`](../../../packages/mobile/tests/hosted-workspaces.test.tsx) |
| [MUS-SPEC-23-1078B](23-mobile.md#mus-spec-23-1078b) | List workspaces with only the requests that need the person, and keep chats, folders and projects out of them. | [`workspaces list what needs me and no runs screen`](../../../packages/mobile/tests/hosted-workspaces.test.tsx) |
| [MUS-SPEC-23-1078C](23-mobile.md#mus-spec-23-1078c) | Approve only the review the person was shown, require a note to request changes and explain offline or read-only states. | [`a hosted approval is current, confirmed once and honest when offline or read-only`](../../../packages/mobile/tests/hosted-workspaces.test.tsx) |
| [MUS-SPEC-23-1078D](23-mobile.md#mus-spec-23-1078d) | Use only existing task commands, never the pairing link, and never ask for a password inside the invitation step. | [`team workspace calls use the existing server commands only`](../../../packages/mobile/tests/hosted-client.test.ts) |
| [MUS-SPEC-23-1078E](23-mobile.md#mus-spec-23-1078e) | Hide the composer and the review controls whenever the role is missing, still loading, read-only or revoked, on first load and on every refresh. | [`composer and review fail closed while the role is missing, read-only or revoked`](../../../packages/mobile/tests/hosted-workspaces.test.tsx) |
| [MUS-SPEC-23-1078F](23-mobile.md#mus-spec-23-1078f) | Load the workspace list and its waiting counts with a fixed number of server calls however many workspaces there are. | [`the workspace list makes a constant number of calls for any number of projects`](../../../packages/mobile/tests/hosted-client.test.ts) |
| [MUS-SPEC-23-1078G](23-mobile.md#mus-spec-23-1078g) | Join from an invitation inside the app through the existing invite endpoint, with a secure session, HTTPS or loopback only, consent before changing server and no link or token in logs. | [`an invitation signs a person up in the app over a safe origin with consent and no leaked link`](../../../packages/mobile/tests/hosted-workspaces.test.tsx) |
| [MUS-SPEC-23-1078H](23-mobile.md#mus-spec-23-1078h) | Show personal agents and model choices only when the server team policy allows them, and hide both when the policy is missing or older. | [`personal agents and model controls follow the server team policy and fail closed`](../../../packages/mobile/tests/team-policy.test.tsx) |
| [MUS-SPEC-23-1078I](23-mobile.md#mus-spec-23-1078i) | Keep the workspace screen usable at 320 and tablet widths in both themes with safe areas, keyboard avoidance, long names and long evidence. | [`the workspace screen respects safe areas and keyboard and survives long names at 320 and tablet widths in both themes`](../../../packages/mobile/tests/hosted-workspaces.test.tsx) |
| [MUS-SPEC-23-1085A](23-mobile.md#mus-spec-23-1085a) | Hide and show Pinned, Folders, Projects and Chats from an eye control, one by one or all at once, remembered per computer. | [`sidebar sections hide and show independently, persist per computer and never hide the way back`](../../../packages/mobile/tests/sidebar-sections.test.tsx) |
| [MUS-SPEC-23-1085B](23-mobile.md#mus-spec-23-1085b) | Show Pinned only when the computer reports pinned chats, and never invent them; keep the eye control reachable and labelled at narrow and tablet widths. | [`pinned never appears without real data and the eye control stays accessible at narrow and tablet widths`](../../../packages/mobile/tests/sidebar-sections.test.tsx) |
| [MUS-SPEC-23-1073A](23-mobile.md#mus-spec-23-1073a) | Reserve the Options target while the model label shrinks and remains accessible. | [`long provider names leave room for Options and keep the full model accessible`](../../../packages/mobile/tests/start-conversation.test.tsx) |
| [MUS-SPEC-23-1072A](23-mobile.md#mus-spec-23-1072a) | Keep the relative filename and remove the full checkout path. | [`phone chat titles keep folder-relative context without exposing the host path`](../../../packages/agent-app/tests/mobile-phase3-326.test.ts) |
| [MUS-SPEC-23-1070A](23-mobile.md#mus-spec-23-1070a) | Only the fresh acting decision succeeds once. | [`paired ticket decisions require acting access and one fresh review per stage`](../../../packages/agent-app/tests/mobile-326.test.ts) |
| [MUS-SPEC-23-1070B](23-mobile.md#mus-spec-23-1070b) | Update controls live, require feedback for changes and send the scoped decision once. | [`ticket decisions track access, require a note for changes and confirm the current review`](../../../packages/mobile/tests/projects.test.tsx) |
| [MUS-SPEC-23-1067B](23-mobile.md#mus-spec-23-1067b) | Return highlighted historical code only for a matching project, task, run, chat and file. | [`a read-only phone opens a ticket’s recorded patch after another edit and rejects unrelated scopes`](../../../packages/agent-app/tests/mobile-326.test.ts) |
| [MUS-SPEC-23-1067A](23-mobile.md#mus-spec-23-1067a) | Use the ticket-specific request and keep historical review read-only. | [`recorded project review reads through the project command and hides write controls`](../../../packages/mobile/tests/diff-screen.test.tsx) |
| [MUS-SPEC-23-1067C](23-mobile.md#mus-spec-23-1067c) | The ticket stays in review and opens its own recorded file without a write action. | [`the ticket board keeps implemented work in review and opens evidence for the selected run`](../../../packages/mobile/tests/projects.test.tsx) |
| [MUS-SPEC-23-1066B](23-mobile.md#mus-spec-23-1066b) | No lead is reported; an untagged group message is refused with no task and no run; a named one makes one ticket across retries. | [`a paired phone is not offered a lead, its untagged team message is refused and a named one is delivered once`](../../../packages/agent-app/tests/mobile-326.test.ts) |
| [MUS-SPEC-23-1225A](23-mobile.md#mus-spec-23-1225a) | A queued message with an empty recipient list is never sent and is marked failed with a reason; plain queued messages still go. | [`a queued team message with no named agent is not sent and fails with a reason`](../../../packages/mobile/tests/outbox.test.tsx) |
| [MUS-SPEC-23-1065A](23-mobile.md#mus-spec-23-1065a) | Open the linked conversation. | [`project board filters status lanes and opens actual task conversations`](../../../packages/mobile/tests/project-board.test.tsx) |
| [MUS-SPEC-23-1066A](23-mobile.md#mus-spec-23-1066a) | Send to the current chat without a lead lookup blocking delivery or creating a task. | [`plain project messages use direct chat with or without a lead`](../../../packages/mobile/tests/chat-screen.test.tsx) |
| [MUS-SPEC-23-1062A](23-mobile.md#mus-spec-23-1062a) | Save the avatar without losing the draft. | [`a phone changes the selected agent avatar without losing the current draft`](../../../packages/mobile/tests/hosted-screen.test.tsx) |
| [MUS-SPEC-23-1058E](23-mobile.md#mus-spec-23-1058e) | Only the selected agent’s connection information is displayed. Revoked accounts are labeled explicitly. | [`hosted assistant shows scoped connected source health with honest labels`](../../../packages/mobile/tests/hosted-screen.test.tsx) |
| [MUS-SPEC-23-1064A](23-mobile.md#mus-spec-23-1064a) | Show scoped replies with authors and stage indicators. | [`group thread shows scoped replies, stages, depth and agent profile actions`](../../../packages/mobile/tests/group-thread.test.tsx) |
| [MUS-SPEC-23-1046A](23-mobile.md#mus-spec-23-1046a) | List only accessible named agents and omit private drafts. | [`server assistant listing is chat-scoped and omits ordinary chat data`](../../../packages/server/tests/policy.test.ts) |
| [MUS-SPEC-23-1057E](23-mobile.md#mus-spec-23-1057e) | Open the matching pane only on inward horizontal edge gestures. | [`inward swipes open the corresponding chat pane and leave scroll and mid-screen gestures alone`](../../../packages/mobile/tests/chat-edges.test.tsx) |
| [MUS-SPEC-23-1057D](23-mobile.md#mus-spec-23-1057d) | Create a standalone chat when no location was selected. | [`normal chat options never default to the first project`](../../../packages/mobile/tests/new-chat-screen.test.tsx) |
| [MUS-SPEC-23-1057C](23-mobile.md#mus-spec-23-1057c) | Keep the draft when changing the model. | [`start conversation lets the person choose a provider model before sending without losing the prompt`](../../../packages/mobile/tests/start-conversation.test.tsx) |
| [MUS-SPEC-23-1056C](23-mobile.md#mus-spec-23-1056c) | Reject the request before starting the display. | [`Android workspace rejects unsafe targets before starting scrcpy`](../../../packages/agent-app/tests/android-workspace.test.ts) |
| [MUS-SPEC-23-1052A](23-mobile.md#mus-spec-23-1052a) | A paired phone lists stable folder ids without exposing paths. | [`a paired phone lists stable folder ids without exposing paths`](../../../packages/agent-app/tests/mobile-326.test.ts) |
| [MUS-SPEC-23-1053B](23-mobile.md#mus-spec-23-1053b) | Project overview renders real sections and keeps actions reachable. | [`project overview renders real sections and keeps task, chat and new actions reachable`](../../../packages/mobile/tests/project-overview.test.tsx) |
| [MUS-SPEC-23-1057A](23-mobile.md#mus-spec-23-1057a) | Phone navigation keeps the full conversation width. | [`phone navigation leaves the composer full width and keeps the sidebar controls reachable`](../../../packages/mobile/tests/workspace-menu.test.tsx) |
| [MUS-SPEC-23-1057B](23-mobile.md#mus-spec-23-1057b) | Fixed New chat leaves a folder without inheriting its scope. | [`the fixed New chat button leaves a folder without inheriting its scope`](../../../packages/mobile/tests/workspace-menu.test.tsx) |
| [MUS-SPEC-23-1048A](23-mobile.md#mus-spec-23-1048a) | A paired phone switches a chat to an available provider and refuses unavailable saved choices. | [`a paired phone switches a chat to an available provider and refuses unavailable saved choices`](../../../packages/agent-app/tests/mobile-326.test.ts) |
| [MUS-SPEC-23-1049D](23-mobile.md#mus-spec-23-1049d) | A paired phone reads and updates one scoped project agent prompt. | [`a paired phone reads one project agent profile and updates only that agent prompt`](../../../packages/agent-app/tests/mobile-326.test.ts) |
| [MUS-SPEC-23-1053A](23-mobile.md#mus-spec-23-1053a) | A paired phone opens only the selected project's overview. | [`a paired phone opens a project overview scoped to that project`](../../../packages/agent-app/tests/mobile-326.test.ts) |
| [MUS-SPEC-23-1056A](23-mobile.md#mus-spec-23-1056a) | Agent avatars remain deterministic and distinct. | [`agent avatars give common agents distinct deterministic character identities at compact sizes`](../../../packages/mobile/tests/agent-avatar.test.tsx) |
| [MUS-SPEC-23-1049B](23-mobile.md#mus-spec-23-1049b) | Project chat mentions append selected agents once. | [`project chat mention affordance appends to the draft and groups selected agents once`](../../../packages/mobile/tests/chat-v3.test.tsx) |
| [MUS-SPEC-23-1046B](23-mobile.md#mus-spec-23-1046b) | Older hosted servers use the safe assistant listing fallback. | [`hosted assistant listing falls back only when an older server rejects the listing command`](../../../packages/mobile/tests/hosted-client.test.ts) |
| [MUS-SPEC-23-1048C](23-mobile.md#mus-spec-23-1048c) | Hosted model selection exposes only available models. | [`hosted model selection lists only available models and updates the selected assistant`](../../../packages/mobile/tests/hosted-client.test.ts) |
| [MUS-SPEC-23-1048B](23-mobile.md#mus-spec-23-1048b) | Model search and provider selection remain accessible. | [`model chooser searches, marks the current model and selects a new provider model`](../../../packages/mobile/tests/model-chooser.test.tsx) |
| [MUS-SPEC-23-1054A](23-mobile.md#mus-spec-23-1054a) | The model sheet expands one provider at a time while listing all providers. | [`the model sheet presents every provider before expanding one provider at a time`](../../../packages/mobile/tests/model-chooser.test.tsx) |
| [MUS-SPEC-23-1049C](23-mobile.md#mus-spec-23-1049c) | A project deep link selects the exact Project without fallback. | [`a project deep link preselects the exact project and never falls back to another place`](../../../packages/mobile/tests/new-chat-screen.test.tsx) |
| [MUS-SPEC-23-1052B](23-mobile.md#mus-spec-23-1052b) | A folder deep link rejects a deleted folder. | [`a folder deep link preselects the exact folder and refuses a deleted folder`](../../../packages/mobile/tests/new-chat-screen.test.tsx) |
| [MUS-SPEC-23-1047A](23-mobile.md#mus-spec-23-1047a) | Phone home restores the last available thread. | [`phone home returns to the last available thread without rendering another chats list`](../../../packages/mobile/tests/phone-home.test.tsx) |
| [MUS-SPEC-23-1047B](23-mobile.md#mus-spec-23-1047b) | Start conversation loads the default model and sends its first prompt. | [`start conversation loads the default model and sends the first prompt`](../../../packages/mobile/tests/start-conversation.test.tsx) |
| [MUS-SPEC-23-1052C](23-mobile.md#mus-spec-23-1052c) | Sidebar sections keep folders, Projects and chats separate. | [`sidebar separates folders, projects and ordinary chats even when names match`](../../../packages/mobile/tests/workspace-menu.test.tsx) |
| [MUS-SPEC-23-1056B](23-mobile.md#mus-spec-23-1056b) | Wide windows retain a sidebar beside the conversation. | [`a wide window keeps a compact sidebar next to the conversation and folds back to a drawer`](../../../packages/mobile/tests/workspace-menu.test.tsx) |
| [MUS-SPEC-23-1016C](23-mobile.md#mus-spec-23-1016c) | Approve a signed inbox event over the real relay. | [`paired approval for an incoming event runs the reviewed prompt and clears the phone feed`](../../../packages/agent-app/tests/mobile-326.test.ts) |
| [MUS-SPEC-23-1021A](23-mobile.md#mus-spec-23-1021a) | Android local alerts are opt-in, require notification permission, and only notify for a live paired reply. | [`local Android alerts are opt-in and only schedule a generic live-session reply notice`](../../../packages/mobile/tests/notifications.test.ts) |
| [MUS-SPEC-23-1022A](23-mobile.md#mus-spec-23-1022a) | An assistant reply can be shared only after the person presses Share, through the phone's native chooser. | [`a person can share an assistant reply through the native chooser`](../../../packages/mobile/tests/chat-v3.test.tsx) |
| [MUS-SPEC-23-1024A](23-mobile.md#mus-spec-23-1024a) | Restore a token for the same server and revoke it at sign out. | [`a hosted assistant session survives reopen and clears credentials on sign out`](../../../packages/mobile/tests/hosted-client.test.ts) |
| [MUS-SPEC-23-1024B](23-mobile.md#mus-spec-23-1024b) | Choose an assistant, read a previous message and send a follow-up to the same thread. | [`a returning phone opens server history and sends a follow-up without a desktop`](../../../packages/mobile/tests/hosted-screen.test.tsx) |
| [MUS-SPEC-23-1028A](23-mobile.md#mus-spec-23-1028a) | Keep the selected assistant and draft while changing available width or height. | [`a hosted draft survives cover, book, tabletop and iPad window changes`](../../../packages/mobile/tests/hosted-screen.test.tsx) |
| [MUS-SPEC-23-1029A](23-mobile.md#mus-spec-23-1029a) | Resize the list and inspector without squeezing the conversation out of the window. | [`compact split layouts keep side panes shrinkable at foldable cover widths`](../../../packages/mobile/tests/tablet.test.tsx) |
| [MUS-SPEC-23-1030B](23-mobile.md#mus-spec-23-1030b) | Position the two panes on opposite sides of an Android fold and account for the app header. | [`book and tabletop postures keep interactive content outside a separating fold`](../../../packages/mobile/tests/folding.test.ts) |
| [MUS-SPEC-23-1030A](23-mobile.md#mus-spec-23-1030a) | Keep both additions and deletions readable as a narrow window expands. | [`diff layout stays usable across cover, phone landscape and tablet widths`](../../../packages/mobile/tests/diff-screen.test.tsx) |
| [MUS-SPEC-23-1024C](23-mobile.md#mus-spec-23-1024c) | Reuse an unchanged timeline and download it only when its revision changes. | [`hosted assistant refresh checks the revision before downloading an unchanged timeline`](../../../packages/mobile/tests/hosted-client.test.ts) |
| [MUS-SPEC-23-1034A](23-mobile.md#mus-spec-23-1034a) | Resume the saved connection on an exact confirmed link and still allow a fresh pairing invitation. | [`recreating a paired activity reconnects instead of consuming its one-time link again`](../../../packages/mobile/tests/pair-screen.test.tsx) |
| [MUS-SPEC-23-1035A](23-mobile.md#mus-spec-23-1035a) | Reconnect in place and keep the unsent message. | [`a hosted retry keeps an unsent draft and removes the offline notice on recovery`](../../../packages/mobile/tests/hosted-screen.test.tsx) |
| [MUS-SPEC-23-1035B](23-mobile.md#mus-spec-23-1035b) | Remove private content and prompt for a fresh sign-in when the server revokes the session. | [`a revoked hosted session returns to sign-in without stale conversation data`](../../../packages/mobile/tests/hosted-screen.test.tsx) |
| [MUS-SPEC-23-1034B](23-mobile.md#mus-spec-23-1034b) | Refuse to repeat an unauthorized timeline request. | [`hosted refresh only falls back for an unsupported revision endpoint and surfaces auth failures`](../../../packages/mobile/tests/hosted-client.test.ts) |
| [MUS-SPEC-23-1036A](23-mobile.md#mus-spec-23-1036a) | Persist the authenticated computer name while retaining the phone identity. | [`a paired phone updates the host label on reconnect without replacing its keys`](../../../packages/mobile/tests/computer-link.test.ts) |
| [MUS-SPEC-23-1036B](23-mobile.md#mus-spec-23-1036b) | Show an unambiguous computer label and readable last-seen time. | [`settings distinguishes duplicate computer names and says just now for a fresh offline cache`](../../../packages/mobile/tests/computers-v3.test.tsx) |
| [MUS-SPEC-23-1232A](23-mobile.md#mus-spec-23-1232a) | An offline computer says when it was really last reached, saved across launches, or says unknown. | [`an offline computer says when it was really last reached, not when this app run first failed to connect`](../../../packages/mobile/tests/computer-last-seen.test.tsx) |
| [MUS-SPEC-23-1232B](23-mobile.md#mus-spec-23-1232b) | Two computers with one name get the end of their id on every screen. | [`two computers with one name are told apart on every screen, and a unique name stays plain`](../../../packages/mobile/tests/computer-last-seen.test.tsx) |
| [MUS-SPEC-23-1232C](23-mobile.md#mus-spec-23-1232c) | A live link's drop time is saved as last seen and cleared on reconnect. | [`the moment a live link drops is saved as last seen, and a reconnect clears it`](../../../packages/mobile/tests/computer-last-seen.test.tsx) |
| [MUS-SPEC-23-1275A](23-mobile.md#mus-spec-23-1275a) | A ticket on the phone lists its files with size and checksum, opens one through a one-use link, and shows too-large and removed files without an action. | [`a ticket lists its files with size and checksum, opens one through a one-use link, and shows too-large and removed files without an action`](../../../packages/mobile/tests/hosted-workspaces.test.tsx) |
| [MUS-SPEC-23-1275B](23-mobile.md#mus-spec-23-1275b) | A file that cannot be opened says so in plain words and nothing is opened. | [`a file that cannot be opened says so in plain words and nothing is opened`](../../../packages/mobile/tests/hosted-workspaces.test.tsx) |
| [MUS-SPEC-23-1275C](23-mobile.md#mus-spec-23-1275c) | A ticket with no files, or a server that cannot list them, shows no Files section and still shows its evidence. | [`a ticket with no files, or a server that cannot list them, shows no Files section and still shows evidence`](../../../packages/mobile/tests/hosted-workspaces.test.tsx) |
| [MUS-SPEC-23-1275D](23-mobile.md#mus-spec-23-1275d) | The phone reads a ticket's files from the existing outputs list, drops malformed rows, and builds a download link only on the signed-in server. | [`the phone reads a ticket's files from the existing outputs list, drops malformed rows, and builds a download link only on the signed-in server`](../../../packages/mobile/tests/hosted-client.test.ts) |
| [MUS-SPEC-23-1039A](23-mobile.md#mus-spec-23-1039a) | Render list text, markers, checked items, inline code and table cells in the active palette. | [`native release review lists and tables follow the active text palette`](../../../packages/mobile/tests/markdown.test.tsx) |
| [MUS-SPEC-23-1040A](23-mobile.md#mus-spec-23-1040a) | Open the matching GitHub page in the system handler and reject unsafe schemes. | [`pressing an inline PR opens the exact GitHub URL and rejects unsafe protocols`](../../../packages/mobile/tests/markdown.test.tsx) |
| [MUS-SPEC-23-1041A](23-mobile.md#mus-spec-23-1041a) | Switch between the named assistant and the existing phone destinations from a left sidebar. | [`the Chats sidebar opens the signed-in assistant and keeps navigation separate from projects`](../../../packages/mobile/tests/workspace-menu.test.tsx) |
| [MUS-SPEC-23-1041B](23-mobile.md#mus-spec-23-1041b) | Open a left drawer that fits the current window and can be dismissed. | [`workspace drawer opens with accessible content, closes from scrim or back, and tracks a left swipe`](../../../packages/mobile/tests/workspace-drawer.test.tsx) |
| [MUS-SPEC-23-1041C](23-mobile.md#mus-spec-23-1041c) | Open the chosen assistant by its stable ID. | [`a hosted assistant deep link opens the requested thread after restore, and only opens the sole assistant in quick access mode`](../../../packages/mobile/tests/hosted-screen.test.tsx) |
| [MUS-SPEC-23-1043D](23-mobile.md#mus-spec-23-1043d) | Use a scoped in-app review and open GitHub only on explicit request. | [`a phone opens a linked PR beside its chat without navigating away or losing the draft`](../../../packages/mobile/tests/chat-v3.test.tsx) |
| [MUS-SPEC-23-1043A](23-mobile.md#mus-spec-23-1043a) | Check the bound repository before reading the PR and reject other repositories. | [`a phone reads a pull request only through the chat folder repository`](../../../packages/agent-app/tests/mobile-326.test.ts) |
| [MUS-SPEC-23-1043B](23-mobile.md#mus-spec-23-1043b) | Inspect the PR, view changed files and close the pane while keeping chat mounted. | [`pull review pane loads a summary, switches files, refreshes and exposes close and external actions`](../../../packages/mobile/tests/pull-review-pane.test.tsx) |
| [MUS-SPEC-23-1043C](23-mobile.md#mus-spec-23-1043c) | Resolve the hosted folder with the signed-in session and refuse other repositories. | [`hosted pull review uses only the assistant bound folder and authenticated GitHub runtime`](../../../packages/mobile/tests/hosted-client.test.ts) |
| [MUS-SPEC-23-1045A](23-mobile.md#mus-spec-23-1045a) | Open the selected tool in one tap and keep direct access to the changed file list. | [`conversation tools open files, Git and terminal directly and keep the exact review count`](../../../packages/mobile/tests/thread-tools.test.tsx) |
| [MUS-SPEC-23-1045B](23-mobile.md#mus-spec-23-1045b) | Show each context label once and keep the full row accessible. | [`chat rows keep the title prominent, deduplicate repeated context and retain full accessible status`](../../../packages/mobile/tests/chats-screen.test.tsx) |
| [MUS-SPEC-23-1045C](23-mobile.md#mus-spec-23-1045c) | Clear local output without modifying the remote shell. | [`terminal presents a compact session header and clears only the local output`](../../../packages/mobile/tests/terminal-screen.test.tsx) |
| [MUS-SPEC-23-1025A](23-mobile.md#mus-spec-23-1025a) | Hosted workspace accepts a clean HTTPS origin, saves it separately from paired computers, opens it in the browser, and can be forgotten. | [`hosted workspace accepts only a clean HTTPS origin`](../../../packages/mobile/tests/hosted-workspace.test.ts) |
| [MUS-SPEC-23-1016B](23-mobile.md#mus-spec-23-1016b) | An acting phone can review the actual prompt and access before confirming. | [`an assistant routine shows its prompt and offers one decision on the phone`](../../../packages/mobile/tests/needs-you-screen.test.tsx) |
| [MUS-SPEC-23-1016A](23-mobile.md#mus-spec-23-1016a) | A phone can read pending assistant work but only acting access can decide. Replaying the decision is refused. | [`a phone reviews an assistant routine once with access rechecked`](../../../packages/agent-app/tests/wave2-automations.test.ts) |
| [MUS-SPEC-23-1009C](23-mobile.md#mus-spec-23-1009c) | Suppress alerts while reading the assistant. | [`a direct assistant reply alerts a connected phone outside its conversation without repeating inside it`](../../../packages/agent-app/tests/mobile-326.test.ts) |
| [MUS-SPEC-23-1013A](23-mobile.md#mus-spec-23-1013a) | The pairing screen carries the app mark. | [`the desktop mark identifies the phone pairing screen`](../../../packages/mobile/tests/computers-v3.test.tsx) |
| [MUS-SPEC-23-1010B](23-mobile.md#mus-spec-23-1010b) | The assistant has a name and a model without inheriting the selected coding folder. | [`creating a named assistant leaves the active folder out of the request`](../../../packages/mobile/tests/new-chat-screen.test.tsx) |
| [MUS-SPEC-23-1010A](23-mobile.md#mus-spec-23-1010a) | Name and assistant identity survive a turn and a new mobile connection without a folder or project. | [`a named assistant keeps its identity outside projects and folders across messages`](../../../packages/agent-app/tests/mobile-326.test.ts) |
| [MUS-SPEC-23-1011A](23-mobile.md#mus-spec-23-1011a) | Read-only and acting phones can inspect the last changed files and open the full review. | [`an ordinary reopened conversation opens the selected diff without losing the draft`](../../../packages/mobile/tests/chat-screen.test.tsx) |
| [MUS-SPEC-23-1009B](23-mobile.md#mus-spec-23-1009b) | The banner routes to the sending computer and disappears on opening. | [`a named reply opens its own computer and conversation`](../../../packages/mobile/tests/computers-v3.test.tsx) |
| [MUS-SPEC-23-1009A](23-mobile.md#mus-spec-23-1009a) | One encrypted alert reaches a connected phone without the reply text. Muted replies stay silent. | [`a reply outside the watched conversation sends metadata once and respects mute`](../../../packages/agent-app/tests/mobile-326.test.ts) |
| [MUS-SPEC-23-1005B](23-mobile.md#mus-spec-23-1005b) | Retry the selected computer without removing it or reconnecting other devices. | [`reconnect a single offline computer from phone settings`](../../../packages/mobile/tests/computers-v3.test.tsx) |
| [MUS-SPEC-23-1005A](23-mobile.md#mus-spec-23-1005a) | Choose Phone after enabling access and inspect pairing without unrelated server controls. | [`an enabled phone opens directly without browsing server settings`](../../../packages/agent-app/tests/phone-access-off-dom.tsx) |
| [MUS-SPEC-23-951B](23-mobile.md#mus-spec-23-951b) | Tasks load on demand with owner, status and run outcome. Opening a run uses its source computer. Conversations remain accessible. Expanding a project does not reload the list. No action request is sent. | [`Projects expands tasks on the selected computer and opens the run without dispatch`](../../../packages/mobile/tests/projects.test.tsx) |
| [MUS-SPEC-23-951A](23-mobile.md#mus-spec-23-951a) | The phone sees a project before its first conversation. A task run started on desktop opens on the phone. The response omits local paths and private task data. Archived projects are no longer available. | [`a read-only phone browses a local task and opens its latest run without starting work`](../../../packages/agent-app/tests/mobile-326.test.ts) |
| [MUS-SPEC-23-933B](23-mobile.md#mus-spec-23-933b) | The phone receives project identity on project chats only, without using a display name as a key. | [`a phone starts a new chat in a folder or project with the chosen provider and model, and it appears on the desktop`](../../../packages/agent-app/tests/mobile-326.test.ts) |
| [MUS-SPEC-23-933A](23-mobile.md#mus-spec-23-933a) | The phone groups live project chats by computer and project, excludes folders and opens the selected conversation with read-only access. | [`Projects opens the right computer and ignores folders with the same name`](../../../packages/mobile/tests/projects.test.tsx) |
| [MUS-SPEC-23-1A](23-mobile.md#mus-spec-23-1a) | A Pair a phone on the desktop returns a link; a phone pairing with it through the relay, once confirmed on the desktop, is listed by mobile.status as read-only and its hello reports read-only. | [`a phone pairs with the QR link through the relay and is listed read-only`](../../../packages/agent-app/tests/mobile-326.test.ts) |
| [MUS-SPEC-23-1B](23-mobile.md#mus-spec-23-1b) | Reusing a used code (told it was already used), using an expired code and using a wrong code all fail, and none of them adds a device. | [`a pairing code works once, expires, and a wrong code stores nothing`](../../../packages/agent-app/tests/mobile-326.test.ts) |
| [MUS-SPEC-23-1C](23-mobile.md#mus-spec-23-1c) | Revoke closes the phone's live session and its next connection with the saved record fails. | [`revoking a phone closes its session and refuses its next connection`](../../../packages/agent-app/tests/mobile-326.test.ts) |
| [MUS-SPEC-23-1D](23-mobile.md#mus-spec-23-1d) | Read-only phones can list chats and open one; send, steer, approve and answer are refused with a reason until access is set to act on the desktop. | [`a read-only phone can read but cannot send, steer or answer until the desktop allows it`](../../../packages/agent-app/tests/mobile-326.test.ts) |
| [MUS-SPEC-23-1E](23-mobile.md#mus-spec-23-1e) | When the computer has no secure storage, Pair a phone fails with a reason and no key file is written. | [`without secure storage pairing is refused and no key is written`](../../../packages/agent-app/tests/mobile-326.test.ts) |
| [MUS-SPEC-23-2A](23-mobile.md#mus-spec-23-2a) | The phone's chat list carries the chat and its status; opening the chat and starting a turn delivers the user message and the streaming reply as item events, in order. | [`a paired phone lists chats and watches a turn stream live`](../../../packages/agent-app/tests/mobile-326.test.ts) |
| [MUS-SPEC-23-2B](23-mobile.md#mus-spec-23-2b) | Send starts a turn from the phone; a second message while it runs steers the same turn. | [`a phone sends a message and steers the running turn`](../../../packages/agent-app/tests/mobile-326.test.ts) |
| [MUS-SPEC-23-2C](23-mobile.md#mus-spec-23-2c) | The phone approves an approval request and the run continues; approve for the whole session is refused from the phone. | [`a phone approves a request in place and the run continues; approve for session is refused`](../../../packages/agent-app/tests/mobile-326.test.ts) |
| [MUS-SPEC-23-2D](23-mobile.md#mus-spec-23-2d) | The phone answers a provider question and the agent receives the chosen option. | [`a phone answers a question and the agent receives the answer`](../../../packages/agent-app/tests/mobile-326.test.ts) |
| [MUS-SPEC-23-2E](23-mobile.md#mus-spec-23-2e) | needs.list returns pending approvals and questions across chats with the chat title, and empties when they are answered. | [`the needs-you feed lists pending approvals and questions across chats`](../../../packages/agent-app/tests/mobile-326.test.ts) |
| [MUS-SPEC-23-3A](23-mobile.md#mus-spec-23-3a) | No frame the relay forwards contains chat text, a chat title, a command or JSON. | [`the relay forwards only ciphertext: no chat text, title or command in any frame`](../../../packages/agent-app/tests/mobile-326.test.ts) |
| [MUS-SPEC-23-3B](23-mobile.md#mus-spec-23-3b) | Changing one byte of a frame, or sending an old frame again, fails decryption and closes the session without running the command. | [`a tampered or replayed frame is rejected and closes the session`](../../../packages/agent-app/tests/mobile-326.test.ts) |
| [MUS-SPEC-23-3C](23-mobile.md#mus-spec-23-3c) | Every mobile.* command, including confirm, reject, link, the LAN switch and reset, is desktop only on Muster Server, for every role. | [`phone pairing commands are desktop only on Muster Server, even for the owner`](../../../packages/server/tests/policy.test.ts) |
| [MUS-SPEC-23-4A](23-mobile.md#mus-spec-23-4a) | Pairing and a session between the phone's noble crypto and the desktop's Node crypto succeed both ways. | [`the phone crypto pairs and talks with the desktop crypto`](../../../packages/mobile/tests/crypto-interop.test.ts) |
| [MUS-SPEC-23-4B](23-mobile.md#mus-spec-23-4b) | A pasted pairing link pairs, shows the check code and stores the record only once the desktop confirms; a malformed link shows an error and stores nothing. | [`pairs from a pasted link and rejects a malformed one`](../../../packages/mobile/tests/pair-screen.test.tsx) |
| [MUS-SPEC-23-4C](23-mobile.md#mus-spec-23-4c) | Rows show the title, place and status; a chat waiting on the person shows a needs-you badge; a chats event updates the list. | [`lists chats with status and needs-you, and updates live`](../../../packages/mobile/tests/chats-screen.test.tsx) |
| [MUS-SPEC-23-4D](23-mobile.md#mus-spec-23-4d) | Item events grow the reply on screen; the composer sends when the chat is idle and steers while it runs. | [`streams a reply, sends when idle and steers while running`](../../../packages/mobile/tests/chat-screen.test.tsx) |
| [MUS-SPEC-23-4E](23-mobile.md#mus-spec-23-4e) | Approve and Decline on an approval card call approval.respond with accept or decline; a read-only phone shows the card without the buttons and says why. | [`approves or declines in place, and read-only hides the actions`](../../../packages/mobile/tests/chat-screen.test.tsx) |
| [MUS-SPEC-23-4F](23-mobile.md#mus-spec-23-4f) | The feed lists approvals and questions across chats; choosing an option on a question answers it from the feed. | [`the needs-you feed answers a question without opening the chat`](../../../packages/mobile/tests/needs-you-screen.test.tsx) |
| [MUS-SPEC-23-5A](23-mobile.md#mus-spec-23-5a) | Settings › Integrations › Phone shows a QR for the pairing link, a pending phone with its check code to add or reject, lists a paired phone as read-only with platform and key fingerprint and an access switch, and Revoke removes it. | [`Phone settings show the pairing QR, list the phone read-only, and revoke it`](../../../packages/agent-app/tests/mobile-settings-326-dom.tsx) |
| [MUS-SPEC-23-6A](23-mobile.md#mus-spec-23-6a) | The relay registers a route only after a fresh Ed25519 signature over its own nonce; a replayed or forged registration is refused and the live registration stays; a relay not started for tests records nothing. | [`the relay registers a route only for a fresh signature; a replayed or forged registration is refused and the live one stays`](../../../packages/agent-app/tests/mobile-326.test.ts) |
| [MUS-SPEC-23-6B](23-mobile.md#mus-spec-23-6b) | mobile.relay.set and the phone's link parser accept wss:// anywhere and ws:// only for loopback and private-network addresses. | [`a relay address must be wss:// except on loopback and private networks`](../../../packages/agent-app/tests/mobile-326.test.ts) |
| [MUS-SPEC-23-6C](23-mobile.md#mus-spec-23-6c) | Started without the test flag, the relay refuses a plain ws:// listener off loopback and serves wss:// when given a certificate. | [`the relay serves plain ws:// only on loopback unless it is a test relay, and wss:// with a certificate`](../../../packages/agent-app/tests/mobile-326.test.ts) |
| [MUS-SPEC-23-7A](23-mobile.md#mus-spec-23-7a) | After the handshake the phone and the desktop show the same 6-digit check code; the phone can do nothing and cannot reconnect until the desktop adds it; then it is listed with platform, paired-at and key fingerprint and a notice says a phone paired. | [`a new phone waits for the check code to be confirmed on the desktop and cannot act or reconnect until then`](../../../packages/agent-app/tests/mobile-326.test.ts) |
| [MUS-SPEC-23-7B](23-mobile.md#mus-spec-23-7b) | A second phone using a code another phone already took is told the code was used and to check the desktop list; rejecting the pending phone disconnects it and adds nothing. | [`a second phone using a taken code is told to check the desktop list, and the owner can reject the first`](../../../packages/agent-app/tests/mobile-326.test.ts) |
| [MUS-SPEC-23-7C](23-mobile.md#mus-spec-23-7c) | mobile.status carries the pairing expiry and the pending phone, never the code or the link; mobile.pair.link returns the link. | [`mobile.status never carries the pairing link or code`](../../../packages/agent-app/tests/mobile-326.test.ts) |
| [MUS-SPEC-23-8A](23-mobile.md#mus-spec-23-8a) | When the stored key exists but cannot be decrypted, pairing fails with a clear message and the key is left as it was; Reset phone access rotates the keys and route and clears the phones. | [`an unreadable phone key is refused, never replaced, and Reset phone access rotates it`](../../../packages/agent-app/tests/mobile-326.test.ts) |
| [MUS-SPEC-23-8B](23-mobile.md#mus-spec-23-8b) | Settings asks before resetting, then calls mobile.reset. | [`Reset phone access asks first, then rotates the keys`](../../../packages/agent-app/tests/mobile-settings-326-dom.tsx) |
| [MUS-SPEC-23-9A](23-mobile.md#mus-spec-23-9a) | A first message that does not decrypt closes with 4400 (bad frame); one that decrypts but whose phone key is not paired closes with 4403 (revoked). | [`a first message that does not decrypt closes with 4400, and only an unknown key closes with 4403`](../../../packages/agent-app/tests/mobile-326.test.ts) |
| [MUS-SPEC-23-9B](23-mobile.md#mus-spec-23-9b) | The app's link policy retries with backoff after a 4400 close and goes to the revoked state only after a 4403. | [`a 4400 close retries and only 4403 shows the phone as revoked`](../../../packages/mobile/tests/reconnect.test.ts) |
| [MUS-SPEC-23-10A](23-mobile.md#mus-spec-23-10a) | After the handshake alone the phone is not connected and its last-seen time is unchanged; its first valid encrypted request marks it connected and updates last-seen. | [`a phone counts as connected only after its first valid encrypted message`](../../../packages/agent-app/tests/mobile-326.test.ts) |
| [MUS-SPEC-23-10B](23-mobile.md#mus-spec-23-10b) | A connection that sends nothing is closed after the handshake timeout; connections beyond the pending cap are closed at once; six wrong codes close their own connections but the right code still pairs. | [`stalled handshakes time out, pending connections are capped, and wrong codes do not end the pairing`](../../../packages/agent-app/tests/mobile-326.test.ts) |
| [MUS-SPEC-23-10C](23-mobile.md#mus-spec-23-10c) | If a phone's access drops to read-only, or its session ends, while a request is in flight, the runtime command is not called. | [`access and the session are checked again right before the runtime command runs`](../../../packages/agent-app/tests/mobile-326.test.ts) |
| [MUS-SPEC-23-10D](23-mobile.md#mus-spec-23-10d) | A handshake message or transport message over 65,535 bytes throws without any decryption attempt. | [`frames over 65,535 bytes are refused before decrypting`](../../../packages/agent-app/tests/mobile-326.test.ts) |
| [MUS-SPEC-23-10E](23-mobile.md#mus-spec-23-10e) | Approval details reach the phone with the folder name instead of the working directory's full path, and changed files relative to it. | [`the phone gets folder names and relative file paths, never full paths`](../../../packages/agent-app/tests/mobile-326.test.ts) |
| [MUS-SPEC-23-10F](23-mobile.md#mus-spec-23-10f) | The relay closes a desktop that does not register in time and a socket that stops answering pings, and closes a phone that sends a message over 87,384 characters without forwarding it. | [`the relay closes unregistered and silent sockets and refuses oversized messages`](../../../packages/agent-app/tests/mobile-326.test.ts) |
| [MUS-SPEC-23-10G](23-mobile.md#mus-spec-23-10g) | The desktop completes the pairing handshake and seals and opens frames inside Electron, whose BoringSSL has no ChaCha20-Poly1305. | [`the desktop pairing handshake and frames work inside Electron, not only in Node`](../../../packages/agent-app/tests/mobile-326.test.ts) |
| [MUS-SPEC-23-10H](23-mobile.md#mus-spec-23-10h) | A recorded first session message sent again opens no lasting session: the desktop sends it no chat events, closes it after the handshake timeout, and counts it against the cap on unauthenticated connections. | [`a replayed first session message gets no chat events, is closed after the handshake timeout and counts against the cap`](../../../packages/agent-app/tests/mobile-326.test.ts) |
| [MUS-SPEC-23-11A](23-mobile.md#mus-spec-23-11a) | A read-only phone can neither list the new-chat options nor start a chat. An act phone gets folder and project names (no paths) and the desktop's providers and models; the chat it starts is on the desktop in that folder or project with the chosen provider and model, reaches the phone's list, and its first run uses that model. | [`a phone starts a new chat in a folder or project with the chosen provider and model, and it appears on the desktop`](../../../packages/agent-app/tests/mobile-326.test.ts) |
| [MUS-SPEC-23-11B](23-mobile.md#mus-spec-23-11b) | An unknown folder, an unknown provider or model, and a folder and project together are refused; a phone switched to read-only while the request reads the desktop's state is refused; in each case no chat is created. | [`starting a chat re-checks access right before it runs and refuses unknown places and models`](../../../packages/agent-app/tests/mobile-326.test.ts) |
| [MUS-SPEC-23-11C](23-mobile.md#mus-spec-23-11c) | The new chat sheet lists folders and projects, the provider's own models, and Start chat calls chat.create with the choices and opens the new chat; a read-only phone sees why and no Start chat. | [`the new chat sheet picks a folder or project, a provider and a model, and opens the chat it made`](../../../packages/mobile/tests/new-chat-screen.test.tsx) |
| [MUS-SPEC-23-12A](23-mobile.md#mus-spec-23-12a) | A PNG several chunks long, uploaded from the phone through the session, is staged as an image and reaches the agent as an image input, byte for byte; a text file is staged as a file and named in the prompt; the desktop's user message lists both. | [`a photo sent from the phone reaches the agent as an image, uploaded in chunks through the session`](../../../packages/agent-app/tests/mobile-326.test.ts) |
| [MUS-SPEC-23-12B](23-mobile.md#mus-spec-23-12b) | A read-only phone cannot upload. Over 20 MB, empty, out-of-order, over-long, past-the-end, short and wrong-hash uploads are refused, a refused chunk ends its upload, a non-image named .png is refused, a third upload at once is refused, a file the phone removes from its composer is discarded, and a file staged on the desktop can be neither sent nor removed from the phone; nothing else is staged or sent. | [`uploads over the size cap, out of order, oversized, short or with a wrong hash are refused and stage nothing`](../../../packages/agent-app/tests/mobile-326.test.ts) |
| [MUS-SPEC-23-12C](23-mobile.md#mus-spec-23-12c) | Attach › Photo uploads the picked photo in chunks, shows it in the composer, and Send carries its attachment id; the composer is cleared after sending. | [`attaches a photo from the composer, uploads it in chunks and sends it with the message`](../../../packages/mobile/tests/chat-screen.test.tsx) |
| [MUS-SPEC-23-13A](23-mobile.md#mus-spec-23-13a) | The pairing link carries the desktop's LAN addresses; pairing and a later session from the same network go direct and the relay forwards nothing; a dead LAN address or an impostor that closes as revoked falls back to the relay (and hello hands back the current addresses); turned off on the desktop, the link has no LAN addresses and the phone uses the relay. | [`on the same network the phone connects without the relay, and falls back to the relay when the LAN address fails`](../../../packages/agent-app/tests/mobile-326.test.ts) |
| [MUS-SPEC-23-13B](23-mobile.md#mus-spec-23-13b) | The LAN listener answers 101 only for this desktop's phone route with a literal-address Host and no foreign Origin (404 for other paths, 403 for a name or a foreign Origin); a read-only phone is refused over it as over the relay; nothing on its socket is plaintext; an unknown key closes 4403; an oversized message closes 1009; with phone access off nothing listens. | [`the LAN listener takes only this desktop’s route from a matching Host and Origin, runs the same handshake and access checks, and carries only ciphertext`](../../../packages/agent-app/tests/mobile-326.test.ts) |
| [MUS-SPEC-23-13C](23-mobile.md#mus-spec-23-13c) | Of a computer's interfaces only private IPv4 and unique-local IPv6 addresses are used (no loopback, public, link-local, carrier-grade NAT, container or VM bridge); the link parser keeps at most four private literal host:port entries and drops the rest. | [`the LAN listener binds only private-network addresses, and the link carries only those`](../../../packages/agent-app/tests/mobile-326.test.ts) |
| [MUS-SPEC-23-13D](23-mobile.md#mus-spec-23-13d) | Settings › Phone lists the LAN addresses and its switch calls mobile.lan.set to turn direct connections off. | [`Phone settings show the addresses phones reach directly on this network and turn it off`](../../../packages/agent-app/tests/mobile-settings-326-dom.tsx) |
| [MUS-SPEC-23-13E](23-mobile.md#mus-spec-23-13e) | A phone on the same network that stops reading is cut off once the data waiting for it passes the cap, instead of the desktop holding everything it sends; the listener keeps serving other phones. | [`a LAN phone that stops reading is cut off at the buffer cap instead of the desktop holding everything sent to it`](../../../packages/agent-app/tests/mobile-326.test.ts) |
| [MUS-SPEC-23-14A](23-mobile.md#mus-spec-23-14a) | While a pairing is in flight the scanner is hidden and the field and Pair button do nothing, so a second attempt never starts; the check code stays on screen with no error; when the attempt itself ends its error shows and pairing can start again. | [`a second scan or Pair press while pairing is in flight is ignored and never hides the check code`](../../../packages/mobile/tests/pair-screen.test.tsx) |
| [MUS-SPEC-23-14B](23-mobile.md#mus-spec-23-14b) | Every text on the pair screen and the camera prompt has at least 4.5:1 contrast with what is behind it, and the Allow camera and Pair buttons have edges of at least 3:1. | [`the pair screen text and the camera prompt meet WCAG AA contrast`](../../../packages/mobile/tests/pair-contrast.test.tsx) |
| [MUS-SPEC-23-14C](23-mobile.md#mus-spec-23-14c) | Opening muster://pair?… lands on the pair route with the link in the field, and pairing starts once with the parsed link. | [`a muster://pair deep link fills in the link and starts pairing`](../../../packages/mobile/tests/deep-link.test.tsx) |
| [MUS-SPEC-23-15A](23-mobile.md#mus-spec-23-15a) | A phone that opened a chat with deltas receives the streaming reply as numbered deltas that append text; the reply it rebuilds equals the desktop's, and the bytes the desktop sends per streamed piece stay bounded instead of growing with the reply. | [`a streaming reply reaches the phone as appended text, and the bytes per piece do not grow with the reply`](../../../packages/agent-app/tests/mobile-phase3-326.test.ts) |
| [MUS-SPEC-23-15B](23-mobile.md#mus-spec-23-15b) | The chat screen applies numbered deltas so only the changed row changes; a delta whose number skips one makes it reopen the chat and show the desktop's state; deltas that arrive before chat.open answers are applied after it; a new connection reopens the chat. | [`applies stream deltas in order, resyncs after a gap, and reopens the chat on a new connection`](../../../packages/mobile/tests/chat-stream.test.tsx) |
| [MUS-SPEC-23-16A](23-mobile.md#mus-spec-23-16a) | A chat of 2,000 items mounts only a window of rows at its end; while a reply streams by deltas only the streaming row renders again, and a new item renders only itself. | [`a 2,000-row chat mounts a window and streaming re-renders only the streaming row`](../../../packages/mobile/tests/chat-virtualized.test.tsx) |
| [MUS-SPEC-23-16B](23-mobile.md#mus-spec-23-16b) | Approve shows the card working and ignores a second tap, so approval.respond is called once; when it answers the card collapses to Approved with a success haptic; Decline gives a warning haptic; a failed answer brings the buttons back with the reason; the buttons are at least 44 points tall. | [`approve is sent once, settles to Approved with a haptic, and a failure brings the buttons back`](../../../packages/mobile/tests/approval-card.test.tsx) |
| [MUS-SPEC-23-16C](23-mobile.md#mus-spec-23-16c) | In Needs you, swiping an approval to the right approves it and swiping it to the left declines it, through approval.respond, for a phone that can act; a read-only phone's rows do not swipe. | [`swiping an approval right approves it and left declines it, and read-only rows do not swipe`](../../../packages/mobile/tests/needs-you-swipe.test.tsx) |
| [MUS-SPEC-23-16D](23-mobile.md#mus-spec-23-16d) | With the phone set to light the chats screen paints the light palette and with it set to dark the dark palette (the desktop's tokens), and the chat rows show the place and status in the approved layout. | [`the chats screen follows the phone’s light or dark setting`](../../../packages/mobile/tests/theme.test.tsx) |
| [MUS-SPEC-23-17A](23-mobile.md#mus-spec-23-17a) | The heartbeat pings the desktop every 15 seconds and on demand (when the app comes back to the foreground); a ping that gets no answer within 5 seconds, or a closed link, reports the link dead once; any answer, even a refusal from an older desktop, counts as alive; stopping it ends the pings. | [`the heartbeat reports a silent link dead once, counts any answer as alive, and checks at once on demand`](../../../packages/mobile/tests/heartbeat.test.ts) |
| [MUS-SPEC-23-17B](23-mobile.md#mus-spec-23-17b) | ping is answered for a read-only phone without touching the runtime, and the phone counts as seen. | [`the desktop answers a read-only phone’s ping`](../../../packages/agent-app/tests/mobile-phase3-326.test.ts) |
| [MUS-SPEC-23-18A](23-mobile.md#mus-spec-23-18a) | Tool, assistant and reasoning rows reach the phone with paths inside the chat's folder made relative, the folder itself named by its name, and other home-directory paths starting with ~; the approval command is left exactly as it will run. | [`tool and assistant rows reach the phone without absolute paths`](../../../packages/agent-app/tests/mobile-phase3-326.test.ts) |
| [MUS-SPEC-23-18B](23-mobile.md#mus-spec-23-18b) | Requests from one phone beyond the cap on requests in flight are refused at once with a reason, the session stays open, and the held requests finish when they are released. | [`a phone’s requests beyond the in-flight cap are refused and the session stays open`](../../../packages/agent-app/tests/mobile-phase3-326.test.ts) |
| [MUS-SPEC-23-18C](23-mobile.md#mus-spec-23-18c) | A frame from the phone larger than 1 MB, even split into allowed Noise messages, closes the session before it is parsed; a normal upload chunk and a 100,000-character message still go through. | [`a frame from the phone over 1 MB closes the session, and normal requests still fit`](../../../packages/agent-app/tests/mobile-phase3-326.test.ts) |
| [MUS-SPEC-23-18D](23-mobile.md#mus-spec-23-18d) | When the phone is revoked after upload.finish started staging its file, the staged file is discarded and nothing is left in the chat. | [`revoking a phone while its upload is being staged discards the file`](../../../packages/agent-app/tests/mobile-phase3-326.test.ts) |
| [MUS-SPEC-23-19A](23-mobile.md#mus-spec-23-19a) | Both records load with their own keys and the first stays unchanged when the second is saved. The switcher lists each computer with its connection (LAN, Relay) and access (Can act, Read only). Choosing Build box shows only its chats and its name in the computer pill; Show all lists the chats of both, each labelled with its computer. Removing Studio Mac leaves Build box’s record and keys as they were. | [`two computers are paired side by side, the switcher shows each one’s status, and Chats shows one computer or all`](../../../packages/mobile/tests/computers.test.tsx) |
| [MUS-SPEC-23-19B](23-mobile.md#mus-spec-23-19b) | The link reads LAN once connected, Reconnecting right after the close and still at 2 seconds, Offline after 3 seconds down, Relay once the next attempt connects, and Revoked after the revoked close, with no further attempt. | [`a computer’s link reads LAN, Relay, Reconnecting and Offline, and turns Offline only after 3 seconds down`](../../../packages/mobile/tests/computer-link.test.ts) |
| [MUS-SPEC-23-20A](23-mobile.md#mus-spec-23-20a) | Chats lists the cached chats, the running one reading Was running. A banner says Offline with the last update time and the computer’s name, and Retry asks the link to connect. The chat shows its cached items and the same banner. | [`with no connection the chats and the open chat come from the cache, with a calm banner, Retry and was running`](../../../packages/mobile/tests/offline.test.tsx) |
| [MUS-SPEC-23-20B](23-mobile.md#mus-spec-23-20b) | Both messages show as waiting to send and are stored in the outbox. On the first reconnect the first send fails as closed and nothing more is sent; on the second, chat.send is called for both, in order, with the same request ids as before (the computer keeps one run per request id, so each message runs at most once), and the outbox is empty. The approval card offline shows no Approve or Decline and says it can be answered when the computer is back. | [`messages written offline are queued, go out in order once on reconnect, and approvals are never queued`](../../../packages/mobile/tests/outbox.test.tsx) |
| [MUS-SPEC-23-20C](23-mobile.md#mus-spec-23-20c) | After the revoke nothing of the first computer is left in any table and the second computer’s rows are all still there. After unpairing the second, the cache is empty. | [`a revoked computer’s cached chats, items, needs and outbox are wiped and another computer’s stay`](../../../packages/mobile/tests/offline-wipe.test.ts) |
| [MUS-SPEC-23-21A](23-mobile.md#mus-spec-23-21a) | The prose goes to the native Markdown view with the GitHub flavour. The code block shows each line with its number and the language; Copy puts the code on the clipboard, shows Copied and gives a light haptic. The Mermaid and chart blocks show as cards with their reserved height before anything renders, and pressing one opens it full screen. | [`a reply renders prose as Markdown, code with line numbers and Copy, and diagrams as cards that open full screen`](../../../packages/mobile/tests/markdown.test.tsx) |
| [MUS-SPEC-23-21B](23-mobile.md#mus-spec-23-21b) | The unclosed fence shows as a code block with the lines so far. While it grows, the first paragraph does not render again. Closing it keeps the code block and the new paragraph shows after it. | [`while a reply streams only its last block re-renders, and an unclosed fence shows as code`](../../../packages/mobile/tests/markdown.test.tsx) |
| [MUS-SPEC-23-22A](23-mobile.md#mus-spec-23-22a) | The widths classify as compact, medium, medium and expanded. At 1194 the sidebar lists the chats, the chat column is at most 760 points wide and the inspector shows; opening a chat shows it in the column; collapsing hides the sidebar and keeps the chat. At 390 the shell shows the phone layout. app.json allows every orientation. | [`width classes pick the layout, and an expanded window shows the sidebar, a capped chat column and the inspector`](../../../packages/mobile/tests/tablet.test.tsx) |
| [MUS-SPEC-23-23A](23-mobile.md#mus-spec-23-23a) | All three sessions rebuild the reply exactly. The scrubber reads under three times the reply’s length in total (each new piece about twice, not the whole reply per piece and not once per session; before this change it read about thirty times). The unwatched chat’s stream costs no scrubbing at all. | [`a streaming reply is mapped once per change for every phone watching, and not at all when none watches`](../../../packages/agent-app/tests/mobile-phase3-326.test.ts) |
| [MUS-SPEC-23-23B](23-mobile.md#mus-spec-23-23b) | The phone receives remove ops for the deleted rows in the next numbered delta, and applying the deltas gives exactly the desktop’s timeline; chat.open is not called again. | [`a message replaced on the desktop is removed from the phone without reopening the chat`](../../../packages/agent-app/tests/mobile-phase3-326.test.ts) |
| [MUS-SPEC-23-23C](23-mobile.md#mus-spec-23-23c) | The removed item is gone from the screen, the other two stay, and chat.open is not called again. | [`a remove op takes the row off the chat screen`](../../../packages/mobile/tests/chat-stream.test.tsx) |
| [MUS-SPEC-23-23D](23-mobile.md#mus-spec-23-23d) | Every delta for the reply is an append or a status change, never the whole item. The phone’s text is the reply’s first 65,536 characters followed by a note that the rest is on the computer, and the finished status reaches the phone. | [`a reply that grows past the phone’s item cap is sent as appends and says the rest is on the computer`](../../../packages/agent-app/tests/mobile-phase3-326.test.ts) |
| [MUS-SPEC-23-23E](23-mobile.md#mus-spec-23-23e) | Sending the same chat.send again with its request id, while the turn runs and after it ends, answers with the first run id and no error, and the chat has the message once; a steer sent again with its request id answers steered and reaches the agent once. | [`a message or steer the computer already took is answered as sent when the phone sends it again`](../../../packages/agent-app/tests/mobile-phase3-326.test.ts) |
| [MUS-SPEC-23-24A](23-mobile.md#mus-spec-23-24a) | Primary and secondary text are at least 7:1 and 4.5:1 on every surface in both palettes, the label on the filled accent is at least 4.5:1, and amber, green, red and the accent are at least 3:1 on the canvas. No type style is under 12 points, chat prose is 17 on 26, and code is 13 on 21. The snappy, gentle and bouncy springs have damping, mass and stiffness 26/0.7/330, 20/1/180 and 14/0.8/260; with Reduce Motion on, each is a 150 ms crossfade instead. | [`the v3 palettes keep text readable, the type never goes under 12 and Reduce Motion turns springs into a crossfade`](../../../packages/mobile/tests/v3-tokens.test.tsx) |
| [MUS-SPEC-23-24B](23-mobile.md#mus-spec-23-24b) | There are no filter chips. Active lists the running and the waiting chat, Earlier the failed and the finished one; each row shows its title and one line of what it is doing (the waiting one says Needs you, the failed one Failed) with a status glyph that names its state for screen readers. After the event the chat that started running is under Active and the phone gives one selection haptic. | [`chats show as two-line rows in Active and Earlier, and a chat that starts running moves into Active with a tick`](../../../packages/mobile/tests/chats-v3.test.tsx) |
| [MUS-SPEC-23-24C](23-mobile.md#mus-spec-23-24c) | The reasoning and tool rows are one capsule reading Working and 4 steps, not four rows; opening it lists each step. The live line under the reply names the running tool, and the reply ends with the accent caret. After the turn ends the live line is gone, the caret is gone, the capsule reads Worked with its duration and 4 steps, and a summary card says the run finished, 1 file changed, with Review; the phone gives one success haptic. | [`a turn’s steps fold into one capsule, the live line names the running step, and a finished run shows its summary`](../../../packages/mobile/tests/chat-v3.test.tsx) |
| [MUS-SPEC-23-24D](23-mobile.md#mus-spec-23-24d) | With an empty field the composer shows Stop (with its moving ring) and no floating Working pill; pressing it calls chat.stop for the chat and gives a light haptic. With text typed it shows Steer and the hint that the message goes to the running turn. | [`while a turn runs Send becomes Stop, and Stop stops the turn on the computer with a light tap`](../../../packages/mobile/tests/chat-v3.test.tsx) |
| [MUS-SPEC-23-24E](23-mobile.md#mus-spec-23-24e) | Focusing the composer does not open attachments. Attach toggles Photo, Camera and File. The model and send controls stay together. | [`the composer opens attachments on demand and keeps the model with send`](../../../packages/mobile/tests/chat-v3.test.tsx) |
| [MUS-SPEC-23-24Q](23-mobile.md#mus-spec-23-24q) | Long work labels shrink inside the capsule while the step count remains visible. | [`long work labels stay inside the mobile capsule and keep the step count visible`](../../../packages/mobile/tests/chat-v3.test.tsx) |
| [MUS-SPEC-23-24F](23-mobile.md#mus-spec-23-24f) | The card’s title is the question Run this command?, then the command in a code well, then the reason; Approve is the one filled action and Decline is plain; one quiet line says approving for the whole chat is a desktop setting. Pressing Approve calls approval.respond with accept and settles into an Approved receipt with a success haptic. The watch-only card keeps its question and command but has no buttons and says where to answer it. | [`an approval reads as its question, the command, one line of why and one filled Approve, and a watch-only phone is told where to answer`](../../../packages/mobile/tests/approval-v3.test.tsx) |
| [MUS-SPEC-23-24G](23-mobile.md#mus-spec-23-24g) | The header counts 1 waiting before. After the answer the screen shows All clear, the answered request as a receipt under Just answered, and exactly one success haptic for the moment. | [`answering the last request shows All clear with one success haptic`](../../../packages/mobile/tests/needs-you-v3.test.tsx) |
| [MUS-SPEC-23-24H](23-mobile.md#mus-spec-23-24h) | Four tabs show with Chats selected and a badge of 2 on Needs you; search is a separate button. Pressing Needs you goes to that tab with a selection haptic; pressing search opens Chats with its search field. | [`the glass tab bar shows four tabs and the Needs you count, with search as its own circle`](../../../packages/mobile/tests/tabbar.test.tsx) |
| [MUS-SPEC-23-24I](23-mobile.md#mus-spec-23-24i) | In the switcher and in Settings the watch-only computer carries an eye described as Watch only and the other carries none, and neither shows an access pill. After pairing the screen shows the paired moment: Paired with the computer’s name, that nobody in between can read what passes, and a Continue action, with a success haptic. | [`a watch-only computer carries an eye in the switcher and Settings, and pairing ends on the paired moment`](../../../packages/mobile/tests/computers-v3.test.tsx) |
| [MUS-SPEC-23-24J](23-mobile.md#mus-spec-23-24j) | changes.list names the turn and lists both files by folder-relative path with their added and removed counts, both to review. The diff of src/store.ts has one hunk named after the function it is in, its removed line marked removed with no number, its added line marked added with its new line number, context lines around them, the changed words marked on both lines, and its code split into coloured tokens from a palette with a dark and a light colour. Nothing in either answer holds the folder’s absolute path. README.md is refused as not one of the turn’s changes. | [`a phone lists a chat’s changed files and reads a highlighted diff with function-named hunks`](../../../packages/agent-app/tests/mobile-phase5-326.test.ts) |
| [MUS-SPEC-23-24K](23-mobile.md#mus-spec-23-24k) | Every page holds at most 400 lines and names where the next starts; the pages together hold all 5,000 lines once, in order. Each page answers in under 1,500 ms, and every ping sent meanwhile answers in under 500 ms. | [`a 5,000-line diff comes in pages without holding up the desktop`](../../../packages/agent-app/tests/mobile-phase5-326.test.ts) |
| [MUS-SPEC-23-24L](23-mobile.md#mus-spec-23-24l) | The read-only calls are refused as read only and nothing changes on disk or in the review marks. Keep marks src/key.ts kept on the desktop and changes.list then shows it kept. Undoing the hunk puts src/store.ts back to its text before the turn byte for byte. The undo with the old hash answers stale and leaves the file as written. The undo held while the phone was revoked fails and leaves the file as it was. | [`keep and undo use the desktop’s review commands; a read-only phone, a stale hash or a revoke mid-action changes nothing`](../../../packages/agent-app/tests/mobile-phase5-326.test.ts) |
| [MUS-SPEC-23-24M](23-mobile.md#mus-spec-23-24m) | The read-only call is refused and the turn keeps running; with act the turn stops and the chat is no longer running. | [`a phone that can act stops a running turn, and a read-only one can’t`](../../../packages/agent-app/tests/mobile-phase5-326.test.ts) |
| [MUS-SPEC-23-24N](23-mobile.md#mus-spec-23-24n) | The ring and the header say 1 of 3 kept. Files to review show their counts and the kept one says Kept. Swiping right calls changes.keep with the whole file; swiping left calls changes.undo with the file’s hash, and each row then says Kept or Undone. Read-only shows the files and the ring but no Keep all or Undo all, and swipes do nothing. | [`the changes screen shows the review ring and files, keeps and undoes by swipe, and hides actions when read only`](../../../packages/mobile/tests/changes-screen.test.tsx) |
| [MUS-SPEC-23-24O](23-mobile.md#mus-spec-23-24o) | Each hunk has a pill named in its function, removed lines have no number and added lines their new number, and the toolbar reads 1 of 2. Keep calls changes.keep with the focused hunk and folds it into a Kept pill; next moves to 2 of 2 and Undo calls changes.undo with that hunk. The 5,000-line file renders its first page with only a window of rows mounted and asks for the next page only as the reader nears the end, until it has all 5,000 lines. | [`the diff shows function-named hunks with one gutter, keeps and undoes from the toolbar and pages a 5,000-line file`](../../../packages/mobile/tests/diff-screen.test.tsx) |
| [MUS-SPEC-23-24P](23-mobile.md#mus-spec-23-24p) | At 390 the diff is inline (one column). At 844 it is split: the removed line on the left with its old number and the added line on the right with its new number, in the same row. | [`landscape and tablet widths show the diff side by side`](../../../packages/mobile/tests/diff-screen.test.tsx) |
| [MUS-SPEC-23-25A](23-mobile.md#mus-spec-23-25a) | With default settings, Settings › Integrations has no Phone section, never asks for phone status, and searching Settings for "phone" or "pair" does not lead to Integrations; with phone access on, the section and its search terms are back. | [`Settings has no Phone section until phone access is turned on`](../../../packages/agent-app/tests/phone-access-off-dom.tsx) |
| [MUS-SPEC-23-25B](23-mobile.md#mus-spec-23-25b) | With a relay saved, a paired phone on record and default settings, the runtime starts no relay link and no same-network listener, and pairing commands refuse with a plain sentence; the phone's record stays; turning phone access on starts the listener. | [`phone access off by default: no relay link, no same-network listener, pairing refused, records kept`](../../../packages/agent-app/tests/phone-access-off.test.ts) |
| [MUS-SPEC-23-26A](23-mobile.md#mus-spec-23-26a) | The first answer names the folder by its name, lists src before README.md, and marks src as holding 2 changes. The second lists key.ts as added, store.ts as modified and types.ts unchanged, each with its folder-relative path. Neither answer holds the folder’s absolute path, and a read-only phone is allowed to read. | [`a phone browses the chat’s folder one level at a time with each file’s Git state`](../../../packages/agent-app/tests/mobile-phase6-326.test.ts) |
| [MUS-SPEC-23-26B](23-mobile.md#mus-spec-23-26b) | The first page holds lines 1 to 400 split into coloured tokens from a palette of [dark, light] pairs, says 1,000 lines in total and names 400 as where the next page starts; the next page starts at line 401. The query answers the match lines 9, 499 and 989 (counted from 0). | [`a phone reads a file highlighted, in pages, and finds the lines that match`](../../../packages/agent-app/tests/mobile-phase6-326.test.ts) |
| [MUS-SPEC-23-26C](23-mobile.md#mus-spec-23-26c) | Every path out of the folder is refused, no answer holds the secret’s text or the folder’s absolute path, and the link entries are not listed. The binary file answers binary with no lines and the large file answers too large with no lines. | [`paths stay inside the chat’s folder, and binary and large files are named, not sent`](../../../packages/agent-app/tests/mobile-phase6-326.test.ts) |
| [MUS-SPEC-23-26D](23-mobile.md#mus-spec-23-26d) | The title is atlas-api and src shows 2 modified. Pressing src asks files.list for src, the title becomes src and the subtitle reads atlas-api › src. Changed lists the two changed files with Modified and Added in words. Recent and the Opened recently cards show the file opened before. | [`the files screen drills down one folder at a time and filters to changed and recent files`](../../../packages/mobile/tests/files-screen.test.tsx) |
| [MUS-SPEC-23-26E](23-mobile.md#mus-spec-23-26e) | Each line shows its number. Find calls files.read with the query and reads 1 of 2, then 2 of 2 after next. Wrap off and a larger text size change the code style. Show diff and Ask about this call their handlers with the file’s path. The binary file says to open it on Studio Mac and shows no lines. | [`the file viewer numbers lines, finds with a count, wraps, sizes text and opens the diff or the chat`](../../../packages/mobile/tests/file-viewer.test.tsx) |
| [MUS-SPEC-23-26F](23-mobile.md#mus-spec-23-26f) | The answer names the branch, its upstream, 1 ahead and 0 behind, and lists src/key.ts as added and src/store.ts as modified. Its message has the chat’s title as the subject and the first paragraph of the reply as the body. Nothing in the answer holds the token, the remote address or the folder’s absolute path. | [`a phone reads the branch, the files to commit and the agent’s message, and never the remote’s token`](../../../packages/agent-app/tests/mobile-phase6-326.test.ts) |
| [MUS-SPEC-23-26G](23-mobile.md#mus-spec-23-26g) | The read-only call is refused as read only and the revoked one fails; neither makes a commit. The old revision is refused and makes no commit. The last commit holds only src/key.ts with the given message, src/store.ts stays modified and uncommitted, the push lands in the bare repository, and the answer says pushed with 0 ahead. | [`commit and push run on the desktop with only the chosen files; read-only, a revoke mid-commit or an old revision commit nothing`](../../../packages/agent-app/tests/mobile-phase6-326.test.ts) |
| [MUS-SPEC-23-26H](23-mobile.md#mus-spec-23-26h) | git.branches lists both local branches with the current one marked, the remote branch, and how many uncommitted files move with a switch. Each switch lands on the named branch, the remote one as a local branch tracking it. While the turn runs the switch first stops the turn, then switches, and answers that the agent was paused. | [`switching branches finds, creates and checks out remote branches, and pauses a running agent first`](../../../packages/agent-app/tests/mobile-phase6-326.test.ts) |
| [MUS-SPEC-23-26I](23-mobile.md#mus-spec-23-26i) | The draft gives the head, the base and the title and holds no token. The read-only create is refused and reaches no GitHub command. The create calls the desktop’s github.pr.create for the chat’s folder with the title, description, draft and push, then github.pr.requestReview with the reviewer, and answers the pull request’s number and address. | [`a pull request opens through the desktop’s own GitHub commands, only with act and with no token sent`](../../../packages/agent-app/tests/mobile-phase6-326.test.ts) |
| [MUS-SPEC-23-26J](23-mobile.md#mus-spec-23-26j) | The branch line reads feat/session-streams and 2 ahead, To commit reads 3 of 3 and then 2 of 3, and the message shows Written by the agent. Commit and push calls git.commit with the revision, the two ticked paths, the edited message and push. Read-only shows the files and the message but no Commit buttons. | [`source control chooses files, edits the agent’s message and commits and pushes, and hides commit when read only`](../../../packages/mobile/tests/source-control.test.tsx) |
| [MUS-SPEC-23-26K](23-mobile.md#mus-spec-23-26k) | The sheet says 2 uncommitted files move with you and that the agent pauses first. Typing filters the list and offers Create “fix”, which calls git.switch with create. Pressing the remote branch calls git.switch with remote. The pull request sheet reads head into base, and Open pull request calls pr.create with the title, the description, draft and the reviewer. | [`the branch sheet finds, creates and switches, and the pull request sheet opens a draft with reviewers`](../../../packages/mobile/tests/branch-and-pr.test.tsx) |
| [MUS-SPEC-23-26L](23-mobile.md#mus-spec-23-26l) | terminal.list names both terminals by title with their status. terminal.open answers what the terminal printed so far, and the printed line reaches the phone as a terminal event for that terminal. The read-only input is refused and reaches no terminal. With act the input reaches the desktop’s terminal exactly. The input held while the phone was revoked fails and reaches no terminal. | [`a phone watches the chat’s terminals and types into one only with act`](../../../packages/agent-app/tests/mobile-terminal-326.test.ts) |
| [MUS-SPEC-23-26M](23-mobile.md#mus-spec-23-26m) | The phone receives at most 1 MB of terminal output in total, a note that says how much was skipped, and the last line. Every ping answers in under 500 ms. | [`a runaway terminal is capped and coalesced before it reaches the phone`](../../../packages/agent-app/tests/mobile-terminal-326.test.ts) |
| [MUS-SPEC-23-952A](23-mobile.md#mus-spec-23-952a) | A selected mobile commit preserves other staged changes. | [`a phone commit preserves a partially staged file on the desktop`](../../../packages/agent-app/tests/mobile-phase6-326.test.ts) |
| [MUS-SPEC-23-26O](23-mobile.md#mus-spec-23-26o) | A terminal switch or downgrade keeps output and controls scoped. | [`terminal output stays with its tab and a downgrade removes input`](../../../packages/mobile/tests/terminal-screen.test.tsx) |
| [MUS-SPEC-23-26N](23-mobile.md#mus-spec-23-26n) | Both terminals show as tabs and the first is open. The earlier output and the emitted output show without their colour codes. Ctrl then c sends the control character 0x03; tab sends a tab and up the arrow’s escape sequence; ls sends ls and a return. The second tab calls terminal.open for it. Read-only shows the output but no key row and no input line. | [`the terminal shows live output in tabs and sends keys with a ctrl latch, and only watches when read only`](../../../packages/mobile/tests/terminal-screen.test.tsx) |
| [MUS-SPEC-23-989C](23-mobile.md#mus-spec-23-989c) | Reject stale decisions over the phone link. | [`a paired project decision clears even when the initial attention snapshot was late`](../../../packages/agent-app/tests/mobile-326.test.ts) |
| [MUS-SPEC-23-989D](23-mobile.md#mus-spec-23-989d) | Custom answers survive transport errors. | [`a custom phone answer is sent once until a reply arrives and can retry a failed send`](../../../packages/mobile/tests/needs-you-screen.test.tsx) |
| [MUS-SPEC-23-991C](23-mobile.md#mus-spec-23-991c) | Preserve numeric line scales on mobile. | [`a mobile line chart respects uneven numeric intervals and keeps negative values available in its table`](../../../packages/mobile/tests/markdown.test.tsx) |
| [MUS-SPEC-23-1002A](23-mobile.md#mus-spec-23-1002a) | The computer checks access and returns two named replies once across retries. | [`a paired phone addresses two agents with one delivery per recipient`](../../../packages/agent-app/tests/mobile-326.test.ts) |
| [MUS-SPEC-23-1002B](23-mobile.md#mus-spec-23-1002b) | The picker addresses only selected agents and attribution survives in the conversation. | [`the project composer tags agents and shows named replies`](../../../packages/mobile/tests/chat-screen.test.tsx) |
| [MUS-SPEC-23-1002C](23-mobile.md#mus-spec-23-1002c) | Group messages stay addressed after reconnect. | [`offline mentions keep their recipients and retry with one request id`](../../../packages/mobile/tests/outbox.test.tsx) |
| [MUS-SPEC-23-991A](23-mobile.md#mus-spec-23-991a) | Bars are proportional including zero and the table and source preserve every value. | [`mobile bar comparisons render the actual data and open the full table after the fence closes`](../../../packages/mobile/tests/markdown.test.tsx) |
| [MUS-SPEC-23-991B](23-mobile.md#mus-spec-23-991b) | Both branch labels, destinations and the return step remain visible. Unsupported syntax keeps its original text. | [`mobile workflow shows both outcomes and the retry destination without changing unsupported sources`](../../../packages/mobile/tests/markdown.test.tsx) |
| [MUS-SPEC-23-989A](23-mobile.md#mus-spec-23-989a) | The live run only displays its own requests and respects access changes. Resolving a request refreshes the task. | [`project decisions use only the selected computer and current run and refresh after approval`](../../../packages/mobile/tests/projects.test.tsx) |
| [MUS-SPEC-23-989B](23-mobile.md#mus-spec-23-989b) | Only the current connection and latest event can supply actionable requests. | [`a late initial list cannot restore an answered request or carry access to a new connection`](../../../packages/mobile/tests/needs-you-screen.test.tsx) |
| [MUS-SPEC-23-966A](23-mobile.md#mus-spec-23-966a) | Only the new file and current connection supply the visible status and content. | [`navigating during a read and reconnecting never displays a previous file`](../../../packages/mobile/tests/file-viewer.test.tsx) |
| [MUS-SPEC-23-966B](23-mobile.md#mus-spec-23-966b) | The last search wins, capped counts show a plus, and clearing disables navigation. | [`Find keeps only the latest results and indicates capped counts`](../../../packages/mobile/tests/file-viewer.test.tsx) |
| [MUS-SPEC-23-966C](23-mobile.md#mus-spec-23-966c) | The same file opens without the stale error or a second navigation. | [`a phone can retry an interrupted read without leaving the file`](../../../packages/mobile/tests/file-viewer.test.tsx) |
| [MUS-SPEC-23-1228A](23-mobile.md#mus-spec-23-1228a) | a workspace ticket keeps the server id and carries the same human key as the desktop and the CLI | [`a workspace ticket keeps the server id and carries the same human key as the desktop and the CLI`](../../../packages/mobile/tests/hosted-client.test.ts) |
| [MUS-SPEC-23-1228B](23-mobile.md#mus-spec-23-1228b) | a workspace ticket row shows its key so it can be named across chat, board and CLI | [`a workspace ticket row shows its key so it can be named across chat, board and CLI`](../../../packages/mobile/tests/hosted-workspaces.test.tsx) |
| [MUS-SPEC-23-1228C](23-mobile.md#mus-spec-23-1228c) | a ticket deep link opens only a ticket in the person’s own list and says the same thing for every other id | [`a ticket deep link opens only a ticket in the person’s own list and says the same thing for every other id`](../../../packages/mobile/tests/hosted-workspaces.test.tsx) |
| [MUS-SPEC-23-1231A](23-mobile.md#mus-spec-23-1231a) | The body is generic and the data holds only the two opaque ids; the tap resolves to that chat on that computer. | [`a reply alert carries two opaque ids and a generic body, and a tap opens exactly that reply`](../../../packages/mobile/tests/alert-link-1228.test.ts) |
| [MUS-SPEC-23-1231B](23-mobile.md#mus-spec-23-1231b) | Nothing opens for an unpaired or revoked computer or malformed data, and unsafe ids produce an alert without a link. | [`an alert opens nothing on a computer this phone is not paired with, a revoked one, or with malformed data`](../../../packages/mobile/tests/alert-link-1228.test.ts) |
| [MUS-SPEC-23-1301A](23-mobile.md#mus-spec-23-1301a) | every ticket state has its own tone, a plain text label and a group, and review is the person’s only when the server says so | [`every ticket state has its own tone, a plain text label and a group, and review is the person’s only when the server says so`](../../../packages/mobile/tests/workspace-phone-1301.test.tsx) |
| [MUS-SPEC-23-1301B](23-mobile.md#mus-spec-23-1301b) | tickets are grouped by what they need from the person, in reading order, and empty groups are not drawn | [`tickets are grouped by what they need from the person, in reading order, and empty groups are not drawn`](../../../packages/mobile/tests/workspace-phone-1301.test.tsx) |
| [MUS-SPEC-23-1301C](23-mobile.md#mus-spec-23-1301c) | the progress strip counts only what the server returned and shows agent cost only when agents were reported | [`the progress strip counts only what the server returned and shows agent cost only when agents were reported`](../../../packages/mobile/tests/workspace-phone-1301.test.tsx) |
| [MUS-SPEC-23-1301D](23-mobile.md#mus-spec-23-1301d) | the phone shows each state in words beside its dot, groups with counts, and the progress strip, and never an engine name or a Runs page | [`the phone shows each state in words beside its dot, groups with counts, and the progress strip, and never an engine name or a Runs page`](../../../packages/mobile/tests/workspace-phone-1301.test.tsx) |
| [MUS-SPEC-23-1301E](23-mobile.md#mus-spec-23-1301e) | an open ticket shows what was asked, who holds it and what it waits on, from the server’s own fields | [`an open ticket shows what was asked, who holds it and what it waits on, from the server’s own fields`](../../../packages/mobile/tests/workspace-phone-1301.test.tsx) |
| [MUS-SPEC-23-1301F](23-mobile.md#mus-spec-23-1301f) | always-on agents are listed read only with state, what they are doing, next wake and cost, and the block is absent when the server cannot report them | [`always-on agents are listed read only with state, what they are doing, next wake and cost, and the block is absent when the server cannot report them`](../../../packages/mobile/tests/workspace-phone-1301.test.tsx) |
| [MUS-SPEC-23-1301G](23-mobile.md#mus-spec-23-1301g) | an agents call that fails or is missing never takes the ticket list down, and pulling down refreshes both | [`an agents call that fails or is missing never takes the ticket list down, and pulling down refreshes both`](../../../packages/mobile/tests/workspace-phone-1301.test.tsx) |
| [MUS-SPEC-23-1301H](23-mobile.md#mus-spec-23-1301h) | the phone reads a ticket’s acceptance text, holder kind and dependencies from the task list, bounded and only when sent | [`the phone reads a ticket’s acceptance text, holder kind and dependencies from the task list, bounded and only when sent`](../../../packages/mobile/tests/hosted-client-1301.test.ts) |
| [MUS-SPEC-23-1301I](23-mobile.md#mus-spec-23-1301i) | always-on agents are read with server.agents.status, malformed rows are dropped, and a server that cannot answer gives null instead of an error | [`always-on agents are read with server.agents.status, malformed rows are dropped, and a server that cannot answer gives null instead of an error`](../../../packages/mobile/tests/hosted-client-1301.test.ts) |

| [MUS-SPEC-23-1230A](23-mobile.md#mus-spec-23-1230a) | reviewing a shared-server (PostgreSQL) ticket shows its current evidence and decides for the exact revision that was shown | [`reviewing a shared-server (PostgreSQL) ticket shows its current evidence and decides for the exact revision that was shown`](../../../packages/mobile/tests/hosted-client.test.ts) |

### Pairing, the device registry and access

<a id="mus-spec-23-1100h"></a>
#### MUS-SPEC-23-1100H: Google Chat is a separate read-only grant gated by the live flag, exact scope and callback

- Precondition: Use an isolated mobile organisation session.
- Action: Toggle the Chat grant and try unexpected OAuth scopes and callback URLs.
- Expected result: Google Chat is a separate read-only grant gated by the live flag, exact scope and callback.
- Test: `packages/mobile/tests/enterprise.test.tsx::Google Chat is a separate read-only grant gated by the live flag, exact scope and callback`
- Environment: Mobile Jest.
- Known gaps: This case does not verify a deployed organisation.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1a"></a>
#### MUS-SPEC-23-1A: A phone pairs by the QR link and is listed read-only

- Precondition: Desktop runtime with secure storage and the relay address set; no phones paired.
- Action: Start pairing on the desktop (mobile.pair.start), pair a Node phone with the returned link through the dev relay, and confirm its check code on the desktop (mobile.pair.confirm).
- Expected result: The link is a muster://pair link holding the relay, route, desktop key and a one-time code. The phone completes the handshake and learns the desktop name; after the confirmation mobile.status lists exactly one device with the phone's name and platform, access read-only and connected; the phone's hello says read-only; pairing is no longer open.
- Test: `packages/agent-app/tests/mobile-326.test.ts::a phone pairs with the QR link through the relay and is listed read-only`
- Environment: Node test runner; the real agent service with a fake provider, the dev relay from packages/relay on 127.0.0.1, and a Node phone built from the same MobileClient and Noise code the app uses, with Node crypto.
- Known gaps: Scanning the QR with a camera is not exercised; the phone is given the link text.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1025a"></a>
#### MUS-SPEC-23-1025A: hosted workspace stays a browser-only saved entry

- Precondition: The phone has no hosted workspace entry and may have paired computers.
- Action: Enter an HTTPS origin, open it, reopen the Pair screen, and choose Forget hosted workspace.
- Expected result: Only a clean HTTPS origin is accepted, the origin is saved independently of paired computers, sign-in opens in the platform browser, and Forget removes the saved entry. No WebView or native account credential is used.
- Test: `packages/mobile/tests/hosted-workspace.test.ts::hosted workspace accepts only a clean HTTPS origin`
- Environment: React Native Jest runtime with SecureStore and Linking represented by platform mocks.
- Known gaps: Browser sign-in and server availability are platform and deployment dependent.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1021a"></a>
#### MUS-SPEC-23-1021A: local Android alerts are opt-in and generic

- Precondition: An Android phone is paired to a computer and the owner has not enabled local alerts.
- Action: Enable local alerts, receive an encrypted agent-reply event, then disable the setting.
- Expected result: Android permission is requested, one generic local notification is scheduled for the live reply, and disabling removes the local opt-in. No APNs/FCM token or hosted push registration is performed.
- Test: `packages/mobile/tests/notifications.test.ts::local Android alerts are opt-in and only schedule a generic live-session reply notice`
- Environment: React Native Jest runtime with mocked native notification and secure-storage modules.
- Known gaps: Background delivery after Android kills the process still requires push credentials and a push relay.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1022a"></a>
#### MUS-SPEC-23-1022A: sharing an assistant reply is user initiated

- Precondition: A paired phone has an assistant reply visible in a chat.
- Action: Press Share on the reply.
- Expected result: The native phone share chooser receives the reply text. No share call occurs without the press, and Muster does not select a recipient or send automatically.
- Test: `packages/mobile/tests/chat-v3.test.tsx::a person can share an assistant reply through the native chooser`
- Environment: React Native Jest runtime with the OS Share module mocked.
- Known gaps: Installed app availability and chooser appearance are platform-specific.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1b"></a>
#### MUS-SPEC-23-1B: A pairing code works once, expires, and a wrong code stores nothing

- Precondition: A desktop with one pairing started.
- Action: Pair one phone; try a second phone with the same link; start a new pairing and try a phone with a changed code; start another pairing and let it pass its expiry (a short test expiry).
- Expected result: Only the first phone is paired. The reused link, the wrong code and the expired code each fail on the phone with a pairing error (the reused one says the code was already used), and the device list still has exactly one phone.
- Test: `packages/agent-app/tests/mobile-326.test.ts::a pairing code works once, expires, and a wrong code stores nothing`
- Environment: Node test runner; the real agent service with a fake provider, the dev relay from packages/relay on 127.0.0.1, and a Node phone built from the same MobileClient and Noise code the app uses, with Node crypto.
- Known gaps: The 5-minute production expiry is shortened in the test, not waited out.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1c"></a>
#### MUS-SPEC-23-1C: Revoking a phone ends its session at once and refuses it later

- Precondition: A paired phone with a live session.
- Action: Revoke it on the desktop (mobile.devices.revoke), then reconnect with the saved pairing record.
- Expected result: The live session closes on the phone with a revoked reason; the device list is empty; the reconnect fails and no command reaches the runtime.
- Test: `packages/agent-app/tests/mobile-326.test.ts::revoking a phone closes its session and refuses its next connection`
- Environment: Node test runner; the real agent service with a fake provider, the dev relay from packages/relay on 127.0.0.1, and a Node phone built from the same MobileClient and Noise code the app uses, with Node crypto.
- Known gaps: None known.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1d"></a>
#### MUS-SPEC-23-1D: A read-only phone reads but cannot act until the desktop allows it

- Precondition: A paired phone (read-only) and a chat.
- Action: From the phone: list chats, open the chat, then send a message. On the desktop set the phone's access to act (mobile.devices.setAccess) and send again.
- Expected result: While read-only, listing and opening work and the send is refused with "read only" and no user message is added. After the change the phone gets an access event and the same send starts a run whose user message appears in the desktop timeline.
- Test: `packages/agent-app/tests/mobile-326.test.ts::a read-only phone can read but cannot send, steer or answer until the desktop allows it`
- Environment: Node test runner; the real agent service with a fake provider, the dev relay from packages/relay on 127.0.0.1, and a Node phone built from the same MobileClient and Noise code the app uses, with Node crypto.
- Known gaps: None known.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1e"></a>
#### MUS-SPEC-23-1E: Without secure storage pairing is refused

- Precondition: A desktop runtime whose secret store has no OS encryption.
- Action: Start pairing.
- Expected result: mobile.pair.start fails with a message about secure storage; mobile.status reports secureStorage false; no secrets.json entry for the phone keys exists.
- Test: `packages/agent-app/tests/mobile-326.test.ts::without secure storage pairing is refused and no key is written`
- Environment: Node test runner; the real agent service with a fake provider, the dev relay from packages/relay on 127.0.0.1, and a Node phone built from the same MobileClient and Noise code the app uses, with Node crypto.
- Known gaps: None known.
- Evidence: UNVERIFIED

### Chats, streaming, steering and answering from the phone

<a id="mus-spec-23-2a"></a>
#### MUS-SPEC-23-2A: A phone lists chats and watches a turn stream live

- Precondition: A paired phone with act access and one chat with a fake provider that streams its reply in two pieces.
- Action: List chats, open the chat, send a message from the desktop and let the provider stream "Hello " then "world".
- Expected result: The list holds the chat with its title. Item events for that chat arrive with the user message and an assistant item whose text grows to "Hello world"; a chats event reports the chat running and then completed.
- Test: `packages/agent-app/tests/mobile-326.test.ts::a paired phone lists chats and watches a turn stream live`
- Environment: Node test runner; the real agent service with a fake provider, the dev relay from packages/relay on 127.0.0.1, and a Node phone built from the same MobileClient and Noise code the app uses, with Node crypto.
- Known gaps: Delivery timing on a slow cellular link is not measured.
- Evidence: UNVERIFIED

<a id="mus-spec-23-2b"></a>
#### MUS-SPEC-23-2B: A phone sends a message and steers the running turn

- Precondition: A paired phone with act access and a chat whose fake provider waits until released.
- Action: From the phone, send "fix the build"; while the run waits, steer with "also run the tests".
- Expected result: The provider receives "fix the build" as the prompt and "also run the tests" through steer; the desktop timeline has both user messages, the second marked as steered; the phone's steer result is steered.
- Test: `packages/agent-app/tests/mobile-326.test.ts::a phone sends a message and steers the running turn`
- Environment: Node test runner; the real agent service with a fake provider, the dev relay from packages/relay on 127.0.0.1, and a Node phone built from the same MobileClient and Noise code the app uses, with Node crypto.
- Known gaps: None known.
- Evidence: UNVERIFIED

<a id="mus-spec-23-2c"></a>
#### MUS-SPEC-23-2C: A phone approves a request in place

- Precondition: A paired phone with act access; a chat in Ask for approval whose provider asks to run a command.
- Action: From the phone, try approval.respond with acceptForSession, then approve once.
- Expected result: The session-wide approval is refused with a reason and the request stays pending; the plain approval reaches the provider as accept, the card is approved on the desktop and the run completes.
- Test: `packages/agent-app/tests/mobile-326.test.ts::a phone approves a request in place and the run continues; approve for session is refused`
- Environment: Node test runner; the real agent service with a fake provider, the dev relay from packages/relay on 127.0.0.1, and a Node phone built from the same MobileClient and Noise code the app uses, with Node crypto.
- Known gaps: None known.
- Evidence: UNVERIFIED

<a id="mus-spec-23-2d"></a>
#### MUS-SPEC-23-2D: A phone answers a question

- Precondition: A paired phone with act access; a chat whose provider asks a question with options A and B.
- Action: From the phone, answer B.
- Expected result: The provider receives B for that question, the question card reads answered on the desktop and the run completes.
- Test: `packages/agent-app/tests/mobile-326.test.ts::a phone answers a question and the agent receives the answer`
- Environment: Node test runner; the real agent service with a fake provider, the dev relay from packages/relay on 127.0.0.1, and a Node phone built from the same MobileClient and Noise code the app uses, with Node crypto.
- Known gaps: Secret (masked) questions are not answerable from the phone in phase 1 and are not tried.
- Evidence: UNVERIFIED

<a id="mus-spec-23-2e"></a>
#### MUS-SPEC-23-2E: The needs-you feed lists what waits for the person

- Precondition: A paired phone; two chats, one waiting on an approval and one on a question.
- Action: List needs from the phone; answer both from the desktop; list again.
- Expected result: The first list has two entries naming each chat, the kind and a short summary (the command, the question). The second list is empty, and a needs event told the phone each time it changed.
- Test: `packages/agent-app/tests/mobile-326.test.ts::the needs-you feed lists pending approvals and questions across chats`
- Environment: Node test runner; the real agent service with a fake provider, the dev relay from packages/relay on 127.0.0.1, and a Node phone built from the same MobileClient and Noise code the app uses, with Node crypto.
- Known gaps: None known.
- Evidence: UNVERIFIED

### What the relay can see

<a id="mus-spec-23-3a"></a>
#### MUS-SPEC-23-3A: The relay forwards only ciphertext

- Precondition: The dev relay records every payload it forwards in either direction.
- Action: Pair a phone, list chats, open a chat, send a message with a marker word, stream a reply with another marker and approve a command with a third marker.
- Expected result: Hundreds of bytes flow, and no recorded payload, decoded from base64 as UTF-8, contains any marker, the chat title, the phone name or a JSON brace-quote sequence; every payload is valid base64.
- Test: `packages/agent-app/tests/mobile-326.test.ts::the relay forwards only ciphertext: no chat text, title or command in any frame`
- Environment: Node test runner; the real agent service with a fake provider, the dev relay from packages/relay on 127.0.0.1, and a Node phone built from the same MobileClient and Noise code the app uses, with Node crypto.
- Known gaps: Traffic analysis (sizes and timing) is out of scope and stays visible to a relay, as the design says.
- Evidence: UNVERIFIED

<a id="mus-spec-23-3b"></a>
#### MUS-SPEC-23-3B: A tampered or replayed frame closes the session

- Precondition: A paired phone with act access and a live session through a relay that can be told to tamper or replay.
- Action: Send a message with one ciphertext byte flipped; on a fresh session, replay an earlier frame.
- Expected result: Each time the desktop closes the session, the phone sees it close, and the timeline has no user message from the tampered or replayed frame.
- Test: `packages/agent-app/tests/mobile-326.test.ts::a tampered or replayed frame is rejected and closes the session`
- Environment: Node test runner; the real agent service with a fake provider, the dev relay from packages/relay on 127.0.0.1, and a Node phone built from the same MobileClient and Noise code the app uses, with Node crypto.
- Known gaps: None known.
- Evidence: UNVERIFIED

<a id="mus-spec-23-3c"></a>
#### MUS-SPEC-23-3C: Muster Server does not pair phones yet

- Precondition: Muster Server's command policy.
- Action: Classify and authorize each mobile.* command (status, relay, pairing start, link, confirm, reject and cancel, the LAN switch, revoke, access and reset) as owner, admin, member and viewer.
- Expected result: Each is classed desktop and refused as desktop-only for every role, so no server member can pair a phone with the shared runtime and bypass per-person project access.
- Test: `packages/server/tests/policy.test.ts::phone pairing commands are desktop only on Muster Server, even for the owner`
- Environment: Node test runner on the server policy module.
- Known gaps: Pairing phones per person on a server is phase 3 of the design.
- Evidence: UNVERIFIED

### The phone app

<a id="mus-spec-23-4a"></a>
#### MUS-SPEC-23-4A: The phone's crypto talks with the desktop's

- Precondition: The app's noble-based Noise primitives and the desktop's Node-based ones, in one jest process.
- Action: Run the IKpsk1 pairing handshake with the phone on noble and the desktop on Node, exchange a frame each way (one larger than a Noise message), then a plain IK session.
- Expected result: Both handshakes finish with matching keys, frames decrypt both ways in order, the large frame comes back whole, and a frame sealed for the wrong direction fails.
- Test: `packages/mobile/tests/crypto-interop.test.ts::the phone crypto pairs and talks with the desktop crypto`
- Environment: jest (jest-expo preset) in Node with @testing-library/react-native; the screen is given a fake connection with the MobileClient interface.
- Known gaps: Not checked against the published Noise test vectors; interop between two independent primitive sets is checked instead.
- Evidence: UNVERIFIED

<a id="mus-spec-23-4b"></a>
#### MUS-SPEC-23-4B: The pair screen pairs from a pasted link

- Precondition: The pair screen with a fake pairing function and an in-memory secure store.
- Action: Paste "hello" and press Pair; then paste a valid link and press Pair.
- Expected result: The malformed link shows "This is not a Muster pairing link" and nothing is stored. The valid link calls pairing with the parsed link and shows the check code ("123 456") with an instruction to confirm it on the computer; nothing is stored yet. When the desktop confirms, the record is saved and the screen reports it is paired with the desktop name.
- Test: `packages/mobile/tests/pair-screen.test.tsx::pairs from a pasted link and rejects a malformed one`
- Environment: jest (jest-expo preset) in Node with @testing-library/react-native; the screen is given a fake connection with the MobileClient interface.
- Known gaps: The camera scanner is not rendered in jest; a real device check is listed in the PR.
- Evidence: UNVERIFIED

<a id="mus-spec-23-4c"></a>
#### MUS-SPEC-23-4C: The chats list shows status and needs-you, live

- Precondition: The chats screen with a fake connection holding two chats, one waiting on an approval.
- Action: Render, then emit a chats event that renames one chat and marks it running.
- Expected result: Both titles show, the waiting chat has a "Needs you" badge, and after the event the new title and "Running" show without a reload.
- Test: `packages/mobile/tests/chats-screen.test.tsx::lists chats with status and needs-you, and updates live`
- Environment: jest (jest-expo preset) in Node with @testing-library/react-native; the screen is given a fake connection with the MobileClient interface.
- Known gaps: None known.
- Evidence: UNVERIFIED

<a id="mus-spec-23-4d"></a>
#### MUS-SPEC-23-4D: The chat screen streams, sends and steers

- Precondition: The chat screen for one idle chat with a fake connection, access act.
- Action: Type and press Send; emit a running status and item events that stream "Hello world"; type again and press Send.
- Expected result: The first press calls chat.send with the text and clears the field. The reply shows "Hello world" after the events. While running the button reads Steer and the second press calls chat.steer.
- Test: `packages/mobile/tests/chat-screen.test.tsx::streams a reply, sends when idle and steers while running`
- Environment: jest (jest-expo preset) in Node with @testing-library/react-native; the screen is given a fake connection with the MobileClient interface.
- Known gaps: None known.
- Evidence: UNVERIFIED

<a id="mus-spec-23-4e"></a>
#### MUS-SPEC-23-4E: Approval cards act in place on the phone

- Precondition: The chat screen with a pending command approval, first with access act, then read-only.
- Action: Press Approve; render read-only.
- Expected result: approval.respond is called with the item and accept. Read-only shows the command and "Read only: allow this phone to act in Settings on your computer" and no Approve button; the composer is disabled.
- Test: `packages/mobile/tests/chat-screen.test.tsx::approves or declines in place, and read-only hides the actions`
- Environment: jest (jest-expo preset) in Node with @testing-library/react-native; the screen is given a fake connection with the MobileClient interface.
- Known gaps: None known.
- Evidence: UNVERIFIED

<a id="mus-spec-23-4f"></a>
#### MUS-SPEC-23-4F: The needs-you feed answers without opening the chat

- Precondition: The needs-you screen with a fake connection holding one approval and one question.
- Action: Press the option "B" on the question.
- Expected result: Both entries show with their chat titles; question.respond is called with that question's id and B; a needs event that removes it removes the row.
- Test: `packages/mobile/tests/needs-you-screen.test.tsx::the needs-you feed answers a question without opening the chat`
- Environment: jest (jest-expo preset) in Node with @testing-library/react-native; the screen is given a fake connection with the MobileClient interface.
- Known gaps: None known.
- Evidence: UNVERIFIED

### On the desktop

<a id="mus-spec-23-5a"></a>
#### MUS-SPEC-23-5A: Settings shows the pairing QR, the phones and Revoke

- Precondition: The Phone panel with a stubbed bridge: relay address set, no phones.
- Action: Press Pair a phone; the bridge then reports a pending phone; press Add phone; the bridge then reports one paired phone; switch it to Can act; press Revoke and confirm.
- Expected result: A QR (an SVG of dark modules) and the pairing link (from mobile.pair.link) show with the time it expires. The pending phone shows its name, platform and check code; Add phone calls mobile.pair.confirm with that code. The phone row shows its name, platform, key fingerprint and "Read only". Switching calls mobile.devices.setAccess with act. Revoke calls mobile.devices.revoke with its id and the row goes away.
- Test: `packages/agent-app/tests/mobile-settings-326-dom.tsx::Phone settings show the pairing QR, list the phone read-only, and revoke it`
- Environment: DOM suite (linkedom) with a stubbed window.muster bridge; no runtime.
- Known gaps: The QR is not decoded by a scanner in the test; its module count and finder patterns are checked instead. Screenshots come from the real component.
- Evidence: UNVERIFIED

### Relay registration and addresses (security review)

<a id="mus-spec-23-6a"></a>
#### MUS-SPEC-23-6A: Only the desktop that holds the route key can register its route

- Precondition: A desktop registered with the dev relay; the test holds the desktop's route signing key.
- Action: Open a second desktop connection and answer its challenge with a signature made for an earlier nonce; open a third and send the desktop's route key with a bad signature; then pair a phone. Separately, run pairing traffic through a relay started without the test flag.
- Expected result: Both forged registrations are closed without a registered reply, the route still reaches the real desktop and the phone pairs through it. Nothing the desktop sends lets anyone register the route again (the signature covers a one-time nonce). The relay started without the test flag has an empty frames list.
- Test: `packages/agent-app/tests/mobile-326.test.ts::the relay registers a route only for a fresh signature; a replayed or forged registration is refused and the live one stays`
- Environment: Node test runner; the real agent service with a fake provider, the dev relay from packages/relay on 127.0.0.1, and a Node phone built from the same MobileClient and Noise code the app uses, with Node crypto.
- Known gaps: A relay operator can still drop traffic (denial of service); that is out of scope, as the design says.
- Evidence: UNVERIFIED

<a id="mus-spec-23-6b"></a>
#### MUS-SPEC-23-6B: A relay address must use wss:// off the local network

- Precondition: A desktop runtime.
- Action: Set the relay to ws://relay.example.com, ws://192.168.1.5:7480, ws://127.0.0.1:7480 and wss://relay.example.com; parse pairing links with ws://relay.example.com and wss://relay.example.com.
- Expected result: ws://relay.example.com is refused with a message asking for wss://, by the desktop and by the phone's parser; the private, loopback and wss:// addresses are accepted.
- Test: `packages/agent-app/tests/mobile-326.test.ts::a relay address must be wss:// except on loopback and private networks`
- Environment: Node test runner; the real agent service with a fake provider, the dev relay from packages/relay on 127.0.0.1, and a Node phone built from the same MobileClient and Noise code the app uses, with Node crypto.
- Known gaps: Hostnames that resolve to private addresses are treated as public (only literal private IPs and localhost may use ws://).
- Evidence: UNVERIFIED

<a id="mus-spec-23-6c"></a>
#### MUS-SPEC-23-6C: The relay serves wss:// except on loopback

- Precondition: packages/relay, started without the test flag.
- Action: Start it on 0.0.0.0 without a certificate; start it on 127.0.0.1 without one; start it on 127.0.0.1 with a certificate and key and make an HTTPS request to it.
- Expected result: The 0.0.0.0 start is refused with a message about TLS. The loopback start gives a ws:// address (for a TLS tunnel or proxy in front). The start with a certificate gives a wss:// address and answers over TLS.
- Test: `packages/agent-app/tests/mobile-326.test.ts::the relay serves plain ws:// only on loopback unless it is a test relay, and wss:// with a certificate`
- Environment: Node test runner on the dev relay from packages/relay; a self-signed test certificate.
- Known gaps: Whether a tunnel in front of a loopback relay uses TLS is up to the tunnel; the desktop and phone refuse ws:// relay addresses off the local network (6B).
- Evidence: UNVERIFIED

### Confirming a pairing (security review)

<a id="mus-spec-23-7a"></a>
#### MUS-SPEC-23-7A: A new phone waits for the check code to be confirmed on the desktop

- Precondition: A desktop with pairing started.
- Action: Pair a phone; compare check codes; call chats.list from it; reconnect with its record; confirm with a wrong code, then with the right one.
- Expected result: Both sides have the same 6-digit check code, also in mobile.status as the pending phone with its name, platform and fingerprint. Until confirmed, chats.list is refused as pending, the device list is empty and a reconnect is refused. A wrong code is refused. After the right one the phone gets the paired event, is listed read-only with its platform, paired-at and a fingerprint matching its key, and the runtime emits the notice "A phone named … paired at …".
- Test: `packages/agent-app/tests/mobile-326.test.ts::a new phone waits for the check code to be confirmed on the desktop and cannot act or reconnect until then`
- Environment: Node test runner; the real agent service with a fake provider, the dev relay from packages/relay on 127.0.0.1, and a Node phone built from the same MobileClient and Noise code the app uses, with Node crypto.
- Known gaps: The owner's comparison of the two codes is a human step; the test compares them itself.
- Evidence: UNVERIFIED

<a id="mus-spec-23-7b"></a>
#### MUS-SPEC-23-7B: A taken code is reported, and the owner can reject the phone that took it

- Precondition: A desktop with pairing started; a first phone (the attacker) has used the code and waits for confirmation.
- Action: Pair a second phone with the same link; reject the pending phone on the desktop.
- Expected result: The second phone fails with a message saying the code was already used and to check the phone list on the computer. After Reject the first phone's connection closes, the device list is empty and pairing is no longer open.
- Test: `packages/agent-app/tests/mobile-326.test.ts::a second phone using a taken code is told to check the desktop list, and the owner can reject the first`
- Environment: Node test runner; the real agent service with a fake provider, the dev relay from packages/relay on 127.0.0.1, and a Node phone built from the same MobileClient and Noise code the app uses, with Node crypto.
- Known gaps: None known.
- Evidence: UNVERIFIED

<a id="mus-spec-23-7c"></a>
#### MUS-SPEC-23-7C: The pairing code never leaves the desktop's QR panel

- Precondition: A desktop with pairing started.
- Action: Read mobile.status, then mobile.pair.link.
- Expected result: The serialized status contains neither the link nor the base64 code and has an expiry; mobile.pair.link returns the link that holds the code.
- Test: `packages/agent-app/tests/mobile-326.test.ts::mobile.status never carries the pairing link or code`
- Environment: Node test runner; the real agent service with a fake provider, the dev relay from packages/relay on 127.0.0.1, and a Node phone built from the same MobileClient and Noise code the app uses, with Node crypto.
- Known gaps: None known.
- Evidence: UNVERIFIED

### Keys that cannot be read, and reset (security review)

<a id="mus-spec-23-8a"></a>
#### MUS-SPEC-23-8A: An unreadable phone key is refused, never replaced; Reset rotates it

- Precondition: A desktop with a paired phone, then a secret store that can no longer decrypt.
- Action: Start pairing; then call mobile.reset; start pairing again; reconnect the old phone.
- Expected result: Pairing fails saying the key can't be read and to use Reset phone access; the stored key entry is byte-for-byte unchanged. After reset the device list is empty, a new pairing link has a different route and desktop key, and the old phone can no longer reach the desktop.
- Test: `packages/agent-app/tests/mobile-326.test.ts::an unreadable phone key is refused, never replaced, and Reset phone access rotates it`
- Environment: Node test runner; the real agent service with a fake provider, the dev relay from packages/relay on 127.0.0.1, and a Node phone built from the same MobileClient and Noise code the app uses, with Node crypto.
- Known gaps: None known.
- Evidence: UNVERIFIED

<a id="mus-spec-23-8b"></a>
#### MUS-SPEC-23-8B: Reset phone access asks first

- Precondition: The Phone panel with one paired phone.
- Action: Press Reset phone access, then Reset now.
- Expected result: The first press only asks (no call); Reset now calls mobile.reset and the phone list is empty.
- Test: `packages/agent-app/tests/mobile-settings-326-dom.tsx::Reset phone access asks first, then rotates the keys`
- Environment: DOM suite (linkedom) with a stubbed window.muster bridge; no runtime.
- Known gaps: None known.
- Evidence: UNVERIFIED

### Close codes and reconnecting (security review)

<a id="mus-spec-23-9a"></a>
#### MUS-SPEC-23-9A: Only an unknown phone key closes as revoked

- Precondition: A desktop with one paired phone.
- Action: Connect with the phone's record but the wrong desktop key; connect with a key pair that was never paired.
- Expected result: The first fails with closed, not revoked; the second fails with revoked.
- Test: `packages/agent-app/tests/mobile-326.test.ts::a first message that does not decrypt closes with 4400, and only an unknown key closes with 4403`
- Environment: Node test runner; the real agent service with a fake provider, the dev relay from packages/relay on 127.0.0.1, and a Node phone built from the same MobileClient and Noise code the app uses, with Node crypto.
- Known gaps: None known.
- Evidence: UNVERIFIED

<a id="mus-spec-23-9b"></a>
#### MUS-SPEC-23-9B: The phone retries after a bad-frame close and shows revoked only on 4403

- Precondition: connectPhone over a fake socket that the far end closes with a given code.
- Action: Close with 4400, then with 4403; also feed a live connection's close reasons.
- Expected result: 4400 and a bad-frame close lead to retry; 4403 and the revoked reason lead to revoked.
- Test: `packages/mobile/tests/reconnect.test.ts::a 4400 close retries and only 4403 shows the phone as revoked`
- Environment: jest (jest-expo preset) in Node with @testing-library/react-native.
- Known gaps: The provider's timers and AppState handling are not rendered; the policy function they call is tested.
- Evidence: UNVERIFIED

### Hardening (security review)

<a id="mus-spec-23-10a"></a>
#### MUS-SPEC-23-10A: A phone counts as connected only after a valid encrypted message

- Precondition: A paired phone, disconnected.
- Action: Run only the session handshake by hand; read mobile.status; send a hello request; read mobile.status.
- Expected result: After the handshake connected is false and last-seen is the earlier value; after hello it is connected with a newer last-seen.
- Test: `packages/agent-app/tests/mobile-326.test.ts::a phone counts as connected only after its first valid encrypted message`
- Environment: Node test runner; the real agent service with a fake provider, the dev relay from packages/relay on 127.0.0.1, and a Node phone built from the same MobileClient and Noise code the app uses, with Node crypto.
- Known gaps: None known.
- Evidence: UNVERIFIED

<a id="mus-spec-23-10b"></a>
#### MUS-SPEC-23-10B: Stalled handshakes time out, pending connections are capped, wrong codes do not end the pairing

- Precondition: A desktop with pairing started; test seams shorten the handshake timeout and lower the pending cap.
- Action: Open a phone connection that sends nothing; open more silent connections than the cap; try six wrong codes, then the right one.
- Expected result: The silent connection closes after the timeout; the one over the cap closes at once; each wrong code fails; the right code then pairs (pending) normally.
- Test: `packages/agent-app/tests/mobile-326.test.ts::stalled handshakes time out, pending connections are capped, and wrong codes do not end the pairing`
- Environment: Node test runner; the real agent service with a fake provider, the dev relay from packages/relay on 127.0.0.1, and a Node phone built from the same MobileClient and Noise code the app uses, with Node crypto.
- Known gaps: The production values (10 s, 32 pending, 20 failed pairing attempts a minute) are not waited out.
- Evidence: UNVERIFIED

<a id="mus-spec-23-10c"></a>
#### MUS-SPEC-23-10C: Access is checked again right before a command runs

- Precondition: A bridge context whose snapshot read flips the phone to read-only, then one whose session has ended.
- Action: Send chat.send through the bridge in each case.
- Expected result: Both are refused (read-only, then closed) and the runtime's chat.send is never called.
- Test: `packages/agent-app/tests/mobile-326.test.ts::access and the session are checked again right before the runtime command runs`
- Environment: Node test runner; the shared modules are called directly.
- Known gaps: Calls the bridge directly; the race itself is simulated, not timed.
- Evidence: UNVERIFIED

<a id="mus-spec-23-10d"></a>
#### MUS-SPEC-23-10D: Oversized frames are refused before decrypting

- Precondition: Noise and the channel with a crypto wrapper that counts decryptions.
- Action: Read a 70,000-byte handshake message; open a 70,000-byte transport message.
- Expected result: Both throw and the decryption count stays 0.
- Test: `packages/agent-app/tests/mobile-326.test.ts::frames over 65,535 bytes are refused before decrypting`
- Environment: Node test runner; the shared modules are called directly.
- Known gaps: None known.
- Evidence: UNVERIFIED

<a id="mus-spec-23-10e"></a>
#### MUS-SPEC-23-10E: The phone gets folder names, not full paths

- Precondition: Approval timeline items with an absolute working directory and absolute and relative file paths.
- Action: Map them to the phone's items.
- Expected result: cwd is the folder name; files inside the folder are relative; files outside are their base name; no mapped item contains the home path.
- Test: `packages/agent-app/tests/mobile-326.test.ts::the phone gets folder names and relative file paths, never full paths`
- Environment: Node test runner; the shared modules are called directly.
- Known gaps: Maps items directly; the end-to-end path is covered by 2C.
- Evidence: UNVERIFIED

<a id="mus-spec-23-10f"></a>
#### MUS-SPEC-23-10F: The relay closes unregistered and silent sockets and refuses oversized messages

- Precondition: The dev relay with a short register timeout and keep-alive interval (test seams), and a registered desktop.
- Action: Open a desktop connection and never register; open a raw WebSocket that never answers pings; from a phone connection send one message of 87,385 characters.
- Expected result: The unregistered desktop is closed with 4408; the silent socket is closed after a missed pong; the phone is closed with 1009 and the desktop never receives the oversized message.
- Test: `packages/agent-app/tests/mobile-326.test.ts::the relay closes unregistered and silent sockets and refuses oversized messages`
- Environment: Node test runner on the dev relay from packages/relay on 127.0.0.1; raw sockets for the silent peer.
- Known gaps: The production intervals (10 s to register, 25 s ping, 10 s pong) are not waited out.
- Evidence: UNVERIFIED

<a id="mus-spec-23-10g"></a>
#### MUS-SPEC-23-10G: The desktop's phone crypto works inside Electron

- Precondition: The Electron binary the app ships with; Electron's BoringSSL has no chacha20-poly1305 cipher in node:crypto.
- Action: In Electron's own Node (ELECTRON_RUN_AS_NODE), run an IKpsk1 pairing handshake between two parties using the desktop's nodeNoiseCrypto, then seal and open a transport frame.
- Expected result: The pairing request and welcome decrypt on the other side and the frame opens; nothing throws "Unknown cipher".
- Test: `packages/agent-app/tests/mobile-326.test.ts::the desktop pairing handshake and frames work inside Electron, not only in Node`
- Environment: Node test runner spawning the electron binary from node_modules with ELECTRON_RUN_AS_NODE=1.
- Known gaps: Runs the crypto in Electron's Node mode, not in the packaged app; a real phone pairing is checked by hand on a Samsung Galaxy S25 through Expo Go.
- Evidence: UNVERIFIED

<a id="mus-spec-23-10h"></a>
#### MUS-SPEC-23-10H: A replayed first session message opens no lasting session

- Precondition: A paired phone; test seams shorten the handshake timeout and lower the cap on unauthenticated connections. Someone who can see the phone's traffic (the relay, or the same network on the direct path) recorded the first message of one of its sessions.
- Action: Send that recorded message again on new connections, without the phone's keys, while a chat changes on the desktop; then open more replayed connections than the cap.
- Expected result: Each replayed connection gets the desktop's handshake answer and nothing else (no chat list or item events); it is closed after the handshake timeout because no valid encrypted message follows; replayed connections over the cap are closed at once; the phone itself still connects.
- Test: `packages/agent-app/tests/mobile-326.test.ts::a replayed first session message gets no chat events, is closed after the handshake timeout and counts against the cap`
- Environment: Node test runner; the real agent service with a fake provider, the dev relay from packages/relay on 127.0.0.1, and a Node phone built from the same MobileClient and Noise code the app uses, with Node crypto.
- Known gaps: The production values (10 s, 32 connections) are not waited out.
- Evidence: UNVERIFIED

### Pairing on a real phone (phase 2, found on a Samsung Galaxy S25)

<a id="mus-spec-23-14a"></a>
#### MUS-SPEC-23-14A: A second pairing attempt while one is in flight is ignored

- Precondition: The pair screen with a scanner double, an in-memory secure store, and a pairing function whose first call waits and whose later calls fail with "code already used" (what the desktop answers to a second phone using a taken code).
- Action: The scanner reports the link; press Pair before the first attempt answers; let it answer with check code 123456; press Pair again; then end the attempt with a rejection.
- Expected result: The scanner is hidden and the field is not editable as soon as pairing starts. The pairing function is called once. "123 456" shows and stays, and no "already used" error appears. Nothing is stored. When the attempt is rejected, its own error shows, the check code goes away, and the scanner and Pair are back.
- Test: `packages/mobile/tests/pair-screen.test.tsx::a second scan or Pair press while pairing is in flight is ignored and never hides the check code`
- Environment: jest (jest-expo preset) in Node with @testing-library/react-native; the screen is given a scanner double and a fake pairing function.
- Known gaps: The real camera's repeated barcode callbacks are not rendered; the scanner double reports the same thing the camera does. Checked by hand on the Galaxy S25.
- Evidence: UNVERIFIED

<a id="mus-spec-23-14b"></a>
#### MUS-SPEC-23-14B: The pair screen meets WCAG AA contrast

- Precondition: The pair screen with the real camera prompt (QrScanner) while camera permission is not granted.
- Action: Render it and read the colours from the rendered styles: each text's colour and the nearest painted background behind it, and each button's fill and border against what surrounds it.
- Expected result: The instructions, the camera prompt, the note about read-only phones and the Allow camera and Pair labels all have at least 4.5:1 contrast. The Allow camera and Pair buttons have a fill or border with at least 3:1 contrast against their surroundings (WCAG 1.4.11).
- Test: `packages/mobile/tests/pair-contrast.test.tsx::the pair screen text and the camera prompt meet WCAG AA contrast`
- Environment: jest (jest-expo preset) in Node with @testing-library/react-native; expo-camera is replaced by a double that reports no permission.
- Known gaps: Screen brightness and glare are not modelled; the ratios are computed with the WCAG 2.2 relative-luminance formula.
- Evidence: UNVERIFIED

<a id="mus-spec-23-14c"></a>
#### MUS-SPEC-23-14C: A muster://pair link opens the pair screen and starts pairing

- Precondition: The app's pair route, with expo-router giving it the decoded query of a muster://pair link (what it does for a deep link on the app's own scheme), and a pairing function that answers with check code 654321.
- Action: Render the route.
- Expected result: The field holds the pairing link, the pairing function is called once with the parsed link, and "654 321" shows.
- Test: `packages/mobile/tests/deep-link.test.tsx::a muster://pair deep link fills in the link and starts pairing`
- Environment: jest (jest-expo preset) in Node with @testing-library/react-native; expo-router and the connection provider are replaced by doubles.
- Known gaps: The Android intent filter and iOS URL type that hand the link to the app are generated by Expo from app.json's scheme; that hand-off is checked by hand with adb (am start -a android.intent.action.VIEW -d "muster://pair?...").
- Evidence: UNVERIFIED

### Starting a chat from the phone (phase 2)

<a id="mus-spec-23-11a"></a>
#### MUS-SPEC-23-11A: A phone starts a new chat with the chosen place, provider and model

- Precondition: A desktop with one folder, a project that holds it, and a fake provider with two models (fake-model and fake-pro); a paired phone, first read-only.
- Action: From the read-only phone call chat.options and chat.create. Allow it to act. Call chat.options; start a chat in the folder with fake-pro; send a message in it; start another in the project with fake-model.
- Expected result: Both read-only calls are refused as read only and the desktop has no new chat. The options list the folder by name and the project by name, contain no full path, and list the provider with both models. The first chat is in the desktop's snapshot with that folder, provider fake and model fake-pro; its place on the phone is the folder's name; a chats event brings it to the phone; the run its message starts uses fake-pro. The second chat is in the project with fake-model.
- Test: `packages/agent-app/tests/mobile-326.test.ts::a phone starts a new chat in a folder or project with the chosen provider and model, and it appears on the desktop`
- Environment: Node test runner; the real agent service with a fake provider, the dev relay from packages/relay on 127.0.0.1, and a Node phone built from the same MobileClient and Noise code the app uses, with Node crypto.
- Known gaps: The new chat takes the folder's or project's other defaults (mode, access); the phone does not choose them, and they never include Full access (the desktop's own rule for new chats).
- Evidence: UNVERIFIED

<a id="mus-spec-23-11b"></a>
#### MUS-SPEC-23-11B: Starting a chat is checked like every other phone command

- Precondition: A bridge context with one folder and one provider whose snapshot read can flip the phone to read-only.
- Action: Call chat.create with an unknown folder, an unknown model, an unknown provider, and a folder and a project together; then with valid choices while the snapshot read flips the phone to read-only.
- Expected result: The unknown folder is not found; the unknown model, the unknown provider and the folder-and-project pair are bad requests; the flipped phone is refused as read only. The runtime's chat.create and chat.selectProvider are never called.
- Test: `packages/agent-app/tests/mobile-326.test.ts::starting a chat re-checks access right before it runs and refuses unknown places and models`
- Environment: Node test runner; the shared modules are called directly.
- Known gaps: Calls the bridge directly; the race itself is simulated, not timed.
- Evidence: UNVERIFIED

<a id="mus-spec-23-11c"></a>
#### MUS-SPEC-23-11C: The new chat sheet on the phone

- Precondition: The new chat screen with a fake connection whose chat.options holds a project, a folder and two providers, first with access act, then read-only.
- Action: Choose the folder, the provider Fake and its model Fake Pro, and press Start chat; then render it read-only.
- Expected result: Both places show; after choosing Fake only its models show; chat.create is called with the folder, provider and model and the screen opens the chat it returned. Read-only shows the read-only note, no Start chat, and does not ask for the options.
- Test: `packages/mobile/tests/new-chat-screen.test.tsx::the new chat sheet picks a folder or project, a provider and a model, and opens the chat it made`
- Environment: jest (jest-expo preset) in Node with @testing-library/react-native; the screen is given a fake connection with the MobileClient interface.
- Known gaps: None known.
- Evidence: UNVERIFIED

### Photos and files from the phone (phase 2)

<a id="mus-spec-23-12a"></a>
#### MUS-SPEC-23-12A: A photo from the phone reaches the agent as an image

- Precondition: A paired phone with act access and a chat whose fake provider records the image paths and the prompt of each run.
- Action: Upload a 160×160 PNG of random pixels (several 32 KB chunks) with uploadAttachment, the same client code the app uses, then a small text file; send a message with both attachment ids.
- Expected result: The photo comes back as an image attachment of the same size and the progress callback reaches its full length in three or more steps; the text file is a file attachment. The run gets exactly one image input whose file equals the PNG byte for byte, and its prompt names the text file as an attached file. The desktop's user message lists the photo as an image and the text file as a file.
- Test: `packages/agent-app/tests/mobile-326.test.ts::a photo sent from the phone reaches the agent as an image, uploaded in chunks through the session`
- Environment: Node test runner; the real agent service with a fake provider, the dev relay from packages/relay on 127.0.0.1, and a Node phone built from the same MobileClient and Noise code the app uses, with Node crypto.
- Known gaps: Photos come from the phone's picker as JPEG on a device; the test uses a PNG (the desktop reads both the same way). HEIC is not accepted by the desktop and is converted by the picker on iOS; checked by hand.
- Evidence: UNVERIFIED

<a id="mus-spec-23-12b"></a>
#### MUS-SPEC-23-12B: Oversized and mismatched uploads are refused

- Precondition: A paired phone, first read-only, and one chat.
- Action: Start an upload while read-only. With act: start one over 20 MB and one of 0 bytes; send the second chunk of an upload first, then its first chunk; send a chunk larger than the chunk size; send more bytes than declared; finish an upload that is short; finish one whose hash does not match; upload text named x.png as image/png; open two uploads and start a third; cancel the open ones; upload a small file and remove it (upload.discard). Then stage a file on the desktop and try to send it and to remove it from the phone.
- Expected result: Read-only is refused as read only. The 20 MB and empty uploads, the out-of-order chunk, the long chunk, the past-the-end chunk, the short finish and the wrong hash are each a bad request, and after the refused out-of-order chunk the upload is gone (not found). The fake PNG is refused as not a readable PNG image. The third upload at once is refused. The chat has no staged attachments, also after the removed file. Sending or removing the desktop's file from the phone is a bad request and the file stays; no user message is added and no run starts.
- Test: `packages/agent-app/tests/mobile-326.test.ts::uploads over the size cap, out of order, oversized, short or with a wrong hash are refused and stage nothing`
- Environment: Node test runner; the real agent service with a fake provider, the dev relay from packages/relay on 127.0.0.1, and a Node phone built from the same MobileClient and Noise code the app uses, with Node crypto.
- Known gaps: The idle timeout that drops an abandoned upload (2 minutes) is not waited out.
- Evidence: UNVERIFIED

<a id="mus-spec-23-12c"></a>
#### MUS-SPEC-23-12C: The composer attaches a photo and sends it

- Precondition: The chat screen for an idle chat with a fake connection (access act) that answers upload.start, upload.chunk and upload.finish, and a picker double that returns a 70,000-byte JPEG.
- Action: Press Attach, then Photo; type a message and press Send.
- Expected result: The picker is asked for a photo; upload.start names the chat, file name, type and size; the chunks start at 0, 32 KB and 64 KB; the photo's name shows in the composer; chat.send carries the text and the attachment id; after sending the name is gone.
- Test: `packages/mobile/tests/chat-screen.test.tsx::attaches a photo from the composer, uploads it in chunks and sends it with the message`
- Environment: jest (jest-expo preset) in Node with @testing-library/react-native; the screen is given a fake connection with the MobileClient interface and a picker double.
- Known gaps: The system photo library, camera and file picker are not rendered in jest; they are checked by hand on a device.
- Evidence: UNVERIFIED

### Direct on the same network, with relay fallback (phase 2)

<a id="mus-spec-23-13a"></a>
#### MUS-SPEC-23-13A: On the same network the phone connects without the relay, and falls back when the LAN address fails

- Precondition: A desktop with the relay set and its LAN listener on; a chat; a fake provider.
- Action: Start pairing and read mobile.status; pair a phone with the link and confirm it; allow it to act; reconnect with its record and send a message; reconnect with the record's LAN address replaced by a port nothing listens on; reconnect with it replaced by an impostor that accepts and closes with 4403; turn direct connections off (mobile.lan.set) and start pairing and reconnect again.
- Expected result: mobile.status shows the LAN on with one 127.0.0.1 address, and the link carries the same addresses. Pairing goes over the LAN, its record keeps the addresses, and the relay has forwarded nothing. The reconnect is over the LAN, the message starts a run, and the relay still has forwarded nothing. With the dead address the phone connects through the relay, which now carries frames, and the connection reports the desktop's current LAN addresses. The impostor's "revoked" close does not stop the phone: it connects through the relay. Turned off, mobile.status shows no addresses, the new link has no LAN addresses, and the reconnect uses the relay.
- Test: `packages/agent-app/tests/mobile-326.test.ts::on the same network the phone connects without the relay, and falls back to the relay when the LAN address fails`
- Environment: Node test runner; the real agent service with a fake provider, the dev relay from packages/relay on 127.0.0.1, and a Node phone built from the same MobileClient and Noise code the app uses, with Node crypto. The LAN listener is bound to 127.0.0.1 through a test seam (production binds only private-network addresses, 13C).
- Known gaps: A real Wi-Fi network (two devices, client isolation, a sleeping laptop) is checked by hand on the Galaxy S25: same network direct, then mobile data through the relay.
- Evidence: UNVERIFIED

<a id="mus-spec-23-13b"></a>
#### MUS-SPEC-23-13B: The LAN listener keeps the relay path's security

- Precondition: A desktop with the LAN listener on and pairing started; a chat titled "Quarterly numbers".
- Action: Send raw WebSocket upgrades: to the phone route with Host set to the listener's address; to another route; to /v1/desktop; with Host set to a name; with a foreign Origin; with an Origin naming the listener's own address. Pair a phone named with a marker over the LAN while recording every message on its socket, try to send a marked message while read-only, and open the chat. Run a session handshake from a key that was never paired; send one message of 87,385 characters; turn phone access off and connect to the LAN port.
- Expected result: 101 for the route with a literal Host and for the phone's own origin; 404 for the other route and the desktop endpoint; 403 for the name and the foreign Origin. The pairing is over the LAN; the send is refused as read only. Every recorded message is base64, and none decodes to the markers, the chat title or a JSON brace-quote. The unknown key is closed with 4403 and the oversized message with 1009. With phone access off the connection is refused.
- Test: `packages/agent-app/tests/mobile-326.test.ts::the LAN listener takes only this desktop’s route from a matching Host and Origin, runs the same handshake and access checks, and carries only ciphertext`
- Environment: Node test runner; the real agent service with a fake provider, the dev relay from packages/relay on 127.0.0.1, and a Node phone built from the same MobileClient and Noise code the app uses, with Node crypto. The LAN listener is bound to 127.0.0.1 through a test seam (production binds only private-network addresses, 13C).
- Known gaps: Traffic analysis on the LAN (sizes and timing) is visible to anyone on the network, as it is to a relay.
- Evidence: UNVERIFIED

<a id="mus-spec-23-13c"></a>
#### MUS-SPEC-23-13C: Only private-network addresses are bound and shared

- Precondition: A list of interfaces with loopback, a private IPv4, an IPv6 link-local and unique-local address, a public address, a carrier-grade NAT VPN address, a Docker bridge, a macOS VM bridge and a second private IPv4.
- Action: Pick the LAN hosts from it; format and parse pairing links with private, public, named, portless and out-of-range LAN entries, and with six entries.
- Expected result: The hosts are 192.168.1.20, 10.0.4.7 and fd12:3456::5, in that order. The parser keeps private literal host:port entries (IPv6 in brackets), drops the public, named, portless and out-of-range ones (no LAN at all when none is left) and keeps at most four.
- Test: `packages/agent-app/tests/mobile-326.test.ts::the LAN listener binds only private-network addresses, and the link carries only those`
- Environment: Node test runner; the shared modules are called directly.
- Known gaps: A private address on an interface the phone can't reach (another VM bridge name) is still offered; the phone then falls back to the relay (13A).
- Evidence: UNVERIFIED

<a id="mus-spec-23-13d"></a>
#### MUS-SPEC-23-13D: Settings shows the LAN addresses and turns direct connections off

- Precondition: The Phone panel with a stubbed bridge whose status has the LAN on at 192.168.1.20:7481.
- Action: Render; press the "Connect directly on the same network" switch.
- Expected result: The address shows and the switch is on; pressing it calls mobile.lan.set with enabled false, after which the switch is off and the address is gone.
- Test: `packages/agent-app/tests/mobile-settings-326-dom.tsx::Phone settings show the addresses phones reach directly on this network and turn it off`
- Environment: DOM suite (linkedom) with a stubbed window.muster bridge; no runtime.
- Known gaps: None known.
- Evidence: UNVERIFIED

<a id="mus-spec-23-13e"></a>
#### MUS-SPEC-23-13E: A LAN phone that stops reading is cut off at the buffer cap

- Precondition: The LAN listener on 127.0.0.1 with its per-socket buffer cap lowered by a test option; a phone socket that completed the WebSocket upgrade.
- Action: The phone stops reading (a phone on a flaky network during a streaming reply) while the desktop keeps sending it messages; then a second phone connects.
- Expected result: The listener closes the stalled socket and reports it closed once the bytes waiting for it pass the cap; the bytes the desktop held for it never go much past the cap; the second phone's upgrade still answers 101.
- Test: `packages/agent-app/tests/mobile-326.test.ts::a LAN phone that stops reading is cut off at the buffer cap instead of the desktop holding everything sent to it`
- Environment: Node test runner; the real LanListener on 127.0.0.1 and raw TCP sockets as the phones.
- Known gaps: The production cap (8 MB) is not filled. The relay path's own buffering is the relay's to bound; the dev relay does not.
- Evidence: UNVERIFIED

### Streaming that stays light (phase 3)

<a id="mus-spec-23-15a"></a>
#### MUS-SPEC-23-15A: A streaming reply reaches the phone as appended text

- Precondition: A paired phone and a chat whose fake provider streams 60 pieces of 400 characters, a little apart, so the runtime sends a patch for nearly every piece.
- Action: Open the chat from the phone with deltas on, send a message from the desktop, and record every message the relay forwards from the desktop while the reply streams.
- Expected result: chat.open returns a sequence number; every later delta event for the chat carries the next number with no gaps. Applying the deltas in order rebuilds a reply equal to the desktop's final text (24,000 characters). Most of the reply's deltas are appends, not whole items. No message forwarded from the desktop during the stream is larger than 4,000 characters, the messages sent near the end are no larger on average than those near the start (plus a small margin), and the total sent while streaming is under three times the reply's length, where sending the whole message each time would be about thirty times.
- Test: `packages/agent-app/tests/mobile-phase3-326.test.ts::a streaming reply reaches the phone as appended text, and the bytes per piece do not grow with the reply`
- Environment: Node test runner; the real agent service with a fake provider, the dev relay from packages/relay on 127.0.0.1, and a Node phone built from the same MobileClient and Noise code the app uses, with Node crypto.
- Known gaps: Timing on a real cellular network is checked by hand on a device.
- Evidence: UNVERIFIED

<a id="mus-spec-23-15b"></a>
#### MUS-SPEC-23-15B: The phone resyncs a chat after a gap or a reconnect

- Precondition: The chat screen with a fake connection whose chat.open answers with items and a sequence number.
- Action: Emit a delta numbered 1 before chat.open answers; then deltas 2 (an append) and 3 (a new item); then delta 5. Then render the screen with a second fake connection.
- Expected result: chat.open is called with deltas on. After it answers, delta 1 is applied. The append grows the reply on screen and the new item shows. Delta 5 makes the screen call chat.open again and show what that answer holds, ignoring the skipped deltas. The second connection gets its own chat.open.
- Test: `packages/mobile/tests/chat-stream.test.tsx::applies stream deltas in order, resyncs after a gap, and reopens the chat on a new connection`
- Environment: jest (jest-expo preset) in Node with @testing-library/react-native; the screen is given a fake connection with the MobileClient interface.
- Known gaps: None known.
- Evidence: UNVERIFIED

### Smooth lists (phase 3)

<a id="mus-spec-23-16a"></a>
#### MUS-SPEC-23-16A: A long chat streams without re-rendering old rows

- Precondition: The chat screen with a fake connection whose chat.open answers 2,000 items (the last one an assistant reply) with a sequence number, and a render probe that counts how often each timeline row renders.
- Action: Lay the list out on a 390 × 800 window. Reset the counts, then emit 20 deltas that each append a piece to the last reply, then one delta with a new tool item.
- Expected result: Fewer than 100 rows are mounted after layout, and the newest row is among them. Across the 20 appends only the streaming row renders (20 times, give or take the list's own passes), no other row renders at all, and the reply on screen ends with the last piece. The new tool item renders and no old row renders again.
- Test: `packages/mobile/tests/chat-virtualized.test.tsx::a 2,000-row chat mounts a window and streaming re-renders only the streaming row`
- Environment: jest (jest-expo preset) in Node with @testing-library/react-native; the list is the app's own virtualized list, laid out by a layout event.
- Known gaps: Frame rate and UI-thread animation smoothness can only be measured on a device; the PR lists what was measured there.
- Evidence: UNVERIFIED

<a id="mus-spec-23-16b"></a>
#### MUS-SPEC-23-16B: Approval cards can't send twice and settle with a haptic

- Precondition: An approval card for a command with a fake connection whose approval.respond answers only when the test releases it; haptics are recorded.
- Action: Press Approve twice, then release the answer. On a second card press Decline. On a third card press Approve while approval.respond fails.
- Expected result: approval.respond is called once with accept, and while it waits both buttons are disabled. After it answers the buttons are gone, Approved shows and a success haptic fired. Decline calls approval.respond with decline and fires a warning haptic. The failure shows its message and the Approve button again. Approve and Decline are at least 44 points tall.
- Test: `packages/mobile/tests/approval-card.test.tsx::approve is sent once, settles to Approved with a haptic, and a failure brings the buttons back`
- Environment: jest (jest-expo preset) in Node with @testing-library/react-native; the card is given a fake connection with the MobileClient interface and expo-haptics is mocked.
- Known gaps: How the haptic feels is checked by hand on a device.
- Evidence: UNVERIFIED

<a id="mus-spec-23-16c"></a>
#### MUS-SPEC-23-16C: Needs you answers approvals with a swipe

- Precondition: The Needs you screen with a fake connection whose needs.list answers two approvals, once with access act and once read-only.
- Action: Swipe the first approval to the right and the second to the left; render again read-only and look for the swipe rows.
- Expected result: approval.respond is called with accept for the first and decline for the second. Read-only shows the approvals without swipe rows.
- Test: `packages/mobile/tests/needs-you-swipe.test.tsx::swiping an approval right approves it and left declines it, and read-only rows do not swipe`
- Environment: jest (jest-expo preset) in Node with @testing-library/react-native and react-native-gesture-handler's jest utilities; the screen is given a fake connection with the MobileClient interface.
- Known gaps: The swipe's spring and threshold haptic are checked by hand on a device.
- Evidence: UNVERIFIED

<a id="mus-spec-23-16d"></a>
#### MUS-SPEC-23-16D: Screens follow the phone's light or dark setting

- Precondition: The chats screen with a fake connection listing a running chat in a folder and a chat waiting on the person; the phone's colour scheme mocked as light, then dark.
- Action: Render with the scheme light; render again with it dark.
- Expected result: With light the screen's background is #fbfbfb and the chat title is #000000 or #1d1d1f; with dark the background is #0e0e0e and the title is #ffffff or #e8e8e8. The running chat's row reads its folder and Working; the waiting chat shows its needs-you count.
- Test: `packages/mobile/tests/theme.test.tsx::the chats screen follows the phone’s light or dark setting`
- Environment: jest (jest-expo preset) in Node with @testing-library/react-native; useColorScheme is mocked.
- Known gaps: The system setting changing while the app is in the background is checked by hand on a device.
- Evidence: UNVERIFIED

### Noticing a dead link fast (phase 3)

<a id="mus-spec-23-17a"></a>
#### MUS-SPEC-23-17A: The phone notices a dead link and reconnects at once

- Precondition: A heartbeat on a fake connection whose ping answers, never answers, or is refused as an unknown request, with fake timers.
- Action: Let 15 seconds pass with ping answering; then make ping silent and let 20 seconds pass; on a second heartbeat call check() with ping silent; on a third, refuse ping as unknown and let 15 seconds pass; stop one and let a minute pass.
- Expected result: Answered pings never report dead. The silent ping reports dead exactly once, about 20 seconds in (15 s interval plus 5 s timeout). check() reports dead 5 seconds after it is called, without waiting for the interval. A refusal counts as alive. A stopped heartbeat sends no more pings.
- Test: `packages/mobile/tests/heartbeat.test.ts::the heartbeat reports a silent link dead once, counts any answer as alive, and checks at once on demand`
- Environment: jest (jest-expo preset) in Node with fake timers; the heartbeat is given a fake connection with the MobileClient interface.
- Known gaps: Backgrounding, sleep and a network change on a real phone are checked by hand on a device.
- Evidence: UNVERIFIED

<a id="mus-spec-23-17b"></a>
#### MUS-SPEC-23-17B: The desktop answers a phone's ping, read-only too

- Precondition: A paired read-only phone.
- Action: Call ping from the phone.
- Expected result: It answers with an empty result and the phone stays read-only and connected in mobile.status.
- Test: `packages/agent-app/tests/mobile-phase3-326.test.ts::the desktop answers a read-only phone’s ping`
- Environment: Node test runner; the real agent service with a fake provider, the dev relay from packages/relay on 127.0.0.1, and a Node phone built from the same MobileClient and Noise code the app uses, with Node crypto.
- Known gaps: None known.
- Evidence: UNVERIFIED

### Security leftovers from the phase 1 and 2 review (phase 3)

<a id="mus-spec-23-18a"></a>
#### MUS-SPEC-23-18A: Rows sent to the phone carry no absolute paths

- Precondition: A desktop with a folder at a temporary path whose user home part is known, a chat in it whose fake provider writes a reply and a tool row naming files by their full paths, and a paired phone.
- Action: Open the chat from the phone with deltas, run a turn, and collect every item the phone receives.
- Expected result: No item text the phone receives contains the folder's full path or the home directory; a file in the folder reads as its relative path, the folder itself as its name, and a path elsewhere under the home directory starts with ~/.
- Test: `packages/agent-app/tests/mobile-phase3-326.test.ts::tool and assistant rows reach the phone without absolute paths`
- Environment: Node test runner; the real agent service with a fake provider, the dev relay from packages/relay on 127.0.0.1, and a Node phone built from the same MobileClient and Noise code the app uses, with Node crypto.
- Known gaps: Paths outside every home directory (such as /etc/hosts) are left as they are; they name no person.
- Evidence: UNVERIFIED

<a id="mus-spec-23-18b"></a>
#### MUS-SPEC-23-18B: A phone can have only so many requests in flight

- Precondition: A paired phone, with the cap lowered to 3 and a gate that holds requests, both test seams.
- Action: Send five chats.list requests at once, then release the gate.
- Expected result: Two are refused with a message that says there are too many requests at once; the other three answer once released; a later request answers normally.
- Test: `packages/agent-app/tests/mobile-phase3-326.test.ts::a phone’s requests beyond the in-flight cap are refused and the session stays open`
- Environment: Node test runner; the real agent service with a fake provider, the dev relay from packages/relay on 127.0.0.1, and a Node phone built from the same MobileClient and Noise code the app uses, with Node crypto.
- Known gaps: The production cap (16) is not filled.
- Evidence: UNVERIFIED

<a id="mus-spec-23-18c"></a>
#### MUS-SPEC-23-18C: The desktop refuses an oversized phone frame

- Precondition: A paired phone allowed to act and a chat.
- Action: Send a chat.send whose text is 1,200,000 characters; reconnect; send a chat.send of 100,000 characters and upload a 64 KB file.
- Expected result: The oversized request fails as closed and the session ends, and no user message is added. After reconnecting the 100,000-character message starts a run and the upload is staged.
- Test: `packages/agent-app/tests/mobile-phase3-326.test.ts::a frame from the phone over 1 MB closes the session, and normal requests still fit`
- Environment: Node test runner; the real agent service with a fake provider, the dev relay from packages/relay on 127.0.0.1, and a Node phone built from the same MobileClient and Noise code the app uses, with Node crypto.
- Known gaps: The phone's own limit for frames from the desktop (8 MB) is not filled.
- Evidence: UNVERIFIED

<a id="mus-spec-23-18d"></a>
#### MUS-SPEC-23-18D: A phone revoked while a file is being staged leaves nothing staged

- Precondition: A paired phone allowed to act, a chat, and a test seam that holds staging until the test releases it.
- Action: Upload a small file; while upload.finish is held at staging, revoke the phone on the desktop; release staging.
- Expected result: upload.finish does not succeed, and the chat has no staged attachments afterwards.
- Test: `packages/agent-app/tests/mobile-phase3-326.test.ts::revoking a phone while its upload is being staged discards the file`
- Environment: Node test runner; the real agent service with a fake provider, the dev relay from packages/relay on 127.0.0.1, and a Node phone built from the same MobileClient and Noise code the app uses, with Node crypto.
- Known gaps: None known.
- Evidence: UNVERIFIED

### Several computers (phase 4)

<a id="mus-spec-23-19a"></a>
#### MUS-SPEC-23-19A: Several computers live in one app

- Precondition: Two pairing records for two computers (Studio Mac and Build box), each with its own key pair, in a memory secure store; fake connections for both.
- Action: Save both records; load them; render the Chats screen with the switcher open; choose Build box; turn on Show all computers; then remove Studio Mac.
- Expected result: Both records load with their own keys and the first stays unchanged when the second is saved. The switcher lists each computer with its connection (LAN, Relay) and access (Can act, Read only). Choosing Build box shows only its chats and its name in the computer pill; Show all lists the chats of both, each labelled with its computer. Removing Studio Mac leaves Build box’s record and keys as they were.
- Test: `packages/mobile/tests/computers.test.tsx::two computers are paired side by side, the switcher shows each one’s status, and Chats shows one computer or all`
- Environment: jest (jest-expo preset) in Node with @testing-library/react-native; screens are given fake connections with the MobileClient interface.
- Known gaps: The medium-detent sheet’s spring and the crossfade are checked by hand on a device.
- Evidence: UNVERIFIED

<a id="mus-spec-23-19b"></a>
#### MUS-SPEC-23-19B: The computer pill shows how the phone is connected

- Precondition: A computer link with a fake connect function and fake timers.
- Action: Connect over the LAN; close the connection; let 2 seconds pass, then 2 more; let the next attempt connect through the relay; then close it with revoked.
- Expected result: The link reads LAN once connected, Reconnecting right after the close and still at 2 seconds, Offline after 3 seconds down, Relay once the next attempt connects, and Revoked after the revoked close, with no further attempt.
- Test: `packages/mobile/tests/computer-link.test.ts::a computer’s link reads LAN, Relay, Reconnecting and Offline, and turns Offline only after 3 seconds down`
- Environment: jest (jest-expo preset) in Node with @testing-library/react-native and fake timers.
- Known gaps: Real network changes (Wi-Fi to cellular) are checked by hand on a device.
- Evidence: UNVERIFIED

### Offline history and the outbox (phase 4)

<a id="mus-spec-23-20a"></a>
#### MUS-SPEC-23-20A: The last known state opens without a connection

- Precondition: A cache filled while connected: a chats list with a running chat synced at 14:02, and that chat’s items.
- Action: Render the Chats screen and then the chat with an offline link; press Retry.
- Expected result: Chats lists the cached chats, the running one reading Was running. A banner says Offline with the last update time and the computer’s name, and Retry asks the link to connect. The chat shows its cached items and the same banner.
- Test: `packages/mobile/tests/offline.test.tsx::with no connection the chats and the open chat come from the cache, with a calm banner, Retry and was running`
- Environment: jest (jest-expo preset) in Node; the offline cache runs its real SQL on Node’s built-in SQLite (node:sqlite) through the same small database interface the app gives expo-sqlite.
- Known gaps: The banner’s slide is checked by hand on a device.
- Evidence: UNVERIFIED

<a id="mus-spec-23-20b"></a>
#### MUS-SPEC-23-20B: Messages written offline wait in the outbox and go out once

- Precondition: A chat opened from the cache with no connection, and a chat with a pending approval; a fake connection whose chat.send fails once as closed.
- Action: Send two messages offline; reconnect with the failing connection; reconnect again; then look at the approval card offline.
- Expected result: Both messages show as waiting to send and are stored in the outbox. On the first reconnect the first send fails as closed and nothing more is sent; on the second, chat.send is called for both, in order, with the same request ids as before (the computer keeps one run per request id, so each message runs at most once), and the outbox is empty. The approval card offline shows no Approve or Decline and says it can be answered when the computer is back.
- Test: `packages/mobile/tests/outbox.test.tsx::messages written offline are queued, go out in order once on reconnect, and approvals are never queued`
- Environment: jest (jest-expo preset) in Node; the offline cache runs its real SQL on Node’s built-in SQLite (node:sqlite) through the same small database interface the app gives expo-sqlite.
- Known gaps: A desktop answering the first send after the phone gave up is covered by the desktop’s request-id receipt (one run per id), not by this test.
- Evidence: UNVERIFIED

<a id="mus-spec-23-20c"></a>
#### MUS-SPEC-23-20C: Revoking a computer wipes what the phone cached from it

- Precondition: A cache holding chats, a chat’s items, needs and a queued message for two computers.
- Action: Revoke the first computer (the link closes with revoked); then unpair the second.
- Expected result: After the revoke nothing of the first computer is left in any table and the second computer’s rows are all still there. After unpairing the second, the cache is empty.
- Test: `packages/mobile/tests/offline-wipe.test.ts::a revoked computer’s cached chats, items, needs and outbox are wiped and another computer’s stay`
- Environment: jest (jest-expo preset) in Node; the offline cache runs its real SQL on Node’s built-in SQLite (node:sqlite) through the same small database interface the app gives expo-sqlite.
- Known gaps: The SQLite file on the device is not encrypted beyond the phone’s own storage encryption; Android backups are turned off for the app.
- Evidence: UNVERIFIED

### Rich replies (phase 4)

<a id="mus-spec-23-21a"></a>
#### MUS-SPEC-23-21A: Replies render as native Markdown with code blocks, tables and cards

- Precondition: An assistant reply with a heading, a table, a task list, inline maths, a TypeScript code block, a Mermaid block and a Vega-Lite block; the clipboard is recorded.
- Action: Render the reply; press Copy on the code block; press the Mermaid card.
- Expected result: The prose goes to the native Markdown view with the GitHub flavour. The code block shows each line with its number and the language; Copy puts the code on the clipboard, shows Copied and gives a light haptic. The Mermaid and chart blocks show as cards with their reserved height before anything renders, and pressing one opens it full screen.
- Test: `packages/mobile/tests/markdown.test.tsx::a reply renders prose as Markdown, code with line numbers and Copy, and diagrams as cards that open full screen`
- Environment: jest (jest-expo preset) in Node with @testing-library/react-native; screens are given fake connections with the MobileClient interface.
- Known gaps: The native Markdown view itself (tables, task lists, maths) is mocked in Node; it is checked on a device.
- Evidence: UNVERIFIED

<a id="mus-spec-23-21b"></a>
#### MUS-SPEC-23-21B: Markdown stays steady while a reply streams

- Precondition: A streaming reply of a paragraph, then an unfinished code fence.
- Action: Grow the code fence piece by piece, then close it and start a new paragraph.
- Expected result: The unclosed fence shows as a code block with the lines so far. While it grows, the first paragraph does not render again. Closing it keeps the code block and the new paragraph shows after it.
- Test: `packages/mobile/tests/markdown.test.tsx::while a reply streams only its last block re-renders, and an unclosed fence shows as code`
- Environment: jest (jest-expo preset) in Node with @testing-library/react-native; screens are given fake connections with the MobileClient interface.
- Known gaps: Frame timing while streaming is measured on a device.
- Evidence: UNVERIFIED

### Tablets and landscape (phase 4)

<a id="mus-spec-23-22a"></a>
#### MUS-SPEC-23-22A: Tablets and landscape get wider layouts

- Precondition: The app’s width classes and the tablet shell with a fake connection listing chats.
- Action: Classify widths 599, 600, 839 and 840; render the shell at 1194 points wide; open a chat; collapse the sidebar; render at 390 points.
- Expected result: The widths classify as compact, medium, medium and expanded. At 1194 the sidebar lists the chats, the chat column is at most 760 points wide and the inspector shows; opening a chat shows it in the column; collapsing hides the sidebar and keeps the chat. At 390 the shell shows the phone layout. app.json allows every orientation.
- Test: `packages/mobile/tests/tablet.test.tsx::width classes pick the layout, and an expanded window shows the sidebar, a capped chat column and the inspector`
- Environment: jest (jest-expo preset) in Node with @testing-library/react-native; screens are given fake connections with the MobileClient interface.
- Known gaps: Hinge-aware splitting on Android foldables needs a native WindowManager module and is deferred; split view and rotation are checked on a device.
- Evidence: UNVERIFIED

### Phase 3 follow-ups (phase 4)

<a id="mus-spec-23-23a"></a>
#### MUS-SPEC-23-23A: The desktop maps each changed row once, whoever watches

- Precondition: A paired phone with three sessions open on one chat, a second chat nobody watches, and a seam counting the characters the path scrubber reads.
- Action: Stream a 24,000-character reply in 60 pieces in the watched chat, then stream the same in the other chat.
- Expected result: All three sessions rebuild the reply exactly. The scrubber reads under three times the reply’s length in total (each new piece about twice, not the whole reply per piece and not once per session; before this change it read about thirty times). The unwatched chat’s stream costs no scrubbing at all.
- Test: `packages/agent-app/tests/mobile-phase3-326.test.ts::a streaming reply is mapped once per change for every phone watching, and not at all when none watches`
- Environment: Node test runner; the real agent service with a fake provider, the dev relay from packages/relay on 127.0.0.1, and Node phones built from the same MobileClient and Noise code the app uses, with Node crypto.
- Known gaps: CPU time is not measured; scrubbed characters stand in for it.
- Evidence: UNVERIFIED

<a id="mus-spec-23-23b"></a>
#### MUS-SPEC-23-23B: A row deleted on the desktop leaves the phone

- Precondition: A paired phone watching a chat with deltas, after two turns.
- Action: Replace the second user message on the desktop (Edit › Replace), which deletes it and everything after it, and let the new turn finish.
- Expected result: The phone receives remove ops for the deleted rows in the next numbered delta, and applying the deltas gives exactly the desktop’s timeline; chat.open is not called again.
- Test: `packages/agent-app/tests/mobile-phase3-326.test.ts::a message replaced on the desktop is removed from the phone without reopening the chat`
- Environment: Node test runner; the real agent service with a fake provider, the dev relay from packages/relay on 127.0.0.1, and Node phones built from the same MobileClient and Noise code the app uses, with Node crypto.
- Known gaps: None known.
- Evidence: UNVERIFIED

<a id="mus-spec-23-23c"></a>
#### MUS-SPEC-23-23C: The phone drops removed rows

- Precondition: The chat screen opened with three items.
- Action: Emit a delta that removes the middle item.
- Expected result: The removed item is gone from the screen, the other two stay, and chat.open is not called again.
- Test: `packages/mobile/tests/chat-stream.test.tsx::a remove op takes the row off the chat screen`
- Environment: jest (jest-expo preset) in Node with @testing-library/react-native; screens are given fake connections with the MobileClient interface.
- Known gaps: None known.
- Evidence: UNVERIFIED

<a id="mus-spec-23-23d"></a>
#### MUS-SPEC-23-23D: A reply longer than the phone’s cap stays append-only

- Precondition: A paired phone watching a chat whose fake provider streams 160 pieces of 500 characters (past the 64 KB item cap).
- Action: Stream the reply and collect the deltas.
- Expected result: Every delta for the reply is an append or a status change, never the whole item. The phone’s text is the reply’s first 65,536 characters followed by a note that the rest is on the computer, and the finished status reaches the phone.
- Test: `packages/agent-app/tests/mobile-phase3-326.test.ts::a reply that grows past the phone’s item cap is sent as appends and says the rest is on the computer`
- Environment: Node test runner; the real agent service with a fake provider, the dev relay from packages/relay on 127.0.0.1, and Node phones built from the same MobileClient and Noise code the app uses, with Node crypto.
- Known gaps: The phone shows the start of a very long reply, not its end.
- Evidence: UNVERIFIED

<a id="mus-spec-23-23e"></a>
#### MUS-SPEC-23-23E: A message sent again from the outbox is answered as sent

- Precondition: A paired phone allowed to act and a chat whose fake provider runs a turn slowly and records steers.
- Action: Send a message with a request id; send it again with the same id while the turn runs (as the outbox does when the link dropped before the answer came) and once more after it ends; steer a later turn twice with one request id.
- Expected result: Sending the same chat.send again with its request id, while the turn runs and after it ends, answers with the first run id and no error, and the chat has the message once; a steer sent again with its request id answers steered and reaches the agent once.
- Test: `packages/agent-app/tests/mobile-phase3-326.test.ts::a message or steer the computer already took is answered as sent when the phone sends it again`
- Environment: Node test runner; the real agent service with a fake provider, the dev relay from packages/relay on 127.0.0.1, and a Node phone built from the same MobileClient and Noise code the app uses, with Node crypto.
- Known gaps: A steer's request id is remembered while the computer's app runs; a steer sent again after a restart can reach the agent twice.
- Evidence: UNVERIFIED

### v3 design (phase 5)

<a id="mus-spec-23-24a"></a>
#### MUS-SPEC-23-24A: The v3 colours and type keep text readable

- Precondition: The dark and light palettes, the type scale and the motion presets of packages/mobile/src/theme.ts and motion.ts.
- Action: Measure the contrast of primary and secondary text on the canvas, on a cell and on a raised cell, of the accent label on the filled accent, and of the status hues on the canvas; list every type style; ask for a spring with Reduce Motion off and on.
- Expected result: Primary and secondary text are at least 7:1 and 4.5:1 on every surface in both palettes, the label on the filled accent is at least 4.5:1, and amber, green, red and the accent are at least 3:1 on the canvas. No type style is under 12 points, chat prose is 17 on 26, and code is 13 on 21. The snappy, gentle and bouncy springs have damping, mass and stiffness 26/0.7/330, 20/1/180 and 14/0.8/260; with Reduce Motion on, each is a 150 ms crossfade instead.
- Test: `packages/mobile/tests/v3-tokens.test.tsx::the v3 palettes keep text readable, the type never goes under 12 and Reduce Motion turns springs into a crossfade`
- Environment: jest (jest-expo preset) in Node with @testing-library/react-native; screens are given fake connections with the MobileClient interface.
- Known gaps: Glass blur and saturation are drawn by the platform and checked on a device.
- Evidence: UNVERIFIED

<a id="mus-spec-23-24b"></a>
#### MUS-SPEC-23-24B: Chats are two-line rows grouped into Active and Earlier

- Precondition: The chats screen with a fake connection listing a running chat, a chat waiting on the person, a failed chat and a finished one.
- Action: Render the screen; then emit a chats event in which the finished chat starts running.
- Expected result: There are no filter chips. Active lists the running and the waiting chat, Earlier the failed and the finished one; each row shows its title and one line of what it is doing (the waiting one says Needs you, the failed one Failed) with a status glyph that names its state for screen readers. After the event the chat that started running is under Active and the phone gives one selection haptic.
- Test: `packages/mobile/tests/chats-v3.test.tsx::chats show as two-line rows in Active and Earlier, and a chat that starts running moves into Active with a tick`
- Environment: jest (jest-expo preset) in Node with @testing-library/react-native; screens are given fake connections with the MobileClient interface.
- Known gaps: The large title collapsing into the bar and the 2.2 s shimmer are checked on a device.
- Evidence: UNVERIFIED

<a id="mus-spec-23-24c"></a>
#### MUS-SPEC-23-24C: Tool steps fold into one capsule and the live line says what runs now

- Precondition: The chat screen with a fake connection whose chat is running: a user message, a reasoning row, three tool rows (the last still running) and a streaming reply.
- Action: Render the chat; open the capsule; then emit a delta that finishes the running tool and the chat as completed, with one changed file.
- Expected result: The reasoning and tool rows are one capsule reading Working and 4 steps, not four rows; opening it lists each step. The live line under the reply names the running tool, and the reply ends with the accent caret. After the turn ends the live line is gone, the caret is gone, the capsule reads Worked with its duration and 4 steps, and a summary card says the run finished, 1 file changed, with Review; the phone gives one success haptic.
- Test: `packages/mobile/tests/chat-v3.test.tsx::a turn’s steps fold into one capsule, the live line names the running step, and a finished run shows its summary`
- Environment: jest (jest-expo preset) in Node with @testing-library/react-native; screens are given fake connections with the MobileClient interface.
- Known gaps: The caret blink, the shimmer and the summary ripple are timed on a device.
- Evidence: UNVERIFIED

<a id="mus-spec-23-24d"></a>
#### MUS-SPEC-23-24D: Send turns into Stop while a turn runs

- Precondition: The chat screen with a fake connection, access act, whose chat is running.
- Action: Read the composer with an empty field; press Stop; type a message.
- Expected result: With an empty field the composer shows Stop (with its moving ring) and no floating Working pill; pressing it calls chat.stop for the chat and gives a light haptic. With text typed it shows Steer and the hint that the message goes to the running turn.
- Test: `packages/mobile/tests/chat-v3.test.tsx::while a turn runs Send becomes Stop, and Stop stops the turn on the computer with a light tap`
- Environment: jest (jest-expo preset) in Node with @testing-library/react-native; screens are given fake connections with the MobileClient interface.
- Known gaps: The ring’s motion is checked on a device.
- Evidence: UNVERIFIED

<a id="mus-spec-23-24e"></a>
#### MUS-SPEC-23-24E: The composer opens attachments on demand

- Precondition: The chat screen with a fake connection, access act, an idle chat and a picker for attachments.
- Action: Focus the field and toggle Attach twice.
- Expected result: Focusing the composer does not open attachments. Attach toggles Photo, Camera and File. The model and send controls stay together.
- Test: `packages/mobile/tests/chat-v3.test.tsx::the composer opens attachments on demand and keeps the model with send`
- Environment: jest (jest-expo preset) in Node with @testing-library/react-native; screens are given fake connections with the MobileClient interface.
- Known gaps: Keyboard-sticky motion is checked on a device.
- Evidence: UNVERIFIED

<a id="mus-spec-23-24q"></a>
#### MUS-SPEC-23-24Q: Long work labels stay within the capsule

- Precondition: A completed turn contains a long tool label.
- Action: Expand the work capsule on a narrow phone.
- Expected result: The label can shrink and the step count remains visible inside the chat column.
- Test: `packages/mobile/tests/chat-v3.test.tsx::long work labels stay inside the mobile capsule and keep the step count visible`
- Environment: React Native mobile renderer.
- Known gaps: Physical device verification remains part of the release run.
- Evidence: UNVERIFIED

<a id="mus-spec-23-24f"></a>
#### MUS-SPEC-23-24F: An approval reads as its question, the command and one filled action

- Precondition: An approval card for the command pnpm db:reset --seed with a reason, once for a phone that can act and once for a watch-only phone.
- Action: Render it for the acting phone and press Approve; render it for the watch-only phone.
- Expected result: The card’s title is the question Run this command?, then the command in a code well, then the reason; Approve is the one filled action and Decline is plain; one quiet line says approving for the whole chat is a desktop setting. Pressing Approve calls approval.respond with accept and settles into an Approved receipt with a success haptic. The watch-only card keeps its question and command but has no buttons and says where to answer it.
- Test: `packages/mobile/tests/approval-v3.test.tsx::an approval reads as its question, the command, one line of why and one filled Approve, and a watch-only phone is told where to answer`
- Environment: jest (jest-expo preset) in Node with @testing-library/react-native; screens are given fake connections with the MobileClient interface.
- Known gaps: Face ID before approving is the app lock of a later phase.
- Evidence: UNVERIFIED

<a id="mus-spec-23-24g"></a>
#### MUS-SPEC-23-24G: Answering the last request is all clear

- Precondition: Needs you with a fake connection listing one approval.
- Action: Approve it; let the computer’s needs event say nothing waits.
- Expected result: The header counts 1 waiting before. After the answer the screen shows All clear, the answered request as a receipt under Just answered, and exactly one success haptic for the moment.
- Test: `packages/mobile/tests/needs-you-v3.test.tsx::answering the last request shows All clear with one success haptic`
- Environment: jest (jest-expo preset) in Node with @testing-library/react-native; screens are given fake connections with the MobileClient interface.
- Known gaps: The drawn check and the ring burst are timed on a device; with Reduce Motion the check is static.
- Evidence: UNVERIFIED

<a id="mus-spec-23-24h"></a>
#### MUS-SPEC-23-24H: The glass tab bar keeps search in its own circle

- Precondition: The tab bar with the Chats tab selected and two requests waiting.
- Action: Render it; press Needs you; press the search circle.
- Expected result: Four tabs show with Chats selected and a badge of 2 on Needs you; search is a separate button. Pressing Needs you goes to that tab with a selection haptic; pressing search opens Chats with its search field.
- Test: `packages/mobile/tests/tabbar.test.tsx::the glass tab bar shows four tabs and the Needs you count, with search as its own circle`
- Environment: jest (jest-expo preset) in Node with @testing-library/react-native; screens are given fake connections with the MobileClient interface.
- Known gaps: The glass material (iOS 26 glass, blur below it, tonal surface on Android) is drawn natively and checked on a device.
- Evidence: UNVERIFIED

<a id="mus-spec-23-24i"></a>
#### MUS-SPEC-23-24I: Computers show watch-only with an eye, and pairing ends on a moment

- Precondition: Two computers, one that can act and one watch-only; the pair screen with a pairing that confirms.
- Action: Open the computer switcher and Settings; pair.
- Expected result: In the switcher and in Settings the watch-only computer carries an eye described as Watch only and the other carries none, and neither shows an access pill. After pairing the screen shows the paired moment: Paired with the computer’s name, that nobody in between can read what passes, and a Continue action, with a success haptic.
- Test: `packages/mobile/tests/computers-v3.test.tsx::a watch-only computer carries an eye in the switcher and Settings, and pairing ends on the paired moment`
- Environment: jest (jest-expo preset) in Node with @testing-library/react-native; screens are given fake connections with the MobileClient interface.
- Known gaps: The fingerprint scramble and shield animation are checked on a device.
- Evidence: UNVERIFIED

### Diff review with keep and undo (phase 5)

<a id="mus-spec-23-24j"></a>
#### MUS-SPEC-23-24J: A phone reads a chat’s changed files and a highlighted diff

- Precondition: A desktop with a folder that is a Git repository and a chat in it whose fake provider edits src/store.ts inside a function and adds src/key.ts during a turn; a paired read-only phone.
- Action: Run the turn; from the phone call changes.list for the chat, changes.diff for src/store.ts, and changes.diff for README.md, which is in the folder but not changed by the turn.
- Expected result: changes.list names the turn and lists both files by folder-relative path with their added and removed counts, both to review. The diff of src/store.ts has one hunk named after the function it is in, its removed line marked removed with no number, its added line marked added with its new line number, context lines around them, the changed words marked on both lines, and its code split into coloured tokens from a palette with a dark and a light colour. Nothing in either answer holds the folder’s absolute path. README.md is refused as not one of the turn’s changes.
- Test: `packages/agent-app/tests/mobile-phase5-326.test.ts::a phone lists a chat’s changed files and reads a highlighted diff with function-named hunks`
- Environment: Node test runner; the real agent service with a fake provider that edits files in a temporary Git repository during its turn, the dev relay from packages/relay on 127.0.0.1, and Node phones built from the same MobileClient and Noise code the app uses, with Node crypto.
- Known gaps: Highlighting covers the common languages bundled with the desktop’s runtime; other files come as plain text.
- Evidence: UNVERIFIED

<a id="mus-spec-23-24k"></a>
#### MUS-SPEC-23-24K: A 5,000-line diff comes in pages without holding up the desktop

- Precondition: The chat of 24J whose turn also writes a new 5,000-line file.
- Action: Read the file’s diff page by page with changes.diff; while each page is read, ping the desktop from a second session.
- Expected result: Every page holds at most 400 lines and names where the next starts; the pages together hold all 5,000 lines once, in order. Each page answers in under 1,500 ms, and every ping sent meanwhile answers in under 500 ms.
- Test: `packages/agent-app/tests/mobile-phase5-326.test.ts::a 5,000-line diff comes in pages without holding up the desktop`
- Environment: Node test runner; the real agent service with a fake provider that edits files in a temporary Git repository during its turn, the dev relay from packages/relay on 127.0.0.1, and Node phones built from the same MobileClient and Noise code the app uses, with Node crypto.
- Known gaps: Times are measured on the CI runner; the receipt in the PR lists the times measured locally.
- Evidence: UNVERIFIED

<a id="mus-spec-23-24l"></a>
#### MUS-SPEC-23-24L: Keep and undo use the desktop’s review commands, and only with act

- Precondition: The chat of 24J after its turn; a paired phone, first read-only; a gate that holds a request after its reads.
- Action: While read-only, call changes.keep and changes.undo. Allow the phone to act; keep src/key.ts; undo the hunk of src/store.ts. Write src/key.ts again on disk and undo it with the hash read before. Hold an undo of src/key.ts at the gate, revoke the phone on the desktop, and release it.
- Expected result: The read-only calls are refused as read only and nothing changes on disk or in the review marks. Keep marks src/key.ts kept on the desktop and changes.list then shows it kept. Undoing the hunk puts src/store.ts back to its text before the turn byte for byte. The undo with the old hash answers stale and leaves the file as written. The undo held while the phone was revoked fails and leaves the file as it was.
- Test: `packages/agent-app/tests/mobile-phase5-326.test.ts::keep and undo use the desktop’s review commands; a read-only phone, a stale hash or a revoke mid-action changes nothing`
- Environment: Node test runner; the real agent service with a fake provider that edits files in a temporary Git repository during its turn, the dev relay from packages/relay on 127.0.0.1, and Node phones built from the same MobileClient and Noise code the app uses, with Node crypto.
- Known gaps: Undo all on the phone undoes file by file; a file renamed by the turn is undone as the desktop does it, not exercised here.
- Evidence: UNVERIFIED

<a id="mus-spec-23-24m"></a>
#### MUS-SPEC-23-24M: A phone that can act stops a running turn

- Precondition: A desktop chat whose fake provider runs a turn until stopped; a paired phone, first read-only.
- Action: Call chat.stop while read-only; allow the phone to act; call chat.stop.
- Expected result: The read-only call is refused and the turn keeps running; with act the turn stops and the chat is no longer running.
- Test: `packages/agent-app/tests/mobile-phase5-326.test.ts::a phone that can act stops a running turn, and a read-only one can’t`
- Environment: Node test runner; the real agent service with a fake provider, the dev relay from packages/relay on 127.0.0.1, and Node phones built from the same MobileClient and Noise code the app uses, with Node crypto.
- Known gaps: None known.
- Evidence: UNVERIFIED

<a id="mus-spec-23-24n"></a>
#### MUS-SPEC-23-24N: The changes screen keeps and undoes files

- Precondition: The changes screen with a fake connection whose changes.list answers three files, one already kept; access act, then read-only.
- Action: Render it; swipe one file right and another left; render it read-only.
- Expected result: The ring and the header say 1 of 3 kept. Files to review show their counts and the kept one says Kept. Swiping right calls changes.keep with the whole file; swiping left calls changes.undo with the file’s hash, and each row then says Kept or Undone. Read-only shows the files and the ring but no Keep all or Undo all, and swipes do nothing.
- Test: `packages/mobile/tests/changes-screen.test.tsx::the changes screen shows the review ring and files, keeps and undoes by swipe, and hides actions when read only`
- Environment: jest (jest-expo preset) in Node with @testing-library/react-native; screens are given fake connections with the MobileClient interface.
- Known gaps: Swipe feel is checked on a device.
- Evidence: UNVERIFIED

<a id="mus-spec-23-24o"></a>
#### MUS-SPEC-23-24O: The diff is built for a phone and pages a 5,000-line file

- Precondition: The diff screen with a fake connection whose changes.diff answers two hunks named after functions, then a 5,000-line file in pages of 400 lines.
- Action: Render the first file; press Keep in the toolbar, then next and Undo; open the 5,000-line file and scroll to its end.
- Expected result: Each hunk has a pill named in its function, removed lines have no number and added lines their new number, and the toolbar reads 1 of 2. Keep calls changes.keep with the focused hunk and folds it into a Kept pill; next moves to 2 of 2 and Undo calls changes.undo with that hunk. The 5,000-line file renders its first page with only a window of rows mounted and asks for the next page only as the reader nears the end, until it has all 5,000 lines.
- Test: `packages/mobile/tests/diff-screen.test.tsx::the diff shows function-named hunks with one gutter, keeps and undoes from the toolbar and pages a 5,000-line file`
- Environment: jest (jest-expo preset) in Node with @testing-library/react-native; screens are given fake connections with the MobileClient interface.
- Known gaps: Scrolling frame time is measured on a device.
- Evidence: UNVERIFIED

<a id="mus-spec-23-24p"></a>
#### MUS-SPEC-23-24P: Landscape and tablets show the diff side by side

- Precondition: The diff screen with a fake connection answering one hunk with one removed and one added line.
- Action: Render it 390 points wide, then 844 points wide.
- Expected result: At 390 the diff is inline (one column). At 844 it is split: the removed line on the left with its old number and the added line on the right with its new number, in the same row.
- Test: `packages/mobile/tests/diff-screen.test.tsx::landscape and tablet widths show the diff side by side`
- Environment: jest (jest-expo preset) in Node with @testing-library/react-native; screens are given fake connections with the MobileClient interface.
- Known gaps: Anchoring the focused hunk through a rotation is checked on a device.
- Evidence: UNVERIFIED

### Off until the phone app ships

<a id="mus-spec-23-25a"></a>
#### MUS-SPEC-23-25A: Settings shows no Phone section while phone access is off

- Precondition: The desktop app with default settings, so phone access is off.
- Action: Open Settings › Integrations, then search Settings for "phone" and for "pair". Then turn phone access on and open Integrations again.
- Expected result: Integrations shows no Phone section and never asks the runtime for phone status. Neither search leads to Integrations ("pair" finds nothing; "phone" still finds Chat, through "microphone"). With phone access on, the Phone section is shown and both searches find Integrations.
- Test: `packages/agent-app/tests/phone-access-off-dom.tsx::Settings has no Phone section until phone access is turned on`
- Environment: DOM suite (linkedom) rendering the real Settings screen with a stubbed bridge; no runtime.
- Known gaps: Phone access is turned on through the settings store, as a saved settings file would; there is no switch for it in Settings yet.
- Evidence: UNVERIFIED

<a id="mus-spec-23-25b"></a>
#### MUS-SPEC-23-25B: The runtime keeps phone access closed while it is off

- Precondition: A data folder with a relay address saved, same-network connections on, one paired phone on record, and settings that leave phone access at its default.
- Action: Start the agent service, read the phone status, and try to set the relay, start pairing and turn same-network connections on. Then turn phone access on and start pairing.
- Expected result: The relay link is off and the same-network listener has no address. Each pairing command refuses with "Phone access is off in this version of Muster." The paired phone is still on record. Once phone access is on, pairing no longer refuses for that reason and the same-network listener gets an address.
- Test: `packages/agent-app/tests/phone-access-off.test.ts::phone access off by default: no relay link, no same-network listener, pairing refused, records kept`
- Environment: Node test runner; the real agent service and settings and phone domains with a test secret store; the listener is limited to loopback; the relay address points nowhere; no network.
- Known gaps: Does not connect a phone; the existing phone tests run with phone access on.
- Evidence: UNVERIFIED

<a id="mus-spec-23-933a"></a>
#### MUS-SPEC-23-933A: Projects opens the right computer and ignores folders with the same name

- Precondition: A paired computer has project and folder chats.
- Action: Open the chat list and inspect the project conversations.
- Expected result: The phone groups live project chats by computer and project, excludes folders and opens the selected conversation with read-only access.
- Test: `packages/mobile/tests/projects.test.tsx::Projects opens the right computer and ignores folders with the same name`
- Environment: Node with a paired desktop fixture or React Native screen harness.
- Known gaps: Physical devices and store distribution.
- Evidence: UNVERIFIED

<a id="mus-spec-23-933b"></a>
#### MUS-SPEC-23-933B: a phone starts a new chat in a folder or project with the chosen provider and model, and it appears on the desktop

- Precondition: A paired computer has project and folder chats.
- Action: Open the chat list and inspect the project conversations.
- Expected result: The phone receives project identity on project chats only, without using a display name as a key.
- Test: `packages/agent-app/tests/mobile-326.test.ts::a phone starts a new chat in a folder or project with the chosen provider and model, and it appears on the desktop`
- Environment: Node with a paired desktop fixture or React Native screen harness.
- Known gaps: Physical devices and store distribution.
- Evidence: UNVERIFIED

<a id="mus-spec-23-951a"></a>
#### MUS-SPEC-23-951A: a read-only phone browses a local task and opens its latest run without starting work

- Precondition: A read-only phone paired to a local workspace with a project.
- Action: Browse tasks and inspect a run started on the computer.
- Expected result: The phone sees a project before its first conversation. A task run started on desktop opens on the phone. The response omits local paths and private task data. Archived projects are no longer available.
- Test: `packages/agent-app/tests/mobile-326.test.ts::a read-only phone browses a local task and opens its latest run without starting work`
- Environment: Paired Node client and desktop over the test relay, or the React Native screen harness.
- Known gaps: No store build or physical phone.
- Evidence: UNVERIFIED

<a id="mus-spec-23-951b"></a>
#### MUS-SPEC-23-951B: Projects expands tasks on the selected computer and opens the run without dispatch

- Precondition: A read-only phone paired to a local workspace with a project.
- Action: Browse tasks and inspect a run started on the computer.
- Expected result: Tasks load on demand with owner, status and run outcome. Opening a run uses its source computer. Conversations remain accessible. Expanding a project does not reload the list. No action request is sent.
- Test: `packages/mobile/tests/projects.test.tsx::Projects expands tasks on the selected computer and opens the run without dispatch`
- Environment: Paired Node client and desktop over the test relay, or the React Native screen harness.
- Known gaps: No store build or physical phone.
- Evidence: UNVERIFIED

### Files (phase 6)

<a id="mus-spec-23-26a"></a>
#### MUS-SPEC-23-26A: A phone browses the chat’s folder one level at a time

- Precondition: A desktop with a folder that is a Git repository holding src/store.ts, src/types.ts and README.md, with src/store.ts changed and src/key.ts added since the last commit, and a chat in that folder; a paired read-only phone.
- Action: From the phone call files.list for the chat with no path, then with the path src.
- Expected result: The first answer names the folder by its name, lists src before README.md, and marks src as holding 2 changes. The second lists key.ts as added, store.ts as modified and types.ts unchanged, each with its folder-relative path. Neither answer holds the folder’s absolute path, and a read-only phone is allowed to read.
- Test: `packages/agent-app/tests/mobile-phase6-326.test.ts::a phone browses the chat’s folder one level at a time with each file’s Git state`
- Environment: Node test runner; the real agent service with a fake provider in a temporary Git repository, the dev relay from packages/relay on 127.0.0.1, and Node phones built from the same MobileClient and Noise code the app uses, with Node crypto.
- Known gaps: Listings stop at the desktop’s own cap of 2,000 entries a folder.
- Evidence: UNVERIFIED

<a id="mus-spec-23-26b"></a>
#### MUS-SPEC-23-26B: A phone reads a file highlighted, in pages, and finds in it

- Precondition: The folder of 25A with a TypeScript file of 1,000 lines, where lines 10, 500 and 990 hold the word needle.
- Action: From the phone call files.read for the file, then for its next page, then with the query needle.
- Expected result: The first page holds lines 1 to 400 split into coloured tokens from a palette of [dark, light] pairs, says 1,000 lines in total and names 400 as where the next page starts; the next page starts at line 401. The query answers the match lines 9, 499 and 989 (counted from 0).
- Test: `packages/agent-app/tests/mobile-phase6-326.test.ts::a phone reads a file highlighted, in pages, and finds the lines that match`
- Environment: Node test runner; the real agent service with a fake provider in a temporary Git repository, the dev relay from packages/relay on 127.0.0.1, and Node phones built from the same MobileClient and Noise code the app uses, with Node crypto.
- Known gaps: Each page is highlighted on its own, so a comment or string that starts on an earlier page is coloured from where the page starts.
- Evidence: UNVERIFIED

<a id="mus-spec-23-26c"></a>
#### MUS-SPEC-23-26C: Paths stay inside the chat’s folder, and binary and large files are named, not sent

- Precondition: The folder of 25A, a secret file next to it outside the folder, a link inside the folder to that file and a link to the folder’s parent, a binary file and a 600 KB text file in the folder.
- Action: From the phone call files.read with ../secret.txt, with the secret file’s absolute path, with ~/secret.txt, with the link to the file and through the link to the parent, and files.list with .. and through the link to the parent; then files.read for the binary file and the large file.
- Expected result: Every path out of the folder is refused, no answer holds the secret’s text or the folder’s absolute path, and the link entries are not listed. The binary file answers binary with no lines and the large file answers too large with no lines.
- Test: `packages/agent-app/tests/mobile-phase6-326.test.ts::paths stay inside the chat’s folder, and binary and large files are named, not sent`
- Environment: Node test runner; the real agent service with a fake provider in a temporary Git repository, the dev relay from packages/relay on 127.0.0.1, and Node phones built from the same MobileClient and Noise code the app uses, with Node crypto.
- Known gaps: Windows junctions are covered by the desktop’s own path checks, not exercised here.
- Evidence: UNVERIFIED

<a id="mus-spec-23-26d"></a>
#### MUS-SPEC-23-26D: The files screen drills down, filters to changed and recent files, and shows recent cards

- Precondition: The files screen with a fake connection whose files.list answers the folder atlas-api and its src folder, and whose git.status answers two changed files; one file opened before.
- Action: Render it; press src; choose Changed, then Recent.
- Expected result: The title is atlas-api and src shows 2 modified. Pressing src asks files.list for src, the title becomes src and the subtitle reads atlas-api › src. Changed lists the two changed files with Modified and Added in words. Recent and the Opened recently cards show the file opened before.
- Test: `packages/mobile/tests/files-screen.test.tsx::the files screen drills down one folder at a time and filters to changed and recent files`
- Environment: jest (jest-expo preset) in Node with @testing-library/react-native; screens are given fake connections with the MobileClient interface.
- Known gaps: The push and the collapsing title are checked on a device.
- Evidence: UNVERIFIED

<a id="mus-spec-23-26e"></a>
#### MUS-SPEC-23-26E: The file viewer numbers lines, finds, wraps, sizes text and hands off to the diff and the chat

- Precondition: The file viewer with a fake connection whose files.read answers a changed file of three lines, two of which hold xadd, then a binary file.
- Action: Render the first file; type xadd in find and press next; turn wrap off; make the text larger; press Show diff and Ask about this; render the binary file.
- Expected result: Each line shows its number. Find calls files.read with the query and reads 1 of 2, then 2 of 2 after next. Wrap off and a larger text size change the code style. Show diff and Ask about this call their handlers with the file’s path. The binary file says to open it on Studio Mac and shows no lines.
- Test: `packages/mobile/tests/file-viewer.test.tsx::the file viewer numbers lines, finds with a count, wraps, sizes text and opens the diff or the chat`
- Environment: jest (jest-expo preset) in Node with @testing-library/react-native; screens are given fake connections with the MobileClient interface.
- Known gaps: Pinch to resize is checked on a device; the buttons step the size.
- Evidence: UNVERIFIED

### Git (phase 6)

<a id="mus-spec-23-26f"></a>
#### MUS-SPEC-23-26F: A phone reads the branch, the files to commit and the agent’s message

- Precondition: The folder of 25A on a branch that tracks a bare repository and is one commit ahead of it, whose remote address carries a token; a chat whose last turn ended with a reply; a paired read-only phone.
- Action: From the phone call git.status for the chat.
- Expected result: The answer names the branch, its upstream, 1 ahead and 0 behind, and lists src/key.ts as added and src/store.ts as modified. Its message has the chat’s title as the subject and the first paragraph of the reply as the body. Nothing in the answer holds the token, the remote address or the folder’s absolute path.
- Test: `packages/agent-app/tests/mobile-phase6-326.test.ts::a phone reads the branch, the files to commit and the agent’s message, and never the remote’s token`
- Environment: Node test runner; the real agent service with a fake provider in a temporary Git repository with a bare repository as its remote, the dev relay from packages/relay on 127.0.0.1, and Node phones built from the same MobileClient and Noise code the app uses, with Node crypto.
- Known gaps: None known.
- Evidence: UNVERIFIED

<a id="mus-spec-23-26g"></a>
#### MUS-SPEC-23-26G: Commit and push run on the desktop, only with act, and only the chosen files

- Precondition: The folder of 25F with a bare repository as its remote; a paired phone, first read-only; a gate that holds a write after its reads.
- Action: While read-only, call git.commit. Allow the phone to act; hold a commit of src/key.ts at the gate, revoke the phone on the desktop and release it. Pair again with act; commit src/key.ts with an old revision; then commit only src/key.ts with push.
- Expected result: The read-only call is refused as read only and the revoked one fails; neither makes a commit. The old revision is refused and makes no commit. The last commit holds only src/key.ts with the given message, src/store.ts stays modified and uncommitted, the push lands in the bare repository, and the answer says pushed with 0 ahead.
- Test: `packages/agent-app/tests/mobile-phase6-326.test.ts::commit and push run on the desktop with only the chosen files; read-only, a revoke mid-commit or an old revision commit nothing`
- Environment: Node test runner; the real agent service with a fake provider in a temporary Git repository with a bare repository as its remote, the dev relay from packages/relay on 127.0.0.1, and Node phones built from the same MobileClient and Noise code the app uses, with Node crypto.
- Known gaps: Pushing to a host that asks for a password is the desktop’s credential helper’s business and is not exercised.
- Evidence: UNVERIFIED

<a id="mus-spec-23-26h"></a>
#### MUS-SPEC-23-26H: Switching branches finds, creates and pauses a running agent first

- Precondition: The folder of 25F with a second local branch and a remote branch; a chat whose fake provider runs a turn until stopped; a paired phone with act.
- Action: Call git.branches; switch to the local branch; create a new branch; switch to the remote branch; start the turn and switch back to the first branch while it runs.
- Expected result: git.branches lists both local branches with the current one marked, the remote branch, and how many uncommitted files move with a switch. Each switch lands on the named branch, the remote one as a local branch tracking it. While the turn runs the switch first stops the turn, then switches, and answers that the agent was paused.
- Test: `packages/agent-app/tests/mobile-phase6-326.test.ts::switching branches finds, creates and checks out remote branches, and pauses a running agent first`
- Environment: Node test runner; the real agent service with a fake provider in a temporary Git repository with a bare repository as its remote, the dev relay from packages/relay on 127.0.0.1, and Node phones built from the same MobileClient and Noise code the app uses, with Node crypto.
- Known gaps: None known.
- Evidence: UNVERIFIED

<a id="mus-spec-23-26i"></a>
#### MUS-SPEC-23-26I: A pull request opens through the desktop’s own GitHub commands

- Precondition: The folder of 25F, with the desktop’s GitHub commands answered by a stand-in that records its calls and puts a token into the draft’s compare address; a paired phone, first read-only.
- Action: Call pr.draft; call pr.create while read-only; allow the phone to act and call pr.create with a title, a Markdown description, draft on and a reviewer.
- Expected result: The draft gives the head, the base and the title and holds no token. The read-only create is refused and reaches no GitHub command. The create calls the desktop’s github.pr.create for the chat’s folder with the title, description, draft and push, then github.pr.requestReview with the reviewer, and answers the pull request’s number and address.
- Test: `packages/agent-app/tests/mobile-phase6-326.test.ts::a pull request opens through the desktop’s own GitHub commands, only with act and with no token sent`
- Environment: Node test runner; the real agent service with a fake provider in a temporary Git repository, the desktop’s GitHub commands answered by a recording stand-in, the dev relay from packages/relay on 127.0.0.1, and Node phones built from the same MobileClient and Noise code the app uses, with Node crypto.
- Known gaps: Labels are not set yet: the desktop has no label command to reuse. The real GitHub call is the desktop’s own, tested with its domain.
- Evidence: UNVERIFIED

<a id="mus-spec-23-26j"></a>
#### MUS-SPEC-23-26J: Source control chooses files, edits the agent’s message and commits and pushes

- Precondition: The source control screen with a fake connection whose git.status answers branch feat/session-streams 2 ahead, three files and a message written by the agent; access act, then read-only.
- Action: Render it; untick one file; edit the message; press Commit and push; render it read-only.
- Expected result: The branch line reads feat/session-streams and 2 ahead, To commit reads 3 of 3 and then 2 of 3, and the message shows Written by the agent. Commit and push calls git.commit with the revision, the two ticked paths, the edited message and push. Read-only shows the files and the message but no Commit buttons.
- Test: `packages/mobile/tests/source-control.test.tsx::source control chooses files, edits the agent’s message and commits and pushes, and hides commit when read only`
- Environment: jest (jest-expo preset) in Node with @testing-library/react-native; screens are given fake connections with the MobileClient interface.
- Known gaps: The two-step progress in the button is checked on a device.
- Evidence: UNVERIFIED

<a id="mus-spec-23-26k"></a>
#### MUS-SPEC-23-26K: The branch sheet finds or creates a branch and the pull request sheet opens one

- Precondition: The switch-branch sheet with a fake connection whose git.branches answers two local branches, one remote branch and 2 uncommitted files, with the chat running; then the pull request sheet with a draft.
- Action: Type fix in the find field; press Create fix; open the sheet again and press the remote branch. Then fill the pull request sheet, turn Draft on, add a reviewer and press Open pull request.
- Expected result: The sheet says 2 uncommitted files move with you and that the agent pauses first. Typing filters the list and offers Create “fix”, which calls git.switch with create. Pressing the remote branch calls git.switch with remote. The pull request sheet reads head into base, and Open pull request calls pr.create with the title, the description, draft and the reviewer.
- Test: `packages/mobile/tests/branch-and-pr.test.tsx::the branch sheet finds, creates and switches, and the pull request sheet opens a draft with reviewers`
- Environment: jest (jest-expo preset) in Node with @testing-library/react-native; screens are given fake connections with the MobileClient interface.
- Known gaps: Sheet detents are checked on a device.
- Evidence: UNVERIFIED

### Terminal (phase 6)

<a id="mus-spec-23-26l"></a>
#### MUS-SPEC-23-26L: A phone watches the chat’s terminals and types into one only with act

- Precondition: A desktop chat with two terminals in the desktop’s terminal sessions (stood in for by a recording host), one of which has printed a line; a paired phone, first read-only; a gate that holds a write after its reads.
- Action: Call terminal.list and terminal.open for the first terminal; print a line on it; call terminal.input while read-only; allow the phone to act and send ls and a return; hold another input at the gate, revoke the phone and release it.
- Expected result: terminal.list names both terminals by title with their status. terminal.open answers what the terminal printed so far, and the printed line reaches the phone as a terminal event for that terminal. The read-only input is refused and reaches no terminal. With act the input reaches the desktop’s terminal exactly. The input held while the phone was revoked fails and reaches no terminal.
- Test: `packages/agent-app/tests/mobile-terminal-326.test.ts::a phone watches the chat’s terminals and types into one only with act`
- Environment: Node test runner; the real agent service with a fake provider, the desktop’s terminal sessions stood in for by a recording host registered the way the desktop registers its own, the dev relay from packages/relay on 127.0.0.1, and Node phones built from the same MobileClient and Noise code the app uses, with Node crypto.
- Known gaps: The desktop app’s own terminal sessions are wired to the same host in the main process; that wiring is checked by the type checker and on a device, not here.
- Evidence: UNVERIFIED

<a id="mus-spec-23-26m"></a>
#### MUS-SPEC-23-26M: A runaway terminal does not flood the phone

- Precondition: The phone of 25L watching a terminal.
- Action: Print 8 MB on the terminal as fast as the host can, then one last line; ping the desktop meanwhile.
- Expected result: The phone receives at most 1 MB of terminal output in total, a note that says how much was skipped, and the last line. Every ping answers in under 500 ms.
- Test: `packages/agent-app/tests/mobile-terminal-326.test.ts::a runaway terminal is capped and coalesced before it reaches the phone`
- Environment: Node test runner; the real agent service with a fake provider, the desktop’s terminal sessions stood in for by a recording host registered the way the desktop registers its own, the dev relay from packages/relay on 127.0.0.1, and Node phones built from the same MobileClient and Noise code the app uses, with Node crypto.
- Known gaps: Times are measured on the CI runner.
- Evidence: UNVERIFIED

<a id="mus-spec-23-26n"></a>
#### MUS-SPEC-23-26N: The terminal screen shows live output in tabs with a key row that latches ctrl

- Precondition: The terminal screen with a fake connection whose terminal.list answers two terminals and whose terminal.open answers earlier output with colour codes; access act, then read-only.
- Action: Render it; emit output for the open terminal; press ctrl, then type c in the input line; press tab and the up arrow; type ls and send; switch to the second tab; render it read-only.
- Expected result: Both terminals show as tabs and the first is open. The earlier output and the emitted output show without their colour codes. Ctrl then c sends the control character 0x03; tab sends a tab and up the arrow’s escape sequence; ls sends ls and a return. The second tab calls terminal.open for it. Read-only shows the output but no key row and no input line.
- Test: `packages/mobile/tests/terminal-screen.test.tsx::the terminal shows live output in tabs and sends keys with a ctrl latch, and only watches when read only`
- Environment: jest (jest-expo preset) in Node with @testing-library/react-native; screens are given fake connections with the MobileClient interface.
- Known gaps: Colours are taken out, not drawn; the key row riding the keyboard is checked on a device.
- Evidence: UNVERIFIED

<a id="mus-spec-23-26o"></a>
#### MUS-SPEC-23-26O: Live terminal access changes and late output

- Precondition: An acting phone with two open desktop shells.
- Action: Switch tabs, receive output from both, lose write access, then close the screen.
- Expected result: Only the selected shell shows new output, dropped output is identified, a downgrade removes input immediately, and leaving detaches the feed without killing the shell.
- Test: `packages/mobile/tests/terminal-screen.test.tsx::terminal output stays with its tab and a downgrade removes input`
- Environment: React Native screen harness with a synthetic bridge.
- Known gaps: OS keyboard and network transitions need device tests.
- Evidence: UNVERIFIED

<a id="mus-spec-23-952a"></a>
#### MUS-SPEC-23-952A: Leave the rest of the desktop index intact

- Precondition: A phone with act access, a new file and a separate file with both staged and unstaged changes.
- Action: Commit the new file from the phone.
- Expected result: The commit contains only the chosen file. The unrelated staged blob and its unstaged working copy remain unchanged.
- Test: `packages/agent-app/tests/mobile-phase6-326.test.ts::a phone commit preserves a partially staged file on the desktop`
- Environment: Paired client, local relay and disposable Git repository.
- Known gaps: Does not contact a remote host.
- Evidence: UNVERIFIED

<a id="mus-spec-23-966a"></a>
#### MUS-SPEC-23-966A: navigating during a read and reconnecting never displays a previous file

- Precondition: A paired phone opens a file with controlled desktop replies.
- Action: Open another file while the first is pending and reconnect to the same device.
- Expected result: Only the new file and current connection supply the visible status and content.
- Test: `packages/mobile/tests/file-viewer.test.tsx::navigating during a read and reconnecting never displays a previous file`
- Environment: Jest with the native screen and a simulated desktop connection.
- Known gaps: Physical device transport.
- Evidence: UNVERIFIED

<a id="mus-spec-23-966b"></a>
#### MUS-SPEC-23-966B: Find keeps only the latest results and indicates capped counts

- Precondition: A paired phone opens a file with controlled desktop replies.
- Action: Submit two searches, complete the older one last and clear the field.
- Expected result: The last search wins, capped counts show a plus, and clearing disables navigation.
- Test: `packages/mobile/tests/file-viewer.test.tsx::Find keeps only the latest results and indicates capped counts`
- Environment: Jest with the native screen and a simulated desktop connection.
- Known gaps: Physical device transport.
- Evidence: UNVERIFIED

<a id="mus-spec-23-966c"></a>
#### MUS-SPEC-23-966C: a phone can retry an interrupted read without leaving the file

- Precondition: A paired phone opens a file with controlled desktop replies.
- Action: Retry a failed first page.
- Expected result: The same file opens without the stale error or a second navigation.
- Test: `packages/mobile/tests/file-viewer.test.tsx::a phone can retry an interrupted read without leaving the file`
- Environment: Jest with the native screen and a simulated desktop connection.
- Known gaps: Physical device transport.
- Evidence: UNVERIFIED

<a id="mus-spec-23-989a"></a>
#### MUS-SPEC-23-989A: project decisions use only the selected computer and current run and refresh after approval

- Precondition: A paired phone has one current task run and another unrelated conversation.
- Action: Observe live requests, change access and resolve an approval or reconnect.
- Expected result: The live run only displays its own requests and respects access changes. Resolving a request refreshes the task.
- Test: `packages/mobile/tests/projects.test.tsx::project decisions use only the selected computer and current run and refresh after approval`
- Environment: Native screen tests with a controlled mobile connection.
- Known gaps: No physical phone or production relay.
- Evidence: UNVERIFIED

<a id="mus-spec-23-989b"></a>
#### MUS-SPEC-23-989B: a late initial list cannot restore an answered request or carry access to a new connection

- Precondition: A paired phone has one current task run and another unrelated conversation.
- Action: Observe live requests, change access and resolve an approval or reconnect.
- Expected result: Only the current connection and latest event can supply actionable requests.
- Test: `packages/mobile/tests/needs-you-screen.test.tsx::a late initial list cannot restore an answered request or carry access to a new connection`
- Environment: Native screen tests with a controlled mobile connection.
- Known gaps: No physical phone or production relay.
- Evidence: UNVERIFIED

<a id="mus-spec-23-989c"></a>
#### MUS-SPEC-23-989C: Reject stale decisions over the phone link

- Precondition: A project run has an approval on the computer.
- Action: Pair a phone, read the task and request, try to approve read-only, then allow and approve. Deliver the old attention snapshot after completion.
- Expected result: Only the authorized approval reaches the run. No settled request is offered again.
- Test: `packages/agent-app/tests/mobile-326.test.ts::a paired project decision clears even when the initial attention snapshot was late`
- Environment: Local desktop service, relay and Node phone client.
- Known gaps: Physical phone and production network.
- Evidence: UNVERIFIED

<a id="mus-spec-23-989d"></a>
#### MUS-SPEC-23-989D: Custom answers survive transport errors

- Precondition: A paired phone can act on a question that accepts a custom answer.
- Action: Type a filename, press send twice, fail the connection and retry successfully.
- Expected result: One request is sent per attempt. The answer survives the error and a receipt replaces the controls on success.
- Test: `packages/mobile/tests/needs-you-screen.test.tsx::a custom phone answer is sent once until a reply arrives and can retry a failed send`
- Environment: React Native test renderer with a delayed connection.
- Known gaps: Physical device keyboard.
- Evidence: UNVERIFIED

<a id="mus-spec-23-991a"></a>
#### MUS-SPEC-23-991A: mobile bar comparisons render the actual data and open the full table after the fence closes

- Precondition: A phone receives a reply with a rich fence.
- Action: Read the reply and inspect the chart data or branching workflow.
- Expected result: Bars are proportional including zero and the table and source preserve every value.
- Test: `packages/mobile/tests/markdown.test.tsx::mobile bar comparisons render the actual data and open the full table after the fence closes`
- Environment: React Native screen tests.
- Known gaps: Visual inspection on a physical phone.
- Evidence: UNVERIFIED

<a id="mus-spec-23-991b"></a>
#### MUS-SPEC-23-991B: mobile workflow shows both outcomes and the retry destination without changing unsupported sources

- Precondition: A phone receives a reply with a rich fence.
- Action: Read the reply and inspect the chart data or branching workflow.
- Expected result: Both branch labels, destinations and the return step remain visible. Unsupported syntax keeps its original text.
- Test: `packages/mobile/tests/markdown.test.tsx::mobile workflow shows both outcomes and the retry destination without changing unsupported sources`
- Environment: React Native screen tests.
- Known gaps: Visual inspection on a physical phone.
- Evidence: UNVERIFIED

<a id="mus-spec-23-991c"></a>
#### MUS-SPEC-23-991C: Preserve numeric line scales on mobile

- Precondition: The reply contains an unsorted numeric series with a negative value.
- Action: Read the line, open its data table and switch to an unsupported multi-series spec.
- Expected result: Positions preserve distances, the table contains all values and unsupported input shows source.
- Test: `packages/mobile/tests/markdown.test.tsx::a mobile line chart respects uneven numeric intervals and keeps negative values available in its table`
- Environment: React Native test renderer.
- Known gaps: Physical phone rendering.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1002a"></a>
#### MUS-SPEC-23-1002A: a paired phone addresses two agents with one delivery per recipient

- Precondition: A project conversation has a local agent roster.
- Action: Pick recipients on a phone and send a text request.
- Expected result: The computer checks access and returns two named replies once across retries.
- Test: `packages/agent-app/tests/mobile-326.test.ts::a paired phone addresses two agents with one delivery per recipient`
- Environment: Paired service or native component test.
- Known gaps: Physical device validation.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1002b"></a>
#### MUS-SPEC-23-1002B: the project composer tags agents and shows named replies

- Precondition: A project conversation has a local agent roster.
- Action: Pick recipients on a phone and send a text request.
- Expected result: The picker addresses only selected agents and attribution survives in the conversation.
- Test: `packages/mobile/tests/chat-screen.test.tsx::the project composer tags agents and shows named replies`
- Environment: Paired service or native component test.
- Known gaps: Physical device validation.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1002c"></a>
#### MUS-SPEC-23-1002C: offline mentions keep their recipients and retry with one request id

- Precondition: A phone has seen the project roster and loses its connection.
- Action: Tag an agent, reconnect twice after a lost response and wipe the device cache.
- Expected result: Only the group command runs with the same recipient and request id. The roster is removed on wipe.
- Test: `packages/mobile/tests/outbox.test.tsx::offline mentions keep their recipients and retry with one request id`
- Environment: Native test renderer and SQLite.
- Known gaps: Physical radio handoff.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1005a"></a>
#### MUS-SPEC-23-1005A: an enabled phone opens directly without browsing server settings

- Precondition: Desktop settings are open.
- Action: Choose Phone after enabling access and inspect pairing without unrelated server controls.
- Expected result: Choose Phone after enabling access and inspect pairing without unrelated server controls.
- Test: `packages/agent-app/tests/phone-access-off-dom.tsx::an enabled phone opens directly without browsing server settings`
- Environment: Desktop renderer.
- Known gaps: Hardware and operating system permissions vary.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1005b"></a>
#### MUS-SPEC-23-1005B: reconnect a single offline computer from phone settings

- Precondition: Settings are open.
- Action: Retry the selected computer without removing it or reconnecting other devices.
- Expected result: Retry the selected computer without removing it or reconnecting other devices.
- Test: `packages/mobile/tests/computers-v3.test.tsx::reconnect a single offline computer from phone settings`
- Environment: Renderer test.
- Known gaps: Native hardware.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1009a"></a>
#### MUS-SPEC-23-1009A: a reply outside the watched conversation sends metadata once and respects mute

- Precondition: An agent is addressed from a project conversation on another screen.
- Action: Let the agent finish while a phone is connected.
- Expected result: One encrypted alert reaches a connected phone without the reply text. Muted replies stay silent.
- Test: `packages/agent-app/tests/mobile-326.test.ts::a reply outside the watched conversation sends metadata once and respects mute`
- Environment: Local relay or native component test.
- Known gaps: Background push requires separate delivery infrastructure.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1009b"></a>
#### MUS-SPEC-23-1009B: a named reply opens its own computer and conversation

- Precondition: An agent is addressed from a project conversation on another screen.
- Action: Let the agent finish while a phone is connected.
- Expected result: The banner routes to the sending computer and disappears on opening.
- Test: `packages/mobile/tests/computers-v3.test.tsx::a named reply opens its own computer and conversation`
- Environment: Local relay or native component test.
- Known gaps: Background push requires separate delivery infrastructure.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1011a"></a>
#### MUS-SPEC-23-1011A: an ordinary reopened conversation opens the selected diff without losing the draft

- Precondition: A completed chat contains five file edits, one undone.
- Action: Open a file directly from chat and choose the complete review.
- Expected result: The three-row preview excludes undone files, opens the exact path and keeps the unsent draft.
- Test: `packages/mobile/tests/chat-screen.test.tsx::an ordinary reopened conversation opens the selected diff without losing the draft`
- Environment: Mobile component renderer.
- Known gaps: Physical device gestures.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1010a"></a>
#### MUS-SPEC-23-1010A: a named assistant keeps its identity outside projects and folders across messages

- Precondition: The phone has act access and an available model.
- Action: Create an assistant named Mira.
- Expected result: Name and assistant identity survive a turn and a new mobile connection without a folder or project.
- Test: `packages/agent-app/tests/mobile-326.test.ts::a named assistant keeps its identity outside projects and folders across messages`
- Environment: Local relay or native component test.
- Known gaps: Device-specific display.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1010b"></a>
#### MUS-SPEC-23-1010B: creating a named assistant leaves the active folder out of the request

- Precondition: The phone has act access and an available model.
- Action: Create an assistant named Mira.
- Expected result: The assistant has a name and a model without inheriting the selected coding folder.
- Test: `packages/mobile/tests/new-chat-screen.test.tsx::creating a named assistant leaves the active folder out of the request`
- Environment: Local relay or native component test.
- Known gaps: Device-specific display.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1013a"></a>
#### MUS-SPEC-23-1013A: the desktop mark identifies the phone pairing screen

- Precondition: A new phone is unpaired.
- Action: Open pairing.
- Expected result: The app mark is visible before entering a link.
- Test: `packages/mobile/tests/computers-v3.test.tsx::the desktop mark identifies the phone pairing screen`
- Environment: Native component renderer.
- Known gaps: Launcher masks vary.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1009c"></a>
#### MUS-SPEC-23-1009C: a direct assistant reply alerts a connected phone outside its conversation without repeating inside it

- Precondition: A phone is paired and a named assistant exists.
- Action: Run two turns on the computer, opening the chat on the phone between them.
- Expected result: Exactly one metadata-only alert, for the first reply.
- Test: `packages/agent-app/tests/mobile-326.test.ts::a direct assistant reply alerts a connected phone outside its conversation without repeating inside it`
- Environment: Real relay with scripted provider.
- Known gaps: Background push delivery.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1016a"></a>
#### MUS-SPEC-23-1016A: a phone reviews an assistant routine once with access rechecked

- Precondition: A named assistant has a pending routine.
- Action: Open Needs you and review the proposed run.
- Expected result: A phone can read pending assistant work but only acting access can decide. Replaying the decision is refused.
- Test: `packages/agent-app/tests/wave2-automations.test.ts::a phone reviews an assistant routine once with access rechecked`
- Environment: Local runtime or phone component renderer.
- Known gaps: Background delivery.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1016b"></a>
#### MUS-SPEC-23-1016B: an assistant routine shows its prompt and offers one decision on the phone

- Precondition: A named assistant has a pending routine.
- Action: Open Needs you and review the proposed run.
- Expected result: An acting phone can review the actual prompt and access before confirming.
- Test: `packages/mobile/tests/needs-you-screen.test.tsx::an assistant routine shows its prompt and offers one decision on the phone`
- Environment: Local runtime or phone component renderer.
- Known gaps: Background delivery.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1016c"></a>
#### MUS-SPEC-23-1016C: paired approval for an incoming event runs the reviewed prompt and clears the phone feed

- Precondition: A phone can act and an assistant has an approval-gated incoming routine.
- Action: Submit a signed event, inspect the alert, approve and try to replay.
- Expected result: A live decision arrives, exactly one reviewed prompt runs with its original time even after a delay, and the alert clears.
- Test: `packages/agent-app/tests/mobile-326.test.ts::paired approval for an incoming event runs the reviewed prompt and clears the phone feed`
- Environment: Encrypted relay, native runtime and scripted provider.
- Known gaps: Physical device push.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1024a"></a>
#### MUS-SPEC-23-1024A: a hosted assistant session survives reopen and clears credentials on sign out

- Precondition: A member has an authorized hosted workspace.
- Action: Reopen the phone app and use the hosted assistant.
- Expected result: Restore a token for the same server and revoke it at sign out.
- Test: `packages/mobile/tests/hosted-client.test.ts::a hosted assistant session survives reopen and clears credentials on sign out`
- Environment: Native component tests and a simulated HTTPS endpoint.
- Known gaps: Live deployment requires a trusted HTTPS server.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1024b"></a>
#### MUS-SPEC-23-1024B: a returning phone opens server history and sends a follow-up without a desktop

- Precondition: A member has an authorized hosted workspace.
- Action: Reopen the phone app and use the hosted assistant.
- Expected result: Choose an assistant, read a previous message and send a follow-up to the same thread.
- Test: `packages/mobile/tests/hosted-screen.test.tsx::a returning phone opens server history and sends a follow-up without a desktop`
- Environment: Native component tests and a simulated HTTPS endpoint.
- Known gaps: Live deployment requires a trusted HTTPS server.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1028a"></a>
#### MUS-SPEC-23-1028A: a hosted draft survives cover, book, tabletop and iPad window changes

- Precondition: A phone or tablet has a conversation open.
- Action: Change the window size or folding posture.
- Expected result: Keep the selected assistant and draft while changing available width or height.
- Test: `packages/mobile/tests/hosted-screen.test.tsx::a hosted draft survives cover, book, tabletop and iPad window changes`
- Environment: Native test renderer with simulated window geometry.
- Known gaps: Physical folding hardware and iPad testing.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1029a"></a>
#### MUS-SPEC-23-1029A: compact split layouts keep side panes shrinkable at foldable cover widths

- Precondition: A phone or tablet has a conversation open.
- Action: Change the window size or folding posture.
- Expected result: Resize the list and inspector without squeezing the conversation out of the window.
- Test: `packages/mobile/tests/tablet.test.tsx::compact split layouts keep side panes shrinkable at foldable cover widths`
- Environment: Native test renderer with simulated window geometry.
- Known gaps: Physical folding hardware and iPad testing.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1030b"></a>
#### MUS-SPEC-23-1030B: book and tabletop postures keep interactive content outside a separating fold

- Precondition: A phone or tablet has a conversation open.
- Action: Change the window size or folding posture.
- Expected result: Position the two panes on opposite sides of an Android fold and account for the app header.
- Test: `packages/mobile/tests/folding.test.ts::book and tabletop postures keep interactive content outside a separating fold`
- Environment: Native test renderer with simulated window geometry.
- Known gaps: Physical folding hardware and iPad testing.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1030a"></a>
#### MUS-SPEC-23-1030A: diff layout stays usable across cover, phone landscape and tablet widths

- Precondition: A phone or tablet has a conversation open.
- Action: Change the window size or folding posture.
- Expected result: Keep both additions and deletions readable as a narrow window expands.
- Test: `packages/mobile/tests/diff-screen.test.tsx::diff layout stays usable across cover, phone landscape and tablet widths`
- Environment: Native test renderer with simulated window geometry.
- Known gaps: Physical folding hardware and iPad testing.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1024c"></a>
#### MUS-SPEC-23-1024C: hosted assistant refresh checks the revision before downloading an unchanged timeline

- Precondition: A phone or tablet has a conversation open.
- Action: Change the window size or folding posture.
- Expected result: Reuse an unchanged timeline and download it only when its revision changes.
- Test: `packages/mobile/tests/hosted-client.test.ts::hosted assistant refresh checks the revision before downloading an unchanged timeline`
- Environment: Native test renderer with simulated window geometry.
- Known gaps: Physical folding hardware and iPad testing.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1034a"></a>
#### MUS-SPEC-23-1034A: recreating a paired activity reconnects instead of consuming its one-time link again

- Precondition: A phone or tablet has a conversation open.
- Action: Change the window size or folding posture.
- Expected result: Resume the saved connection on an exact confirmed link and still allow a fresh pairing invitation.
- Test: `packages/mobile/tests/pair-screen.test.tsx::recreating a paired activity reconnects instead of consuming its one-time link again`
- Environment: Native test renderer with simulated window geometry.
- Known gaps: Physical folding hardware and iPad testing.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1035a"></a>
#### MUS-SPEC-23-1035A: a hosted retry keeps an unsent draft and removes the offline notice on recovery

- Precondition: A phone has a session with a hosted assistant.
- Action: Interrupt and resume the hosted connection.
- Expected result: Reconnect in place and keep the unsent message.
- Test: `packages/mobile/tests/hosted-screen.test.tsx::a hosted retry keeps an unsent draft and removes the offline notice on recovery`
- Environment: Native mobile tests with controlled server responses.
- Known gaps: Physical network changes require separate device verification.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1035b"></a>
#### MUS-SPEC-23-1035B: a revoked hosted session returns to sign-in without stale conversation data

- Precondition: A phone has a session with a hosted assistant.
- Action: Interrupt and resume the hosted connection.
- Expected result: Remove private content and prompt for a fresh sign-in when the server revokes the session.
- Test: `packages/mobile/tests/hosted-screen.test.tsx::a revoked hosted session returns to sign-in without stale conversation data`
- Environment: Native mobile tests with controlled server responses.
- Known gaps: Physical network changes require separate device verification.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1034b"></a>
#### MUS-SPEC-23-1034B: hosted refresh only falls back for an unsupported revision endpoint and surfaces auth failures

- Precondition: A phone has a session with a hosted assistant.
- Action: Interrupt and resume the hosted connection.
- Expected result: Refuse to repeat an unauthorized timeline request.
- Test: `packages/mobile/tests/hosted-client.test.ts::hosted refresh only falls back for an unsupported revision endpoint and surfaces auth failures`
- Environment: Native mobile tests with controlled server responses.
- Known gaps: Physical network changes require separate device verification.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1036a"></a>
#### MUS-SPEC-23-1036A: a paired phone updates the host label on reconnect without replacing its keys

- Precondition: A phone has a session with a hosted assistant.
- Action: Reconnect a paired computer that changed its name.
- Expected result: Persist the authenticated computer name while retaining the phone identity.
- Test: `packages/mobile/tests/computer-link.test.ts::a paired phone updates the host label on reconnect without replacing its keys`
- Environment: Native mobile tests with controlled server responses.
- Known gaps: Physical network changes require separate device verification.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1036b"></a>
#### MUS-SPEC-23-1036B: settings distinguishes duplicate computer names and says just now for a fresh offline cache

- Precondition: A phone has a session with a hosted assistant.
- Action: Open Settings with two hosts of the same name and one recent disconnect.
- Expected result: Show an unambiguous computer label and readable last-seen time.
- Test: `packages/mobile/tests/computers-v3.test.tsx::settings distinguishes duplicate computer names and says just now for a fresh offline cache`
- Environment: Native mobile tests with controlled server responses.
- Known gaps: Physical network changes require separate device verification.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1039a"></a>
#### MUS-SPEC-23-1039A: native release review lists and tables follow the active text palette

- Precondition: A phone has a session with a hosted assistant.
- Action: Open a bulleted release review with links, code and a table in dark and light appearance.
- Expected result: Render list text, markers, checked items, inline code and table cells in the active palette.
- Test: `packages/mobile/tests/markdown.test.tsx::native release review lists and tables follow the active text palette`
- Environment: Native mobile tests with controlled server responses.
- Known gaps: Physical network changes require separate device verification.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1040a"></a>
#### MUS-SPEC-23-1040A: pressing an inline PR opens the exact GitHub URL and rejects unsafe protocols

- Precondition: A phone has a session with a hosted assistant.
- Action: Tap the pull request in a native reply and try restricted link types.
- Expected result: Open the matching GitHub page in the system handler and reject unsafe schemes.
- Test: `packages/mobile/tests/markdown.test.tsx::pressing an inline PR opens the exact GitHub URL and rejects unsafe protocols`
- Environment: Native mobile tests with controlled server responses.
- Known gaps: Physical network changes require separate device verification.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1041a"></a>
#### MUS-SPEC-23-1041A: the Chats sidebar opens the signed-in assistant and keeps navigation separate from projects

- Precondition: A phone has a session with a hosted assistant.
- Action: Open the sidebar, select an assistant, then return to Chats.
- Expected result: Switch between the named assistant and the existing phone destinations from a left sidebar.
- Test: `packages/mobile/tests/workspace-menu.test.tsx::the Chats sidebar opens the signed-in assistant and keeps navigation separate from projects`
- Environment: Native mobile tests with controlled server responses.
- Known gaps: Physical network changes require separate device verification.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1041b"></a>
#### MUS-SPEC-23-1041B: workspace drawer opens with accessible content, closes from scrim or back, and tracks a left swipe

- Precondition: A phone has a session with a hosted assistant.
- Action: Open the drawer and dismiss it by touch or the system back control.
- Expected result: Open a left drawer that fits the current window and can be dismissed.
- Test: `packages/mobile/tests/workspace-drawer.test.tsx::workspace drawer opens with accessible content, closes from scrim or back, and tracks a left swipe`
- Environment: Native mobile tests with controlled server responses.
- Known gaps: Physical network changes require separate device verification.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1041c"></a>
#### MUS-SPEC-23-1041C: a hosted assistant deep link opens the requested thread after restore, and only opens the sole assistant in quick access mode

- Precondition: A phone has a session with a hosted assistant.
- Action: Navigate to an assistant by ID from the signed-in workspace.
- Expected result: Open the chosen assistant by its stable ID.
- Test: `packages/mobile/tests/hosted-screen.test.tsx::a hosted assistant deep link opens the requested thread after restore, and only opens the sole assistant in quick access mode`
- Environment: Native mobile tests with controlled server responses.
- Known gaps: Physical network changes require separate device verification.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1043d"></a>
#### MUS-SPEC-23-1043D: a phone opens a linked PR beside its chat without navigating away or losing the draft

- Precondition: A phone is viewing a conversation with a pull request link.
- Action: Select the linked pull request inside the conversation.
- Expected result: Use a scoped in-app review and open GitHub only on explicit request.
- Test: `packages/mobile/tests/chat-v3.test.tsx::a phone opens a linked PR beside its chat without navigating away or losing the draft`
- Environment: Native mobile tests with controlled server responses.
- Known gaps: Physical network changes require separate device verification.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1043a"></a>
#### MUS-SPEC-23-1043A: a phone reads a pull request only through the chat folder repository

- Precondition: A phone is viewing a conversation with a pull request link.
- Action: Select the linked pull request inside the conversation.
- Expected result: Check the bound repository before reading the PR and reject other repositories.
- Test: `packages/agent-app/tests/mobile-326.test.ts::a phone reads a pull request only through the chat folder repository`
- Environment: Native mobile tests with controlled server responses.
- Known gaps: Physical network changes require separate device verification.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1043b"></a>
#### MUS-SPEC-23-1043B: pull review pane loads a summary, switches files, refreshes and exposes close and external actions

- Precondition: A phone is viewing a conversation with a pull request link.
- Action: Select the linked pull request inside the conversation.
- Expected result: Inspect the PR, view changed files and close the pane while keeping chat mounted.
- Test: `packages/mobile/tests/pull-review-pane.test.tsx::pull review pane loads a summary, switches files, refreshes and exposes close and external actions`
- Environment: Native mobile tests with controlled server responses.
- Known gaps: Physical network changes require separate device verification.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1043c"></a>
#### MUS-SPEC-23-1043C: hosted pull review uses only the assistant bound folder and authenticated GitHub runtime

- Precondition: A phone is viewing a conversation with a pull request link.
- Action: Select the linked pull request inside the conversation.
- Expected result: Resolve the hosted folder with the signed-in session and refuse other repositories.
- Test: `packages/mobile/tests/hosted-client.test.ts::hosted pull review uses only the assistant bound folder and authenticated GitHub runtime`
- Environment: Native mobile tests with controlled server responses.
- Known gaps: Physical network changes require separate device verification.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1045a"></a>
#### MUS-SPEC-23-1045A: conversation tools open files, Git and terminal directly and keep the exact review count

- Precondition: A phone has a session with a hosted assistant.
- Action: Interrupt and resume the hosted connection.
- Expected result: Open the selected tool in one tap and keep direct access to the changed file list.
- Test: `packages/mobile/tests/thread-tools.test.tsx::conversation tools open files, Git and terminal directly and keep the exact review count`
- Environment: Native mobile tests with controlled server responses.
- Known gaps: Physical network changes require separate device verification.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1045b"></a>
#### MUS-SPEC-23-1045B: chat rows keep the title prominent, deduplicate repeated context and retain full accessible status

- Precondition: A phone has a session with a hosted assistant.
- Action: Interrupt and resume the hosted connection.
- Expected result: Show each context label once and keep the full row accessible.
- Test: `packages/mobile/tests/chats-screen.test.tsx::chat rows keep the title prominent, deduplicate repeated context and retain full accessible status`
- Environment: Native mobile tests with controlled server responses.
- Known gaps: Physical network changes require separate device verification.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1045c"></a>
#### MUS-SPEC-23-1045C: terminal presents a compact session header and clears only the local output

- Precondition: A phone has a session with a hosted assistant.
- Action: Interrupt and resume the hosted connection.
- Expected result: Clear local output without modifying the remote shell.
- Test: `packages/mobile/tests/terminal-screen.test.tsx::terminal presents a compact session header and clears only the local output`
- Environment: Native mobile tests with controlled server responses.
- Known gaps: Physical network changes require separate device verification.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1052a"></a>
#### MUS-SPEC-23-1052A: folder ids remain stable and paths stay private
- Precondition: A paired phone sees folders, including a missing folder.
- Action: List folders over the mobile bridge.
- Expected result: Stable ids and names are returned while absolute paths and missing folders are withheld.
- Test: `packages/agent-app/tests/mobile-326.test.ts::a paired phone lists stable folder ids without exposing paths`
- Environment: Paired mobile bridge test.
- Known gaps: None known.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1048a"></a>
#### MUS-SPEC-23-1048A: paired phone provider switching is scoped
- Precondition: A chat has an available and an unavailable provider choice.
- Action: Select the available provider and attempt the unavailable choice.
- Expected result: The available choice is selected and the unavailable one is refused.
- Test: `packages/agent-app/tests/mobile-326.test.ts::a paired phone switches a chat to an available provider and refuses unavailable saved choices`
- Environment: Paired mobile bridge test.
- Known gaps: Provider credentials remain on the desktop.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1049d"></a>
#### MUS-SPEC-23-1049D: paired phone agent profile prompt is project scoped
- Precondition: A project chat has an active agent member.
- Action: Read the profile and update its prompt.
- Expected result: Only that project member changes and read-only access cannot write.
- Test: `packages/agent-app/tests/mobile-326.test.ts::a paired phone reads one project agent profile and updates only that agent prompt`
- Environment: Paired mobile bridge test.
- Known gaps: No hosted project roster write is exposed yet.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1053a"></a>
#### MUS-SPEC-23-1053A: project overview is scoped
- Precondition: A paired phone can see one Project.
- Action: Open its overview.
- Expected result: Roster, context, memory, ledger, schedules and automations contain only that Project's rows.
- Test: `packages/agent-app/tests/mobile-326.test.ts::a paired phone opens a project overview scoped to that project`
- Environment: Paired mobile bridge test.
- Known gaps: Physical background refresh needs device verification.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1056a"></a>
#### MUS-SPEC-23-1056A: agent avatars are deterministic
- Precondition: Common agent names are rendered at compact sizes.
- Action: Render the avatar identities repeatedly.
- Expected result: Each name maps to a stable distinct character identity.
- Test: `packages/mobile/tests/agent-avatar.test.tsx::agent avatars give common agents distinct deterministic character identities at compact sizes`
- Environment: Mobile component test.
- Known gaps: None known.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1049b"></a>
#### MUS-SPEC-23-1049B: project chat mentions group selected agents
- Precondition: A Project chat has agent mentions enabled.
- Action: Select agents and send a mention.
- Expected result: The draft includes each selected agent once and the grouped request is sent once.
- Test: `packages/mobile/tests/chat-v3.test.tsx::project chat mention affordance appends to the draft and groups selected agents once`
- Environment: Mobile component test.
- Known gaps: None known.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1046b"></a>
#### MUS-SPEC-23-1046B: hosted assistant listing has a safe fallback
- Precondition: A hosted server does not recognize the assistant listing command.
- Action: Request assistants.
- Expected result: The client falls back to a scoped snapshot.
- Test: `packages/mobile/tests/hosted-client.test.ts::hosted assistant listing falls back only when an older server rejects the listing command`
- Environment: Hosted client test with controlled RPC responses.
- Known gaps: None known.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1048c"></a>
#### MUS-SPEC-23-1048C: hosted model selection hides unavailable choices
- Precondition: A hosted server lists available and hidden models.
- Action: List models and select one.
- Expected result: Only available visible models are returned and selection uses authenticated RPC.
- Test: `packages/mobile/tests/hosted-client.test.ts::hosted model selection lists only available models and updates the selected assistant`
- Environment: Hosted client test with controlled RPC responses.
- Known gaps: None known.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1048b"></a>
#### MUS-SPEC-23-1048B: model chooser searches provider models
- Precondition: Multiple provider models are available.
- Action: Search and select a model.
- Expected result: The current model is marked and the selected provider model is returned.
- Test: `packages/mobile/tests/model-chooser.test.tsx::model chooser searches, marks the current model and selects a new provider model`
- Environment: Mobile component test.
- Known gaps: None known.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1054a"></a>
#### MUS-SPEC-23-1054A: model sheet expands one provider
- Precondition: More than one provider is listed.
- Action: Open and expand a provider.
- Expected result: All providers remain discoverable and one provider expands at a time.
- Test: `packages/mobile/tests/model-chooser.test.tsx::the model sheet presents every provider before expanding one provider at a time`
- Environment: Mobile component test.
- Known gaps: None known.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1049c"></a>
#### MUS-SPEC-23-1049C: Project deep links do not fall back
- Precondition: A requested Project is present or absent on the selected computer.
- Action: Open new chat from the Project link.
- Expected result: The exact Project is selected; absence blocks creation.
- Test: `packages/mobile/tests/new-chat-screen.test.tsx::a project deep link preselects the exact project and never falls back to another place`
- Environment: Mobile component test.
- Known gaps: None known.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1052b"></a>
#### MUS-SPEC-23-1052B: deleted folder deep links are refused
- Precondition: A folder deep link points to a folder missing from the selected computer.
- Action: Open new chat.
- Expected result: Creation is refused without selecting a different place.
- Test: `packages/mobile/tests/new-chat-screen.test.tsx::a folder deep link preselects the exact folder and refuses a deleted folder`
- Environment: Mobile component test.
- Known gaps: None known.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1047a"></a>
#### MUS-SPEC-23-1047A: phone home restores the last thread
- Precondition: A phone has a last available thread.
- Action: Return to phone home.
- Expected result: The thread opens without rendering a second chats list.
- Test: `packages/mobile/tests/phone-home.test.tsx::phone home returns to the last available thread without rendering another chats list`
- Environment: Mobile component test.
- Known gaps: None known.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1047b"></a>
#### MUS-SPEC-23-1047B: start conversation sends the first prompt
- Precondition: A default model is available.
- Action: Start a conversation with an initial prompt.
- Expected result: The default model loads and the first prompt is sent.
- Test: `packages/mobile/tests/start-conversation.test.tsx::start conversation loads the default model and sends the first prompt`
- Environment: Mobile component test.
- Known gaps: None known.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1052c"></a>
#### MUS-SPEC-23-1052C: sidebar sections remain distinct
- Precondition: Folder, Project and ordinary chat names overlap.
- Action: Open the workspace sidebar.
- Expected result: Each item remains in its correct section.
- Test: `packages/mobile/tests/workspace-menu.test.tsx::sidebar separates folders, projects and ordinary chats even when names match`
- Environment: Mobile component test.
- Known gaps: None known.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1056b"></a>
#### MUS-SPEC-23-1056B: wide window keeps compact sidebar
- Precondition: The phone window is wide enough for a split layout.
- Action: Resize between wide and drawer widths.
- Expected result: The compact sidebar stays beside the conversation when wide and folds into a drawer when narrow.
- Test: `packages/mobile/tests/workspace-menu.test.tsx::a wide window keeps a compact sidebar next to the conversation and folds back to a drawer`
- Environment: Mobile component test.
- Known gaps: Physical fold hardware remains outstanding.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1053b"></a>
#### MUS-SPEC-23-1053B: project overview keeps real actions reachable
- Precondition: The phone receives a Project overview with roster, context and chats.
- Action: Open its sections and activate Tasks, chat and New chat.
- Expected result: Real sections render and each action remains reachable.
- Test: `packages/mobile/tests/project-overview.test.tsx::project overview renders real sections and keeps task, chat and new actions reachable`
- Environment: Mobile component test with controlled connection responses.
- Known gaps: None known.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1057a"></a>
#### MUS-SPEC-23-1057A: full-width phone navigation
- Precondition: A phone chat is rendered at compact width.
- Action: Open the sidebar and return to the thread.
- Expected result: The thread stays mounted beneath full-width navigation.
- Test: `packages/mobile/tests/workspace-menu.test.tsx::phone navigation leaves the composer full width and keeps the sidebar controls reachable`
- Environment: Mobile component test.
- Known gaps: Physical fold hardware remains outstanding.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1057b"></a>
#### MUS-SPEC-23-1057B: independent New chat leaves folder scope
- Precondition: A folder is open in the workspace sidebar.
- Action: Press the fixed New chat action.
- Expected result: Navigation opens New chat without carrying the folder scope.
- Test: `packages/mobile/tests/workspace-menu.test.tsx::the fixed New chat button leaves a folder without inheriting its scope`
- Environment: Mobile component test.
- Known gaps: None known.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1056c"></a>
#### MUS-SPEC-23-1056C: Android workspace rejects unsafe targets before starting scrcpy

- Precondition: An Android session request contains an invalid package.
- Action: Android workspace rejects unsafe targets before starting scrcpy.
- Expected result: Reject the request before starting the display.
- Test: `packages/agent-app/tests/android-workspace.test.ts::Android workspace rejects unsafe targets before starting scrcpy`
- Environment: Local automated tests with controlled inputs.
- Known gaps: Live accounts and physical hardware require separate verification.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1057c"></a>
#### MUS-SPEC-23-1057C: start conversation lets the person choose a provider model before sending without losing the prompt

- Precondition: The conversation has an unsent prompt and several providers.
- Action: start conversation lets the person choose a provider model before sending without losing the prompt.
- Expected result: Keep the draft when changing the model.
- Test: `packages/mobile/tests/start-conversation.test.tsx::start conversation lets the person choose a provider model before sending without losing the prompt`
- Environment: Local automated tests with controlled inputs.
- Known gaps: Live accounts and physical hardware require separate verification.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1057d"></a>
#### MUS-SPEC-23-1057D: normal chat options never default to the first project

- Precondition: The first available place is a Project.
- Action: normal chat options never default to the first project.
- Expected result: Create a standalone chat when no location was selected.
- Test: `packages/mobile/tests/new-chat-screen.test.tsx::normal chat options never default to the first project`
- Environment: Local automated tests with controlled inputs.
- Known gaps: Live accounts and physical hardware require separate verification.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1057e"></a>
#### MUS-SPEC-23-1057E: inward swipes open the corresponding chat pane and leave scroll and mid-screen gestures alone

- Precondition: A phone displays a conversation.
- Action: inward swipes open the corresponding chat pane and leave scroll and mid-screen gestures alone.
- Expected result: Open the matching pane only on inward horizontal edge gestures.
- Test: `packages/mobile/tests/chat-edges.test.tsx::inward swipes open the corresponding chat pane and leave scroll and mid-screen gestures alone`
- Environment: Local automated tests with controlled inputs.
- Known gaps: Live accounts and physical hardware require separate verification.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1046a"></a>
#### MUS-SPEC-23-1046A: scoped hosted agent list

- Precondition: A member has access to one named agent and lacks access to a second.
- Action: Request the hosted agent catalog.
- Expected result: Only the visible agent summary returns, without draft contents or ordinary chats.
- Test: `packages/server/tests/policy.test.ts::server assistant listing is chat-scoped and omits ordinary chat data`
- Environment: Local server policy tests.
- Known gaps: Hosted deployment has a separate lifecycle.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1064a"></a>
#### MUS-SPEC-23-1064A: group thread shows scoped replies, stages, depth and agent profile actions

- Precondition: A mobile timeline contains multiple requests.
- Action: Open one group thread.
- Expected result: Show scoped replies with authors and stage indicators.
- Test: `packages/mobile/tests/group-thread.test.tsx::group thread shows scoped replies, stages, depth and agent profile actions`
- Environment: Local test harness with controlled inputs.
- Known gaps: Live accounts and packaged releases require separate testing.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1058e"></a>
#### MUS-SPEC-23-1058E: hosted assistant shows scoped connected source health with honest labels

- Precondition: A hosted agent reports account activity.
- Action: Open its profile and close it.
- Expected result: Only the selected agent’s connection information is displayed. Revoked accounts are labeled explicitly.
- Test: `packages/mobile/tests/hosted-screen.test.tsx::hosted assistant shows scoped connected source health with honest labels`
- Environment: Local test harness with controlled inputs.
- Known gaps: Live accounts and packaged releases require separate testing.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1062a"></a>
#### MUS-SPEC-23-1062A: a phone changes the selected agent avatar without losing the current draft

- Precondition: A phone has an unsent draft.
- Action: Select a character in the agent profile.
- Expected result: Save the avatar without losing the draft.
- Test: `packages/mobile/tests/hosted-screen.test.tsx::a phone changes the selected agent avatar without losing the current draft`
- Environment: Local test harness with controlled inputs.
- Known gaps: Live accounts and packaged releases require separate testing.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1066a"></a>
#### MUS-SPEC-23-1066A: plain project messages use direct chat with or without a lead

- Precondition: A phone opens a team conversation.
- Action: Send text with and without a resolved lead.
- Expected result: Send to the current chat without a lead lookup blocking delivery or creating a task.
- Test: `packages/mobile/tests/chat-screen.test.tsx::plain project messages use direct chat with or without a lead`
- Environment: Local test harness with controlled inputs.
- Known gaps: Live accounts and packaged releases require separate testing.
- Evidence: local; cd packages/mobile && npm test -- tests/chat-screen.test.tsx; exit 0; 6 passed, 0 failed, 0 skipped; commit 34031d4d253491e92b4cc8e9f5be124bc95fdc55

<a id="mus-spec-23-1065a"></a>
#### MUS-SPEC-23-1065A: project board filters status lanes and opens actual task conversations

- Precondition: A project has task conversations in several states.
- Action: Filter and select a task.
- Expected result: Open the linked conversation.
- Test: `packages/mobile/tests/project-board.test.tsx::project board filters status lanes and opens actual task conversations`
- Environment: Local test harness with controlled inputs.
- Known gaps: Live accounts and packaged releases require separate testing.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1066b"></a>
#### MUS-SPEC-23-1066B: a paired phone is not offered a lead, its untagged team message is refused and a named one is delivered once

- Precondition: A paired phone with act access opens a project chat whose project has a lead.
- Action: List the agents, send a group message with no agents, then send one to a named agent and retry it after the lead changes.
- Expected result: The agent list carries no lead or group flag. The untagged message is refused with "Update Muster on this phone, or pick an agent", with no task and no run. The named message makes one ticket, and the retry does not make another.
- Test: `packages/agent-app/tests/mobile-326.test.ts::a paired phone is not offered a lead, its untagged team message is refused and a named one is delivered once`
- Environment: Local test harness with controlled inputs.
- Known gaps: That phones up to 0.3.26 fall back to plain chat when no lead is reported is read from their code, not run on a device.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1225a"></a>
#### MUS-SPEC-23-1225A: a queued team message with no named agent is not sent and fails with a reason

- Precondition: The phone outbox holds a message an older phone queued with an empty recipient list, and a plain message.
- Action: Flush the outbox when the computer is back.
- Expected result: Only the plain message is sent, as normal chat. The empty-recipient message stays in the outbox, marked failed with "Pick an agent with @".
- Test: `packages/mobile/tests/outbox.test.tsx::a queued team message with no named agent is not sent and fails with a reason`
- Environment: Jest with an in-memory SQLite cache and a fake connection.
- Known gaps: The failed row's look on screen is the existing outbox failure style, not checked here.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1067c"></a>
#### MUS-SPEC-23-1067C: the ticket board keeps implemented work in review and opens evidence for the selected run

- Precondition: A project has an implemented ticket awaiting verification.
- Action: Filter the board by review status and open its changed file.
- Expected result: The ticket stays in review and opens its own recorded file without a write action.
- Test: `packages/mobile/tests/projects.test.tsx::the ticket board keeps implemented work in review and opens evidence for the selected run`
- Environment: Local test harness with controlled inputs.
- Known gaps: Live accounts and packaged releases require separate testing.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1067a"></a>
#### MUS-SPEC-23-1067A: recorded project review reads through the project command and hides write controls

- Precondition: An acting phone opens a past change.
- Action: Review the recorded diff and check controls and swipe targets.
- Expected result: Use the ticket-specific request and keep historical review read-only.
- Test: `packages/mobile/tests/diff-screen.test.tsx::recorded project review reads through the project command and hides write controls`
- Environment: Local test harness with controlled inputs.
- Known gaps: Live accounts and packaged releases require separate testing.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1067b"></a>
#### MUS-SPEC-23-1067B: a read-only phone opens a ticket’s recorded patch after another edit and rejects unrelated scopes

- Precondition: An authorized read-only phone has a Git-backed project with a recorded task.
- Action: Change the file after completion, then request the historical change and try unrelated scopes.
- Expected result: Return highlighted historical code only for a matching project, task, run, chat and file.
- Test: `packages/agent-app/tests/mobile-326.test.ts::a read-only phone opens a ticket’s recorded patch after another edit and rejects unrelated scopes`
- Environment: Local test harness with controlled inputs.
- Known gaps: Live accounts and packaged releases require separate testing.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1070b"></a>
#### MUS-SPEC-23-1070B: ticket decisions track access, require a note for changes and confirm the current review

- Precondition: A phone opens a ticket read-only.
- Action: Grant acting access and confirm approval.
- Expected result: Update controls live, require feedback for changes and send the scoped decision once.
- Test: `packages/mobile/tests/projects.test.tsx::ticket decisions track access, require a note for changes and confirm the current review`
- Environment: Local test harness with controlled inputs.
- Known gaps: Live accounts and packaged releases require separate testing.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1070a"></a>
#### MUS-SPEC-23-1070A: paired ticket decisions require acting access and one fresh review per stage

- Precondition: A ticket is awaiting a human decision.
- Action: Submit a read-only, stale or duplicate decision and one valid decision.
- Expected result: Only the fresh acting decision succeeds once.
- Test: `packages/agent-app/tests/mobile-326.test.ts::paired ticket decisions require acting access and one fresh review per stage`
- Environment: Local test harness with controlled inputs.
- Known gaps: Live accounts and packaged releases require separate testing.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1072a"></a>
#### MUS-SPEC-23-1072A: phone chat titles keep folder-relative context without exposing the host path

- Precondition: A chat title includes a Linux checkout path.
- Action: Send the chat list to a phone.
- Expected result: Keep the relative filename and remove the full checkout path.
- Test: `packages/agent-app/tests/mobile-phase3-326.test.ts::phone chat titles keep folder-relative context without exposing the host path`
- Environment: Local test harness with controlled inputs.
- Known gaps: Live accounts and packaged releases require separate testing.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1073a"></a>
#### MUS-SPEC-23-1073A: long provider names leave room for Options and keep the full model accessible

- Precondition: New chat shows a long model and provider.
- Action: Open Options and then open the model chooser.
- Expected result: Reserve the Options target while the model label shrinks and remains accessible.
- Test: `packages/mobile/tests/start-conversation.test.tsx::long provider names leave room for Options and keep the full model accessible`
- Environment: Local test harness with controlled inputs.
- Known gaps: Live accounts and packaged releases require separate testing.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1078a"></a>
#### MUS-SPEC-23-1078A: first-run separates a team workspace invitation from pairing a computer

- Precondition: A person opens the app with nothing set up.
- Action: Read the first screen, then choose each path.
- Expected result: Two labelled choices appear; the team path asks for the invitation or server address and never shows a pairing code field, and the computer path keeps the pairing link field. An invitation link continues in the app, not the browser.
- Test: `packages/mobile/tests/hosted-workspaces.test.tsx::first-run separates a team workspace invitation from pairing a computer`
- Environment: Local test harness with controlled inputs.
- Known gaps: Live accounts and packaged releases require separate testing.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1078b"></a>
#### MUS-SPEC-23-1078B: workspaces list what needs me and no runs screen

- Precondition: A signed-in team member belongs to two workspaces, one with a request waiting on them.
- Action: Open the workspace list and one workspace.
- Expected result: Each workspace shows its waiting count; the open workspace shows Progress, Evidence and Review on its tickets and has no Runs destination.
- Test: `packages/mobile/tests/hosted-workspaces.test.tsx::workspaces list what needs me and no runs screen`
- Environment: Local test harness with controlled inputs.
- Known gaps: Live accounts and packaged releases require separate testing.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1078c"></a>
#### MUS-SPEC-23-1078C: a hosted approval is current, confirmed once and honest when offline or read-only

- Precondition: A review is waiting, then changes, goes offline or the role is read-only.
- Action: Approve, request changes without a note, retry after the review changed, and view it read-only.
- Expected result: Exactly one decision is sent for the fresh review; a stale review is refused and reloaded; read-only and offline show a reason instead of buttons.
- Test: `packages/mobile/tests/hosted-workspaces.test.tsx::a hosted approval is current, confirmed once and honest when offline or read-only`
- Environment: Local test harness with controlled inputs.
- Known gaps: Live accounts and packaged releases require separate testing.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1078d"></a>
#### MUS-SPEC-23-1078D: team workspace calls use the existing server commands only

- Precondition: A signed-in phone loads workspaces, reviews and decides.
- Action: Record every command the client sends.
- Expected result: Reject absent, invalid and revoked account identities even if a project claims editor access. Only server.me, server.projects.mine, server.teamPolicy.get, paperclip.snapshot, project.gov.summary, project.tasks.list, project.gov.task, paperclip.task, project.tasks.decide, project.tasks.create and project.tasks.start are used, each scoped to the project, and a changed review is refused before any write.
- Test: `packages/mobile/tests/hosted-client.test.ts::team workspace calls use the existing server commands only`
- Environment: Local test harness with controlled inputs.
- Known gaps: Live accounts and packaged releases require separate testing.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1078e"></a>
#### MUS-SPEC-23-1078E: composer and review fail closed while the role is missing, read-only or revoked

- Precondition: A person opens a workspace whose role is loading, absent, viewer, editor, then revoked.
- Action: Load, open a review, refresh after the role changes, and decide after a 403.
- Expected result: No composer or approve control appears until an editor or owner role is confirmed; revocation clears tickets, drafts and the open review and says access ended; after a 403 the action is never retried, and access ends only when the workspace is gone from the person's own list.
- Test: `packages/mobile/tests/hosted-workspaces.test.tsx::composer and review fail closed while the role is missing, read-only or revoked`
- Environment: Local test harness with controlled inputs.
- Known gaps: Live accounts and packaged releases require separate testing.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1078f"></a>
#### MUS-SPEC-23-1078F: the workspace list makes a constant number of calls for any number of projects

- Precondition: A member belongs to forty projects with waiting requests in some.
- Action: Load the list.
- Expected result: Exactly one call each to server.me, server.projects.mine and paperclip.snapshot, and none per project; counts match the snapshot inbox.
- Test: `packages/mobile/tests/hosted-client.test.ts::the workspace list makes a constant number of calls for any number of projects`
- Environment: Local test harness with controlled inputs.
- Known gaps: Live accounts and packaged releases require separate testing.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1078g"></a>
#### MUS-SPEC-23-1078G: an invitation signs a person up in the app over a safe origin with consent and no leaked link

- Precondition: A person pastes an invitation link.
- Action: Review the invitation, enter a name and password, and join, including from a different saved server.
- Expected result: The existing invite endpoints are used with the server origin; the password is cleared and only a device token is stored; plain HTTP is refused except on loopback; a different saved server needs explicit consent; no console output holds the link or token.
- Test: `packages/mobile/tests/hosted-workspaces.test.tsx::an invitation signs a person up in the app over a safe origin with consent and no leaked link`
- Environment: Local test harness with controlled inputs.
- Known gaps: Live accounts and packaged releases require separate testing.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1078h"></a>
#### MUS-SPEC-23-1078H: personal agents and model controls follow the server team policy and fail closed

- Precondition: A signed-in team phone reads server.teamPolicy.get.
- Action: Open Agents and an agent chat under each policy, an older server and a failed read.
- Expected result: Do not read agent lists or history when policy denies them. Agents, Create agent and the model picker appear only for personalAgents and showModelControls true (managers keep the picker); anything else shows team workspaces only; standalone phones are unchanged.
- Test: `packages/mobile/tests/team-policy.test.tsx::personal agents and model controls follow the server team policy and fail closed`
- Environment: Local test harness with controlled inputs.
- Known gaps: Live accounts and packaged releases require separate testing.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1078i"></a>
#### MUS-SPEC-23-1078I: the workspace screen respects safe areas and keyboard and survives long names at 320 and tablet widths in both themes

- Precondition: A workspace has very long ticket names and many long evidence paths.
- Action: Render the real screen at 320 and 1024 wide, dark and light, with device insets.
- Expected result: The composer clears the bottom and side insets inside a keyboard-avoiding frame; long text truncates; evidence is capped; tablet shows list and detail side by side; text keeps AA contrast.
- Test: `packages/mobile/tests/hosted-workspaces.test.tsx::the workspace screen respects safe areas and keyboard and survives long names at 320 and tablet widths in both themes`
- Environment: Local test harness with controlled inputs.
- Known gaps: Live accounts and packaged releases require separate testing.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1085a"></a>
#### MUS-SPEC-23-1085A: sidebar sections hide and show independently, persist per computer and never hide the way back

- Precondition: A phone sidebar lists folders, projects and ordinary chats for two computers.
- Action: Open the eye control, switch sections off one by one, Hide all, reopen, switch computers, and search.
- Expected result: Two taps before the next render both persist, even when a saved preference finishes loading late. A hidden section disappears with its header and leaves no gap; Hide all keeps search, New chat, Inbox, Settings and 24/7 agents; choices return after a restart for that computer only and defaults are all visible; invalid saved data falls back to all visible; search still finds hidden chats.
- Test: `packages/mobile/tests/sidebar-sections.test.tsx::sidebar sections hide and show independently, persist per computer and never hide the way back`
- Environment: Local test harness with controlled inputs.
- Known gaps: Live accounts and packaged releases require separate testing.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1085b"></a>
#### MUS-SPEC-23-1085B: pinned never appears without real data and the eye control stays accessible at narrow and tablet widths

- Precondition: A computer sends no pinned flag, then one pinned chat; the window is 320 and tablet wide.
- Action: Open the sidebar and the eye control.
- Expected result: No Pinned header or rows without data and the Pinned switch says why it is unavailable; with data the section appears and can be hidden; switches have names and checked state and touch targets are at least 44 points.
- Test: `packages/mobile/tests/sidebar-sections.test.tsx::pinned never appears without real data and the eye control stays accessible at narrow and tablet widths`
- Environment: Local test harness with controlled inputs.
- Known gaps: Live accounts and packaged releases require separate testing.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1228a"></a>
#### MUS-SPEC-23-1228A: a workspace ticket keeps the server id and carries the same human key as the desktop and the CLI

- Precondition: A hosted workspace whose tickets carry a number; the server may or may not expose a key prefix to this person.
- Action: Load the workspace's tickets with and without a configured prefix and without a workspace name.
- Expected result: The id passes through unchanged; the key is PREFIX-number from the configured prefix or the workspace name; no key without a number or any prefix.
- Test: `packages/mobile/tests/hosted-client.test.ts::a workspace ticket keeps the server id and carries the same human key as the desktop and the CLI`
- Environment: Jest with a faked network; no server.
- Known gaps: Derivation is a shared function, not a server field, so a server that renames the prefix rule must change both.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1228b"></a>
#### MUS-SPEC-23-1228B: a workspace ticket row shows its key so it can be named across chat, board and CLI

- Precondition: A workspace screen with a keyed ticket and an unkeyed one.
- Action: Open the screen.
- Expected result: The keyed row shows its key and names it in its accessible label; the unkeyed row is unchanged.
- Test: `packages/mobile/tests/hosted-workspaces.test.tsx::a workspace ticket row shows its key so it can be named across chat, board and CLI`
- Environment: Jest component test with the hosted client mocked.
- Known gaps: The desktop board row still shows no key (recorded in 1c-ids/GAPS.md).
- Evidence: UNVERIFIED

<a id="mus-spec-23-1228c"></a>
#### MUS-SPEC-23-1228C: a ticket deep link opens only a ticket in the person’s own list and says the same thing for every other id

- Precondition: A workspace screen opened with a ticket id from an alert or link.
- Action: Open with a listed id, with ids that are foreign, hidden or never existed, and after access ends.
- Expected result: Only a listed ticket opens; every other id shows one neutral note and loads no review; ended access shows the access-ended note and no ticket.
- Test: `packages/mobile/tests/hosted-workspaces.test.tsx::a ticket deep link opens only a ticket in the person’s own list and says the same thing for every other id`
- Environment: Jest component test with the hosted client mocked.
- Known gaps: No alert yet carries a ticket id, so only the link path is covered; a push payload with a ticket id is not built.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1231a"></a>
#### MUS-SPEC-23-1231A: a reply alert carries two opaque ids and a generic body, and a tap opens exactly that reply

- Precondition: Local alerts are enabled and a reply arrives while the app is in the background.
- Action: Schedule the alert for a chat on a computer and resolve its tap.
- Expected result: The body is generic and the data holds only the two opaque ids; the tap resolves to that chat on that computer.
- Test: `packages/mobile/tests/alert-link-1228.test.ts::a reply alert carries two opaque ids and a generic body, and a tap opens exactly that reply`
- Environment: Jest with mocked expo modules; no device and no push service.
- Known gaps: No real device, no APNs/FCM push and no cold-start check on hardware.
- Evidence: local; cd packages/mobile && npx jest --runInBand tests/alert-link-1228.test.ts; exit 0; 2 passed, 0 failed, 0 skipped; commit f8e3fac77ccefb29e521b0abe7e1962e84d60fa5

<a id="mus-spec-23-1231b"></a>
#### MUS-SPEC-23-1231B: an alert opens nothing on a computer this phone is not paired with, a revoked one, or with malformed data

- Precondition: Alert data naming an unpaired computer, a revoked one, no computers and malformed values.
- Action: Resolve each tap.
- Expected result: Nothing opens for an unpaired or revoked computer or malformed data, and unsafe ids produce an alert without a link.
- Test: `packages/mobile/tests/alert-link-1228.test.ts::an alert opens nothing on a computer this phone is not paired with, a revoked one, or with malformed data`
- Environment: Jest with mocked expo modules; no device and no push service.
- Known gaps: No real device, no APNs/FCM push and no cold-start check on hardware.
- Evidence: local; cd packages/mobile && npx jest --runInBand tests/alert-link-1228.test.ts; exit 0; 2 passed, 0 failed, 0 skipped; commit f8e3fac77ccefb29e521b0abe7e1962e84d60fa5

<a id="mus-spec-23-1230a"></a>
#### MUS-SPEC-23-1230A: reviewing a shared-server (PostgreSQL) ticket shows its current evidence and decides for the exact revision that was shown

- Precondition: A workspace on a shared server whose tickets are in PostgreSQL; the review answers carry a reviewed revision and evidence notes.
- Action: Open the review, request changes with a note, try to approve after the ticket moved, then use the desktop-runtime answer shape.
- Expected result: The evidence notes show (bounded); the decision names the shown revision; a moved ticket sends nothing; the older shape is sent as before.
- Test: `packages/mobile/tests/hosted-client.test.ts::reviewing a shared-server (PostgreSQL) ticket shows its current evidence and decides for the exact revision that was shown`
- Environment: Jest with the hosted client's network mocked.
- Known gaps: Mocked server; the server side is 12-1230A–E. No real phone.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1232a"></a>
#### MUS-SPEC-23-1232A: an offline computer says when it was really last reached, not when this app run first failed to connect

- Precondition: A paired computer that stayed off for three days; the phone has just been opened.
- Action: Open the computer list while the link is Offline. Also drop a live link and reconnect it.
- Expected result: Offline reads the saved last-seen time (3d ago), never "just now" from this run; with no saved time it says last seen unknown. The time the live link dropped is saved, and a reconnect clears it.
- Test: `packages/mobile/tests/computer-last-seen.test.tsx::an offline computer says when it was really last reached, not when this app run first failed to connect`
- Environment: Jest with the hosted client mocked and a fake socket.
- Known gaps: Last seen is the moment the link dropped (heartbeat bounded), not a ping from the desktop; a phone killed while connected shows unknown. Physical network changes need device verification.
- Evidence: local; cd packages/mobile && npx jest --runInBand tests/computer-last-seen.test.tsx tests/computer-link.test.ts tests/computers-v3.test.tsx tests/computers.test.tsx tests/offline-wipe.test.ts; exit 0; 12 passed, 0 failed, 0 skipped; commit 66d68393aa1452e7020a51097995f2981d2ee8e8

<a id="mus-spec-23-1232b"></a>
#### MUS-SPEC-23-1232B: two computers with one name are told apart on every screen, and a unique name stays plain

- Precondition: Two paired computers both named MacBook Air and one named Build box.
- Action: Open the switcher, Chats, Needs you and Settings.
- Expected result: The twins read MacBook Air · 1111 and MacBook Air · 2222 everywhere; Build box stays plain; Settings does not suffix twice.
- Test: `packages/mobile/tests/computer-last-seen.test.tsx::two computers with one name are told apart on every screen, and a unique name stays plain`
- Environment: Jest with the hosted client mocked and a fake socket.
- Known gaps: The suffix is the end of the pairing id, not a name the person chose.
- Evidence: local; cd packages/mobile && npx jest --runInBand tests/computer-last-seen.test.tsx tests/computer-link.test.ts tests/computers-v3.test.tsx tests/computers.test.tsx tests/offline-wipe.test.ts; exit 0; 12 passed, 0 failed, 0 skipped; commit 66d68393aa1452e7020a51097995f2981d2ee8e8

<a id="mus-spec-23-1232c"></a>
#### MUS-SPEC-23-1232C: the moment a live link drops is saved as last seen, and a reconnect clears it

- Precondition: A computer's link has been up for a minute.
- Action: The link drops, then reconnects.
- Expected result: The drop time is saved on the pairing record as last seen; the reconnect clears it so a phone closed while connected claims nothing stale.
- Test: `packages/mobile/tests/computer-last-seen.test.tsx::the moment a live link drops is saved as last seen, and a reconnect clears it`
- Environment: Jest with the hosted client mocked and a fake socket.
- Known gaps: Last seen is the moment the link dropped, bounded by the heartbeat.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1275a"></a>
#### MUS-SPEC-23-1275A: A ticket on the phone lists its files with size and checksum, opens one through a one-use link, and shows too-large and removed files without an action

- Precondition: A ticket with a stored, a too-large and a removed file.
- Action: Open the ticket and press Open or save twice.
- Expected result: Name, size and short checksum show; too-large and removed files say so and have no action; each press asks the server for a fresh link and hands it to the system browser; no "Runs" label appears.
- Test: `packages/mobile/tests/hosted-workspaces.test.tsx::a ticket lists its files with size and checksum, opens one through a one-use link, and shows too-large and removed files without an action`
- Environment: Jest with the hosted client mocked.
- Known gaps: The system browser's download and the share sheet need a real phone.
- Evidence: local; cd packages/mobile && npx jest --runInBand tests/hosted-client.test.ts tests/hosted-workspaces.test.tsx; exit 0; 27 passed, 0 failed, 0 skipped; commit 48bcfd1255bfdb782cabafd32793ea81a9a9f739

<a id="mus-spec-23-1275b"></a>
#### MUS-SPEC-23-1275B: A file that cannot be opened says so in plain words and nothing is opened

- Precondition: A stored file whose link request fails with not-found, then with a server error.
- Action: Press Open or save.
- Expected result: "This file is no longer available." then "Could not open this file…"; the system browser is not called.
- Test: `packages/mobile/tests/hosted-workspaces.test.tsx::a file that cannot be opened says so in plain words and nothing is opened`
- Environment: Jest with the hosted client mocked.
- Known gaps: Offline state is covered by the disabled button, not asserted here.
- Evidence: local; cd packages/mobile && npx jest --runInBand tests/hosted-client.test.ts tests/hosted-workspaces.test.tsx; exit 0; 27 passed, 0 failed, 0 skipped; commit 48bcfd1255bfdb782cabafd32793ea81a9a9f739

<a id="mus-spec-23-1275c"></a>
#### MUS-SPEC-23-1275C: A ticket with no files, or a server that cannot list them, shows no Files section and still shows its evidence

- Precondition: A server that rejects the file listing.
- Action: Open the ticket.
- Expected result: No Files heading; evidence and review are shown as before.
- Test: `packages/mobile/tests/hosted-workspaces.test.tsx::a ticket with no files, or a server that cannot list them, shows no Files section and still shows evidence`
- Environment: Jest with the hosted client mocked.
- Known gaps: None known.
- Evidence: local; cd packages/mobile && npx jest --runInBand tests/hosted-client.test.ts tests/hosted-workspaces.test.tsx; exit 0; 27 passed, 0 failed, 0 skipped; commit 48bcfd1255bfdb782cabafd32793ea81a9a9f739

<a id="mus-spec-23-1275d"></a>
#### MUS-SPEC-23-1275D: The phone reads a ticket's files from the existing outputs list, drops malformed rows, and builds a download link only on the signed-in server

- Precondition: A signed-in session and an outputs list with rows for several tickets and projects, some malformed.
- Action: List the files for one ticket and ask for a link, including a response that names another host.
- Expected result: Only that ticket's well-formed files are returned; a link is joined to the signed-in server's own address and any other address is refused; bad ids are refused before any request.
- Test: `packages/mobile/tests/hosted-client.test.ts::the phone reads a ticket's files from the existing outputs list, drops malformed rows, and builds a download link only on the signed-in server`
- Environment: Jest with fetch mocked.
- Known gaps: None known.
- Evidence: local; cd packages/mobile && npx jest --runInBand tests/hosted-client.test.ts tests/hosted-workspaces.test.tsx; exit 0; 27 passed, 0 failed, 0 skipped; commit 48bcfd1255bfdb782cabafd32793ea81a9a9f739

<a id="mus-spec-23-1301a"></a>
#### MUS-SPEC-23-1301A: every ticket state has its own tone, a plain text label and a group, and review is the person’s only when the server says so

- Precondition: A workspace holds tickets in every state the server uses.
- Action: Map each state to its label, tone and group, in light and dark.
- Expected result: Working, In review, Needs attention, Done, Queued and the rest each have a distinct tone and a text label; a review is the person’s only when the server says so, and an older server’s silence keeps review as theirs.
- Test: `packages/mobile/tests/workspace-phone-1301.test.tsx::every ticket state has its own tone, a plain text label and a group, and review is the person’s only when the server says so`
- Environment: Jest with the hosted client mocked or fetch mocked. SIMULATED: no real server or phone.
- Known gaps: The Android emulator showed the screen against the local demo server, which is not a real phone, a tablet, or the real team server.
- Evidence: local; cd packages/mobile && npx jest --runInBand tests/workspace-phone-1301.test.tsx; exit 0; 7 passed, 0 failed, 0 skipped; commit 941fa8345dfd2ae56cafe6fc15d4956c6dc00a9c

<a id="mus-spec-23-1301b"></a>
#### MUS-SPEC-23-1301B: tickets are grouped by what they need from the person, in reading order, and empty groups are not drawn

- Precondition: A workspace has tickets that need the person, need attention, are working, in review, queued and done.
- Action: Group the tickets.
- Expected result: The groups come in the order decision, attention, working, review, queued, done; an empty group is not drawn.
- Test: `packages/mobile/tests/workspace-phone-1301.test.tsx::tickets are grouped by what they need from the person, in reading order, and empty groups are not drawn`
- Environment: Jest with the hosted client mocked or fetch mocked. SIMULATED: no real server or phone.
- Known gaps: The Android emulator showed the screen against the local demo server, which is not a real phone, a tablet, or the real team server.
- Evidence: local; cd packages/mobile && npx jest --runInBand tests/workspace-phone-1301.test.tsx; exit 0; 7 passed, 0 failed, 0 skipped; commit 941fa8345dfd2ae56cafe6fc15d4956c6dc00a9c

<a id="mus-spec-23-1301c"></a>
#### MUS-SPEC-23-1301C: the progress strip counts only what the server returned and shows agent cost only when agents were reported

- Precondition: Tickets with and without a list of always-on agents.
- Action: Count done, working and waiting tickets, and add agents.
- Expected result: Done of total, working and waiting come from the tickets; cancelled tickets are not part of the plan; agent count, cost today and the combined cap appear only when agents were reported, and the cap only when every agent has one.
- Test: `packages/mobile/tests/workspace-phone-1301.test.tsx::the progress strip counts only what the server returned and shows agent cost only when agents were reported`
- Environment: Jest with the hosted client mocked or fetch mocked. SIMULATED: no real server or phone.
- Known gaps: The Android emulator showed the screen against the local demo server, which is not a real phone, a tablet, or the real team server.
- Evidence: local; cd packages/mobile && npx jest --runInBand tests/workspace-phone-1301.test.tsx; exit 0; 7 passed, 0 failed, 0 skipped; commit 941fa8345dfd2ae56cafe6fc15d4956c6dc00a9c

<a id="mus-spec-23-1301d"></a>
#### MUS-SPEC-23-1301D: the phone shows each state in words beside its dot, groups with counts, and the progress strip, and never an engine name or a Runs page

- Precondition: A workspace with tickets in several states, on a phone.
- Action: Open the workspace and the folded Done group.
- Expected result: Each ticket row names its state in text and by screen-reader value, its dot colour differs by state, headers carry counts, finished work is folded until opened, the strip shows progress, and no engine name or Runs page appears.
- Test: `packages/mobile/tests/workspace-phone-1301.test.tsx::the phone shows each state in words beside its dot, groups with counts, and the progress strip, and never an engine name or a Runs page`
- Environment: Jest with the hosted client mocked or fetch mocked. SIMULATED: no real server or phone.
- Known gaps: The Android emulator showed the screen against the local demo server, which is not a real phone, a tablet, or the real team server.
- Evidence: local; cd packages/mobile && npx jest --runInBand tests/workspace-phone-1301.test.tsx; exit 0; 7 passed, 0 failed, 0 skipped; commit 941fa8345dfd2ae56cafe6fc15d4956c6dc00a9c

<a id="mus-spec-23-1301e"></a>
#### MUS-SPEC-23-1301E: an open ticket shows what was asked, who holds it and what it waits on, from the server’s own fields

- Precondition: A ticket with acceptance text, an agent holder and two dependencies, one of them hidden from the person.
- Action: Open the ticket, then open one with none of those fields.
- Expected result: The first shows What was asked, Held by the always-on agent that is working it, and each dependency as done or not done (a hidden one as a ticket the person cannot see); the second shows none of those sections.
- Test: `packages/mobile/tests/workspace-phone-1301.test.tsx::an open ticket shows what was asked, who holds it and what it waits on, from the server’s own fields`
- Environment: Jest with the hosted client mocked or fetch mocked. SIMULATED: no real server or phone.
- Known gaps: The Android emulator showed the screen against the local demo server, which is not a real phone, a tablet, or the real team server.
- Evidence: local; cd packages/mobile && npx jest --runInBand tests/workspace-phone-1301.test.tsx; exit 0; 7 passed, 0 failed, 0 skipped; commit 941fa8345dfd2ae56cafe6fc15d4956c6dc00a9c

<a id="mus-spec-23-1301f"></a>
#### MUS-SPEC-23-1301F: always-on agents are listed read only with state, what they are doing, next wake and cost, and the block is absent when the server cannot report them

- Precondition: Two always-on agents, then a server that cannot report any.
- Action: Open the workspace both times.
- Expected result: Each agent shows its state in words, its ticket, its next wake and its cost today against its cap, with no wake, stop or pause control; without agents the block and the agent figures in the strip are absent and the tickets still show.
- Test: `packages/mobile/tests/workspace-phone-1301.test.tsx::always-on agents are listed read only with state, what they are doing, next wake and cost, and the block is absent when the server cannot report them`
- Environment: Jest with the hosted client mocked or fetch mocked. SIMULATED: no real server or phone.
- Known gaps: The Android emulator showed the screen against the local demo server, which is not a real phone, a tablet, or the real team server.
- Evidence: local; cd packages/mobile && npx jest --runInBand tests/workspace-phone-1301.test.tsx; exit 0; 7 passed, 0 failed, 0 skipped; commit 941fa8345dfd2ae56cafe6fc15d4956c6dc00a9c

<a id="mus-spec-23-1301g"></a>
#### MUS-SPEC-23-1301G: an agents call that fails or is missing never takes the ticket list down, and pulling down refreshes both

- Precondition: The agents call fails with a server error.
- Action: Open the workspace and pull down to refresh.
- Expected result: The list shows normally and no offline notice appears; pulling down reloads the tickets and the refresh indicator stops; ticket rows are at least 44 points tall.
- Test: `packages/mobile/tests/workspace-phone-1301.test.tsx::an agents call that fails or is missing never takes the ticket list down, and pulling down refreshes both`
- Environment: Jest with the hosted client mocked or fetch mocked. SIMULATED: no real server or phone.
- Known gaps: The Android emulator showed the screen against the local demo server, which is not a real phone, a tablet, or the real team server.
- Evidence: local; cd packages/mobile && npx jest --runInBand tests/workspace-phone-1301.test.tsx; exit 0; 7 passed, 0 failed, 0 skipped; commit 941fa8345dfd2ae56cafe6fc15d4956c6dc00a9c

<a id="mus-spec-23-1301h"></a>
#### MUS-SPEC-23-1301H: the phone reads a ticket’s acceptance text, holder kind and dependencies from the task list, bounded and only when sent

- Precondition: A task list with long acceptance text, a malformed dependency id and a ticket with none of these.
- Action: Read the tickets.
- Expected result: Acceptance text is cut at 1500 characters, the holder is agent or user only, a malformed dependency id is dropped, and absent fields stay absent.
- Test: `packages/mobile/tests/hosted-client-1301.test.ts::the phone reads a ticket’s acceptance text, holder kind and dependencies from the task list, bounded and only when sent`
- Environment: Jest with the hosted client mocked or fetch mocked. SIMULATED: no real server or phone.
- Known gaps: The Android emulator showed the screen against the local demo server, which is not a real phone, a tablet, or the real team server.
- Evidence: local; cd packages/mobile && npx jest --runInBand tests/hosted-client-1301.test.ts; exit 0; 2 passed, 0 failed, 0 skipped; commit 941fa8345dfd2ae56cafe6fc15d4956c6dc00a9c

<a id="mus-spec-23-1301i"></a>
#### MUS-SPEC-23-1301I: always-on agents are read with server.agents.status, malformed rows are dropped, and a server that cannot answer gives null instead of an error

- Precondition: A reply with good and malformed agent rows, then storage without agents, no access, an older server and a signed-out session.
- Action: Read the agents.
- Expected result: One server.agents.status call for the project; malformed rows are dropped; 409, 403, an unknown command and a bad reply give null and keep the session; a 401 is an error so the person is sent to sign in.
- Test: `packages/mobile/tests/hosted-client-1301.test.ts::always-on agents are read with server.agents.status, malformed rows are dropped, and a server that cannot answer gives null instead of an error`
- Environment: Jest with the hosted client mocked or fetch mocked. SIMULATED: no real server or phone.
- Known gaps: The Android emulator showed the screen against the local demo server, which is not a real phone, a tablet, or the real team server.
- Evidence: local; cd packages/mobile && npx jest --runInBand tests/hosted-client-1301.test.ts; exit 0; 2 passed, 0 failed, 0 skipped; commit 941fa8345dfd2ae56cafe6fc15d4956c6dc00a9c

<a id="mus-spec-23-1100a"></a>
#### MUS-SPEC-23-1100A: a fresh phone can continue individually and an existing phone can enter from Settings

- Precondition: Two isolated Frappe sites with controlled test identities.
- Action: Choose individual use or open a work profile from Settings.
- Expected result: Existing personal profiles and their data are preserved.
- Test: `packages/mobile/tests/enterprise.test.tsx::a fresh phone can continue individually and an existing phone can enter from Settings`
- Environment: Isolated test fixtures and managed clients.
- Known gaps: Customer sign-in policies require a deployment test.
- Evidence: local; cd packages/mobile && pnpm test (macOS, Node 24); exit 0; 175 passed, 0 failed, 0 skipped; commit 2f4eb9db6e3f149e5b06c01d15ecc4a79e1593ae

<a id="mus-spec-23-1100b"></a>
#### MUS-SPEC-23-1100B: browser sign-in binds the mobile grant to the enrolled site and one callback

- Precondition: Two isolated Frappe sites with controlled test identities.
- Action: Try insecure sites and swapped callback states.
- Expected result: Only a matching PKCE grant opens the site.
- Test: `packages/mobile/tests/enterprise.test.tsx::browser sign-in binds the mobile grant to the enrolled site and one callback`
- Environment: Isolated test fixtures and managed clients.
- Known gaps: Customer sign-in policies require a deployment test.
- Evidence: local; cd packages/mobile && pnpm test (macOS, Node 24); exit 0; 175 passed, 0 failed, 0 skipped; commit 2f4eb9db6e3f149e5b06c01d15ecc4a79e1593ae

<a id="mus-spec-23-1100c"></a>
#### MUS-SPEC-23-1100C: assigned workspaces isolate private notes, team chat, orders, agent and approved memory

- Precondition: Two isolated Frappe sites with controlled test identities.
- Action: Exercise assigned tools and switch conversations.
- Expected result: Private notes, agent replies and team conversations stay separate.
- Test: `packages/mobile/tests/enterprise.test.tsx::assigned workspaces isolate private notes, team chat, orders, agent and approved memory`
- Environment: Isolated test fixtures and managed clients.
- Known gaps: Customer sign-in policies require a deployment test.
- Evidence: local; cd packages/mobile && pnpm test (macOS, Node 24); exit 0; 175 passed, 0 failed, 0 skipped; commit 2f4eb9db6e3f149e5b06c01d15ecc4a79e1593ae

<a id="mus-spec-23-1100d"></a>
#### MUS-SPEC-23-1100D: refresh and sign-out discard revoked content and late replies across sites

- Precondition: Two isolated Frappe sites with controlled test identities.
- Action: Revoke access and switch between two sites.
- Expected result: Late replies do not appear after changes to grants or identity.
- Test: `packages/mobile/tests/enterprise.test.tsx::refresh and sign-out discard revoked content and late replies across sites`
- Environment: Isolated test fixtures and managed clients.
- Known gaps: Customer sign-in policies require a deployment test.
- Evidence: local; cd packages/mobile && pnpm test (macOS, Node 24); exit 0; 175 passed, 0 failed, 0 skipped; commit 2f4eb9db6e3f149e5b06c01d15ecc4a79e1593ae

<a id="mus-spec-23-1100e"></a>
#### MUS-SPEC-23-1100E: reading preferences stay on this phone and are scoped to the site and account

- Precondition: Two isolated Frappe sites with controlled test identities.
- Action: Change reading preferences and switch users.
- Expected result: Personal display choices do not change enterprise policy.
- Test: `packages/mobile/tests/enterprise.test.tsx::reading preferences stay on this phone and are scoped to the site and account`
- Environment: Isolated test fixtures and managed clients.
- Known gaps: Customer sign-in policies require a deployment test.
- Evidence: local; cd packages/mobile && pnpm test (macOS, Node 24); exit 0; 175 passed, 0 failed, 0 skipped; commit 2f4eb9db6e3f149e5b06c01d15ecc4a79e1593ae

<a id="mus-spec-23-1100f"></a>
#### MUS-SPEC-23-1100F: personal Gmail and Drive searches require a tap and clear on switching or revocation

- Precondition: Two isolated Frappe sites with controlled test identities.
- Action: Search personal mail and files, switch workspaces and revoke access.
- Expected result: Only consented services appear, and stale search results disappear.
- Test: `packages/mobile/tests/enterprise.test.tsx::personal Gmail and Drive searches require a tap and clear on switching or revocation`
- Environment: Isolated test fixtures and managed clients.
- Known gaps: Customer sign-in policies require a deployment test.
- Evidence: local; cd packages/mobile && pnpm test (macOS, Node 24); exit 0; 175 passed, 0 failed, 0 skipped; commit 2f4eb9db6e3f149e5b06c01d15ecc4a79e1593ae

<a id="mus-spec-23-1107b"></a>
#### MUS-SPEC-23-1107B: filled documents open on completion, reopen from chat, and export only while authorised

- Precondition: Two isolated Frappe sites with controlled test identities.
- Action: Prepare a work document on phone and tablet, reopen it and revoke access before sharing.
- Expected result: The in-app preview opens beside the conversation or as a sheet. Late exports are discarded.
- Test: `packages/mobile/tests/enterprise.test.tsx::filled documents open on completion, reopen from chat, and export only while authorised`
- Environment: Isolated test fixtures and managed clients.
- Known gaps: Customer sign-in policies require a deployment test.
- Evidence: local; cd packages/mobile && pnpm test (macOS, Node 24); exit 0; 182 passed, 0 failed, 0 skipped; commit 25a90dabf7eaa4d300039ab4e23d3aeceb9305e8

<a id="mus-spec-23-1100g"></a>
#### MUS-SPEC-23-1100G: GitHub and Autodesk Docs follow personal grants and block untrusted links

- Precondition: Two isolated Frappe sites with controlled test identities.
- Action: Change design and development sources during an active search.
- Expected result: Only permitted repositories, folders and source URLs are opened.
- Test: `packages/mobile/tests/enterprise.test.tsx::GitHub and Autodesk Docs follow personal grants and block untrusted links`
- Environment: Isolated test fixtures and managed clients.
- Known gaps: Customer sign-in policies require a deployment test.
- Evidence: local; cd packages/mobile && pnpm test (macOS, Node 24); exit 0; 186 passed, 0 failed, 0 skipped; commit f622131d50eeb4fdde66147d9d85f6b1292faa26

<a id="mus-spec-23-1110b"></a>
#### MUS-SPEC-23-1110B: the assigned agent portrait appears on replies and private notes stay with the exact document

- Precondition: Two isolated Frappe sites with controlled test identities.
- Action: Open a reply and annotate its document as the current account.
- Expected result: The configured identity and only the notes for this source appear.
- Test: `packages/mobile/tests/enterprise.test.tsx::the assigned agent portrait appears on replies and private notes stay with the exact document`
- Environment: Isolated test fixtures and managed clients.
- Known gaps: Customer sign-in policies require a deployment test.
- Evidence: local; cd packages/mobile && pnpm test (macOS, Node 24); exit 0; 186 passed, 0 failed, 0 skipped; commit f622131d50eeb4fdde66147d9d85f6b1292faa26

<a id="mus-spec-23-1111d"></a>
#### MUS-SPEC-23-1111D: managed inbox refreshes on return and private draft revisions export only by request

- Precondition: Two isolated Frappe sites with controlled test identities.
- Action: Open an inbox item, prepare a revision and explicitly export.
- Expected result: Phone restores current rights and shares only requested documents.
- Test: `packages/mobile/tests/enterprise.test.tsx::managed inbox refreshes on return and private draft revisions export only by request`
- Environment: Isolated test fixtures and managed clients.
- Known gaps: Customer sign-in policies require a deployment test.
- Evidence: local; cd packages/mobile && pnpm test (macOS, Node 24); exit 0; 187 passed, 0 failed, 0 skipped; commit 8cf03cf09e797a8b6de1eef1c08b1b1b881701d4

<a id="mus-spec-23-1112b"></a>
#### MUS-SPEC-23-1112B: managed chat starts blank, searches history and isolates drafts across threads and assigned contexts

- Precondition: Two isolated Frappe sites with controlled test identities.
- Action: Start a conversation, search and switch chats and sites.
- Expected result: The phone opens a chat first and never mixes threads or stale data.
- Test: `packages/mobile/tests/enterprise.test.tsx::managed chat starts blank, searches history and isolates drafts across threads and assigned contexts`
- Environment: Isolated test fixtures and managed clients.
- Known gaps: Customer sign-in policies require a deployment test.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1113b"></a>
#### MUS-SPEC-23-1113B: the signed-in employee corrects a rejected site field without losing the draft

- Precondition: Two isolated Frappe sites with controlled test identities.
- Action: Open a site-defined record and correct a rejected edit.
- Expected result: Only the allowed changes go to MCP. A rejected save leaves the input in place.
- Test: `packages/mobile/tests/enterprise.test.tsx::the signed-in employee corrects a rejected site field without losing the draft`
- Environment: Isolated test fixtures and managed clients.
- Known gaps: Customer sign-in policies require a deployment test.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1112d"></a>
#### MUS-SPEC-23-1112D: resident agents have a separate quota-bound drawer and isolated turns

- Precondition: A managed workspace with a resident agent quota of one.
- Action: Open the 24/7 agents drawer, start an agent at the limit and switch between its turns and a normal chat.
- Expected result: 24/7 agents have their own drawer, Start agent is disabled when the quota is used, and resident turns stay isolated from normal chats.
- Test: `packages/mobile/tests/enterprise.test.tsx::resident agents have a separate quota-bound drawer and isolated turns`
- Environment: Mobile Jest with an isolated managed client; no network connection.
- Known gaps: No real Frappe site or device run.
- Evidence: local; cd packages/mobile && jest --runInBand --no-watchman tests/enterprise.test.tsx (macOS 27.2.1, uncommitted working tree); exit 0; 18 passed, 0 failed, 0 skipped; commit e22d63d4fb8241a2b89eda98b478429e0d2043aa

<a id="mus-spec-23-1113c"></a>
#### MUS-SPEC-23-1113C: the composer explains current access without changing permissions or losing text

- Precondition: A managed employee with read-only access and no personal connections.
- Action: Type a draft, open Permissions and inspect the modes and connected sources.
- Expected result: Full access is disabled, Read only is shown, personal connections are absent, assigned sources are listed and the draft text is unchanged.
- Test: `packages/mobile/tests/enterprise.test.tsx::the composer explains current access without changing permissions or losing text`
- Environment: Mobile Jest with an isolated managed client; no network connection.
- Known gaps: No real Frappe site or device run.
- Evidence: local; cd packages/mobile && jest --runInBand --no-watchman tests/enterprise.test.tsx (macOS 27.2.1, uncommitted working tree); exit 0; 18 passed, 0 failed, 0 skipped; commit e22d63d4fb8241a2b89eda98b478429e0d2043aa

<a id="mus-spec-23-1115b"></a>
#### MUS-SPEC-23-1115B: the managed plus picker keeps files local until send and respects removal and cancellation

- Precondition: A managed workspace with files enabled for the employee.
- Action: Attach from the plus picker, remove and cancel attachments, then send one file.
- Expected result: No upload happens before send. Removed or cancelled files are not sent, and the sent message carries only the selected file within the read-only access mode.
- Test: `packages/mobile/tests/enterprise.test.tsx::the managed plus picker keeps files local until send and respects removal and cancellation`
- Environment: Mobile Jest with an isolated managed client; no network connection.
- Known gaps: No real Frappe site or device run.
- Evidence: local; cd packages/mobile && jest --runInBand --no-watchman tests/enterprise.test.tsx (macOS 27.2.1, uncommitted working tree); exit 0; 18 passed, 0 failed, 0 skipped; commit e22d63d4fb8241a2b89eda98b478429e0d2043aa

<a id="mus-spec-23-1227a"></a>
#### MUS-SPEC-23-1227A: the managed Inbox shows the permitted sender and origin and never a stale or revoked one

- Precondition: Two managed workspaces with the Inbox enabled; the site returns rows with `origin` and `sender`, rows without them, rows with non-string values and a sender containing bidi characters and an address.
- Action: Open the Inbox; refresh and switch workspace while the first workspace's reply is pending; then revoke the Inbox and refresh.
- Expected result: Rows read `<origin> · From <sender> · <time>`, or the Assignment/Notification label without a From line when metadata is missing or invalid. Addresses and bidi characters never show. The late reply for the previous workspace never renders, and after revocation no row, sender or Inbox tool remains.
- Test: `packages/mobile/tests/enterprise.test.tsx::managed inbox shows permitted sender and origin, falls back without metadata and drops stale or revoked rows`
- Environment: Mobile Jest with an isolated managed client and mocked fetch; no network connection, device or provider events.
- Known gaps: Sender is a server-supplied display name, not a verified identity. No real Frappe site or device run.
- Evidence: local; cd packages/mobile && jest --no-watchman tests/enterprise.test.tsx (macOS 27.2.1, uncommitted working tree); exit 0; 24 passed, 0 failed, 0 skipped; commit a469a40f078e82a404e8b785cfb75882916a7434

<a id="mus-spec-23-1156m"></a>
#### MUS-SPEC-23-1156M: a paired phone updates only the open group request

- Precondition: A paired phone opens a project request with one completed answer and one running agent.
- Action: Read with view access, try changing the request, grant act access, revise twice with the same change ID, retry a missed delivery, review the earlier answer and switch chats.
- Expected result: The computer resolves the user row in the watched chat. View access allows reading alone. Replay delivers once, invalid checks are refused, a matching reply gets a text receipt, retry targets the miss, review requires the right task revision and switching chats invalidates the old row.
- Test: `packages/agent-app/tests/mobile-326.test.ts::a paired phone updates only the open group request`
- Environment: Local encrypted relay, isolated desktop service and fake provider.
- Known gaps: No physical phone.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test tests/mobile-326.test.ts (macOS 27.2.1, uncommitted working tree); exit 0; 52 passed, 0 failed, 0 skipped; commit a8eefad6b8e6ccab6240d7e4992c668c5f976c00

<a id="mus-spec-23-1156n"></a>
#### MUS-SPEC-23-1156N: a phone compares a draft with newer instructions before updating the team

- Precondition: A group chat contains a running agent and an earlier answer.
- Action: Edit the brief, lose a response, retry, compare a conflicting version, update, inspect delivery and review the earlier evidence.
- Expected result: Identical attempts reuse a change ID, a conflict preserves the draft and requires explicit comparison, per-agent receipts distinguish misses from unknown delivery, and the earlier answer opens before review. View-only phones cannot edit, retry or keep.
- Test: `packages/mobile/tests/group-thread.test.tsx::a phone compares a draft with newer instructions before updating the team`
- Environment: React Native Jest with an isolated phone connection.
- Known gaps: No device or simulator.
- Evidence: local; cd packages/mobile && jest --runInBand --no-watchman (macOS 27.2.1, uncommitted working tree); exit 0; 209 passed, 0 failed, 0 skipped; commit a8eefad6b8e6ccab6240d7e4992c668c5f976c00

<a id="mus-spec-23-1156o"></a>
#### MUS-SPEC-23-1156O: a phone edits answer checks before the first reply

- Precondition: A queued group request has a current brief and no replies.
- Action: Open it, inspect existing checks, remove the required phrase and add a forbidden phrase. Try seven phrases before sending one.
- Expected result: Editing is available while queued. Invalid lists cannot be sent. A check-only change reaches the same request, and the receipt explains the text mismatch separately from delivery.
- Test: `packages/mobile/tests/group-thread.test.tsx::a phone edits answer checks before the first reply`
- Environment: React Native Jest with an isolated phone connection.
- Known gaps: No device or simulator.
- Evidence: local; cd packages/mobile && jest --runInBand --no-watchman (macOS 27.2.1, uncommitted working tree); exit 0; 209 passed, 0 failed, 0 skipped; commit a8eefad6b8e6ccab6240d7e4992c668c5f976c00

<a id="mus-spec-23-1178a"></a>
#### MUS-SPEC-23-1178A: work QR previews the site and waits for employee OAuth

- Precondition: An employee opens organisation sign-in.
- Action: Scan personal, malformed and valid organisation codes.
- Expected result: Only the valid site fills the address. Opening the browser still requires the employee to continue.
- Test: `packages/mobile/tests/enterprise.test.tsx::work QR previews the site and waits for employee OAuth`
- Environment: Local isolated component or workflow test.
- Known gaps: No live employee account or physical phone in this test.
- Evidence: local; jest --runInBand tests/enterprise.test.tsx; exit 0; 26 passed, 0 failed, 0 skipped; commit f92f6a38e76eb49b2d4a2ef6769eedf24abdff3c

<a id="mus-spec-23-1182a"></a>
#### MUS-SPEC-23-1182A: a second Gmail search selects only that mailbox and disconnects its exact grant

- Precondition: An employee has two separate mailbox grants.
- Action: Search the second inbox and disconnect that account.
- Expected result: Both commands carry its own grant identifier. The primary mailbox remains connected.
- Test: `packages/mobile/tests/enterprise.test.tsx::a second Gmail search selects only that mailbox and disconnects its exact grant`
- Environment: React Native component test with synthetic OAuth grants.
- Known gaps: Real consent is an independent check.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1182b"></a>
#### MUS-SPEC-23-1182B: a phone can pair over local Wi-Fi without a relay and loses access when direct connections stop

- Precondition: Phone access is on, the desktop has a LAN address and no relay is configured.
- Action: Confirm a pairing, reconnect and turn off direct connections.
- Expected result: A read-only phone can connect directly, but cannot reconnect after direct access is disabled. A missing relay does not silently grant access.
- Test: `packages/agent-app/tests/mobile-326.test.ts::a phone can pair over local Wi-Fi without a relay and loses access when direct connections stop`
- Environment: Real sockets on loopback and an isolated agent service.
- Known gaps: Physical device connectivity is a separate test.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1182c"></a>
#### MUS-SPEC-23-1182C: Skills and plugins connects a second mailbox without changing the first account

- Precondition: One work mailbox is connected.
- Action: Connect another Gmail account from Skills and plugins.
- Expected result: The library explicitly requests a new connection and shows both addresses after the server confirms.
- Test: `packages/agent-app/src/enterprise/WorkLibrary.test.ts::Skills and plugins connects a second mailbox without changing the first account`
- Environment: Headless browser and isolated workspace.
- Known gaps: Google account approval is tested separately.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1182d"></a>
#### MUS-SPEC-23-1182D: an isolated relay advertises health and refuses excess sessions without interrupting an existing one

- Precondition: An operator starts a separate relay with a one-connection cap.
- Action: Probe health, open a valid connection, attempt another and release the slot.
- Expected result: The health response reveals no route. A busy relay rejects new connections without interrupting existing ones. An invalid registration closes only its own connection.
- Test: `packages/relay/tests/service.test.ts::an isolated relay advertises health and refuses excess sessions without interrupting an existing one`
- Environment: Real isolated WebSockets on loopback.
- Known gaps: Public hosting requires an operator and DNS.
- Evidence: UNVERIFIED

<a id="mus-spec-23-1338a"></a>
#### MUS-SPEC-23-1338A: an Inbox agent reply opens the private chat it came from

- Precondition: A managed workspace with the Inbox and agent chat enabled, and a second workspace with the Inbox but no agent. The site's Inbox returns an agent reply with a chat id, a task-assignment summary without one, an agent reply about a record, an agent reply with a malformed id and an assignment row carrying an id.
- Action: Open the Inbox, press Open chat, then switch to the workspace without an agent and open its Inbox.
- Expected result: Only the valid agent reply shows Open chat. Pressing it reads that chat (`messages` with `visibility: Agent` and the same `conversation`) and shows its turns, without sending anything. The workspace without an agent shows no Open chat.
- Test: `packages/mobile/tests/enterprise.test.tsx::a managed inbox reply opens its private agent chat, and only a valid agent reply links`
- Environment: Mobile Jest with an isolated managed client and mocked fetch; no network connection or device.
- Known gaps: The chat id is checked for shape on the phone; whether it belongs to the employee is checked by the site (`inbox.py` `_chat_links`, `api._thread`). No real Frappe site or device run.
- Evidence: local; cd packages/mobile && jest --runInBand tests/enterprise.test.tsx (Linux, Node 24.24.0, uncommitted working tree); exit 0; 30 passed, 0 failed, 0 skipped; commit bd7fcc1bff08f9838f341d0ee290f15f929ead2b

<a id="mus-spec-23-1338b"></a>
#### MUS-SPEC-23-1338B: agent chat shows the daily model budget the site returns

- Precondition: A managed workspace with agent chat. The site returns `budget {used, limit, day}` beside the rows of agent `post` and `messages`, and a budget on Team `messages` too.
- Action: Send four agent messages whose replies carry 85 of 100, 120 of 100, 50 of 100 and a malformed budget (limit 0); then open Team chat.
- Expected result: At 85 the chat says "85% of your daily model budget used in Mill. 15 units left. Larger requests may need more." At 120 it says "100% … Wait for the daily reset or ask your administrator for more." Below 80%, with a malformed budget and in Team chat, no budget notice shows. The text matches the desktop notice.
- Test: `packages/mobile/tests/enterprise.test.tsx::managed agent chat shows the daily model budget the site returns, and only in agent chat`
- Environment: Mobile Jest with an isolated managed client and mocked fetch; no network connection or device.
- Known gaps: The snapshot is display-only; the site still checks the ledger on send. Units are the site's current budget units; a change to token budgets (#1338) must keep or version this field. No real Frappe site or device run.
- Evidence: local; cd packages/mobile && jest --runInBand tests/enterprise.test.tsx (Linux, Node 24.24.0, uncommitted working tree); exit 0; 30 passed, 0 failed, 0 skipped; commit bd7fcc1bff08f9838f341d0ee290f15f929ead2b

<a id="mus-spec-23-1338c"></a>
#### MUS-SPEC-23-1338C: a 24/7 agent card shows its interval and next check

- Precondition: A managed workspace with three 24/7 agents: one every 12 hours with a next check of `2027-01-02 13:03:04.561121`, one with an out-of-range interval and `None` as next check, and one paused.
- Action: Open the sidebar.
- Expected result: The first card reads "Every 12 h · next check 2027-01-02 13:03" with no seconds or microseconds. The second reads "Scheduled" and never shows the bad interval. The paused one reads "Paused".
- Test: `packages/mobile/tests/enterprise.test.tsx::a 24/7 agent card shows its interval and next check in minutes, and falls back without them`
- Environment: Mobile Jest with an isolated managed client and mocked fetch; no network connection or device.
- Known gaps: The time is the site's local time as Frappe sends it, without a time zone. No real Frappe site or device run.
- Evidence: local; cd packages/mobile && jest --runInBand tests/enterprise.test.tsx (Linux, Node 24.24.0, uncommitted working tree); exit 0; 30 passed, 0 failed, 0 skipped; commit bd7fcc1bff08f9838f341d0ee290f15f929ead2b

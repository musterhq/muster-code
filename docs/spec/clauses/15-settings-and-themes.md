# MUS-SPEC-15: Settings and themes

Settings is where the user sets defaults for the app. Themes set its look.

What the user can do:
- set defaults for models, access, chats, memory, sandbox resources, notifications and updates;
- pick a light, dark or system theme, and an accent;
- move through Settings sections with Back and Forward like other screens.

Boundaries:
- A setting takes effect without a restart, unless the screen says otherwise.
- Unknown or invalid settings values are rejected, not saved.

## Acceptance cases

| Case | What the assertions check | Test |
|---|---|---|
| [MUS-SPEC-15-1196A](15-settings-and-themes.md#mus-spec-15-1196a) | The work pane toggle restores the current draft | [`The work pane toggle restores the current draft`](../../../packages/agent-app/src/enterprise/Workspace.test.ts) |
| [MUS-SPEC-15-1194B](15-settings-and-themes.md#mus-spec-15-1194b) | Inspect the same warehouse in plan and 3D | [`Inspect the same warehouse in plan and 3D`](../../../packages/agent-app/tests/warehouse-preview.test.ts) |
| [MUS-SPEC-15-1194A](15-settings-and-themes.md#mus-spec-15-1194a) | Restore private annotations after reopening a file | [`Preview selected work files locally and remove them without sending or opening links`](../../../packages/agent-app/src/enterprise/LocalPreview.test.ts) |
| [MUS-SPEC-15-1193A](15-settings-and-themes.md#mus-spec-15-1193a) | Annotate a preview without sending the file | [`Preview selected work files locally and remove them without sending or opening links`](../../../packages/agent-app/src/enterprise/LocalPreview.test.ts) |
| [MUS-SPEC-15-1192C](15-settings-and-themes.md#mus-spec-15-1192c) | A draft opens beside its conversation | [`One editable workbook beside draft controls`](../../../packages/agent-app/tests/enterprise-draft-review.test.ts) |
| [MUS-SPEC-15-1192B](15-settings-and-themes.md#mus-spec-15-1192b) | One editable workbook beside draft controls | [`One editable workbook beside draft controls`](../../../packages/agent-app/tests/enterprise-draft-review.test.ts) |
| [MUS-SPEC-15-1192A](15-settings-and-themes.md#mus-spec-15-1192a) | Review a private document edit in place | [`Review a private document edit in place`](../../../packages/agent-app/tests/enterprise-draft-review.test.ts) |
| [MUS-SPEC-15-1191A](15-settings-and-themes.md#mus-spec-15-1191a) | Opening an unread message updates the badge before navigating | [`Opening an unread message updates the badge before navigating`](../../../packages/agent-app/tests/enterprise-inbox-sender-1227-dom.tsx) |
| [MUS-SPEC-15-1163C](15-settings-and-themes.md#mus-spec-15-1163c) | Open a managed chat menu by pointer or keyboard, recover rejected changes and show only authorized actions. | [`Managed chat menus act on the chosen row and recover failed changes`](../../../packages/agent-app/src/enterprise/WorkChatMenu.test.ts) |
| [MUS-SPEC-15-1163B](15-settings-and-themes.md#mus-spec-15-1163b) | Only the approved work version can open. A changed grant closes it. Host navigation accepts only visible chat IDs. The standard frontend is recoverable. | [`Custom frontends keep work authorization, restore and personal conversations separate`](../../../packages/agent-app/src/main/frontend-host.test.ts) |
| [MUS-SPEC-15-11620E](15-settings-and-themes.md#mus-spec-15-11620e) | Preview and persist the font, and enable only available widgets on this device. | [`Work fonts and personal widgets follow local account preferences and workspace availability`](../../../packages/agent-app/src/enterprise/Appearance.test.ts) |
| [MUS-SPEC-15-11620C](15-settings-and-themes.md#mus-spec-15-11620c) | Only one project entry appears. Names and widgets do not grant access, and private and group drafts remain separate. | [`Admin labels and approved widgets preserve private chats and a single project entry`](../../../packages/agent-app/src/enterprise/WorkBranding.test.ts) |
| [MUS-SPEC-15-11620D](15-settings-and-themes.md#mus-spec-15-11620d) | Display administrator labels as plain text and keep permissions, search terms and actions independent. | [`Work labels rename settings, library and search without changing their actions`](../../../packages/agent-app/src/enterprise/Appearance.test.ts) |
| [MUS-SPEC-15-11620B](15-settings-and-themes.md#mus-spec-15-11620b) | Stop only the matching request. | [`A stale pane cannot stop a new chat or apply a proposal twice`](../../../packages/agent-app/src/main/enterprise/work-control.test.ts) |
| [MUS-SPEC-15-11620A](15-settings-and-themes.md#mus-spec-15-11620a) | The library uses a full screen, shows approval requirements and returns to the unsent draft. | [`Skills and plugins opens a searchable work library without losing a draft`](../../../packages/agent-app/src/enterprise/WorkLibrary.test.ts) |
| [MUS-SPEC-15-1162Z](15-settings-and-themes.md#mus-spec-15-1162z) | No model request occurs before explicit review. Only a confirmed step on the chosen observation can run. Stop invalidates late responses. | [`Review an app observation and stop native work without applying a late action`](../../../packages/agent-app/src/enterprise/ComputerPane.test.ts) |
| [MUS-SPEC-15-1162X](15-settings-and-themes.md#mus-spec-15-1162x) | Use desktop browser controls in the managed pane without leaving its workspace. | [`Navigate and search managed tabs with desktop browser controls`](../../../packages/agent-app/src/enterprise/Browser.test.ts) |
| [MUS-SPEC-15-1162W](15-settings-and-themes.md#mus-spec-15-1162w) | Search only the explicit phrase. Refuse unapproved hosts, schemes, and credentials without sending them to a search engine. | [`Public searches require an approved search host and keep unlisted destinations blocked`](../../../packages/agent-app/src/main/enterprise/browser-actions.test.ts) |
| [MUS-SPEC-15-1162V](15-settings-and-themes.md#mus-spec-15-1162v) | Use the personal composer list, preserve IME and Escape, and keep private messages out of the shared mention menu. | [`Work slash commands and mentions never publish a private draft to the team`](../../../packages/agent-app/src/enterprise/WorkShortcuts.test.ts) |
| [MUS-SPEC-15-1162P](15-settings-and-themes.md#mus-spec-15-1162p) | Read only requested visible text or selections in the authorized workspace tab. | [`Find and ask about selected text only in the signed-in workspace browser`](../../../packages/agent-app/src/main/enterprise/browser-actions.test.ts) |
| [MUS-SPEC-15-1162M](15-settings-and-themes.md#mus-spec-15-1162m) | Switch workspaces using the keyboard and pointer without clipping the menu or closing the drawer on Escape. | [`Switch only between assigned workspaces from the desktop and narrow sidebar`](../../../packages/agent-app/src/enterprise/WorkspacePicker.test.ts) |
| [MUS-SPEC-15-1162R](15-settings-and-themes.md#mus-spec-15-1162r) | Display image thumbnails, names, sizes and file types in the work composer and preserve the draft after removal. | [`Preview and remove local work attachment tiles without uploading the draft`](../../../packages/agent-app/src/enterprise/WorkAttachments.test.ts) |
| [MUS-SPEC-15-1162Q](15-settings-and-themes.md#mus-spec-15-1162q) | Only invoke the approved bound task reader, discard unrequested data and reject stale receipts. | [`Managed sessions limit implementation reads to the authorized workspace task reader`](../../../packages/agent-app/src/enterprise/FlowProject.test.ts) |
| [MUS-SPEC-15-1171A](15-settings-and-themes.md#mus-spec-15-1171a) | Keep the controls and empty lanes available. Clearing access removes all cards. | [`An approved Implementor workspace opens a read-only task board and clears unavailable work`](../../../packages/agent-app/src/enterprise/FlowProject.test.ts) |
| [MUS-SPEC-15-1171B](15-settings-and-themes.md#mus-spec-15-1171b) | Confirm the connection only after the workspace reports success. | [`First-time user connects Gmail from Skills & plugins and sees the confirmed account`](../../../packages/agent-app/src/enterprise/WorkLibrary.test.ts) |
| [MUS-SPEC-15-1171C](15-settings-and-themes.md#mus-spec-15-1171c) | Explain denied connections and enforce employee access independently of private notes. | [`Workspace denial, expired access, shared workspaces and missing props never bypass permissions`](../../../packages/agent-app/src/enterprise/WorkLibrary.test.ts) |
| [MUS-SPEC-15-1171E](15-settings-and-themes.md#mus-spec-15-1171e) | Verify the assigned work mail host and tenant. | [`Company email sign-in uses only the assigned mail host and returns to this Frappe tenant`](../../../packages/agent-app/src/enterprise/Residents.test.ts) |
| [MUS-SPEC-15-1171D](15-settings-and-themes.md#mus-spec-15-1171d) | Hide private scheduled agent controls for employees without permission. | [`24/7 agents stay hidden when the workspace has no allowance`](../../../packages/agent-app/src/enterprise/Residents.test.ts) |
| [MUS-SPEC-15-1162O](15-settings-and-themes.md#mus-spec-15-1162o) | Read assigned Implementor tasks by milestone and status without project writes or stale results. | [`An approved Implementor workspace opens a read-only task board and clears unavailable work`](../../../packages/agent-app/src/enterprise/FlowProject.test.ts) |
| [MUS-SPEC-15-1162L](15-settings-and-themes.md#mus-spec-15-1162l) | Edit a sent message into a follow-up draft without changing history, overwriting a draft or sending automatically. | [`Edit a work message as a follow-up and leave the original intact`](../../../packages/agent-app/src/enterprise/WorkMessageActions.test.ts) |
| [MUS-SPEC-15-1162K](15-settings-and-themes.md#mus-spec-15-1162k) | Only approved skill names and descriptions are shown. The editable draft is never sent automatically. An attached file stays private and the picker explains restrictions. | [`Use only approved workspace skills and keep attachments in the signed-in conversation`](../../../packages/agent-app/src/enterprise/Workspace.test.ts) |
| [MUS-SPEC-15-1162I](15-settings-and-themes.md#mus-spec-15-1162i) | The requested thread opens without a new send. The header action and work shortcut open fresh private chats. | [`Open the exact agent reply from Inbox then start a new work chat with the sidebar closed`](../../../packages/agent-app/src/enterprise/Workspace.test.ts) |
| [MUS-SPEC-15-1162F](15-settings-and-themes.md#mus-spec-15-1162f) | Expose only verified counters and a fixed explanation in the signed-in chat. | [`Managed chat passes only valid budget counters and safe model errors`](../../../packages/agent-app/tests/enterprise-budget.test.ts) |
| [MUS-SPEC-15-1162C](15-settings-and-themes.md#mus-spec-15-1162c) | Explain the refusal and access ceiling without exposing server text. Warn before the daily allowance runs out. Keep the same request on retry and show the saved reply once. | [`A rejected chat keeps the draft through refresh and explains the workspace limit`](../../../packages/agent-app/src/enterprise/Workspace.test.ts) |
| [MUS-SPEC-15-1162E](15-settings-and-themes.md#mus-spec-15-1162e) | Show the active account, distinguish managed groups from browser consent and recheck connection changes. | [`Work connections distinguish managed WhatsApp from browser consent`](../../../packages/agent-app/src/enterprise/Connections.test.ts) |
| [MUS-SPEC-15-1162Y](15-settings-and-themes.md#mus-spec-15-1162y) | Authorize local computer use for one selected work app and conversation. | [`Managed computer use confirms one app read at Start and each input, and drops revoked or stale state`](../../../packages/agent-app/src/main/enterprise/work-computer.test.ts) |
| [MUS-SPEC-15-1163A](15-settings-and-themes.md#mus-spec-15-1163a) | Load only an approved, bounded, offline local frontend snapshot. | [`Serve a deterministic offline frontend snapshot and notice nested or replaced builds until stopped`](../../../packages/agent-app/src/main/frontend-snapshot.test.ts) |
| [MUS-SPEC-15-1162U](15-settings-and-themes.md#mus-spec-15-1162u) | Read one approved local Markdown selection with no plugin execution. | [`Choose only one permitted skill or plugin Markdown file and refuse unsafe selections without exposing paths`](../../../packages/agent-app/src/main/enterprise/personal-skill.test.ts) |
| [MUS-SPEC-15-1162N](15-settings-and-themes.md#mus-spec-15-1162n) | Inspect selected work attachments in a local right pane before sending. | [`Preview selected work files locally and remove them without sending or opening links`](../../../packages/agent-app/src/enterprise/LocalPreview.test.ts) |
| [MUS-SPEC-15-1162J](15-settings-and-themes.md#mus-spec-15-1162j) | Find recent chats, titles and message excerpts within the current work account. | [`Search work chats by title and recent messages without crossing workspace or keyboard focus boundaries`](../../../packages/agent-app/src/enterprise/WorkSearch.test.ts) |
| [MUS-SPEC-15-1162G](15-settings-and-themes.md#mus-spec-15-1162g) | Render work agent replies with the app’s Markdown, code and table controls. | [`Work replies render formatted text, tables and highlighted code without granting personal capabilities`](../../../packages/agent-app/src/enterprise/Reply.test.ts) |
| [MUS-SPEC-15-1162D](15-settings-and-themes.md#mus-spec-15-1162d) | Use the full-height app settings view and return to the same draft. | [`Work settings replace the conversation with the app settings layout and restore it on Back`](../../../packages/agent-app/src/enterprise/Appearance.test.ts) |
| [MUS-SPEC-15-1162B](15-settings-and-themes.md#mus-spec-15-1162b) | Show the verified site and identity, one focus outline, locked company controls and return focus on close. | [`Enterprise settings identify the work account and keep one search focus indicator`](../../../packages/agent-app/src/enterprise/Appearance.test.ts) |
| [MUS-SPEC-15-1162A](15-settings-and-themes.md#mus-spec-15-1162a) | Open the granted agent first, display the account, keep notes clearly labeled and never transfer a note draft to chat. | [`Enterprise opens an authorized chat before notes and keeps note drafts private`](../../../packages/agent-app/src/enterprise/Workspace.test.ts) |
| [MUS-SPEC-15-1085A](15-settings-and-themes.md#mus-spec-15-1085a) | Each section switch hides only its own section and header. | [`every section switch hides only its own section, with no blank gap, and the header actions stay`](../../../packages/agent-app/tests/sidebar-visibility-dom.tsx) |
| [MUS-SPEC-15-1085B](15-settings-and-themes.md#mus-spec-15-1085b) | Hide all and Show all restore the exact sidebar. | [`Hide all and Show all work in one click, keep the current chat, order and expansion, and restore after restart`](../../../packages/agent-app/tests/sidebar-visibility-dom.tsx) |
| [MUS-SPEC-15-1085C](15-settings-and-themes.md#mus-spec-15-1085c) | The popover is keyboard operable. | [`the popover is keyboard operable, closes on Escape with focus back, and closes on an outside click`](../../../packages/agent-app/tests/sidebar-visibility-dom.tsx) |
| [MUS-SPEC-15-1085D](15-settings-and-themes.md#mus-spec-15-1085d) | Hidden sections never hide data and bad storage is safe. | [`hidden sections never hide data from search and invalid storage falls back to everything visible`](../../../packages/agent-app/tests/sidebar-visibility-dom.tsx) |
| [MUS-SPEC-15-1005B](15-settings-and-themes.md#mus-spec-15-1005b) | Open and close the dark palette. Both selected themes remain identifiable. | [`appearance previews the selected themes before opening the palette`](../../../packages/agent-app/tests/settings-shell.tsx) |
| [MUS-SPEC-15-1005A](15-settings-and-themes.md#mus-spec-15-1005a) | Reveal the spelling source and locate the compact section selector and mobile opt-in. | [`general preferences reveal scope on demand and offer compact navigation`](../../../packages/agent-app/tests/settings-shell.tsx) |
| [MUS-SPEC-15-995A](15-settings-and-themes.md#mus-spec-15-995a) | The full navigation remains grouped. The setup checklist can be expanded without hiding everyday preferences. | [`app preferences group the navigation and leave setup available on demand`](../../../packages/agent-app/tests/settings-shell.tsx) |
| [MUS-SPEC-15-971A](15-settings-and-themes.md#mus-spec-15-971a) | Linked work updates in the chat list. | [`a linked chat follows pull request changes and scheduled work without marking its neighbors`](../../../packages/agent-app/tests/finishing-919.browser.tsx) |
| [MUS-SPEC-15-969A](15-settings-and-themes.md#mus-spec-15-969a) | Navigation glyphs and document tabs stay legible. | [`sidebar and resource icons stay legible and inactive tabs share the available width`](../../../packages/agent-app/tests/finishing-919.browser.tsx) |
| [MUS-SPEC-15-967A](15-settings-and-themes.md#mus-spec-15-967a) | The environment footer clears the sidebar. | [`the environment row stays inside the composer edges as the summary resizes`](../../../packages/agent-app/tests/finishing-919.browser.tsx) |
| [MUS-SPEC-15-962A](15-settings-and-themes.md#mus-spec-15-962a) | The title opens the current chat’s actions and simplifies its toolbar. | [`the conversation title opens its own menu and leaves primary tools visible`](../../../packages/agent-app/tests/finishing-919.browser.tsx) |
| [MUS-SPEC-15-959A](15-settings-and-themes.md#mus-spec-15-959a) | Both pane headers keep their controls reachable. | [`the resource toggle follows the outer edge and keeps the selected tab and draft`](../../../packages/agent-app/tests/finishing-919.browser.tsx) |
| [MUS-SPEC-15-946A](15-settings-and-themes.md#mus-spec-15-946a) | Navigation and conversation titles stay distinct across splits. | [`sidebar identity and chat title stay legible when the workspace narrows`](../../../packages/agent-app/tests/finishing-919.browser.tsx) |
| [MUS-SPEC-15-943A](15-settings-and-themes.md#mus-spec-15-943a) | The model setup prompt stays inside the conversation when the summary takes space. | [`model setup stays aligned while the summary opens and closes`](../../../packages/agent-app/tests/finishing-919.browser.tsx) |
| [MUS-SPEC-15-941A](15-settings-and-themes.md#mus-spec-15-941a) | Dark chat uses neutral surfaces and keeps theme changes reversible. | [`dark chat separates user bubbles, canvas, navigation and the composer`](../../../packages/agent-app/tests/finishing-919.browser.tsx) |
| [MUS-SPEC-15-919D](15-settings-and-themes.md#mus-spec-15-919d) | Under OS or in-app reduced motion, active glyphs do not pulse and workspace controls change without animated fades or movement. | [`respect system and app motion preferences`](../../../packages/agent-app/tests/finishing-919.browser.tsx) |
| [MUS-SPEC-15-919C](15-settings-and-themes.md#mus-spec-15-919c) | A focused close on an inactive pin is visible, the selected title and close stay inside the overflowing strip, add stays reachable and focus follows the surviving tab. | [`navigate overflowing resources and close the last tab`](../../../packages/agent-app/tests/finishing-919.browser.tsx) |
| [MUS-SPEC-15-919B](15-settings-and-themes.md#mus-spec-15-919b) | Toolbar and footer icons and labels line up, the folder row shows a visible focus ring, and Browse files opens that folder in the workspace. | [`open folder files from the focused sidebar`](../../../packages/agent-app/tests/finishing-919.browser.tsx) |
| [MUS-SPEC-15-919A](15-settings-and-themes.md#mus-spec-15-919a) | Expanding mixed activity shows unboxed, distinct tool glyphs with readable actions, while standalone preview marks keep their tint. | [`expand mixed activity and inspect a browser step`](../../../packages/agent-app/tests/finishing-919.browser.tsx) |
| [MUS-SPEC-15-398C](15-settings-and-themes.md#mus-spec-15-398c) | The sidebar collapses at 900 and returns when widened. | [`at 900 pixels the sidebar steps aside and returns when widened`](../../../packages/agent-app/tests/responsive-nav.test.ts) |
| [MUS-SPEC-15-398B](15-settings-and-themes.md#mus-spec-15-398b) | Both surfaces add the parent folder's name (the parent path when those also match) so the folders and chats can be told apart. | [`duplicate folder names and search results show their parent folders`](../../../packages/agent-app/tests/ui-sweep-dom.tsx) |
| [MUS-SPEC-15-398A](15-settings-and-themes.md#mus-spec-15-398a) | Only the destination has an active highlight. | [`only the visible destination is highlighted after leaving a draft`](../../../packages/agent-app/tests/ui-sweep-dom.tsx) |
| [MUS-SPEC-15-622A](15-settings-and-themes.md#mus-spec-15-622a) | All 27 built-in themes are loaded; every colour token of each parses, and each meets the contrast minimums on its text and background pairs, with the new ones at 4.5:1 on every pair. | [`contrast: every theme meets WCAG AA on its text/background pairs (the six new ones on every pair at 4.5:1)`](../../../packages/agent-app/tests/theme.test.ts) |
| [MUS-SPEC-15-572A](15-settings-and-themes.md#mus-spec-15-572a) | A theme with extra fields or padded token values is refused. | [`a custom theme list with extra fields or untrimmed token values is rejected, not stored as given`](../../../packages/agent-app/tests/protocol-bughunt.test.ts) |
| [MUS-SPEC-15-147A](15-settings-and-themes.md#mus-spec-15-147a) | Lists the plain `Host` aliases of ~/.ssh/config (not wildcard patterns) with their HostName, User and Port, marks the one added, and refuses a host, user or alias that starts with `-` or holds other characters; the hosts file is 0600 and holds no key. | [`lists ~/.ssh/config hosts, adds one, and refuses a host that could be read as an ssh option`](../../../packages/agent-app/tests/ssh-workspaces-147.test.ts) |
| [MUS-SPEC-15-147B](15-settings-and-themes.md#mus-spec-15-147b) | The first connect stops at `hostkey-unknown` with the SHA256 fingerprint and writes no known_hosts line; a wrong fingerprint is refused; the right one is written to Muster’s own known_hosts (the user’s file is untouched) and the connection then works; a changed key is reported as changed and cannot be trusted with one click. | [`first connect shows the host key fingerprint and trusts it only after confirmation`](../../../packages/agent-app/tests/ssh-workspaces-147.test.ts) |
| [MUS-SPEC-15-147C](15-settings-and-themes.md#mus-spec-15-147c) | When the host refuses every key, the state is `auth` and the message tells the user to run `ssh-add`; every ssh Muster starts runs with BatchMode=yes and StrictHostKeyChecking=yes. | [`a host that wants a passphrase or password asks for ssh-add and never prompts`](../../../packages/agent-app/tests/ssh-workspaces-147.test.ts) |
| [MUS-SPEC-15-147D](15-settings-and-themes.md#mus-spec-15-147d) | Settings › Environments lists the config hosts with an Add button, shows a host waiting for its key with the fingerprint and a Trust button, sends the shown fingerprint, and offers a folder path field for a connected host. | [`the SSH workspaces panel adds a config host and shows the fingerprint before trusting`](../../../packages/agent-app/tests/ssh-workspaces-147-dom.tsx) |
| [MUS-SPEC-15-147E](15-settings-and-themes.md#mus-spec-15-147e) | Trust asks ssh again before writing anything: a changed key is refused after a disconnect and after a restart, Muster’s known_hosts keeps the old key and nothing connects; a host behind a jump host is refused instead of scanned directly. | [`a changed host key is refused after a disconnect or a restart, and a jump host is never scanned directly`](../../../packages/agent-app/tests/ssh-workspaces-147.test.ts) |
| [MUS-SPEC-15-147F](15-settings-and-themes.md#mus-spec-15-147f) | The choice defaults to the host’s own login and says Muster sends no key; choosing your key calls remote.hosts.agentCredentials and says it goes as a variable for that run only. | [`agents on a host sign in with the host’s own login unless you choose to pass your key`](../../../packages/agent-app/tests/ssh-workspaces-147-dom.tsx) |
| [MUS-SPEC-15-975A](15-settings-and-themes.md#mus-spec-15-975a) | Mask streamed text and editable fields without replacing their contents. | [`screen sharing masks streamed text and fields without rewriting them`](../../../packages/agent-app/tests/settings-shell.tsx) |
| [MUS-SPEC-15-1265A](15-settings-and-themes.md#mus-spec-15-1265a) | The theme applied before the welcome window is the saved one, or dark on a first run. | [`the welcome window paints in the saved theme, and in the dark default on a first run`](../../../packages/agent-app/tests/existing-ui-1265.test.ts) |

### Built-in themes

<a id="mus-spec-15-622a"></a>
#### MUS-SPEC-15-622A: Every built-in theme loads and keeps text readable

- Precondition: The app has its built-in theme list: the Muster Light and Dark pair, six classic themes and 19 more themes.
- Action: For each built-in theme, work out its full set of colours (the theme's own values on top of its base) and check each colour value and each text-on-background pair.
- Expected result: There are 27 built-in themes. Every colour token of every theme is a readable colour value. Every theme meets the contrast minimums on its text and background pairs, and every theme other than the Muster pair reaches 4.5:1 on every pair.
- Test: `packages/agent-app/tests/theme.test.ts::contrast: every theme meets WCAG AA on its text/background pairs (the six new ones on every pair at 4.5:1)`
- Environment: Node test runner; no window, network or provider.
- Known gaps: Checks the colour numbers, not how a theme looks on screen. It does not show that the theme picker lists each theme; the Settings screen test (`tests/settings-shell.tsx`) lists the names but is not linked here.
- Evidence: UNVERIFIED

<a id="mus-spec-15-572a"></a>
#### MUS-SPEC-15-572A: A custom theme list with extra fields is rejected

- Precondition: A valid custom theme with an id, a name, a base and one colour token.
- Action: Validate the setting with an extra field on the theme, an extra token, or a token value padded with spaces.
- Expected result: The valid theme is accepted as given. Each bad form is refused with an error that names customThemes.
- Test: `packages/agent-app/tests/protocol-bughunt.test.ts::a custom theme list with extra fields or untrimmed token values is rejected, not stored as given`
- Environment: Node test runner; no network.
- Known gaps: Tests the settings validator. It does not save through the Settings screen.
- Evidence: UNVERIFIED

<a id="mus-spec-15-398a"></a>
#### MUS-SPEC-15-398A: Only the visible destination is highlighted after leaving a draft

- Precondition: A new-chat draft is open.
- Action: Navigate to Inbox, then Memory.
- Expected result: Only the destination has an active highlight.
- Test: `packages/agent-app/tests/ui-sweep-dom.tsx::only the visible destination is highlighted after leaving a draft`
- Environment: Node and linkedom with the real renderer and a fixture bridge; responsive navigation uses a window media-query fixture. No desktop app or network.
- Known gaps: Does not exercise a live provider or imported history database. Visual layout is checked separately in a browser harness.
- Evidence: UNVERIFIED

<a id="mus-spec-15-398b"></a>
#### MUS-SPEC-15-398B: Duplicate folder names and search results show their parent folders

- Precondition: Two folders have the same basename and each holds a chat with the same title.
- Action: Read the sidebar and open chat search.
- Expected result: Both surfaces add the parent folder's name (the parent path when those also match) so the folders and chats can be told apart.
- Test: `packages/agent-app/tests/ui-sweep-dom.tsx::duplicate folder names and search results show their parent folders`
- Environment: Node and linkedom with the real renderer and a fixture bridge; responsive navigation uses a window media-query fixture. No desktop app or network.
- Known gaps: Does not exercise a live provider or imported history database. Visual layout is checked separately in a browser harness.
- Evidence: UNVERIFIED

<a id="mus-spec-15-398c"></a>
#### MUS-SPEC-15-398C: At 900 pixels the sidebar steps aside and returns when widened

- Precondition: The sidebar is visible in a wide window.
- Action: Open at 900 pixels, then widen to 1200.
- Expected result: The sidebar collapses at 900 and returns when widened.
- Test: `packages/agent-app/tests/responsive-nav.test.ts::at 900 pixels the sidebar steps aside and returns when widened`
- Environment: Node and linkedom with the real renderer and a fixture bridge; responsive navigation uses a window media-query fixture. No desktop app or network.
- Known gaps: Does not exercise a live provider or imported history database. Visual layout is checked separately in a browser harness.
- Evidence: UNVERIFIED

### SSH workspace hosts (#147)

<a id="mus-spec-15-147a"></a>
#### MUS-SPEC-15-147A: Hosts come from ~/.ssh/config or are added by hand, and a host can never be read as an ssh option

- Precondition: A temp HOME whose ~/.ssh/config has `devbox` (HostName, User, Port), a `*.corp` pattern and a two-alias `Host gpu-1 gpu-2` line.
- Action: List the config hosts, add `devbox`, add a hand-typed `build.example.com` host, then try `-oProxyCommand=…` as a host, `-x` as a user and an alias that is not in the config.
- Expected result: The list has devbox, gpu-1 and gpu-2 (no pattern), devbox with its HostName, User and Port; after adding, devbox reads as added. The option-like host, the option-like user and the unknown alias are refused with a sentence. The hosts file is mode 0600 and holds no private key.
- Test: `packages/agent-app/tests/ssh-workspaces-147.test.ts::lists ~/.ssh/config hosts, adds one, and refuses a host that could be read as an ssh option`
- Environment: Node test runner with the real agent service, a temp data folder and a temp HOME; a stand-in `ssh` and `ssh-keyscan` on PATH (`tests/fixtures/fake-ssh/`) that run the remote commands under /bin/sh on this machine. No network, no real host.
- Known gaps: `Include` files and `Match` blocks of ~/.ssh/config are not read for the list (ssh itself still applies them when it connects).
- Evidence: UNVERIFIED

<a id="mus-spec-15-147b"></a>
#### MUS-SPEC-15-147B: A host key is trusted only after the user saw its fingerprint

- Precondition: A saved config host whose key is in no known_hosts file.
- Action: Connect; try to add a folder; trust with a wrong fingerprint; trust with the shown one; connect again; then the host offers another key.
- Expected result: Connect returns `hostkey-unknown` with the key type and fingerprint; adding a folder is refused; the wrong fingerprint is refused; after trusting the shown one the state is `connected` and Muster’s known_hosts holds the key while the user’s known_hosts is unchanged. With a new key the state is `hostkey-changed` and trusting the new fingerprint is refused.
- Test: `packages/agent-app/tests/ssh-workspaces-147.test.ts::first connect shows the host key fingerprint and trusts it only after confirmation`
- Environment: Node test runner with the real agent service, a temp data folder and a temp HOME; a stand-in `ssh` and `ssh-keyscan` on PATH (`tests/fixtures/fake-ssh/`) that run the remote commands under /bin/sh on this machine. No network, no real host.
- Known gaps: A host reached through ProxyJump cannot be scanned; the user is told to connect once in a terminal. That message is not driven here.
- Evidence: UNVERIFIED

<a id="mus-spec-15-147c"></a>
#### MUS-SPEC-15-147C: A host that wants a passphrase or password asks for ssh-add and Muster never prompts

- Precondition: A trusted host that refuses every key the agent offers.
- Action: Connect.
- Expected result: The state is `auth` and its detail names `ssh-add`; each logged ssh call carries `BatchMode=yes` and `StrictHostKeyChecking=yes`.
- Test: `packages/agent-app/tests/ssh-workspaces-147.test.ts::a host that wants a passphrase or password asks for ssh-add and never prompts`
- Environment: Node test runner with the real agent service, a temp data folder and a temp HOME; a stand-in `ssh` and `ssh-keyscan` on PATH (`tests/fixtures/fake-ssh/`) that run the remote commands under /bin/sh on this machine. No network, no real host.
- Known gaps: A real ssh agent and an encrypted key are not used; the stand-in reports the refusal the way OpenSSH words it.
- Evidence: UNVERIFIED

<a id="mus-spec-15-147d"></a>
#### MUS-SPEC-15-147D: The SSH workspaces panel adds a config host and shows the fingerprint before trusting

- Precondition: Settings › Environments with a stubbed bridge: one config entry not yet added, then a host whose connect returns `hostkey-unknown`.
- Action: Add the config host, press Connect, press Trust, type a folder path and press Open.
- Expected result: `remote.hosts.save` gets `{source:"config", host:"devbox"}`; the fingerprint is on screen before trusting; `remote.hosts.trust` gets exactly that fingerprint; `remote.folder.add` gets the host id and typed path.
- Test: `packages/agent-app/tests/ssh-workspaces-147-dom.tsx::the SSH workspaces panel adds a config host and shows the fingerprint before trusting`
- Environment: linkedom DOM suite in `scripts/test-renderer.mjs` with the real Settings panel and a stubbed bridge. No Electron, no ssh.
- Known gaps: Stubbed bridge: the runtime side is covered by the other #147 cases. Layout is not checked.
- Evidence: UNVERIFIED

<a id="mus-spec-15-147e"></a>
#### MUS-SPEC-15-147E: A changed host key is never trusted from a stale state

- Precondition: A config host whose key the user trusted in Muster; the host then offers another key.
- Action: Disconnect, then trust the new fingerprint; start Muster again on the same data folder and trust the new fingerprint again; separately, trust a host reached through a jump host.
- Expected result: Both trusts are refused as a changed key, Muster’s known_hosts still holds only the old key, the saved trusted fingerprint is the old one, and no command ran on the host with the new key. The jump-host trust is refused with the "connect once in a terminal" sentence and ssh-keyscan is never run for it.
- Test: `packages/agent-app/tests/ssh-workspaces-147.test.ts::a changed host key is refused after a disconnect or a restart, and a jump host is never scanned directly`
- Environment: Node test runner with the real agent service, a temp data folder and a temp HOME; a stand-in `ssh` and `ssh-keyscan` on PATH (`tests/fixtures/fake-ssh/`). The service is disposed and created again on the same data folder. No network, no real host.
- Known gaps: Real OpenSSH accepts a host when any known_hosts file holds a matching key; the stand-in models that rule, it is not checked against a real sshd here.
- Evidence: UNVERIFIED

<a id="mus-spec-15-147f"></a>
#### MUS-SPEC-15-147F: Agents on a host sign in with the host’s own login unless you choose to pass your key

- Precondition: The SSH workspaces panel with one trusted, connected host.
- Action: Read the host’s agent sign-in choice, then choose “My API key from Muster”.
- Expected result: The choice reads the host’s own login by default and says Muster sends no key; choosing the key calls `remote.hosts.agentCredentials` with `muster` for that host and the hint says the key goes as an environment variable for that run only and is never written on the host.
- Test: `packages/agent-app/tests/ssh-workspaces-147-dom.tsx::agents on a host sign in with the host’s own login unless you choose to pass your key`
- Environment: DOM suite (linkedom) with the real RemoteHostsPanel and a stubbed bridge; no ssh.
- Known gaps: Does not open the Electron window.
- Evidence: UNVERIFIED

### Sidebar, workspace and activity chrome (#919)

<a id="mus-spec-15-919a"></a>
#### MUS-SPEC-15-919A: Activity keeps each tool recognizable without preview tiles

- Precondition: A chat contains a browser step, a desktop step and a command.
- Action: Expand the activity and open a step.
- Expected result: The summary and rows use unboxed, distinct glyphs with readable actions. Standalone preview marks retain their tint.
- Test: `packages/agent-app/tests/finishing-919.browser.tsx::expand mixed activity and inspect a browser step`
- Environment: Real renderer in isolated Chromium with fixture data.
- Known gaps: No live desktop control.
- Evidence: local; node packages/agent-app/tests/run-finishing-919.mjs; exit 0; 12 passed, 0 failed, 0 skipped; commit 3b0f5694388cedd2bf1f77426a1fa74c43545d13

<a id="mus-spec-15-919b"></a>
#### MUS-SPEC-15-919B: Navigate folders without a mouse

- Precondition: A folder is open in the sidebar.
- Action: Focus the folder and use its Browse files action.
- Expected result: Toolbar and footer icons and labels line up; focus is visible inside the folder row, and Browse files opens that folder in the workspace.
- Test: `packages/agent-app/tests/finishing-919.browser.tsx::open folder files from the focused sidebar`
- Environment: Isolated Chromium with fixture folders.
- Known gaps: No native file picker.
- Evidence: local; node packages/agent-app/tests/run-finishing-919.mjs; exit 0; 12 passed, 0 failed, 0 skipped; commit 3b0f5694388cedd2bf1f77426a1fa74c43545d13

<a id="mus-spec-15-919c"></a>
#### MUS-SPEC-15-919C: Navigate and close resources in a narrow workspace

- Precondition: Multiple resources including a pinned tab overflow the strip.
- Action: Focus the inactive pin’s close button, navigate to the last tab and close it.
- Expected result: The focused close is visible, the selected title and close stay inside the strip, add remains accessible and focus follows the surviving tab.
- Test: `packages/agent-app/tests/finishing-919.browser.tsx::navigate overflowing resources and close the last tab`
- Environment: Isolated Chromium with real workspace tabs.
- Known gaps: No native window resizing.
- Evidence: local; node packages/agent-app/tests/run-finishing-919.mjs; exit 0; 12 passed, 0 failed, 0 skipped; commit 3b0f5694388cedd2bf1f77426a1fa74c43545d13

<a id="mus-spec-15-919d"></a>
#### MUS-SPEC-15-919D: Reduced motion applies across the workspace

- Precondition: The OS or the app requests reduced motion.
- Action: Inspect running activity and the workspace’s close, fade and disclosure transitions.
- Expected result: Active glyphs do not pulse and controls change without animated fades or movement.
- Test: `packages/agent-app/tests/finishing-919.browser.tsx::respect system and app motion preferences`
- Environment: Isolated Chromium with emulated media and renderer preferences.
- Known gaps: Native window animations are outside the renderer.
- Evidence: local; node packages/agent-app/tests/run-finishing-919.mjs; exit 0; 12 passed, 0 failed, 0 skipped; commit 3b0f5694388cedd2bf1f77426a1fa74c43545d13

<a id="mus-spec-15-941a"></a>
#### MUS-SPEC-15-941A: Dark chat separates user bubbles, canvas, navigation and the composer

- Precondition: A conversation with a user turn, reply, sidebar and composer.
- Action: Read a message, type a draft, and switch between stock dark, a custom palette and light.
- Expected result: Stock dark has a near-black canvas, lighter sidebar, warm charcoal messages, bright text and a neutral send action. Sent and received text follow the chat size preference. The draft remains intact and neither alternate palette inherits the stock dark bubble.
- Test: `packages/agent-app/tests/finishing-919.browser.tsx::dark chat separates user bubbles, canvas, navigation and the composer`
- Environment: Isolated Chrome with real renderer components.
- Known gaps: Native sidebar vibrancy varies with the desktop beneath the window.
- Evidence: UNVERIFIED

<a id="mus-spec-15-943a"></a>
#### MUS-SPEC-15-943A: Model setup stays inside the conversation

- Precondition: A chat has no runnable provider.
- Action: Show the setup prompt above the composer, open and close the summary and narrow the chat.
- Expected result: Prompt edges align with the composer, all three actions remain reachable and the prompt stays clear of the sidebar.
- Test: `packages/agent-app/tests/finishing-919.browser.tsx::model setup stays aligned while the summary opens and closes`
- Environment: Chrome with the renderer components and a test provider catalog.
- Known gaps: No external sign-in.
- Evidence: UNVERIFIED

<a id="mus-spec-15-946a"></a>
#### MUS-SPEC-15-946A: Clear chat and navigation hierarchy

- Precondition: An open chat and expanded navigation.
- Action: Read the brand and chat heading at wide and split widths, then move keyboard focus to the home action.
- Expected result: The brand is visibly larger than the navigation labels. The chat title has semibold weight and a flat background, stays within the header and retains visible home focus.
- Test: `packages/agent-app/tests/finishing-919.browser.tsx::sidebar identity and chat title stay legible when the workspace narrows`
- Environment: Headless Chrome and isolated Electron.
- Known gaps: The native window controls are outside the renderer.
- Evidence: UNVERIFIED

<a id="mus-spec-15-959a"></a>
#### MUS-SPEC-15-959A: Consistent navigation on both sides

- Precondition: A conversation, sidebar and a resource pane with multiple open tabs.
- Action: Inspect the brand actions, enter a draft, close the resource pane from its outer edge and reopen it.
- Expected result: Sort and search are reachable beside the brand. The active tab and unsent draft survive. The toggle moves to the chat header while the pane is closed.
- Test: `packages/agent-app/tests/finishing-919.browser.tsx::the resource toggle follows the outer edge and keeps the selected tab and draft`
- Environment: Chromium with the real pane components.
- Known gaps: Native window traffic lights require a macOS check.
- Evidence: UNVERIFIED

<a id="mus-spec-15-962a"></a>
#### MUS-SPEC-15-962A: The chat title is a keyboard menu trigger

- Precondition: A chat with a named folder and the resource pane beside it.
- Action: Focus the title and press ArrowDown, then close the menu.
- Expected result: The menu targets the visible chat. The title and folder do not collide with the primary actions. The redundant overflow button is absent from the visible row.
- Test: `packages/agent-app/tests/finishing-919.browser.tsx::the conversation title opens its own menu and leaves primary tools visible`
- Environment: Browser renderer and isolated Electron.
- Known gaps: The browser uses a controlled native menu response.
- Evidence: UNVERIFIED

<a id="mus-spec-15-967a"></a>
#### MUS-SPEC-15-967A: Keep the footer in the conversation

- Precondition: An open chat has its environment selector under the composer.
- Action: Resize between floating, reserved and overlay summary layouts.
- Expected result: Both footer edges follow the composer and the environment button stays inside the conversation.
- Test: `packages/agent-app/tests/finishing-919.browser.tsx::the environment row stays inside the composer edges as the summary resizes`
- Environment: Chrome in both themes and reduced motion.
- Known gaps: OS-specific window decoration.
- Evidence: UNVERIFIED

<a id="mus-spec-15-969a"></a>
#### MUS-SPEC-15-969A: Consistent sidebar and document glyphs

- Precondition: The sidebar and a workspace with three resources are visible.
- Action: Read the navigation and file icons, focus the active tab and inspect the strip at a constrained width.
- Expected result: The navigation uses consistent 17px icons. Resource icons are 15px, follow the selection color and remain visible beside the selected tab.
- Test: `packages/agent-app/tests/finishing-919.browser.tsx::sidebar and resource icons stay legible and inactive tabs share the available width`
- Environment: Chrome with both themes and reduced motion.
- Known gaps: Native application icons depend on the installed file handlers.
- Evidence: UNVERIFIED

<a id="mus-spec-15-971a"></a>
#### MUS-SPEC-15-971A: Display linked activity in its own chat

- Precondition: Three chats share a folder. One is a scheduled target.
- Action: Open a verified pull request from the first chat, close its tab and change its state.
- Expected result: Open, closed and merged glyphs have separate colors and labels. The scheduled chat shows a clock and its neighbor remains clear.
- Test: `packages/agent-app/tests/finishing-919.browser.tsx::a linked chat follows pull request changes and scheduled work without marking its neighbors`
- Environment: Chrome with controlled repository and automation replies.
- Known gaps: No remote writes during the test.
- Evidence: UNVERIFIED

<a id="mus-spec-15-995a"></a>
#### MUS-SPEC-15-995A: app preferences group the navigation and leave setup available on demand

- Precondition: An open local workspace has a team and assigned work.
- Action: Open the relevant section and use its navigation and disclosure controls.
- Expected result: The full navigation remains grouped. The setup checklist can be expanded without hiding everyday preferences.
- Test: `packages/agent-app/tests/settings-shell.tsx::app preferences group the navigation and leave setup available on demand`
- Environment: Renderer workflow with a controlled workspace.
- Known gaps: Visual fit is checked separately in Electron.
- Evidence: UNVERIFIED

<a id="mus-spec-15-1005a"></a>
#### MUS-SPEC-15-1005A: general preferences reveal scope on demand and offer compact navigation

- Precondition: Desktop settings are open.
- Action: Reveal the spelling source and locate the compact section selector and mobile opt-in.
- Expected result: Reveal the spelling source and locate the compact section selector and mobile opt-in.
- Test: `packages/agent-app/tests/settings-shell.tsx::general preferences reveal scope on demand and offer compact navigation`
- Environment: Desktop renderer.
- Known gaps: Hardware and operating system permissions vary.
- Evidence: UNVERIFIED

<a id="mus-spec-15-1005b"></a>
#### MUS-SPEC-15-1005B: appearance previews the selected themes before opening the palette

- Precondition: Settings are open.
- Action: Open and close the dark palette. Both selected themes remain identifiable.
- Expected result: Open and close the dark palette. Both selected themes remain identifiable.
- Test: `packages/agent-app/tests/settings-shell.tsx::appearance previews the selected themes before opening the palette`
- Environment: Renderer test.
- Known gaps: Native hardware.
- Evidence: UNVERIFIED

<a id="mus-spec-15-975a"></a>
#### MUS-SPEC-15-975A: Mask sensitive text for screen sharing

- Precondition: The window contains rich text, code, and an editable field.
- Action: Enable the General setting, type into a field, append streamed text, then disable it.
- Expected result: Recognizable sensitive text is covered, including split inline tokens. Values, selection content, syntax spans and unrelated Find highlights remain intact. Turning it off removes the mask and observers.
- Test: `packages/agent-app/tests/settings-shell.tsx::screen sharing masks streamed text and fields without rewriting them`
- Environment: Renderer fixture with synthetic values.
- Known gaps: Best effort, not redaction; native browser surfaces, images and other windows are outside this renderer.
- Evidence: UNVERIFIED

### Sidebar visibility (#1085)

<a id="mus-spec-15-1085a"></a>
#### MUS-SPEC-15-1085A: Each section switch hides only its own section and header.

- Precondition: Four sections are listed.
- Action: Switch each section off and on.
- Expected result: Its header and rows disappear with no gap; the other sections, search, New chat and the footer stay.
- Test: `packages/agent-app/tests/sidebar-visibility-dom.tsx::every section switch hides only its own section, with no blank gap, and the header actions stay`
- Environment: linkedom with the real sidebar and a temporary chat store; no live app or accounts.
- Known gaps: Screenshots in the review folder cover real layout and both themes.
- Evidence: UNVERIFIED

<a id="mus-spec-15-1085b"></a>
#### MUS-SPEC-15-1085B: Hide all and Show all restore the exact sidebar.

- Precondition: Chats exist in several sections and one is open.
- Action: Hide all with archived and snoozed conversations present, Show all, hide two sections and restart.
- Expected result: Rows keep their order and the open chat; defaults store nothing; the choice survives a restart.
- Test: `packages/agent-app/tests/sidebar-visibility-dom.tsx::Hide all and Show all work in one click, keep the current chat, order and expansion, and restore after restart`
- Environment: linkedom with the real sidebar and a temporary chat store; no live app or accounts.
- Known gaps: Screenshots in the review folder cover real layout and both themes.
- Evidence: UNVERIFIED

<a id="mus-spec-15-1085c"></a>
#### MUS-SPEC-15-1085C: The popover is keyboard operable.

- Precondition: The sections control is open.
- Action: Press Escape or click outside.
- Expected result: It closes and Escape returns focus to the trigger.
- Test: `packages/agent-app/tests/sidebar-visibility-dom.tsx::the popover is keyboard operable, closes on Escape with focus back, and closes on an outside click`
- Environment: linkedom with the real sidebar and a temporary chat store; no live app or accounts.
- Known gaps: Screenshots in the review folder cover real layout and both themes.
- Evidence: UNVERIFIED

<a id="mus-spec-15-1085d"></a>
#### MUS-SPEC-15-1085D: Hidden sections never hide data and bad storage is safe.

- Precondition: A pinned chat's section is hidden and storage is damaged.
- Action: Search and read preferences.
- Expected result: Search finds the chat, damaged storage shows everything, and each hosted user has separate preferences.
- Test: `packages/agent-app/tests/sidebar-visibility-dom.tsx::hidden sections never hide data from search and invalid storage falls back to everything visible`
- Environment: linkedom with the real sidebar and a temporary chat store; no live app or accounts.
- Known gaps: Screenshots in the review folder cover real layout and both themes.
- Evidence: UNVERIFIED

<a id="mus-spec-15-1162a"></a>
#### MUS-SPEC-15-1162A: Enterprise opens an authorized chat before notes and keeps note drafts private

- Precondition: A work account has a notes-only workspace before a second workspace with chat access.
- Action: Sign in, write an unsent note, open a new chat and return to the original workspace.
- Expected result: Open the granted agent first, display the account, keep notes clearly labeled and never transfer a note draft to chat.
- Test: `packages/agent-app/src/enterprise/Workspace.test.ts::Enterprise opens an authorized chat before notes and keeps note drafts private`
- Environment: Local desktop runtime or Chromium with synthetic fixtures.
- Known gaps: No external account or provider.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 src/enterprise/*.test.ts src/main/enterprise/*.test.ts tests/enterprise*.test.ts tests/design-tokens.test.ts tests/test-coverage.test.ts (macOS, isolated profiles, synthetic records, working tree based on 8fa17b35); exit 0; 90 passed, 0 failed, 0 skipped; commit 8fa17b35d6d897125104a941b957e6db3aae647c

<a id="mus-spec-15-1162b"></a>
#### MUS-SPEC-15-1162B: Enterprise settings identify the work account and keep one search focus indicator

- Precondition: A managed user is signed in at a verified work site.
- Action: Open Settings, filter Account and clear the search with Escape.
- Expected result: Show the verified site and identity, one focus outline, locked company controls and return focus on close.
- Test: `packages/agent-app/src/enterprise/Appearance.test.ts::Enterprise settings identify the work account and keep one search focus indicator`
- Environment: Local desktop runtime or Chromium with synthetic fixtures.
- Known gaps: No external account or provider.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 src/enterprise/*.test.ts src/main/enterprise/*.test.ts tests/enterprise*.test.ts tests/design-tokens.test.ts tests/test-coverage.test.ts (macOS, isolated profiles, synthetic records, working tree based on 8fa17b35); exit 0; 90 passed, 0 failed, 0 skipped; commit 8fa17b35d6d897125104a941b957e6db3aae647c

<a id="mus-spec-15-1162d"></a>
#### MUS-SPEC-15-1162D: Work settings replace the conversation with the app settings layout and restore it on Back

- Precondition: A managed user has a private draft on a desktop or narrow window.
- Action: Open Settings, change the theme, choose Account through the sidebar or compact section selector and use Back to app.
- Expected result: Settings fills the window without a modal backdrop or horizontal overflow. Account opens with managed access locked. Back restores the same draft and focuses the settings launcher.
- Test: `packages/agent-app/src/enterprise/Appearance.test.ts::Work settings replace the conversation with the app settings layout and restore it on Back`
- Environment: Bundled Enterprise entry in isolated headless Chromium, synthetic signed-in workspace, desktop and narrow viewport.
- Known gaps: No live site or packaged desktop.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --test src/enterprise/Appearance.test.ts tests/enterprise-settings-1120.test.ts tests/enterprise-entry.test.ts (macOS 27.2.1, uncommitted working tree); exit 0; 34 passed, 0 failed, 0 skipped; commit eacfa492457777ad2446a21dbc3f0b65c3799979

<a id="mus-spec-15-1162e"></a>
#### MUS-SPEC-15-1162E: Work connections distinguish managed WhatsApp from browser consent

- Precondition: A work account can search assigned WhatsApp groups and connect Gmail. One other permitted service has no status.
- Action: Search recent group messages, start Gmail consent, check status before and after approval, then cancel and confirm a disconnect. Recheck a failed disconnect before retrying.
- Expected result: The view identifies the workspace and work account. WhatsApp offers read-only search without personal authorization. Missing status does not grant access. Browser launch alone never counts as approval. Revocation requires confirmation. A failed disconnect can be retried after a status check and an unconfirmed provider removal stays visible.
- Test: `packages/agent-app/src/enterprise/Connections.test.ts::Work connections distinguish managed WhatsApp from browser consent`
- Environment: Isolated headless Chromium with a synthetic work account.
- Known gaps: No external sign-in or provider token exchange.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --test src/enterprise/Connections.test.ts tests/enterprise-gchat-1227.test.ts tests/enterprise-entry.test.ts (macOS 27.2.1, uncommitted working tree); exit 0; 34 passed, 0 failed, 0 skipped; commit 8fa17b35d6d897125104a941b957e6db3aae647c

<a id="mus-spec-15-1162c"></a>
#### MUS-SPEC-15-1162C: A rejected chat keeps the draft through refresh and explains the workspace limit

- Precondition: The first Agent turn is refused for budget and the user has approval-only access.
- Action: Send hi, refresh, check unavailable modes, and retry when the limit changes.
- Expected result: Explain the refusal and access ceiling without exposing server text. Warn before the daily allowance runs out. Keep the same request on retry and show the saved reply once.
- Test: `packages/agent-app/src/enterprise/Workspace.test.ts::A rejected chat keeps the draft through refresh and explains the workspace limit`
- Environment: Local desktop runtime or Chromium with synthetic fixtures.
- Known gaps: No external account or provider.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 src/enterprise/*.test.ts src/main/enterprise/*.test.ts tests/enterprise*.test.ts tests/design-tokens.test.ts tests/test-coverage.test.ts (macOS, isolated profiles, synthetic records, working tree based on 8fa17b35); exit 0; 90 passed, 0 failed, 0 skipped; commit 8fa17b35d6d897125104a941b957e6db3aae647c

<a id="mus-spec-15-1162f"></a>
#### MUS-SPEC-15-1162F: Managed chat passes only valid budget counters and safe model errors

- Precondition: A signed-in work account uses the MCP bridge.
- Action: Read counters, inject invalid usage and return a budget error with private text.
- Expected result: Expose only verified counters and a fixed explanation in the signed-in chat.
- Test: `packages/agent-app/tests/enterprise-budget.test.ts::Managed chat passes only valid budget counters and safe model errors`
- Environment: Local desktop runtime or Chromium with synthetic fixtures.
- Known gaps: No external account or provider.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 src/enterprise/*.test.ts src/main/enterprise/*.test.ts tests/enterprise*.test.ts tests/design-tokens.test.ts tests/test-coverage.test.ts (macOS, isolated profiles, synthetic records, working tree based on 8fa17b35); exit 0; 90 passed, 0 failed, 0 skipped; commit 8fa17b35d6d897125104a941b957e6db3aae647c

<a id="mus-spec-15-1162g"></a>
#### MUS-SPEC-15-1162G: Work replies render formatted text, tables and highlighted code without granting personal capabilities

- Precondition: A managed workspace has an agent reply with headings, a list, a table, source code, images and links. The user message also contains Markdown characters.
- Action: Open the conversation, inspect the formatted agent response, toggle wrapping and open the table copy options.
- Expected result: The agent reply uses the personal app’s prose, table and syntax-highlighted code presentation without nested bubbles. User text stays literal. Images and raw HTML remain inert. File links and sites outside the allowed workspace list never open. No personal bridge runs.
- Test: `packages/agent-app/src/enterprise/Reply.test.ts::Work replies render formatted text, tables and highlighted code without granting personal capabilities`
- Environment: Bundled desktop entry and syntax worker in isolated headless Chromium with a synthetic work account and the application’s content security policy.
- Known gaps: No live enterprise site or packaged desktop.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --test src/enterprise/Reply.test.ts src/enterprise/Appearance.test.ts tests/enterprise-settings-1120.test.ts tests/enterprise-entry.test.ts (macOS 27.2.1, uncommitted working tree); exit 0; 35 passed, 0 failed, 0 skipped; commit eacfa492457777ad2446a21dbc3f0b65c3799979

<a id="mus-spec-15-1162i"></a>
#### MUS-SPEC-15-1162I: Open the exact agent reply from Inbox then start a new work chat with the sidebar closed

- Precondition: A work account has two private conversations with matching titles and one agent notification.
- Action: Open the notification, collapse the sidebar and start a fresh conversation.
- Expected result: Collapsed desktop navigation retains New chat in the rail and omits duplicate sidebar and chat actions from the header. The requested thread opens without a new send. The header action and work shortcut open fresh private chats.
- Test: `packages/agent-app/src/enterprise/Workspace.test.ts::Open the exact agent reply from Inbox then start a new work chat with the sidebar closed`
- Environment: Local desktop runtime or Chromium with synthetic fixtures.
- Known gaps: No external account or provider.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 src/enterprise/*.test.ts src/main/enterprise/*.test.ts tests/enterprise*.test.ts tests/design-tokens.test.ts tests/test-coverage.test.ts (macOS, isolated profiles, synthetic records, working tree based on 8fa17b35); exit 0; 90 passed, 0 failed, 0 skipped; commit 8fa17b35d6d897125104a941b957e6db3aae647c

<a id="mus-spec-15-1162k"></a>
#### MUS-SPEC-15-1162K: Use only approved workspace skills and keep attachments in the signed-in conversation

- Precondition: An employee has file access and an approved tool that needs confirmation.
- Action: Open the plus menu, select the skill, inspect the draft and select a text file.
- Expected result: Only approved skill names and descriptions are shown. The editable draft is never sent automatically. An attached file stays private and the picker explains restrictions.
- Test: `packages/agent-app/src/enterprise/Workspace.test.ts::Use only approved workspace skills and keep attachments in the signed-in conversation`
- Environment: Local desktop runtime or Chromium with synthetic fixtures.
- Known gaps: No external account or provider.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 src/enterprise/*.test.ts src/main/enterprise/*.test.ts tests/enterprise*.test.ts tests/design-tokens.test.ts tests/test-coverage.test.ts (macOS, isolated profiles, synthetic records, working tree based on 8fa17b35); exit 0; 90 passed, 0 failed, 0 skipped; commit 8fa17b35d6d897125104a941b957e6db3aae647c

<a id="mus-spec-15-1162j"></a>
#### MUS-SPEC-15-1162J: Search work chats by title and recent messages without crossing workspace or keyboard focus boundaries

- Precondition: A signed-in employee has more conversations than the recent list shows. Two chat titles match, one recent message matches, one read fails.
- Action: Open Search chats, navigate with the arrow keys, confirm an IME composition, type a message query, change it while a reply is outstanding, then use Enter, Escape and the first numbered shortcut. Switch workspace search scopes, enter a task key and run a supplied command with the > prefix.
- Expected result: The focused combobox identifies its selected option. Search ranks live titles immediately and reads only the nine most recent authorized conversations after a pause. Earlier queries cannot restore stale snippets. Partial searches disclose that some messages were unavailable. Keyboard and pointer selection open the exact conversation without sending anything. Scope tabs and commands use only current workspace items and callbacks. Scoped and command queries never fetch conversation messages.
- Test: `packages/agent-app/src/enterprise/WorkSearch.test.ts::Search work chats by title and recent messages without crossing workspace or keyboard focus boundaries`
- Environment: Bundled Enterprise entry in isolated headless Chromium, synthetic signed-in workspace.
- Known gaps: No external site or native global shortcut.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --test src/enterprise/WorkSearch.test.ts (macOS 27.2.1, uncommitted working tree); exit 0; 1 passed, 0 failed, 0 skipped; commit 8fa17b35d6d897125104a941b957e6db3aae647c

<a id="mus-spec-15-1162l"></a>
#### MUS-SPEC-15-1162L: Edit a work message as a follow-up and leave the original intact

- Precondition: A work chat contains the employee’s own message, a reply and a message with credentials.
- Action: Focus the message actions, copy the message, cancel an edit, then revise it into a follow-up and send through the normal composer.
- Expected result: Only the employee’s eligible text offers Edit and Copy. The editor explains that the original stays. Cancel restores focus, an existing draft stays intact, and only an explicit composer send posts the new message.
- Test: `packages/agent-app/src/enterprise/WorkMessageActions.test.ts::Edit a work message as a follow-up and leave the original intact`
- Environment: Isolated headless Chromium with a synthetic work account and clipboard.
- Known gaps: No live employee records.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --test src/enterprise/WorkMessageActions.test.ts (macOS 27.2.1, uncommitted working tree); exit 0; 1 passed, 0 failed, 0 skipped; commit 8fa17b35d6d897125104a941b957e6db3aae647c

<a id="mus-spec-15-1162m"></a>
#### MUS-SPEC-15-1162M: Switch between assigned workspaces

- Precondition: A signed-in employee can access two workspaces.
- Action: Open the sidebar workspace menu, dismiss with Escape, reopen and pick the other workspace.
- Expected result: The checked workspace matches the current conversation. The menu fits both viewports. Escape restores the trigger and keeps the drawer open. Choosing a destination switches the notes and closes the menu. Only one picker is focusable.
- Test: `packages/agent-app/src/enterprise/WorkspacePicker.test.ts::Switch only between assigned workspaces from the desktop and narrow sidebar`
- Environment: The bundled Enterprise entry in isolated Chromium, light and dark themes, synthetic account.
- Known gaps: No real enterprise credentials or native desktop window.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --test --test-name-pattern='Switch only|Enterprise opens' src/enterprise/WorkspacePicker.test.ts src/enterprise/Workspace.test.ts (macOS 27.2.1, uncommitted working tree); exit 0; 2 passed, 0 failed, 0 skipped; commit 8fa17b35d6d897125104a941b957e6db3aae647c

<a id="mus-spec-15-1162n"></a>
#### MUS-SPEC-15-1162N: Preview selected work files locally and remove them without sending or opening links

- Precondition: A managed workspace allows file attachments. An employee has a draft and local PDF, Word, Excel, PowerPoint, Markdown, delimited, plain text and image files.
- Action: Select and inspect files before sending. Navigate PDF pages, expand the pane, restore the split view and close with Escape. Switch workbook sheets and slides. Inspect source, open an invalid Office document and close or remove each attachment.
- Expected result: The right pane displays the selected file. Office content previews identify their layout limitations. No scripts, formulas, external references, uploads or personal runtime requests run. Oversized or damaged archives show a bounded error. Removing the selected file clears its preview and preserves the draft.
- Test: `packages/agent-app/src/enterprise/LocalPreview.test.ts::Preview selected work files locally and remove them without sending or opening links`
- Environment: Bundled work entry with the real security policy, synthetic signed-in workspace, locally generated document fixtures and headless Chromium.
- Known gaps: Office views display available content, not exact pagination, charts or original slide layout. No external account or packaged desktop.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --test src/enterprise/LocalPreview.test.ts src/enterprise/Reply.test.ts tests/enterprise-entry.test.ts (macOS 27.2.1, uncommitted working tree); exit 0; 33 passed, 0 failed, 0 skipped; commit 8fa17b35d6d897125104a941b957e6db3aae647c

<a id="mus-spec-15-1162o"></a>
#### MUS-SPEC-15-1162O: An approved Implementor workspace opens a read-only task board and clears unavailable work

- Precondition: A signed-in work account has the approved implementation task reader and no ERPNext board.
- Action: Open Projects, expand a task, switch to Kanban, refresh after losing access and retry with no tasks.
- Expected result: The board uses only the current workspace and the fixed read operation. It shows real milestones, statuses, due dates and ownership. No write controls appear. A failed refresh removes stale cards and exposes no server error text. An empty task list is distinct from a failure.
- Test: `packages/agent-app/src/enterprise/FlowProject.test.ts::An approved Implementor workspace opens a read-only task board and clears unavailable work`
- Environment: Isolated headless Chromium with a synthetic authorized catalogue.
- Known gaps: No production Frappe account.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --test src/enterprise/FlowProject.test.ts (macOS 27.2.1, uncommitted working tree); exit 0; 2 passed, 0 failed, 0 skipped; commit 8fa17b35d6d897125104a941b957e6db3aae647c

<a id="mus-spec-15-1162p"></a>
#### MUS-SPEC-15-1162P: Use only the active workspace browser page

- Precondition: An employee has access to a managed website and work chat.
- Action: Search in the open page, request selected text and explicitly read the visible page for review. Try a foreign tab, hidden view, expired grant and navigation while a read is pending.
- Expected result: Search stays on the managed page. Only an explicit request returns bounded text for review. No background update carries the text. Hidden, stale and unauthorized pages yield no text.
- Test: `packages/agent-app/src/main/enterprise/browser-actions.test.ts::Find and ask about selected text only in the signed-in workspace browser`
- Environment: Real managed browser controller with isolated Electron test doubles.
- Known gaps: No live accounts or desktop control.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --test src/main/enterprise/browser-actions.test.ts tests/browser-workspace.test.ts tests/browser-workspace-memory.test.ts (macOS 27.2.1, uncommitted working tree); exit 0; 29 passed, 0 failed, 0 skipped; commit 8fa17b35d6d897125104a941b957e6db3aae647c

<a id="mus-spec-15-1162q"></a>
#### MUS-SPEC-15-1162Q: Managed sessions limit implementation reads to the authorized workspace task reader

- Precondition: A managed session uses Frappe methods or MCP with a workspace-bound task reader.
- Action: Supply an unrelated project, tool and arguments to the desktop read operation. Change the authorization and return a different receipt or site.
- Expected result: Both transports recheck approval, send only the fixed read with empty arguments and a fresh request ID, and expose only the permitted task fields. A missing or approval-only tool prevents execution. Stale or cross-site results are refused.
- Test: `packages/agent-app/src/enterprise/FlowProject.test.ts::Managed sessions limit implementation reads to the authorized workspace task reader`
- Environment: Synthetic HTTP and MCP transports through the desktop session.
- Known gaps: No live project or identity.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --test src/enterprise/FlowProject.test.ts (macOS 27.2.1, uncommitted working tree); exit 0; 2 passed, 0 failed, 0 skipped; commit 8fa17b35d6d897125104a941b957e6db3aae647c

<a id="mus-spec-15-1162r"></a>
#### MUS-SPEC-15-1162R: Preview and remove local work attachment tiles without uploading the draft

- Precondition: A signed-in employee can attach files and has unsent text.
- Action: Select an image and a spreadsheet, open the image, then remove it.
- Expected result: The attachment strip shows both filenames and sizes, a local image thumbnail and the spreadsheet icon. Accessible preview and remove actions operate on the selected file. The remaining attachment and draft stay in place. No personal bridge, upload or message send occurs.
- Test: `packages/agent-app/src/enterprise/WorkAttachments.test.ts::Preview and remove local work attachment tiles without uploading the draft`
- Environment: Isolated headless Chromium and synthetic files.
- Known gaps: No external account.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --test src/enterprise/WorkAttachments.test.ts src/enterprise/LocalPreview.test.ts (macOS 27.2.1, uncommitted working tree); exit 0; 2 passed, 0 failed, 0 skipped; commit 8fa17b35d6d897125104a941b957e6db3aae647c

<a id="mus-spec-15-1162v"></a>
#### MUS-SPEC-15-1162V: Work slash commands and mentions never publish a private draft to the team

- Precondition: An employee has private agent and shared team chat access.
- Action: Type slash in both chats, search with @ and inspect a shared mention.
- Expected result: Use the personal composer list, preserve IME and Escape, and keep private messages out of the shared mention menu.
- Test: `packages/agent-app/src/enterprise/WorkShortcuts.test.ts::Work slash commands and mentions never publish a private draft to the team`
- Environment: Local desktop runtime or Chromium with synthetic fixtures.
- Known gaps: No external account or provider.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 src/enterprise/*.test.ts src/main/enterprise/*.test.ts tests/enterprise*.test.ts tests/design-tokens.test.ts tests/test-coverage.test.ts (macOS, isolated profiles, synthetic records, working tree based on 8fa17b35); exit 0; 90 passed, 0 failed, 0 skipped; commit 8fa17b35d6d897125104a941b957e6db3aae647c

<a id="mus-spec-15-1162u"></a>
#### MUS-SPEC-15-1162U: Choose only one permitted skill or plugin Markdown file and refuse unsafe selections without exposing paths

- Precondition: A signed-in user can choose a personal skill or a plugin’s skill instructions for a managed workspace.
- Action: Pick one Markdown file from each source, cancel, revoke access before and during selection, then try multiple files, links, credentials, excessive size, binary data and malformed UTF-8.
- Expected result: Only the chosen filename and text reach the review step. Cancellation returns nothing. Permission is checked before opening, after selection and before returning content. Unsafe data never leaves the main process and errors contain no private path, source or raw system message.
- Test: `packages/agent-app/src/main/enterprise/personal-skill.test.ts::Choose only one permitted skill or plugin Markdown file and refuse unsafe selections without exposing paths`
- Environment: Main process module with an isolated native dialog double and disposable filesystem fixtures.
- Known gaps: No real picker or account.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --test src/main/enterprise/personal-skill.test.ts (macOS 27.2.1, uncommitted working tree); exit 0; 1 passed, 0 failed, 0 skipped; commit 8fa17b35d6d897125104a941b957e6db3aae647c

<a id="mus-spec-15-1162w"></a>
#### MUS-SPEC-15-1162W: Public searches require an approved search host and keep unlisted destinations blocked

- Precondition: The workspace allows its own site and a public search provider.
- Action: Enter a phrase, an unapproved address and a credential-shaped address.
- Expected result: Search only the explicit phrase. Refuse unapproved hosts, schemes, and credentials without sending them to a search engine.
- Test: `packages/agent-app/src/main/enterprise/browser-actions.test.ts::Public searches require an approved search host and keep unlisted destinations blocked`
- Environment: Local desktop runtime or Chromium with synthetic fixtures.
- Known gaps: No external account or provider.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 src/enterprise/*.test.ts src/main/enterprise/*.test.ts tests/enterprise*.test.ts tests/design-tokens.test.ts tests/test-coverage.test.ts (macOS, isolated profiles, synthetic records, working tree based on 8fa17b35); exit 0; 90 passed, 0 failed, 0 skipped; commit 8fa17b35d6d897125104a941b957e6db3aae647c

<a id="mus-spec-15-1162x"></a>
#### MUS-SPEC-15-1162X: Use desktop browser controls in the managed pane

- Precondition: An employee uses a managed browser with an approved search host, restricted hosts only and a public web grant in turn.
- Action: Navigate, switch tabs by keyboard, open the profile menu, find text, ask about a selection, then revoke browser access.
- Expected result: Tabs, address bar, navigation controls, expandable page tools and the profile menu fit at both widths. The menu hides the native page. Commands use only the managed lease. A request from the active workspace returns visible headings, prose and link labels for review without a send. Hidden text, frames, forms, editable values, secret labels and destinations stay out of the excerpt. A foreign workspace cannot request a read. Revocation removes the tabs and address.
- Test: `packages/agent-app/src/enterprise/Browser.test.ts::Navigate and search managed tabs with desktop browser controls`
- Environment: Isolated Chromium with the managed browser component and a simulated native bridge.
- Known gaps: No live accounts or external websites.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --test src/enterprise/Browser.test.ts src/main/enterprise/browser-actions.test.ts tests/browser-workspace.test.ts (macOS 27.2.1, uncommitted working tree); exit 0; 20 passed, 0 failed, 0 skipped; commit 8fa17b35d6d897125104a941b957e6db3aae647c

<a id="mus-spec-15-1162z"></a>
#### MUS-SPEC-15-1162Z: Review an app observation and stop native work without applying a late action

- Precondition: The signed-in employee selects Full access and chooses one permitted application.
- Action: Review a bounded observation, request one step, stop and resolve a late response.
- Expected result: No model request occurs before explicit review. Only a confirmed step on the chosen observation can run. Stop invalidates late responses.
- Test: `packages/agent-app/src/enterprise/ComputerPane.test.ts::Review an app observation and stop native work without applying a late action`
- Environment: Local desktop runtime or Chromium with synthetic fixtures.
- Known gaps: No external account or provider.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 src/enterprise/*.test.ts src/main/enterprise/*.test.ts tests/enterprise*.test.ts tests/design-tokens.test.ts tests/test-coverage.test.ts (macOS, isolated profiles, synthetic records, working tree based on 8fa17b35); exit 0; 90 passed, 0 failed, 0 skipped; commit 8fa17b35d6d897125104a941b957e6db3aae647c

<a id="mus-spec-15-1162y"></a>
#### MUS-SPEC-15-1162Y: Managed computer use confirms one app read at Start and each input, and drops revoked or stale state

- Precondition: A managed user has workspace computer access and an open conversation. One supported document app and a restricted utility are running.
- Action: Decline then approve Start for a named device and task. Let the agent choose one supported app by number, read its front window once, approve an element action, replay stale input, change account and stop during confirmation.
- Expected result: Start identifies the task, device and eligible names before sharing those names. Only one selected app can supply a single bounded preview, with no second prompt for that read. Every input requires a current read and native consent. Screenshots, shell commands, hidden or elevated apps, changed ownership and stale or revoked actions are refused. Stop closes the helper and invalidates pending work.
- Test: `packages/agent-app/src/main/enterprise/work-computer.test.ts::Managed computer use confirms one app read at Start and each input, and drops revoked or stale state`
- Environment: The shipped tool adapter with a synthetic native helper, synthetic running apps and a confirmation double.
- Known gaps: No live desktop actions or real accessibility permission prompts.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --test src/main/enterprise/work-computer.test.ts (macOS 27.2.1, uncommitted working tree); exit 0; 1 passed, 0 failed, 0 skipped; commit 8fa17b35d6d897125104a941b957e6db3aae647c

<a id="mus-spec-15-11620a"></a>
#### MUS-SPEC-15-11620A: Skills and plugins opens a searchable work library without losing a draft

- Precondition: A chat has a draft and two assigned tools.
- Action: Open Skills and plugins, filter the approved tools and select one.
- Expected result: The library uses a full screen, shows approval requirements and returns to the unsent draft.
- Test: `packages/agent-app/src/enterprise/WorkLibrary.test.ts::Skills and plugins opens a searchable work library without losing a draft`
- Environment: Local desktop runtime or Chromium with synthetic fixtures.
- Known gaps: No external account or provider.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 src/enterprise/*.test.ts src/main/enterprise/*.test.ts tests/enterprise*.test.ts tests/design-tokens.test.ts tests/test-coverage.test.ts (macOS, isolated profiles, synthetic records, working tree based on 8fa17b35); exit 0; 90 passed, 0 failed, 0 skipped; commit 8fa17b35d6d897125104a941b957e6db3aae647c

<a id="mus-spec-15-11620b"></a>
#### MUS-SPEC-15-11620B: A stale pane cannot stop a new chat or apply a proposal twice

- Precondition: A fresh request supersedes an earlier approved request.
- Action: Stop the older request, then try to replay the new request or change its target.
- Expected result: Only the new request applies one approved step to its original control.
- Test: `packages/agent-app/src/main/enterprise/work-control.test.ts::A stale pane cannot stop a new chat or apply a proposal twice`
- Environment: Synthetic app adapter and model.
- Known gaps: No real app is controlled.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --test src/main/enterprise/work-control.test.ts (macOS, uncommitted working tree); exit 0; 1 passed, 0 failed, 0 skipped; commit 8fa17b35d6d897125104a941b957e6db3aae647c

<a id="mus-spec-15-11620d"></a>
#### MUS-SPEC-15-11620D: Apply administrator labels across managed screens

- Precondition: An employee has custom labels, a single assigned skill and no connections grant.
- Action: Filter settings by the original and renamed section, select a skill by its renamed category, then use workspace search and a command under their new names.
- Expected result: Visible titles and accessible names use the supplied text. Markup remains literal. An unavailable section stays hidden. Original search terms, section IDs, callbacks and shortcuts keep their meaning. Blank overrides use defaults.
- Test: `packages/agent-app/src/enterprise/Appearance.test.ts::Work labels rename settings, library and search without changing their actions`
- Environment: Isolated Chromium with synthetic work preferences, skills and search actions.
- Known gaps: No live account or server.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --test src/enterprise/{WorkLibrary,WorkSearch,Appearance}.test.ts tests/enterprise-{settings-1120,entry}.test.ts (macOS 27.2.1, uncommitted working tree); exit 0; 38 passed, 0 failed, 0 skipped; commit afa1f5c4d83db9c6618a5cac60ef13ab53c9e04a

<a id="mus-spec-15-11620c"></a>
#### MUS-SPEC-15-11620C: Admin labels and approved widgets preserve private chats and a single project entry

- Precondition: The work site has custom navigation names, an authorized task source and team discussions.
- Action: Open the project, its shared discussion and a new private chat.
- Expected result: Only one project entry appears. Names and widgets do not grant access, and private and group drafts remain separate.
- Test: `packages/agent-app/src/enterprise/WorkBranding.test.ts::Admin labels and approved widgets preserve private chats and a single project entry`
- Environment: Local desktop runtime or Chromium with synthetic fixtures.
- Known gaps: No external account or provider.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 src/enterprise/*.test.ts src/main/enterprise/*.test.ts src/main/frontend-*.test.ts tests/enterprise*.test.ts tests/{menu,design-tokens,test-coverage}.test.ts (macOS, isolated profiles and synthetic fixtures, working tree); exit 0; 99 passed, 0 failed, 0 skipped; commit afa1f5c4d83db9c6618a5cac60ef13ab53c9e04a

<a id="mus-spec-15-11620e"></a>
#### MUS-SPEC-15-11620E: Personal fonts and widgets in a work account

- Precondition: An employee has older settings and a workspace with inbox and drafts access.
- Action: Preview each font, enable the personal widgets, reload preferences and remove access.
- Expected result: The typeface changes live. Only supported fonts and explicit boolean choices persist per account. Widgets start off and cannot be enabled without their underlying access. The controls do not call the server.
- Test: `packages/agent-app/src/enterprise/Appearance.test.ts::Work fonts and personal widgets follow local account preferences and workspace availability`
- Environment: Isolated Chromium with synthetic account preferences.
- Known gaps: No live company data or remote publishing.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --test src/enterprise/{WorkLibrary,WorkSearch,Appearance}.test.ts tests/enterprise-{settings-1120,entry}.test.ts (macOS 27.2.1, uncommitted working tree); exit 0; 38 passed, 0 failed, 0 skipped; commit afa1f5c4d83db9c6618a5cac60ef13ab53c9e04a

<a id="mus-spec-15-1163b"></a>
#### MUS-SPEC-15-1163B: Custom frontends keep work authorization, restore and personal conversations separate

- Precondition: A local frontend folder has a version fingerprint, and a work user has an assigned workspace.
- Action: Select a trusted personal frontend, switch back, try a mismatched work build, then revoke the approved version.
- Expected result: Only the approved work version can open. A changed grant closes it. Host navigation accepts only visible chat IDs. The standard frontend is recoverable.
- Test: `packages/agent-app/src/main/frontend-host.test.ts::Custom frontends keep work authorization, restore and personal conversations separate`
- Environment: Local desktop runtime or Chromium with synthetic fixtures.
- Known gaps: No external account or provider.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 src/enterprise/*.test.ts src/main/enterprise/*.test.ts src/main/frontend-*.test.ts tests/enterprise*.test.ts tests/{menu,design-tokens,test-coverage}.test.ts (macOS, isolated profiles and synthetic fixtures, working tree); exit 0; 99 passed, 0 failed, 0 skipped; commit afa1f5c4d83db9c6618a5cac60ef13ab53c9e04a

<a id="mus-spec-15-1163a"></a>
#### MUS-SPEC-15-1163A: Serve a deterministic offline frontend snapshot and notice nested or replaced builds until stopped

- Precondition: A local frontend build has index.html, script, style, font, image and README files. A second folder contains the same files created in reverse order.
- Action: Snapshot both, request the root and individual assets, probe invalid paths, change a nested asset, replace the build directory and stop the watcher. Try a link, unsupported format, deep tree and oversized file.
- Expected result: Digests cover relative paths and bytes independent of directory order. Responses use the snapshot bytes and exact types with an offline policy. Invalid paths and unsafe or incomplete builds fail closed. Rebuild notifications coalesce, follow replacement directories and end on teardown.
- Test: `packages/agent-app/src/main/frontend-snapshot.test.ts::Serve a deterministic offline frontend snapshot and notice nested or replaced builds until stopped`
- Environment: Temporary local directories and in-process Response objects.
- Known gaps: No actual custom protocol or application window.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --test src/main/frontend-snapshot.test.ts (macOS 27.2.1, uncommitted working tree); exit 0; 1 passed, 0 failed, 0 skipped; commit afa1f5c4d83db9c6618a5cac60ef13ab53c9e04a

<a id="mus-spec-15-1163c"></a>
#### MUS-SPEC-15-1163C: Use the chat menu on managed conversations

- Precondition: A managed sidebar contains active, archived and read-only conversations.
- Action: Right-click a title, dismiss with Escape, use the keyboard menu keys and the touch overflow button. Rename, retry a refused edit, pin, mark unread and read, snooze and wake, archive, unarchive, and copy the title, ID and visible messages.
- Expected result: Escape restores the invoking row. Only supplied actions appear. A rejected rename retains the edited title for retry. A failed archive leaves the conversation available. Actions use the selected row, never a matching display name or a personal chat link.
- Test: `packages/agent-app/src/enterprise/WorkChatMenu.test.ts::Managed chat menus act on the chosen row and recover failed changes`
- Environment: Isolated Chromium and synthetic chat actions.
- Known gaps: No live user or account.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --test src/enterprise/WorkChatMenu.test.ts src/enterprise/WorkSearch.test.ts (macOS 27.2.1, uncommitted working tree); exit 0; 2 passed, 0 failed, 0 skipped; commit 9c855b36b755cf05804285faa9694053562be727

<a id="mus-spec-15-1171a"></a>
#### MUS-SPEC-15-1171A: An approved Implementor workspace opens a read-only task board and clears unavailable work

- Precondition: A signed-in employee has a managed workspace.
- Action: Open the empty board and switch to Kanban.
- Expected result: Keep the controls and empty lanes available. Clearing access removes all cards.
- Test: `packages/agent-app/src/enterprise/FlowProject.test.ts::An approved Implementor workspace opens a read-only task board and clears unavailable work`
- Environment: Isolated managed desktop fixtures.
- Known gaps: No external provider grant in this check.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 src/enterprise/{Residents,WorkLibrary,Connections,Browser,FlowProject}.test.ts (macOS, uncommitted working tree); exit 0; 12 passed, 0 failed, 0 skipped; commit e727bcb7d5d43a36a416a2e48da72ba97dce244c

<a id="mus-spec-15-1171b"></a>
#### MUS-SPEC-15-1171B: First-time user connects Gmail from Skills & plugins and sees the confirmed account

- Precondition: A signed-in employee has a managed workspace.
- Action: Connect Gmail from Skills & plugins.
- Expected result: Confirm the connection only after the workspace reports success.
- Test: `packages/agent-app/src/enterprise/WorkLibrary.test.ts::First-time user connects Gmail from Skills & plugins and sees the confirmed account`
- Environment: Isolated managed desktop fixtures.
- Known gaps: No external provider grant in this check.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 src/enterprise/{Residents,WorkLibrary,Connections,Browser,FlowProject}.test.ts (macOS, uncommitted working tree); exit 0; 12 passed, 0 failed, 0 skipped; commit e727bcb7d5d43a36a416a2e48da72ba97dce244c

<a id="mus-spec-15-1171c"></a>
#### MUS-SPEC-15-1171C: Workspace denial, expired access, shared workspaces and missing props never bypass permissions

- Precondition: A signed-in employee has a managed workspace.
- Action: Retry expired access after policy changes.
- Expected result: Explain denied connections in plain words and enforce employee access independently of private notes. An app the workspace doesn't allow says "Ask your administrator to enable Gmail for this workspace." An allowed app the site refuses names the missing integration: "Your administrator needs to finish Google setup in Muster Settings."
- Test: `packages/agent-app/src/enterprise/WorkLibrary.test.ts::Workspace denial, expired access, shared workspaces and missing props never bypass permissions`
- Environment: Isolated managed desktop fixtures.
- Known gaps: No external provider grant in this check. The client cannot tell an unfinished site setup from other refusals of an allowed app, so both show the setup sentence.
- Evidence: UNVERIFIED

<a id="mus-spec-15-1171d"></a>
#### MUS-SPEC-15-1171D: 24/7 agents stay hidden when the workspace has no allowance

- Precondition: A signed-in employee has a managed workspace.
- Action: Open the sidebar without an agent allowance.
- Expected result: Hide private scheduled agent controls for employees without permission.
- Test: `packages/agent-app/src/enterprise/Residents.test.ts::24/7 agents stay hidden when the workspace has no allowance`
- Environment: Isolated managed desktop fixtures.
- Known gaps: No external provider grant in this check.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 src/enterprise/{Residents,WorkLibrary,Connections,Browser,FlowProject}.test.ts (macOS, uncommitted working tree); exit 0; 12 passed, 0 failed, 0 skipped; commit e727bcb7d5d43a36a416a2e48da72ba97dce244c

<a id="mus-spec-15-1171e"></a>
#### MUS-SPEC-15-1171E: Company email sign-in uses only the assigned mail host and returns to this Frappe tenant

- Precondition: The employee has an approved work mailbox and an assigned sign-in host.
- Action: Start OAuth and receive valid and mismatched provider destinations.
- Expected result: Only the configured provider and the signed-in tenant's callback may open.
- Test: `packages/agent-app/src/enterprise/Residents.test.ts::Company email sign-in uses only the assigned mail host and returns to this Frappe tenant`
- Environment: Isolated desktop session.
- Known gaps: Provider responses are fixtures. Real authorization remains a pilot check.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --test src/enterprise/Residents.test.ts (macOS, uncommitted working tree); exit 0; 6 passed, 0 failed, 0 skipped; commit 0d2fa3dcdfab39375c68ed5e318c01825671c4a1

<a id="mus-spec-15-1191a"></a>
#### MUS-SPEC-15-1191A: Opening an unread message updates the badge before navigating

- Precondition: A workspace has an unread agent reply.
- Action: Open the notification, refocus during the save, reopen and manually mark unread.
- Expected result: One read is persisted before navigation. The badge reflects the returned rows. Reopening leaves the read state alone and explicit unread remains available.
- Test: `packages/agent-app/tests/enterprise-inbox-sender-1227-dom.tsx::Opening an unread message updates the badge before navigating`
- Environment: Desktop DOM with synthetic employee notifications.
- Known gaps: No external account.
- Evidence: UNVERIFIED: Recheck against the committed revision in CI.

<a id="mus-spec-15-1192a"></a>
#### MUS-SPEC-15-1192A: Review a private document edit in place

- Precondition: A signed-in workspace allows drafts and a private agent.
- Action: Create a report, ask for text, preview it, accept and save.
- Expected result: The right pane shows the proposal before a write. Only Save creates a private revision.
- Test: `packages/agent-app/tests/enterprise-draft-review.test.ts::Review a private document edit in place`
- Environment: Synthetic employee DOM.
- Known gaps: Sign-in is tested separately.
- Evidence: UNVERIFIED: Recheck against the committed revision in CI.

<a id="mus-spec-15-1192b"></a>
#### MUS-SPEC-15-1192B: One editable workbook beside draft controls

- Precondition: An employee opens a spreadsheet from Drafts.
- Action: Select and edit a cell, then expand the document.
- Expected result: A single grid lives in the right-hand pane, ordinary clicks select without opening comments and full view retains access to editing.
- Test: `packages/agent-app/tests/enterprise-draft-review.test.ts::One editable workbook beside draft controls`
- Environment: Isolated employee desktop renderer.
- Known gaps: Live site verification is separate.
- Evidence: UNVERIFIED: Recheck against the committed revision in CI.

<a id="mus-spec-15-1192c"></a>
#### MUS-SPEC-15-1192C: A draft opens beside its conversation

- Precondition: A workspace allows private drafts.
- Action: Open a workbook, inspect file controls and use the draft conversation.
- Expected result: The companion pane contains a conversation log and a single composer. Renaming, exporting and versions live in the file toolbar. Opening a draft never sends an agent request.
- Test: `packages/agent-app/tests/enterprise-draft-review.test.ts::One editable workbook beside draft controls`
- Environment: Isolated Enterprise renderer.
- Known gaps: Live site verification is separate.
- Evidence: UNVERIFIED: Recheck against the committed revision in CI.

<a id="mus-spec-15-1193a"></a>
#### MUS-SPEC-15-1193A: Annotate a preview without sending the file

- Precondition: A private conversation has an unsent message and a file attached.
- Action: Turn on annotation mode, mark a point or region, write a private comment, toggle the mode, reopen the file, then remove it.
- Expected result: The numbered comment stays scoped to that attachment. Switching files shows no previous notes and nothing sends or modifies the unsent message.
- Test: `packages/agent-app/src/enterprise/LocalPreview.test.ts::Preview selected work files locally and remove them without sending or opening links`
- Environment: Isolated Chromium with sample attachments.
- Known gaps: Live site verification is separate.
- Evidence: UNVERIFIED: Recheck against the committed revision in CI.

<a id="mus-spec-15-1194a"></a>
#### MUS-SPEC-15-1194A: Restore private annotations after reopening a file

- Precondition: An authorized employee opens a file in a workspace.
- Action: Pin a comment, close the preview, remove and reattach identical content, then open a different file.
- Expected result: The saved marker is reloaded from the organization on the same version only. No attachment contents or selected excerpts are transmitted. Desktop files occupy the right column.
- Test: `packages/agent-app/src/enterprise/LocalPreview.test.ts::Preview selected work files locally and remove them without sending or opening links`
- Environment: Local browser with a mock organization and database integration tests on both databases.
- Known gaps: Live site verification is separate.
- Evidence: UNVERIFIED: Recheck against the committed revision in CI.

<a id="mus-spec-15-1194b"></a>
#### MUS-SPEC-15-1194B: Inspect the same warehouse in plan and 3D

- Precondition: A demo workspace permits drawing previews.
- Action: Open the warehouse, hide and restore storage, switch to 3D, change orientation and fit the model.
- Expected result: Both views use the same 24 by 16 metre plan and layer choices. The pane stays on the right or fills a compact window.
- Test: `packages/agent-app/tests/warehouse-preview.test.ts::Inspect the same warehouse in plan and 3D`
- Environment: Synthetic DXF and rendered desktop preview.
- Known gaps: Live site verification is separate.
- Evidence: UNVERIFIED: Recheck against the committed revision in CI.

<a id="mus-spec-15-1196a"></a>
#### MUS-SPEC-15-1196A: The work pane toggle restores the current draft

- Precondition: The signed-in workspace permits the browser and drafts.
- Action: Open a workbook, type an unsent request, collapse the pane and reopen it.
- Expected result: The same grid and unsent request return. No browser view or browser command is created.
- Test: `packages/agent-app/src/enterprise/Workspace.test.ts::The work pane toggle restores the current draft`
- Environment: Chromium using a synthetic signed-in workspace.
- Known gaps: Live site verification is separate.
- Evidence: UNVERIFIED: Recheck against the committed revision in CI.

<a id="mus-spec-15-1265a"></a>
#### MUS-SPEC-15-1265A: The welcome window opens in the saved theme

- Precondition: A user data folder with no settings (first run), then with each saved theme, then with a damaged settings file.
- Action: Read the theme the welcome window is given before it opens.
- Expected result: A first run and a damaged file give dark, the theme the main window opens in, never the OS light theme; a saved light, system or dark theme is used as saved.
- Test: `packages/agent-app/tests/existing-ui-1265.test.ts::the welcome window paints in the saved theme, and in the dark default on a first run`
- Environment: Node 24; the real settings file reader and theme switch; no Electron.
- Known gaps: The window paint itself is shown in the before/after screenshots of the real app, not by this test.
- Evidence: UNVERIFIED

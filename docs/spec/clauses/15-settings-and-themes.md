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

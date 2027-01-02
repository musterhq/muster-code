# MUS-SPEC-20: Performance

Muster stays responsive with long chats, large folders and many running agents.

What the user can do:
- scroll long transcripts and large diffs smoothly;
- switch chats and screens without waiting on slow reads, seeing the last copy straight away while it refreshes.

Boundaries:
- Each performance case names its measure and its limit, and the machine it was measured on.
- A slow provider or server never blocks the interface.

## Acceptance cases

| Case | What the assertions check | Test |
|---|---|---|
| [MUS-SPEC-20-1075C](20-performance.md#mus-spec-20-1075c) | Unpinned history over the 16 MiB text budget is evicted and the small inactive chat stays warm. | [`switching away releases oversized tool history and keeps small chats warm`](../../../packages/agent-app/tests/store-selectors.tsx) |
| [MUS-SPEC-20-1075D](20-performance.md#mus-spec-20-1075d) | Ordinary clients receive all output. Only exact copies are packed for the renderer. | [`only explicit compact reads omit exactly recoverable output`](../../../packages/agent-app/tests/bounded-timeline-reads-39.test.ts) |
| [MUS-SPEC-20-1090A](20-performance.md#mus-spec-20-1090a) | Work past the presentation limit can still run. | [`priority and active work beyond the board limit participate in scheduling`](../../../packages/agent-app/tests/task-coordination.test.ts) |
| [MUS-SPEC-20-1090B](20-performance.md#mus-spec-20-1090b) | A paused agent with a long queue is skipped by the index. | [`a paused owner with ten thousand ready tickets is skipped by the index, not hydrated one by one`](../../../packages/agent-app/tests/scheduler-bounds-1090.test.ts) |
| [MUS-SPEC-20-1090C](20-performance.md#mus-spec-20-1090c) | A paused project plans nothing and resumes cleanly. | [`a paused project plans nothing and an unpaused one resumes with the same ledger`](../../../packages/agent-app/tests/scheduler-bounds-1090.test.ts) |
| [MUS-SPEC-20-1075B](20-performance.md#mus-spec-20-1075b) | No extra history read on unchanged focus; after a missed change, one replay of the changed rows and no whole-history read. | [`focus checks revisions and reloads only a changed chat`](../../../packages/agent-app/tests/store-selectors.tsx) |
| [MUS-SPEC-20-1075A](20-performance.md#mus-spec-20-1075a) | Wire JSON is under 65% of the fixture baseline. Reconstructed history and durable history are deeply equal. | [`long tool results cross the renderer boundary once and reopen intact`](../../../packages/agent-app/tests/bounded-timeline-reads-39.test.ts) |
| [MUS-SPEC-20-566A](20-performance.md#mus-spec-20-566a) | Building the renderer, the files the first page load pulls in do not include HubSetup.tsx or ProjectTasks.tsx. | [`the startup bundle leaves the hub setup forms and the project task page to their lazy chunks`](../../../packages/agent-app/tests/startup-bundle.test.ts) |
| [MUS-SPEC-20-553A](20-performance.md#mus-spec-20-553a) | After 20 streamed reply tokens, the composer has re-rendered at most 2 times. | [`streaming 20 tokens does not re-render the composer`](../../../packages/agent-app/tests/chat-render-bounds-dom.tsx) |
| [MUS-SPEC-20-553B](20-performance.md#mus-spec-20-553b) | After 20 streamed reply tokens, links in the transcript have re-rendered at most 2 times. | [`streaming 20 tokens does not re-render resource links`](../../../packages/agent-app/tests/chat-render-bounds-dom.tsx) |
| [MUS-SPEC-20-553C](20-performance.md#mus-spec-20-553c) | After 20 streamed reply tokens, the Changes view has re-rendered at most 2 times. | [`streaming 20 tokens does not re-render the changes view`](../../../packages/agent-app/tests/chat-render-bounds-dom.tsx) |
| [MUS-SPEC-20-813A](20-performance.md#mus-spec-20-813a) | A panel that opens while the window is inactive ends its fade-in at full opacity, and no animation keeps ticking while inactive; a focused window still fades in and spins. | [`a panel that opens while the window is inactive is visible, and nothing keeps animating`](../../../packages/agent-app/tests/idle-animations-813.test.ts) |
| [MUS-SPEC-20-1240A](20-performance.md#mus-spec-20-1240a) | The idle preload after boot loads exactly the Settings and Projects screens; nothing loads before the window is idle. | [`after startup only Settings and Projects are loaded ahead of time, and the other screens load on first open`](../../../packages/agent-app/tests/idle-timers-1240.test.ts) |
| [MUS-SPEC-20-1240B](20-performance.md#mus-spec-20-1240b) | A 2 s poll fires no timer in 10 minutes unfocused or hidden, runs once at once on return, and leaves no timer when stopped. | [`a poll wakes no timer while the window is unfocused or hidden, and runs at once when it is back`](../../../packages/agent-app/tests/idle-timers-1240.test.ts) |
| [MUS-SPEC-20-1240C](20-performance.md#mus-spec-20-1240c) | A live feed polls 3 times in 15 s while visible but unfocused, fires no timer while hidden, and reads once when shown. | [`a live feed keeps polling while the window is visible but unfocused, and stops while it is hidden`](../../../packages/agent-app/tests/idle-timers-1240.test.ts) |
| [MUS-SPEC-20-1240D](20-performance.md#mus-spec-20-1240d) | No file under src/renderer or src/enterprise calls setInterval except the activity gate itself. | [`no window code polls with a raw setInterval`](../../../packages/agent-app/tests/idle-timers-1240.test.ts) |
| [MUS-SPEC-20-770A](20-performance.md#mus-spec-20-770a) | The first pass over 2,000 rows parses each timestamp once; 100 more passes over the same rows parse none, and the dividers stay the same. | [`cheap enough to run on every streamed update of a long chat`](../../../packages/agent-app/tests/day-dividers.test.ts) |
| [MUS-SPEC-20-1245A](20-performance.md#mus-spec-20-1245a) | Opening a 100,000-row chat reads at most 300 rows and shows the latest 300; paging up to the top shows all 100,000 in order, once each, with no page over 300 rows. | [`opening a 100k-item chat reads at most 300 rows, and scrolling to the top shows all 100k in order`](../../../packages/agent-app/tests/chat-open-tail.test.ts) |
| [MUS-SPEC-20-1245B](20-performance.md#mus-spec-20-1245b) | A changed row older than the loaded page is not appended at the end; its newer copy shows when its page loads. A new row joins the end. | [`a changed row older than the loaded page waits for its page, and a new row joins the end`](../../../packages/agent-app/tests/chat-open-tail.test.ts) |
| [MUS-SPEC-20-1245C](20-performance.md#mus-spec-20-1245c) | Scrolling up asks for one page with no new indicator, and the message the reader was on stays on screen after the page arrives. | [`scrolling to the top of a long chat loads the next page silently and keeps the reading position`](../../../packages/agent-app/tests/chat-open-tail-dom.tsx) |
| [MUS-SPEC-20-1245D](20-performance.md#mus-spec-20-1245d) | Find in a long chat asks for every older row, and its match count covers the whole history. | [`Find in a long chat loads the rest of its history`](../../../packages/agent-app/tests/chat-open-tail-dom.tsx) |
| [MUS-SPEC-20-1245E](20-performance.md#mus-spec-20-1245e) | A 100,000-row chat opened on its latest page shows the same Summary card, up-arrow message history, turn list and import banner as the whole chat, from one read of your messages and the rows the Summary sums up. | [`a 100k-item chat opened on its latest page shows the same summary, message history, turns and import banner as the whole chat`](../../../packages/agent-app/tests/chat-open-tail.test.ts) |
| [MUS-SPEC-20-1245F](20-performance.md#mus-spec-20-1245f) | The turn list of a long chat shows the same first and last turns as the whole chat; opening a turn above the loaded page asks for the rest and shows it. | [`the turn list of a long chat lists every turn, and a turn above the loaded page opens there`](../../../packages/agent-app/tests/chat-open-tail-dom.tsx) |
| [MUS-SPEC-20-1238A](20-performance.md#mus-spec-20-1238a) | Opening a 100,000-item chat reads at most 300 timeline rows and sends at most 1 MB; the newest message is in the reply. | [`opening a 100,000-item chat reads at most 300 timeline rows and sends at most 1 MB`](../../../packages/agent-app/tests/perf-budgets.test.ts) |
| [MUS-SPEC-20-1237A](20-performance.md#mus-spec-20-1237a) | Streaming an 8,000-word reply in 400-character updates parses at most 3 times its length, and each paragraph renders at most 3 times. | [`streaming an 8,000-word reply parses at most three times its length`](../../../packages/agent-app/tests/markdown-blocks-1237-dom.tsx) |
| [MUS-SPEC-20-1237B](20-performance.md#mus-spec-20-1237b) | The streamed reply's HTML, code colours included, equals one ReactMarkdown render of the whole text, also at every character of a tricky document. | [`a streamed reply renders exactly like a one-shot parse, code colours included`](../../../packages/agent-app/tests/markdown-blocks-1237-dom.tsx) |
| [MUS-SPEC-20-1237C](20-performance.md#mus-spec-20-1237c) | A coloured code block keeps its DOM element and its colours through 40 later updates. | [`code blocks keep their element and colours while the rest of the reply streams`](../../../packages/agent-app/tests/markdown-blocks-1237-dom.tsx) |
| [MUS-SPEC-20-1237D](20-performance.md#mus-spec-20-1237d) | At every streamed prefix the segments hold the same nodes and positions as a one-shot parse. | [`random documents streamed in random steps always split like a one-shot parse`](../../../packages/agent-app/tests/markdown-blocks-1237.test.ts) |
| [MUS-SPEC-20-1238B](20-performance.md#mus-spec-20-1238b) | A 3,000-token streamed reply sends at most 32 bytes to the window per token, and the whole reply is saved. | [`streaming a 3,000-token reply sends at most 32 bytes to the window per token`](../../../packages/agent-app/tests/perf-budgets.test.ts) |
| [MUS-SPEC-20-1238C](20-performance.md#mus-spec-20-1238c) | A 4,000-word prose reply streamed in 50 updates parses at most 3 characters per reply character, and the final tree equals a full parse. | [`streaming a 4,000-word prose reply parses at most 3 characters of markdown per character of the reply`](../../../packages/agent-app/tests/perf-budgets.test.ts) |
| [MUS-SPEC-20-1229A](20-performance.md#mus-spec-20-1229a) | A 20,000-word streamed reply sends at most twice its size to the window in total; the window's rows deeply equal durable history. | [`streaming a 20k-word reply sends at most twice its size to the window, and the final text is identical`](../../../packages/agent-app/tests/stream-reply-deltas.test.ts) |
| [MUS-SPEC-20-1229B](20-performance.md#mus-spec-20-1229b) | A missed append asks for that one message, never guesses text, and the resync plus a later overlapping append give the exact text. | [`a missing or mismatched append asks for that message again, and the resync restores the exact text`](../../../packages/agent-app/tests/stream-reply-deltas.test.ts) |
| [MUS-SPEC-20-1229C](20-performance.md#mus-spec-20-1229c) | New rows, rewrites, a reloaded window, tool rows and settled rows go whole; the event other listeners see keeps its whole text. | [`text that is not a pure append, a reloaded window and a finished row are sent whole`](../../../packages/agent-app/tests/stream-reply-deltas.test.ts) |
| [MUS-SPEC-20-1229D](20-performance.md#mus-spec-20-1229d) | In the app store, an append that does not fit makes exactly one `chat.timelineItem` read and no other timeline read. | [`an append that does not fit reads that one message again, not the whole chat`](../../../packages/agent-app/tests/store-selectors.tsx) |
| [MUS-SPEC-20-1262A](20-performance.md#mus-spec-20-1262a) | Typing in a chat with five long replies costs at most 2.5 times the time per key of typing in an empty chat, from the key to the end of its frame. | [`typing in a long chat costs about what it costs in an empty chat`](../../../packages/agent-app/tests/long-chat-layout-1262.browser.tsx) |
| [MUS-SPEC-20-1262B](20-performance.md#mus-spec-20-1262b) | A key typed in the composer of a long chat reads no element sizes or computed styles from script. | [`a key typed in the composer reads no sizes from the page`](../../../packages/agent-app/tests/long-chat-layout-1262.browser.tsx) |
| [MUS-SPEC-20-1262C](20-performance.md#mus-spec-20-1262c) | A streamed chunk in a chat with five long replies costs at most 2.5 times the time of a chunk in an empty chat, from the chunk to the end of its frame. | [`a streamed chunk in a long chat costs about what it costs in an empty chat`](../../../packages/agent-app/tests/long-chat-layout-1262.browser.tsx) |
| [MUS-SPEC-20-1262D](20-performance.md#mus-spec-20-1262d) | The reply stays at the bottom while it streams, and keeping it there reads the transcript height at most twice per chunk on average. | [`keeping a streaming reply in view reads the transcript height at most twice per chunk`](../../../packages/agent-app/tests/long-chat-layout-1262.browser.tsx) |
| [MUS-SPEC-20-1262E](20-performance.md#mus-spec-20-1262e) | Each streamed chunk renders at most one transcript row: the reply that grew. | [`a streamed chunk re-renders only the row that grew`](../../../packages/agent-app/tests/long-chat-layout-1262.browser.tsx) |
| [MUS-SPEC-20-1216A](20-performance.md#mus-spec-20-1216a) | Each database is stored zstd-compressed with no uncompressed copy left; the manifest records the compression, the database bytes and sha256, and the stored bytes; files are 0600; the stored size is under a third of the database size. | [`a backup is stored compressed and its manifest records the database hash and both sizes`](../../../packages/agent-app/tests/backups-compress-1216.test.ts) |
| [MUS-SPEC-20-1216B](20-performance.md#mus-spec-20-1216b) | An old-format (uncompressed) and a new compressed backup both verify; each restores its own rows at the next start; a damaged compressed file is refused. | [`compressed and older uncompressed backups both verify, and a restore of either puts the same data back`](../../../packages/agent-app/tests/backups-compress-1216.test.ts) |
| [MUS-SPEC-20-1216C](20-performance.md#mus-spec-20-1216c) | A scheduled run with every database unchanged makes no backup and records the check; a change to any database, a missing stored file in the newest backup, or a manual run always makes a backup. | [`a scheduled backup is skipped when nothing changed, and a change or a manual backup always makes one`](../../../packages/agent-app/tests/backups-compress-1216.test.ts) |
| [MUS-SPEC-20-1216D](20-performance.md#mus-spec-20-1216d) | Old backups are compressed and verified before their originals go; a stop after any step leaves a backup that verifies and the next run finishes it with no stray files; a backup whose copy does not match is left alone. | [`older uncompressed backups are compressed in the background, and an interruption at any step keeps a backup that verifies`](../../../packages/agent-app/tests/backups-compress-1216.test.ts) |
| [MUS-SPEC-20-1216E](20-performance.md#mus-spec-20-1216e) | While a backup of a database of more than 10 MB runs, timers keep firing at least 5 times and no stall reaches 150 ms. | [`taking a backup keeps the event loop turning`](../../../packages/agent-app/tests/backups-compress-1216.test.ts) |
| [MUS-SPEC-20-1216F](20-performance.md#mus-spec-20-1216f) | An old backup is compressed only when the disk has at least 1 GiB plus a quarter of its uncompressed databases free; otherwise it is skipped for this run, left exactly as it was, and compressed by a later run once there is room. | [`an older backup is compressed only when there is enough free disk, and is left as it was otherwise`](../../../packages/agent-app/tests/backups-compress-1216.test.ts) |
| [MUS-SPEC-20-1216G](20-performance.md#mus-spec-20-1216g) | Stopping the runtime while a scheduled backup runs resolves only after that backup has finished; retention queued behind it never starts; after that nothing in the data folder changes for 500 ms, no change is announced, no timer is armed, and a backup asked for is refused. | [`stopping the runtime waits for a running backup, starts no queued work, and nothing writes to the data folder after`](../../../packages/agent-app/tests/backups-compress-1216.test.ts) |
| [MUS-SPEC-20-1218A](20-performance.md#mus-spec-20-1218a) | Only `Cache` and `Code Cache` folders over their limit, in `muster-browser-*` partitions, are planned; anything at the limit, other partitions and other folders never are. | [`only over-limit HTTP and code caches of built-in browser partitions are planned for clearing`](../../../packages/agent-app/tests/browser-cache-1218.test.ts) |
| [MUS-SPEC-20-1218B](20-performance.md#mus-spec-20-1218b) | Measuring marks over-limit caches; the next start moves just those folders away and the trash is emptied later; cookies, local storage, IndexedDB, service workers and other partitions are byte-identical; a forged mark is ignored. | [`a marked cache is moved away at the next start before any session opens, and cookies and storage stay`](../../../packages/agent-app/tests/browser-cache-1218.test.ts) |
| [MUS-SPEC-20-1362A](20-performance.md#mus-spec-20-1362a) | With a user MCP server that never answers, the first text arrives in under 8 s, Muster's own server is connected before the first request and the dead one is left pending. | [`#1362 a Claude Code turn shows first text within 8 s although a user MCP server never answers, and Muster's own server is loaded`](../../../packages/agent-app/tests/claude-mcp-startup-1362.test.ts) |
| [MUS-SPEC-20-1362B](20-performance.md#mus-spec-20-1362b) | After that server timed out once, a new Claude Code start for the same chat resumes the session and shows first text in under 4 s, with Muster's own server still connected. | [`#1362 a later Claude Code start in the same app session does not wait again for a server that timed out`](../../../packages/agent-app/tests/claude-mcp-startup-1362.test.ts) |
| [MUS-SPEC-20-1362C](20-performance.md#mus-spec-20-1362c) | The second turn of a chat is answered by the Claude Code process the first turn started: one start in all, the same session, first text in under 4 s. | [`#1362 the second turn of a chat streams into the Claude Code process that is already running`](../../../packages/agent-app/tests/claude-mcp-startup-1362.test.ts) |
| [MUS-SPEC-20-1362D](20-performance.md#mus-spec-20-1362d) | A new permission mode, effort or model, a stopped turn, and a kept process that exited each lead to a new start that resumes the same session; unchanged settings reuse the running process. | [`#1362 a changed setting, a stopped turn or an exited process starts Claude Code again, and it resumes the session`](../../../packages/agent-app/tests/claude-mcp-startup-1362.test.ts) |

### Startup size

<a id="mus-spec-20-566a"></a>
#### MUS-SPEC-20-566A: The new-task form and project task page are not loaded at startup

- Precondition: The renderer is bundled the way the app builds it, with code splitting.
- Action: Follow the imports that load before first paint from `main.js`.
- Expected result: Neither `HubSetup.tsx` nor `ProjectTasks.tsx` is in that set; they load on first use.
- Test: `packages/agent-app/tests/startup-bundle.test.ts::the startup bundle leaves the hub setup forms and the project task page to their lazy chunks`
- Environment: Node test runner with esbuild; no network. It builds the renderer, so it takes a few seconds.
- Known gaps: Measure: which files load before first paint. The change cut about 87 KB (1.90 MB to 1.81 MB), measured on the author's machine; the test checks only that the two files are out, not the size. The new-task sheet still opening after a lazy load is checked by the existing DOM suite (nav-components.tsx), which also passes on main, so it is not linked.
- Evidence: UNVERIFIED

### Streaming does not redraw the rest of the screen

<a id="mus-spec-20-553a"></a>
#### MUS-SPEC-20-553A: Streaming a reply does not re-render the composer

- Precondition: A chat is open with its composer, the sidebar and a Summary card on screen. The reply is streaming.
- Action: 20 timeline updates arrive, each adding one more token to the reply.
- Expected result: The reply text grows, and the composer re-renders at most 2 times over the 20 updates (it was 21 before the change).
- Test: `packages/agent-app/tests/chat-render-bounds-dom.tsx::streaming 20 tokens does not re-render the composer`
- Environment: Real components in a DOM suite (linkedom and React Profiler); fake app bridge; no network. The limit is a count of React commits, not a time, so it does not depend on the machine.
- Known gaps: Counts commits only. It does not measure frame time or CPU use in the real app.
- Evidence: UNVERIFIED

<a id="mus-spec-20-553b"></a>
#### MUS-SPEC-20-553B: Streaming a reply does not re-render links in the transcript

- Precondition: Three resource links are on screen next to a streaming reply.
- Action: 20 timeline updates arrive, each adding one more token.
- Expected result: The links re-render at most 2 times over the 20 updates (it was 20 before the change).
- Test: `packages/agent-app/tests/chat-render-bounds-dom.tsx::streaming 20 tokens does not re-render resource links`
- Environment: Real components in a DOM suite (linkedom and React Profiler); fake app bridge; no network. The limit is a count of React commits, so it does not depend on the machine.
- Known gaps: Counts commits only. It uses three links, not a full transcript.
- Evidence: UNVERIFIED

<a id="mus-spec-20-553c"></a>
#### MUS-SPEC-20-553C: Streaming a reply does not re-render the Changes view

- Precondition: The Changes view for the chat's folder is on screen while a reply streams.
- Action: 20 timeline updates arrive, each adding one more token.
- Expected result: The Changes view re-renders at most 2 times over the 20 updates (it was 20 before the change).
- Test: `packages/agent-app/tests/chat-render-bounds-dom.tsx::streaming 20 tokens does not re-render the changes view`
- Environment: Real components in a DOM suite (linkedom and React Profiler); fake app bridge; no network. The limit is a count of React commits, so it does not depend on the machine.
- Known gaps: Counts commits only. The Processes, Subagents and branch picker changes in the same PR have no case of their own.
- Evidence: UNVERIFIED

<a id="mus-spec-20-813a"></a>
#### MUS-SPEC-20-813A: Panels opened while inactive are visible, and nothing animates

- Precondition: The app's own stylesheets are loaded; the window is marked inactive (`data-window-active="false"`), as when an agent opens something while the person works in another app.
- Action: A screen that fades in (`main.center[data-screen] > .settings-screen`) and a running status spinner mount; 600 ms pass.
- Expected result: The screen has opacity 1 and the spinner's animation is not advancing. With the window focused, the screen fades in to opacity 1 and the spinner turns.
- Test: `packages/agent-app/tests/idle-animations-813.test.ts::a panel that opens while the window is inactive is visible, and nothing keeps animating`
- Environment: Headless Chrome over CDP with the real styles.css, app-shell.css and message-body.css; skipped when Chrome is not installed.
- Known gaps: windowActivity.ts, which sets the attribute, is not driven here; the test sets it directly.
- Evidence: UNVERIFIED

### Idle window: lazy screens and paused polls (#1240)

<a id="mus-spec-20-1240a"></a>
#### MUS-SPEC-20-1240A: Only Settings and Projects load ahead of time

- Precondition: The app has finished booting; its ten lazy screens and tabs have not been opened.
- Action: The window goes idle, which runs the screen preload.
- Expected result: Settings and Projects are loaded, and no other screen. Nothing loads before the window is idle. The other screens still load the first time they are opened.
- Test: `packages/agent-app/tests/idle-timers-1240.test.ts::after startup only Settings and Projects are loaded ahead of time, and the other screens load on first open`
- Environment: Node test runner; the real `preloadScreens` with the real list of screens, each loader replaced by a recorder; no renderer build.
- Known gaps: Measure: which screens load. Memory saved is not measured here. That an unloaded screen opens on first use is React.lazy's job, covered by the existing navigation DOM suites.
- Evidence: UNVERIFIED

<a id="mus-spec-20-1240b"></a>
#### MUS-SPEC-20-1240B: A poll keeps no timer while the window is not in use

- Precondition: The window-activity gate is installed and a 2-second poll runs through `startActiveInterval`.
- Action: The window loses focus for 10 minutes, then gets it back; later it is hidden for 10 minutes, then shown; then the poll is stopped.
- Expected result: No timer fires while the window is unfocused or hidden (it was 300 wake-ups in 10 minutes before). The poll runs once, at once, when the window is back, then keeps its 2-second rhythm. A stopped poll leaves no timer.
- Test: `packages/agent-app/tests/idle-timers-1240.test.ts::a poll wakes no timer while the window is unfocused or hidden, and runs at once when it is back`
- Environment: Node test runner with mocked timers and clock; a fake document and window that send the same focus, blur and visibility events as Chromium. Every timer callback is counted, including ones that would skip their work.
- Known gaps: Measure: timer wake-ups. Idle CPU of the real app is measured by hand in the PR, not here.
- Evidence: UNVERIFIED

<a id="mus-spec-20-1240c"></a>
#### MUS-SPEC-20-1240C: A live feed keeps updating beside another app and stops when hidden

- Precondition: A 5-second feed poll runs through `startActiveInterval` with the `visible` gate, as the enterprise chat, inbox and discussion feeds do.
- Action: The window loses focus but stays on screen for 15 seconds; then it is hidden for 10 minutes; then it is shown.
- Expected result: The feed polls 3 times while visible but unfocused, fires no timer while hidden, and reads once at once when shown.
- Test: `packages/agent-app/tests/idle-timers-1240.test.ts::a live feed keeps polling while the window is visible but unfocused, and stops while it is hidden`
- Environment: Node test runner with mocked timers and clock; fake document and window.
- Known gaps: Which feeds use the `visible` gate is a choice in each component; the test checks the gate, not each component.
- Evidence: UNVERIFIED

<a id="mus-spec-20-1240d"></a>
#### MUS-SPEC-20-1240D: Window code never polls with a raw setInterval

- Precondition: The source of the desktop window (`src/renderer`) and the enterprise window (`src/enterprise`).
- Action: Scan every `.ts` and `.tsx` file for `setInterval(`.
- Expected result: The only call is inside the activity gate (`renderer/windowActivity.ts`). Every other repeating timer goes through `startActiveInterval`.
- Test: `packages/agent-app/tests/idle-timers-1240.test.ts::no window code polls with a raw setInterval`
- Environment: Node test runner; reads source files only.
- Known gaps: A text scan. It does not see a poll built from a self-rescheduling `setTimeout`; the ones found today (sub-agent transcripts, listening ports) were moved to the gate by hand. Main-process timers are out of scope: they run agent work that must go on while the window is hidden.
- Evidence: UNVERIFIED

### Day dividers on a long chat (#770)

<a id="mus-spec-20-770a"></a>
#### MUS-SPEC-20-770A: Day dividers do not re-parse timestamps on each streamed update

- Precondition: A chat with 2,000 rows, alternating user and assistant messages one minute apart.
- Action: Work out the day dividers once, then 100 more times over the same rows, as the chat does on every streamed update.
- Expected result: The first pass parses each row's timestamp exactly once. The 100 later passes parse no timestamp at all and return the same dividers. As a backstop for a gross slowdown, the later passes average under 5 ms each.
- Test: `packages/agent-app/tests/day-dividers.test.ts::cheap enough to run on every streamed update of a long chat`
- Environment: Node test runner; the real `dividerRows` with `Date.parse` counted for the duration of the test. The main check counts work, so a busy CI runner does not change it; the time ceiling is ten times the cost seen on a loaded runner.
- Known gaps: Only timestamp parsing is counted. Other per-row work (the day boundary of each user message) is bounded only by the time ceiling.
- Evidence: UNVERIFIED

### Long replies parse only what is still being written (#1237)

<a id="mus-spec-20-1237a"></a>
#### MUS-SPEC-20-1237A: Streaming an 8,000-word reply parses at most three times its length

- Precondition: An 8,000-word reply (about 40,000 characters): 60-word paragraphs, a heading and a short list every fourth paragraph, and two code blocks near the start.
- Action: The reply streams into the real `MessageBodyCore` in 101 updates of 400 characters each. A remark plugin counts every character the Markdown parser reads.
- Expected result: The parser reads at most 3 times the reply's length in total, and paragraphs render at most 3 times each in total. Measured locally: 1,914,701 characters (47.6 times) and 6,579 paragraph renders before; 55,877 characters (1.39 times) and 225 renders for 128 paragraphs after.
- Test: `packages/agent-app/tests/markdown-blocks-1237-dom.tsx::streaming an 8,000-word reply parses at most three times its length`
- Environment: Real components in a DOM suite (linkedom); a stand-in highlight worker. The limits count characters and renders, so they do not depend on the machine.
- Known gaps: Counts parsing and paragraph renders, not frame time in the app. One block still being written is parsed again in full on each update, so a single very long list or code block costs as much as before.
- Evidence: UNVERIFIED

<a id="mus-spec-20-1237b"></a>
#### MUS-SPEC-20-1237B: A streamed reply renders exactly like a one-shot parse

- Precondition: The same 8,000-word reply has streamed in, and a short document with lists that continue after a blank line, an ordered list, a table, a quote, a fence with blank lines, a repeated heading, a late link definition and a carriage return.
- Action: Compare the streamed HTML with one ReactMarkdown render of the whole text with the reply's plugins, after the code colours arrive. Then stream the short document one character at a time and compare at every step.
- Expected result: The HTML is identical, code colours included, at the end of the long reply and at every step of the short one.
- Test: `packages/agent-app/tests/markdown-blocks-1237-dom.tsx::a streamed reply renders exactly like a one-shot parse, code colours included`
- Environment: Real components in a DOM suite (linkedom); a stand-in highlight worker that colours every line.
- Known gaps: This also passes before the change: it guards that the faster path changes nothing on screen. It uses `MessageBodyCore` with a plain code renderer, not every renderer of the chat reply.
- Evidence: UNVERIFIED

<a id="mus-spec-20-1237c"></a>
#### MUS-SPEC-20-1237C: Code blocks do not flicker while the rest of the reply streams

- Precondition: A chat reply (`MessageBody`) shows a closed TypeScript code block that has been coloured.
- Action: 40 more updates add words and headings after it.
- Expected result: After every update the code block is the same DOM element and still coloured. It never drops back to plain text.
- Test: `packages/agent-app/tests/markdown-blocks-1237-dom.tsx::code blocks keep their element and colours while the rest of the reply streams`
- Environment: Real components in a DOM suite (linkedom); a stand-in highlight worker.
- Known gaps: This also passes before the change: it guards syntax highlighting (a protected feature) against remounts that the new segments could cause. A reply that gains a link definition, or its first `$`, while streaming is rendered again once, so its code blocks are coloured again once.
- Evidence: UNVERIFIED

<a id="mus-spec-20-1237d"></a>
#### MUS-SPEC-20-1237D: Splitting a streamed reply gives the same nodes as a one-shot parse

- Precondition: Five hand-written documents and 40 random documents built from tricky lines (lists, ordered lists, fences, maths, tables, quotes, setext headings, indented code, HTML).
- Action: Stream each through the splitter one character or a few characters at a time, with the reply's maths and GFM syntax.
- Expected result: At every prefix the finished and open segments together hold exactly the nodes, with the same source positions, as a one-shot parse of that prefix. Finished segments keep their identity, and a document with a definition or a carriage return is rendered whole.
- Test: `packages/agent-app/tests/markdown-blocks-1237.test.ts::random documents streamed in random steps always split like a one-shot parse`
- Environment: Node test runner; the real `remark-parse`, `remark-gfm` and `remark-math` with the app's options.
- Known gaps: A unit test of the splitter, in addition to the DOM suite. The random documents cover the listed lines only; 4,500 more random documents passed locally before the change was sent.
- Evidence: UNVERIFIED

<a id="mus-spec-20-1075a"></a>
#### MUS-SPEC-20-1075A: long tool results cross the renderer boundary once and reopen intact

- Precondition: Tool text includes a large Unicode output, a file change and an unrelated output.
- Action: Read a compact snapshot and clone it across the renderer boundary.
- Expected result: Wire JSON is under 65% of the fixture baseline. Reconstructed history and durable history are deeply equal.
- Test: `packages/agent-app/tests/bounded-timeline-reads-39.test.ts::long tool results cross the renderer boundary once and reopen intact`
- Environment: Node 24, macOS arm64. Limits measure payload and reads independently of processor speed.
- Known gaps: Automated fixtures do not measure process memory on other operating systems.
- Evidence: UNVERIFIED

<a id="mus-spec-20-1075b"></a>
#### MUS-SPEC-20-1075B: focus checks revisions and reloads only a changed chat

- Precondition: A loaded chat loses focus.
- Action: Return focus repeatedly before and after a durable change.
- Expected result: No extra history read on unchanged focus. After a missed change, one replay of the changed rows (`chat.timelineSince`, #1239) and still no whole-history read.
- Test: `packages/agent-app/tests/store-selectors.tsx::focus checks revisions and reloads only a changed chat`
- Environment: Node 24, macOS arm64. Limits measure payload and reads independently of processor speed.
- Known gaps: Automated fixtures do not measure process memory on other operating systems.
- Evidence: UNVERIFIED

<a id="mus-spec-20-1075c"></a>
#### MUS-SPEC-20-1075C: switching away releases oversized tool history and keeps small chats warm

- Precondition: A large active transcript and another small chat exist.
- Action: Switch to the small chat and back.
- Expected result: Unpinned history over the 16 MiB text budget is evicted and the small inactive chat stays warm.
- Test: `packages/agent-app/tests/store-selectors.tsx::switching away releases oversized tool history and keeps small chats warm`
- Environment: Node 24, macOS arm64. Limits measure payload and reads independently of processor speed.
- Known gaps: Automated fixtures do not measure process memory on other operating systems.
- Evidence: UNVERIFIED

<a id="mus-spec-20-1075d"></a>
#### MUS-SPEC-20-1075D: only explicit compact reads omit exactly recoverable output

- Precondition: A saved chat contains repeated Unicode, canonically equivalent text and different line endings.
- Action: Read the chat through the service as a regular consumer and a compact renderer, then read it again normally.
- Expected result: Only exact output may be omitted on the compact wire. Both ordinary responses and the decoded renderer response preserve every original string.
- Test: `packages/agent-app/tests/bounded-timeline-reads-39.test.ts::only explicit compact reads omit exactly recoverable output`
- Environment: Local service with an isolated SQLite profile and an idle provider.
- Known gaps: Does not exercise OS-specific interprocess transports.
- Evidence: UNVERIFIED

<a id="mus-spec-20-1090a"></a>
#### MUS-SPEC-20-1090A: priority and active work beyond the board limit participate in scheduling

- Precondition: More than ten thousand ordinary tickets precede one urgent ticket and one running task.
- Action: Plan a two-slot project with and without a hold on the urgent agent.
- Expected result: The active task uses one slot. Priority and holds determine which single ticket starts. No full board list is read.
- Test: `packages/agent-app/tests/task-coordination.test.ts::priority and active work beyond the board limit participate in scheduling`
- Environment: Local temporary project database and actual scheduling logic.
- Known gaps: This measures selection only. It does not create model sessions.
- Evidence: UNVERIFIED

<a id="mus-spec-20-1090b"></a>
#### MUS-SPEC-20-1090B: a paused owner with ten thousand ready tickets is skipped by the index, not hydrated one by one

- Precondition: Ten thousand and one urgent tickets belong to a paused agent. Three lower-priority tickets belong to another agent.
- Action: Plan a two-slot project.
- Expected result: The two earliest tickets of the other agent are chosen. The paused agent's tickets are excluded in the query, so only the candidates that could start get a per-ticket hold check. Measured locally: 323.5 ms and 10,003 hold checks before, 4.0 ms and 2 after.
- Test: `packages/agent-app/tests/scheduler-bounds-1090.test.ts::a paused owner with ten thousand ready tickets is skipped by the index, not hydrated one by one`
- Environment: Local temporary project database and actual scheduling logic.
- Known gaps: A hold decided only by the per-ticket governance check is still evaluated per candidate.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/scheduler-bounds-1090.test.ts; exit 0; 2 passed, 0 failed, 0 skipped; commit 12dc68ae631beb42ff06309ed95dd9895c0c10bf

<a id="mus-spec-20-1090c"></a>
#### MUS-SPEC-20-1090C: a paused project plans nothing and an unpaused one resumes with the same ledger

- Precondition: The same ledger with more than ten thousand tickets.
- Action: Pause the project and plan. Resume it and plan again.
- Expected result: The paused project plans nothing without reading the queue. After resume the same two tickets are chosen.
- Test: `packages/agent-app/tests/scheduler-bounds-1090.test.ts::a paused project plans nothing and an unpaused one resumes with the same ledger`
- Environment: Local temporary project database and actual scheduling logic.
- Known gaps: Selection only. No model sessions.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/scheduler-bounds-1090.test.ts; exit 0; 2 passed, 0 failed, 0 skipped; commit 12dc68ae631beb42ff06309ed95dd9895c0c10bf

### Opening a long chat (#1245)

<a id="mus-spec-20-1245a"></a>
#### MUS-SPEC-20-1245A: A long chat opens on its latest 300 rows and pages up to the first one

- Precondition: A chat with 100,000 timeline rows in the app's real database. The renderer store is wired to the real agent service.
- Action: Open the chat the way a click does (`selectChat`). Then ask for older pages, as scrolling to the top does, until none are left.
- Expected result: Opening reads at most 300 rows from the `timeline` table and never the whole history; the chat shows the latest 300 rows in order and knows older ones exist. Each page reads at most 300 rows. At the top, all 100,000 rows are shown in their stored order, none twice. Before the change the open read and sent all 100,000 rows (about 210 ms on the main process and 47 MB to the window on the reporter's machine).
- Test: `packages/agent-app/tests/chat-open-tail.test.ts::opening a 100k-item chat reads at most 300 rows, and scrolling to the top shows all 100k in order`
- Environment: Node test runner, temporary data folder, real `AgentStore` and agent service, the renderer store bundled with esbuild. Counts rows that SQLite returns, not time, so a busy runner gives the same answer.
- Known gaps: Calls the store's page loader directly; the scroll that triggers it is MUS-SPEC-20-1245C. Chats of 300 rows or fewer load whole, as before. Views that summarize the whole chat are MUS-SPEC-20-1245E; the Subagents tab and the agent-edit diff load the rest on demand.
- Evidence: UNVERIFIED

<a id="mus-spec-20-1245b"></a>
#### MUS-SPEC-20-1245B: A change to a row above the loaded page waits for that page

- Precondition: The renderer holds the latest rows of a chat (from store position 30) and older rows exist.
- Action: One update brings a changed row from position 10 and a new row at position 50. Then the older page arrives, read before that change. Then a paged-in row changes.
- Expected result: The changed old row is not appended at the end; the new row is. When the page arrives the old row shows its newer copy in its own place, and a later change to a paged-in row updates it in place.
- Test: `packages/agent-app/tests/chat-open-tail.test.ts::a changed row older than the loaded page waits for its page, and a new row joins the end`
- Environment: Node test runner; the renderer's `TimelineReplica` on its own.
- Known gaps: A unit test of the replica: the runtime rarely changes old rows (a late status), so no workflow test drives one. At most 512 such rows are kept aside per chat.
- Evidence: UNVERIFIED

<a id="mus-spec-20-1245c"></a>
#### MUS-SPEC-20-1245C: Scrolling up loads the next page and keeps the reading position

- Precondition: The transcript shows the latest 300 rows of a longer chat; the reader is at the bottom.
- Action: Scroll near the top. A page of 300 older rows arrives.
- Expected result: Nothing older is asked for while the reader is at the bottom. Near the top, one page is asked for, silently: no indicator or button is added. After the page arrives, the message the reader was on is still on screen, the new rows are above the view, the Jump to latest button does not say "New activity" for them, and no second page is asked for until the reader scrolls up again. A failed page shows the app's usual error notice; the next scroll retries.
- Test: `packages/agent-app/tests/chat-open-tail-dom.tsx::scrolling to the top of a long chat loads the next page silently and keeps the reading position`
- Environment: Real `Timeline` component in a DOM suite (linkedom, fixed 70 px rows, a 350 px view); the page loader is a stub.
- Known gaps: linkedom has no layout, so row heights are fixed; real heights are measured by the virtualizer as in every transcript. The failed-page notice is not driven here.
- Evidence: UNVERIFIED

<a id="mus-spec-20-1245d"></a>
#### MUS-SPEC-20-1245D: Find in a long chat covers the whole history

- Precondition: The transcript of a long chat holds its latest rows only.
- Action: Open Find in conversation and type a word that also appears in older rows.
- Expected result: Find asks for every older row at once; when they arrive the match count covers the whole history.
- Test: `packages/agent-app/tests/chat-open-tail-dom.tsx::Find in a long chat loads the rest of its history`
- Environment: Real `Timeline` component in a DOM suite; the page loader is a stub.
- Known gaps: A jump to a waiting approval above the loaded rows uses the same path but has no check of its own. Export already reads from the store.
- Evidence: UNVERIFIED

<a id="mus-spec-20-1245e"></a>
#### MUS-SPEC-20-1245E: Whole-chat views of a long chat match the whole chat

- Precondition: A chat with 100,000 timeline rows in the app's real database: an import notice first, then questions and answers with 100 file edits, 100 file reads, 20 subagent reports, a started chat and some blank replies spread through the history. The renderer store is wired to the real agent service.
- Action: Open the chat (`selectChat`). Load what whole-chat views read (`loadTimelineDigest`, which the Summary card, the composer, the transcript and the import banner ask for). Then load one older page.
- Expected result: The chat still opens on its latest 300 rows. The views read once, never the whole history: your messages and the rows the Summary sums up (each turn's first reply is folded into its message, not read as a row). The Summary card's change totals, subagents, started chats, sources and latest action, the up-arrow history, the turn list (prompts and reply previews) and the import banner all equal what each view computes over all 100,000 rows. They still match after a page loads.
- Test: `packages/agent-app/tests/chat-open-tail.test.ts::a 100k-item chat opened on its latest page shows the same summary, message history, turns and import banner as the whole chat`
- Environment: Node test runner, temporary data folder, real `AgentStore` and agent service; the renderer store and each view's projection bundled with esbuild. Counts rows that SQLite returns, not time.
- Known gaps: Compares the projections the views render, not their DOM (the turn list's DOM is MUS-SPEC-20-1245F). A turn's reply preview treats ASCII whitespace and no-break spaces as blank; a reply made only of other Unicode spaces can name a turn where the whole chat skips it.
- Evidence: local; cd packages/agent-app && node --max-old-space-size=1536 --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/chat-open-tail.test.ts tests/perf-budgets.test.ts; exit 0; 6 passed, 0 failed, 0 skipped; commit 6bb95b08a4f595740889aa3c4e5c96d38388da7b

<a id="mus-spec-20-1245f"></a>
#### MUS-SPEC-20-1245F: The turn list of a long chat lists every turn

- Precondition: The transcript holds the latest 300 rows of a 1,000-row chat; the turns of the older rows come from the digest.
- Action: In the turn list press Home, then End. Then open the first turn, which is above the loaded rows, and let the rest of the history arrive.
- Expected result: Home and End show the same turns, labelled and numbered the same, as the transcript of the whole chat. Opening the first turn asks for every older row once, and the transcript shows that turn when the rows arrive.
- Test: `packages/agent-app/tests/chat-open-tail-dom.tsx::the turn list of a long chat lists every turn, and a turn above the loaded page opens there`
- Environment: Real `Timeline` component in a DOM suite (linkedom, fixed 70 px rows); the page loader is a stub.
- Known gaps: Hover previews are compared by MUS-SPEC-20-1245E, not in the DOM.
- Evidence: local; node packages/agent-app/dist/tests/chat-open-tail-dom.mjs; exit 0; 3 passed, 0 failed, 0 skipped; commit 6bb95b08a4f595740889aa3c4e5c96d38388da7b

### Performance budgets in CI (#1238)

These budgets count work on synthetic data, never time, so a busy CI runner gives the same answer. A budget the app does not meet yet is a known failure: the test passes while the measure is over the limit and fails once it is under, so the fix PR must delete its `KNOWN_OVER` entry in the test and the budget guards the fix from then on. `MUSTER_PERF_STRICT=1` ignores the marks.

<a id="mus-spec-20-1238a"></a>
#### MUS-SPEC-20-1238A: Opening a very long chat reads only its latest rows

- Precondition: A saved chat holds 100,000 timeline items (short questions and answers).
- Action: Open the chat the way the window does when you click it (`chat.timeline` with `select` and `compact`).
- Expected result: The reply holds the newest message. SQLite hands back at most 300 rows from the `timeline` table, and the reply is at most 1 MB when cloned for the window. Before #1245 it read all 100,000 rows (about 21 MB of reply); the window now asks for the latest 300 (`limit: 300`) and the budget is enforced.
- Test: `packages/agent-app/tests/perf-budgets.test.ts::opening a 100,000-item chat reads at most 300 timeline rows and sends at most 1 MB`
- Environment: Node test runner; the real agent service and store on a temporary SQLite profile; an idle fake provider; no network. Rows are counted on node:sqlite statements, bytes with `v8.serialize` as a stand-in for Electron's structured clone.
- Known gaps: Measure: rows and bytes, not time or memory. The request matches the window's open (`limit: 300`). Scrolling up to load older rows is not covered here.
- Evidence: local; cd packages/agent-app && node --max-old-space-size=1536 --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/chat-open-tail.test.ts tests/perf-budgets.test.ts; exit 0; 6 passed, 0 failed, 0 skipped; commit 6bb95b08a4f595740889aa3c4e5c96d38388da7b

<a id="mus-spec-20-1238b"></a>
#### MUS-SPEC-20-1238B: A streaming reply sends only what is new

- Precondition: A fake provider streams a reply of 3,000 tokens in 60 batches of 50, waiting for one window update after each batch.
- Action: Send a message and let the reply finish.
- Expected result: The saved reply equals the streamed text. Everything main sends to the window during the stream (through the encoder main uses, #1229), except full snapshots, averages at most 32 bytes per token. Before #1229 each update resent the whole reply (about 150 bytes per token, growing with the reply); with appends it is about 13.
- Test: `packages/agent-app/tests/perf-budgets.test.ts::streaming a 3,000-token reply sends at most 32 bytes to the window per token`
- Environment: Node test runner; the real agent service on a temporary SQLite profile; fake provider; no network. Bytes are the JSON size of each event. The batches are counted, not timed.
- Known gaps: Measure: bytes per token. Full snapshots are excluded (they are a separate cost); SQLite write volume is not measured.
- Evidence: UNVERIFIED

<a id="mus-spec-20-1238c"></a>
#### MUS-SPEC-20-1238C: Streaming prose does not re-parse the finished part

- Precondition: A 4,000-word reply of headings, paragraphs and lists, with no code.
- Action: Feed it to the window's markdown block splitter in 50 growing updates, as a stream does.
- Expected result: The final tree equals a full parse of the finished reply, and the parser reads at most 3 characters in total per character of the reply. Before #1237 it re-parsed the whole reply on each update (about 25 characters per character).
- Test: `packages/agent-app/tests/perf-budgets.test.ts::streaming a 4,000-word prose reply parses at most 3 characters of markdown per character of the reply`
- Environment: Node test runner; the real `createMarkdownSplitter` over remark-parse with GFM; no network.
- Known gaps: Measure: characters handed to the parser. Rendering and React work after the parse are not counted.
- Evidence: UNVERIFIED

### Streaming replies cross to the window as appends (#1229)

<a id="mus-spec-20-1229a"></a>
#### MUS-SPEC-20-1229A: A long streamed reply is sent to the window about once, not once per update

- Precondition: A chat is open in the window. A provider streams a 20,000-word reply (with accented letters, CJK text and emoji) in 100 chunks, each more than 33 ms apart, so each chunk is its own timeline update.
- Action: Each timeline update goes through the main-process encoder (what `main/index.ts` hands to the window) into the window's timeline copy.
- Expected result: The bytes sent over all updates are at most twice the reply's own size (before the change: 12.52 MB for a 0.24 MB reply; after: 0.28 MB). The reply text in the window equals the stored text exactly, and every row in the window deeply equals durable history.
- Test: `packages/agent-app/tests/stream-reply-deltas.test.ts::streaming a 20k-word reply sends at most twice its size to the window, and the final text is identical`
- Environment: Node 24 test runner, Linux x64 (8 cores); the real agent runtime with a fixture provider and a temporary data folder; `v8.serialize` stands in for Electron's structured clone. Limits are byte counts, so they do not depend on the machine.
- Known gaps: Measures bytes, not frame time. The runtime still reads the whole streaming row from SQLite and rewrites its text once per update (store.ts `timelineChanges` and `updateItem`); only the copy to the window shrinks.
- Evidence: local; cd packages/agent-app && node --max-old-space-size=1536 --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/stream-reply-deltas.test.ts (Linux x64, Node 24.13.0); exit 0; 3 passed, 0 failed, 0 skipped; commit 8a24f99123c8d6389e2f9f84974546a84d7dd5cb

<a id="mus-spec-20-1229b"></a>
#### MUS-SPEC-20-1229B: A missed append resyncs that message only

- Precondition: The window holds part of a streaming reply.
- Action: One append is lost, then the next append arrives; the window reads that message again; a later append overlaps what the read returned.
- Expected result: The window asks for the one message (not the whole chat), keeps its last good text instead of guessing, keeps the rest of the chat in step, and after the resync and the overlapping append holds the exact text and the final status.
- Test: `packages/agent-app/tests/stream-reply-deltas.test.ts::a missing or mismatched append asks for that message again, and the resync restores the exact text`
- Environment: Node 24 test runner; encoder and timeline copy only; no app launch.
- Known gaps: The lost append is simulated; the real causes are a hidden window (events are not sent) or a reload.
- Evidence: local; cd packages/agent-app && node --max-old-space-size=1536 --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/stream-reply-deltas.test.ts (Linux x64, Node 24.13.0); exit 0; 3 passed, 0 failed, 0 skipped; commit 8a24f99123c8d6389e2f9f84974546a84d7dd5cb

<a id="mus-spec-20-1229c"></a>
#### MUS-SPEC-20-1229C: Anything that is not a pure append is sent whole

- Precondition: The main-process encoder has sent some rows.
- Action: Send a row the window has not seen, a row whose earlier text changed (for example a redaction), the same row after a window reload, tool rows, and a row after it settled.
- Expected result: Each of these goes as the whole row. The event that other listeners in main see (phones, notifications) still has the whole text.
- Test: `packages/agent-app/tests/stream-reply-deltas.test.ts::text that is not a pure append, a reloaded window and a finished row are sent whole`
- Environment: Node 24 test runner; encoder only; no app launch.
- Known gaps: None known.
- Evidence: local; cd packages/agent-app && node --max-old-space-size=1536 --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/stream-reply-deltas.test.ts (Linux x64, Node 24.13.0); exit 0; 3 passed, 0 failed, 0 skipped; commit 8a24f99123c8d6389e2f9f84974546a84d7dd5cb

<a id="mus-spec-20-1229d"></a>
#### MUS-SPEC-20-1229D: The app store reads one message, not the history, to fix a gap

- Precondition: Chat "one" is open in the store with a fake app bridge.
- Action: A streaming reply arrives as a whole row, then an append, then an append that starts past the text the window holds.
- Expected result: Of the timeline commands, the store calls only `chat.timelineItem`, once (no `chat.timeline` or `chat.timelineSince`), and then shows the message's stored text.
- Test: `packages/agent-app/tests/store-selectors.tsx::an append that does not fit reads that one message again, not the whole chat`
- Environment: DOM suite (linkedom) with the real store and a fake bridge; no network.
- Known gaps: Does not run against the real runtime.
- Evidence: UNVERIFIED: Recheck against the committed revision in CI.

### Typing and streaming in a long chat (#1262)

The long chat has five replies of about 30 KB each (headings, paragraphs, lists, tables and code), about 7,900 elements on screen. Times are budgets on a ratio to the same work in an empty chat, so a slower machine slows both sides. Each side is the lower quartile of its keys or chunks: a busy machine lengthens some of them, never all. Frame times come in 16.7 ms steps, so the budget of 2.5 leaves room for one extra frame. The other cases count work, which does not depend on the machine: size reads made from script (each one forces a style and layout pass when the page changed), and transcript rows that React renders, read from React's commits the way React DevTools reads them.

<a id="mus-spec-20-1262a"></a>
#### MUS-SPEC-20-1262A: Typing in a long chat costs about what it costs in an empty chat

- Precondition: The app shows the empty chat, then the long chat. The composer has focus.
- Action: Type 20 characters one at a time in each chat, after 3 warm-up keys, waiting for the frame after each key. Each chat is first left until its frames are quiet.
- Expected result: The long chat has more than 6,000 elements. The lower-quartile time from a key to the end of its frame in the long chat is at most 2.5 times that of the empty chat. Measured locally on the parent commit: 73 to 93 ms against 16 to 17 ms (ratio 4.3 to 5.7). After: 16 to 20 ms against 17 ms, and at most ratio 1.9 with four CPU cores kept busy.
- Test: `packages/agent-app/tests/long-chat-layout-1262.browser.tsx::typing in a long chat costs about what it costs in an empty chat`
- Environment: Headless Chrome driven over CDP by `tests/run-long-chat-layout-1262.mjs`; the whole app (`App`) with its real stylesheet at 1320 by 800, dark theme, against a fake bridge with synthetic chats; no network.
- Known gaps: Measure: wall time, as a ratio. Keys are typed by setting the field's value and sending an input event, not with the operating system's keyboard or an input method. Headless Chrome stands in for the packaged Electron window.
- Evidence: local; cd packages/agent-app && CHROME_PATH=google-chrome node tests/run-long-chat-layout-1262.mjs; exit 0; 5 passed, 0 failed, 0 skipped; commit 9c94cee06e3b32edcbc3ce00e072cfe65965cdfe

<a id="mus-spec-20-1262b"></a>
#### MUS-SPEC-20-1262B: A key in the composer reads no sizes from the page

- Precondition: The long chat is open and the composer has focus.
- Action: Type 10 characters one at a time, counting calls to `scrollHeight` and `getComputedStyle` from the key to the end of its frame.
- Expected result: No key reads a size. The composer grows with its text in CSS (`field-sizing: content`) between its minimum and maximum height. Before the fix each key read 2 (the composer measured itself: computed style, then height 0 and `scrollHeight`).
- Test: `packages/agent-app/tests/long-chat-layout-1262.browser.tsx::a key typed in the composer reads no sizes from the page`
- Environment: Headless Chrome driven over CDP by `tests/run-long-chat-layout-1262.mjs`; the whole app (`App`) with its real stylesheet at 1320 by 800, dark theme, against a fake bridge with synthetic chats; no network.
- Known gaps: Only `scrollHeight` and `getComputedStyle` are counted; other layout reads such as `getBoundingClientRect` are not. Where CSS cannot size the field, the composer still measures itself.
- Evidence: local; cd packages/agent-app && CHROME_PATH=google-chrome node tests/run-long-chat-layout-1262.mjs; exit 0; 5 passed, 0 failed, 0 skipped; commit 9c94cee06e3b32edcbc3ce00e072cfe65965cdfe

<a id="mus-spec-20-1262c"></a>
#### MUS-SPEC-20-1262C: A streamed chunk in a long chat costs about what it costs in an empty chat

- Precondition: A chat with no rows and a chat with the five long replies. Each is marked running.
- Action: Stream a reply of 20 growing chunks into each chat, as the runtime patches a running turn, waiting for the frame after each chunk. Each chat is first left until its frames are quiet.
- Expected result: The lower-quartile time from a chunk to the end of its frame in the long chat is at most 2.5 times that of the empty chat. Measured locally on the parent commit: 79 to 85 ms against 21 to 24 ms (ratio 3.4 to 3.7). After: 17 to 22 ms against 18 to 21 ms.
- Test: `packages/agent-app/tests/long-chat-layout-1262.browser.tsx::a streamed chunk in a long chat costs about what it costs in an empty chat`
- Environment: Headless Chrome driven over CDP by `tests/run-long-chat-layout-1262.mjs`; the whole app (`App`) with its real stylesheet at 1320 by 800, dark theme, against a fake bridge with synthetic chats; no network.
- Known gaps: Measure: wall time, as a ratio. It does not cover the cost of parsing the growing reply or of sending it to the window, which grow with the reply, not with the chat.
- Evidence: local; cd packages/agent-app && CHROME_PATH=google-chrome node tests/run-long-chat-layout-1262.mjs; exit 0; 5 passed, 0 failed, 0 skipped; commit 9c94cee06e3b32edcbc3ce00e072cfe65965cdfe

<a id="mus-spec-20-1262d"></a>
#### MUS-SPEC-20-1262D: Keeping a streaming reply in view reads the transcript height at most twice per chunk

- Precondition: The long chat is open at the bottom and marked running.
- Action: Stream 20 chunks. For each chunk after the first two, count reads of the transcript's `scrollHeight` made outside scroll events, up to the next chunk.
- Expected result: The transcript is still at the bottom after the last chunk. The reads total at most two per chunk. Before the fix the scroll-to-row loop re-read it from its frame loop until the row held still: 59 reads for 18 chunks, up to 4 per chunk. After: 29 reads, both reads of a chunk in the same commit.
- Test: `packages/agent-app/tests/long-chat-layout-1262.browser.tsx::keeping a streaming reply in view reads the transcript height at most twice per chunk`
- Environment: Headless Chrome driven over CDP by `tests/run-long-chat-layout-1262.mjs`; the whole app (`App`) with its real stylesheet at 1320 by 800, dark theme, against a fake bridge with synthetic chats; no network.
- Known gaps: Reads made inside scroll events (the list library's own scroll handler and the reading-position check) are not counted.
- Evidence: local; cd packages/agent-app && CHROME_PATH=google-chrome node tests/run-long-chat-layout-1262.mjs; exit 0; 5 passed, 0 failed, 0 skipped; commit 9c94cee06e3b32edcbc3ce00e072cfe65965cdfe

<a id="mus-spec-20-1262e"></a>
#### MUS-SPEC-20-1262E: A streamed chunk renders only the row that grew

- Precondition: The long chat is open with at least 8 rows mounted and marked running.
- Action: Stream 12 chunks and count, for each chunk after the first two, the transcript rows (each row's error boundary) that React rendered.
- Expected result: No chunk renders more than one row. Before the fix every mounted row's boundary rendered on every commit: 44 to 55 row renders per chunk with 11 rows mounted.
- Test: `packages/agent-app/tests/long-chat-layout-1262.browser.tsx::a streamed chunk re-renders only the row that grew`
- Environment: Headless Chrome driven over CDP by `tests/run-long-chat-layout-1262.mjs`; the whole app (`App`) with its real stylesheet at 1320 by 800, dark theme, against a fake bridge with synthetic chats; no network.
- Known gaps: Counts rows only; other parts of the chat screen that render on each chunk are not limited here.
- Evidence: local; cd packages/agent-app && CHROME_PATH=google-chrome node tests/run-long-chat-layout-1262.mjs; exit 0; 5 passed, 0 failed, 0 skipped; commit 9c94cee06e3b32edcbc3ce00e072cfe65965cdfe
### Backups and browser caches stay small (#1216, #1218)

<a id="mus-spec-20-1216a"></a>
#### MUS-SPEC-20-1216A: Backups take little disk: each database is stored compressed, and the manifest records both sizes

- Precondition: A data folder with two databases (one in WAL mode) of compressible rows.
- Action: Take a manual backup and read its folder and manifest.
- Expected result: Each database is stored once, as `<name>.sqlite.zst` (0600), with no uncompressed copy. Each manifest entry has `compression: "zstd"`, `storedBytes` equal to the file size, and `bytes` and `sha256` of the database it decompresses to. The backup's stored size is under a third of its database size. The decompressed database opens and holds the live rows.
- Test: `packages/agent-app/tests/backups-compress-1216.test.ts::a backup is stored compressed and its manifest records the database hash and both sizes`
- Environment: Node test runner, temporary data folder, small fixture databases.
- Known gaps: Measured once by hand on a real 1.45 GB chat database (7.5x smaller); the test uses a small fixture.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/backups-compress-1216.test.ts; exit 0; 6 passed, 0 failed, 0 skipped; commit 1df7206ef944417fed795c8b448db8c33b8c3261

<a id="mus-spec-20-1216b"></a>
#### MUS-SPEC-20-1216B: Compressed and older uncompressed backups both verify and restore

- Precondition: An uncompressed backup in the old format, then a change, then a compressed backup, then another change.
- Action: Verify both. Stage and apply the compressed one, then the old one. Then damage the compressed file and verify it again.
- Expected result: Both verify. Each restore puts back exactly the rows that backup holds. The damaged compressed backup is refused as changed after it was made.
- Test: `packages/agent-app/tests/backups-compress-1216.test.ts::compressed and older uncompressed backups both verify, and a restore of either puts the same data back`
- Environment: Node test runner, temporary data folder; the restore is applied the way the app applies it at start.
- Known gaps: A restore staged by an older version is applied from the backup folder; that path only reads uncompressed backups, which is what an older version could stage.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/backups-compress-1216.test.ts; exit 0; 6 passed, 0 failed, 0 skipped; commit 1df7206ef944417fed795c8b448db8c33b8c3261

<a id="mus-spec-20-1216c"></a>
#### MUS-SPEC-20-1216C: A scheduled backup is skipped when nothing changed

- Precondition: A data folder with two databases and one backup.
- Action: Run scheduled backups with nothing changed, after a change to either database, and after the newest backup lost a file; run a manual backup with nothing changed; run the schedule through the backups domain.
- Expected result: Nothing changed: no backup is made. A changed database, a lost stored file or a manual run: a backup is made. Through the domain, the skipped run sets `lastCheckedAt`, adds no backup, and the next run is one interval after the check.
- Test: `packages/agent-app/tests/backups-compress-1216.test.ts::a scheduled backup is skipped when nothing changed, and a change or a manual backup always makes one`
- Environment: Node test runner, temporary data folder, a fake clock for the domain timer.
- Known gaps: The signal is the sha256 of a fresh snapshot, so an unchanged run still takes the snapshot and compresses it before throwing it away.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/backups-compress-1216.test.ts; exit 0; 6 passed, 0 failed, 0 skipped; commit 1df7206ef944417fed795c8b448db8c33b8c3261

<a id="mus-spec-20-1216d"></a>
#### MUS-SPEC-20-1216D: Older backups are compressed in the background, safely

- Precondition: Data folders with old-format uncompressed backups.
- Action: Compress them, stopping once after each step (compressed copy written, copy checked and renamed, manifest written), then run again. Also run it on a backup whose original no longer matches its manifest, on one staged for a restore by an older version, and through the domain's delayed start.
- Expected result: After every stop the backup verifies. The next run leaves only `manifest.json` and `.zst` files, all verifying, and smaller than before. A backup that does not match is left uncompressed. A backup staged by an older version is left alone. The domain compresses old backups after its start delay without a second schedule timer when there are none.
- Test: `packages/agent-app/tests/backups-compress-1216.test.ts::older uncompressed backups are compressed in the background, and an interruption at any step keeps a backup that verifies`
- Environment: Node test runner, temporary data folders; a stop is a thrown error between steps, with no clean-up code run.
- Known gaps: A real power cut between writing a file and its rename is not simulated; the files are flushed with fsync before each rename.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/backups-compress-1216.test.ts; exit 0; 6 passed, 0 failed, 0 skipped; commit 1df7206ef944417fed795c8b448db8c33b8c3261

<a id="mus-spec-20-1216e"></a>
#### MUS-SPEC-20-1216E: Taking a backup does not block the app

- Precondition: A data folder with a database of more than 10 MB.
- Action: Take a backup while a 1 ms timer counts its turns and the longest gap between them.
- Expected result: The timer fires at least 5 times during the backup and the longest gap is under 150 ms. Before, the copy ran as one synchronous call and the timer could not fire at all.
- Test: `packages/agent-app/tests/backups-compress-1216.test.ts::taking a backup keeps the event loop turning`
- Environment: Node test runner on the machine that runs the suite; the timing bound is generous for shared CI machines.
- Known gaps: Checking a backup before a restore still runs SQLite's integrity check on the main thread; that is a rare, user-started step.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/backups-compress-1216.test.ts; exit 0; 6 passed, 0 failed, 0 skipped; commit 1df7206ef944417fed795c8b448db8c33b8c3261

<a id="mus-spec-20-1216f"></a>
#### MUS-SPEC-20-1216F: Older backups are compressed only with enough free disk

- Precondition: A data folder with an old-format uncompressed backup.
- Action: Compress older backups with a free-space reading below the floor (1 GiB plus a quarter of the backup's uncompressed databases, since every compressed copy is written before any original is removed), then with one above it, then with a free-space reading that fails.
- Expected result: Below the floor the backup is reported as skipped, not failed, and its files and manifest are byte for byte as they were. Above the floor the same backup is compressed. A failed reading skips it too.
- Test: `packages/agent-app/tests/backups-compress-1216.test.ts::an older backup is compressed only when there is enough free disk, and is left as it was otherwise`
- Environment: Node test runner, temporary data folder; free space comes from an injected function, the app reads it with statfs on the backup folder.
- Known gaps: Free space is read once per backup, before it is compressed; a disk filled by something else during that backup is not watched.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/backups-compress-1216.test.ts; exit 0; 6 passed, 0 failed, 0 skipped; commit 1df7206ef944417fed795c8b448db8c33b8c3261

<a id="mus-spec-20-1216g"></a>
#### MUS-SPEC-20-1216G: Stopping the runtime waits for a running backup and leaves the data folder alone

- Precondition: A data folder with a database of more than 10 MB, so a backup takes a while. The backups domain runs on a fake clock.
- Action: Let the scheduled backup start, queue a retention change behind it, then stop the domain and await its dispose.
- Expected result: dispose returns a promise that resolves only once the running backup has finished. The queued retention never starts. After that, no file in the data folder is created, changed or removed for 500 ms, no change event is sent, no timer is armed, and a new backup is refused as stopping. The finished backup is kept and verifies, and the backup folder can be removed without retries.
- Test: `packages/agent-app/tests/backups-compress-1216.test.ts::stopping the runtime waits for a running backup, starts no queued work, and nothing writes to the data folder after`
- Environment: Node test runner, temporary data folder, fake backup clock.
- Known gaps: A backup that hangs on I/O also holds up stopping; there is no time limit on that wait.
- Evidence: UNVERIFIED

<a id="mus-spec-20-1218a"></a>
#### MUS-SPEC-20-1218A: Built-in browser caches are kept under a limit

- Precondition: Measured sizes for built-in browser partitions and other partitions, some over and some at the limit.
- Action: Plan which caches to clear.
- Expected result: Only the HTTP cache (`Cache`) and code cache (`Code Cache`) of `muster-browser-*` partitions over their limit are planned. A cache exactly at its limit, every other partition, and every other folder (cookies, storage, IndexedDB, service workers) are never planned.
- Test: `packages/agent-app/tests/browser-cache-1218.test.ts::only over-limit HTTP and code caches of built-in browser partitions are planned for clearing`
- Environment: Node test runner; pure function, no Electron.
- Known gaps: The HTTP cache is also capped live by Chromium through the disk cache size switch; the code cache has no live cap, so it can grow past its limit until the next start.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/browser-cache-1218.test.ts; exit 0; 2 passed, 0 failed, 0 skipped; commit ba0dac59534023113e97a1fe17f86b0cd2050a35

<a id="mus-spec-20-1218b"></a>
#### MUS-SPEC-20-1218B: A cache over its limit is cleared at the next start, and nothing else is touched

- Precondition: A user data folder with a built-in browser partition holding an over-limit HTTP cache and code cache, cookies, local storage, IndexedDB and service worker data, and another partition with a large cache.
- Action: Measure and mark, then apply the mark as the app does at start, then empty the trash. Then apply a forged mark that names other folders and paths outside the partitions.
- Expected result: Only the two cache folders of the built-in partition are moved away and then deleted. Everything else is byte-for-byte as it was. The mark is gone after it is applied. A forged mark moves nothing.
- Test: `packages/agent-app/tests/browser-cache-1218.test.ts::a marked cache is moved away at the next start before any session opens, and cookies and storage stay`
- Environment: Node test runner, temporary folders, small limits passed in; no Electron.
- Known gaps: The trim runs at the next start, not while a session is open, so a cache can stay over its limit until then.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/browser-cache-1218.test.ts; exit 0; 2 passed, 0 failed, 0 skipped; commit ba0dac59534023113e97a1fe17f86b0cd2050a35

### A Claude chat never waits long for an MCP server (#1362)

<a id="mus-spec-20-1362a"></a>
#### MUS-SPEC-20-1362A: A dead MCP server does not hold a Claude Code turn

- Precondition: The user's Claude Code config lists a stdio MCP server that never answers `initialize`. The chat also has one of Muster's own tool servers, which answers at once. The chat runs on a router model through Claude Code.
- Action: Send the first message of the chat.
- Expected result: The first text of the reply arrives in under 8 seconds (it took about 30 seconds before). Muster's own server is connected before the first request, so its tools are there on the first turn. The dead server is left pending and keeps starting in the background.
- Test: `packages/agent-app/tests/claude-mcp-startup-1362.test.ts::#1362 a Claude Code turn shows first text within 8 s although a user MCP server never answers, and Muster's own server is loaded`
- Environment: Node test runner; real Claude Code adapter and processes; a stand-in `claude` that waits for MCP servers the way Claude Code 2.1.358 was measured to; a fake router on 127.0.0.1. `MUSTER_TEST_CLAUDE_BIN` runs the same test against the real Claude Code CLI.
- Known gaps: The test drives the Claude Code adapter, not the whole agent service. In CI the stand-in models Claude Code's wait; the real CLI runs only where `MUSTER_TEST_CLAUDE_BIN` is set. A user who sets `CLAUDE_CODE_MCP_STARTUP_WAIT_MS` or `MCP_TIMEOUT` themselves keeps their own wait.
- Evidence: UNVERIFIED

<a id="mus-spec-20-1362b"></a>
#### MUS-SPEC-20-1362B: A server that timed out once is not waited for again

- Precondition: The same setup. The first turn has run, and Claude Code reported the dead server as pending.
- Action: Start Claude Code again for the same chat (the resume path, as after a restart of the process).
- Expected result: The new start resumes the same session and the first text arrives in under 4 seconds. Muster's own server is still connected before the first request.
- Test: `packages/agent-app/tests/claude-mcp-startup-1362.test.ts::#1362 a later Claude Code start in the same app session does not wait again for a server that timed out`
- Environment: Node test runner; as for MUS-SPEC-20-1362A.
- Known gaps: The list of slow servers lives for the app session only. A server that was slow once still gets a short wait of about 1 second on each later start, not none.
- Evidence: UNVERIFIED

<a id="mus-spec-20-1362c"></a>
#### MUS-SPEC-20-1362C: A later turn uses the Claude Code process that is already running

- Precondition: A chat on a router model through Claude Code, with the same dead MCP server in the user's config. The first turn has finished.
- Action: Send a second message in the same chat with the same settings.
- Expected result: Claude Code is not started again. The process the first turn started answers the second turn in the same session, and its first text arrives in under 4 seconds.
- Test: `packages/agent-app/tests/claude-mcp-startup-1362.test.ts::#1362 the second turn of a chat streams into the Claude Code process that is already running`
- Environment: Node test runner; as for MUS-SPEC-20-1362A. Starts are counted through the adapter's own spawn.
- Known gaps: A kept process waits up to 10 minutes for the next turn, and at most 4 are kept at once (the oldest goes first); after that the next turn resumes in a new process. The test drives the adapter, not the whole agent service.
- Evidence: UNVERIFIED

<a id="mus-spec-20-1362d"></a>
#### MUS-SPEC-20-1362D: A change Claude Code cannot take while running starts it again, and the chat goes on

- Precondition: A chat whose Claude Code process is kept between turns.
- Action: Change the permission mode, then the effort, then the model, sending a message after each. Send one more with the same settings. Stop a long turn, then send a message. Then end the kept process from outside and send a message.
- Expected result: Each change of setting, the turn after Stop and the turn after the process ended each start Claude Code again, and each new start resumes the same session. The message with unchanged settings reuses the running process. Every turn except the stopped one completes.
- Test: `packages/agent-app/tests/claude-mcp-startup-1362.test.ts::#1362 a changed setting, a stopped turn or an exited process starts Claude Code again, and it resumes the session`
- Environment: Node test runner; as for MUS-SPEC-20-1362A.
- Known gaps: Stop ends the process instead of interrupting the turn inside it, so the turn after Stop pays the start-up again. A change of instructions, tool servers or environment also starts Claude Code again; the test checks only permission mode, effort and model.
- Evidence: UNVERIFIED

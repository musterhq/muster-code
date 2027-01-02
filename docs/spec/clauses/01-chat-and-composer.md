# MUS-SPEC-01: Chat and composer

A chat is one conversation with an agent about one folder or worktree. The composer is where the user writes to it.

What the user can do:
- start a chat in a folder, a new worktree or a Project; name, rename, pin, archive, delete, fork and export it;
- write a message with attachments (files, images, sketches), mentions and slash commands, and pick the model, reasoning effort and access mode;
- search chats, move back and forward through them, and import conversations from other tools.

Boundaries:
- How a turn runs once sent is clause [02](02-turns-streaming-and-queue.md). Model choice is clause [03](03-providers-models-and-accounts.md). Access modes are clause [05](05-access-modes-and-approvals.md).
- The composer never loses a draft: a failed send, a restart or switching chats keeps it.

## Acceptance cases

| Case | What the assertions check | Test |
|---|---|---|
| [MUS-SPEC-01-1369A](01-chat-and-composer.md#mus-spec-01-1369a) | After a New chat send with an image is accepted, the new chat's composer shows no attachment tile, though it mounted and listed the still-staged image before the send landed. | [`an image sent from New chat is gone from the new chat composer once the send is accepted`](../../../packages/agent-app/tests/new-chat-attachments-1369-dom.tsx) |
| [MUS-SPEC-01-1369B](01-chat-and-composer.md#mus-spec-01-1369b) | When that send fails, the runtime keeps the image staged and the new chat's composer still shows its one tile. | [`an image from a New chat send that fails stays in the new chat composer`](../../../packages/agent-app/tests/new-chat-attachments-1369-dom.tsx) |
| [MUS-SPEC-01-1275A](01-chat-and-composer.md#mus-spec-01-1275a) | The draft lists the active project agents under "Project agents", above Files, and the typed name filters them. | [`a fresh New chat draft in a project lists the project agents in the @ menu, above its files`](../../../packages/agent-app/tests/new-chat-agents-1275-dom.tsx) |
| [MUS-SPEC-01-1275B](01-chat-and-composer.md#mus-spec-01-1275b) | Picking an agent and sending creates the project chat, sends one team message to that agent with the typed text, sends no plain chat message, and opens the chat. | [`picking an agent in the New chat draft and sending makes the project chat and sends a team message to that agent`](../../../packages/agent-app/tests/new-chat-agents-1275-dom.tsx) |
| [MUS-SPEC-01-1372A](01-chat-and-composer.md#mus-spec-01-1372a) | In a New chat aimed at the shop-demo folder (no Project), @ lists "Agents": Mira and code-reviewer (the archived agent is left out), above Files, and no Project agents; "@rev" filters to code-reviewer; picking it writes "@agent-code-reviewer ". | [`#1372 the New chat @ menu lists the user's agents and the folder's Claude Code agent types outside a Project`](../../../packages/agent-app/tests/agent-mentions-1372-dom.tsx) |
| [MUS-SPEC-01-1372B](01-chat-and-composer.md#mus-spec-01-1372b) | Picking Mira writes "@Mira "; sending "@Mira check the shop checkout flow" makes one chat.send to the chat mira with that text, no chat.create and no team message; Mira opens and the draft closes. | [`#1372 picking one of the user's agents in New chat outside a Project and sending starts that agent with the message`](../../../packages/agent-app/tests/agent-mentions-1372-dom.tsx) |
| [MUS-SPEC-01-1372C](01-chat-and-composer.md#mus-spec-01-1372c) | In a folder chat, @ lists Agents Mira and code-reviewer and no Project agents; picking Mira and sending "@Mira summarise this chat" sends exactly that to mira and opens it. | [`#1372 a folder chat's @ menu lists the user's agents and the folder's Claude Code agent types, and a picked agent gets the message`](../../../packages/agent-app/tests/agent-mentions-1372-dom.tsx) |
| [MUS-SPEC-01-1372D](01-chat-and-composer.md#mus-spec-01-1372d) | In a Project chat, @ lists Project agents (Lead) above Agents (Mira and the project folder's planner). | [`#1372 a Project chat's @ menu keeps its Project agents and also lists the user's agents and the folder's agent types`](../../../packages/agent-app/tests/agent-mentions-1372-dom.tsx) |
| [MUS-SPEC-01-978A](01-chat-and-composer.md#mus-spec-01-978a) | System scrollbars preserve alignment. | [`a reserved scrollbar keeps the reply aligned with the draft`](../../../packages/agent-app/tests/finishing-919.browser.tsx) |
| [MUS-SPEC-01-974A](01-chat-and-composer.md#mus-spec-01-974a) | Refresh the checkout warning as runs settle. | [`the checkout warning follows the current run and waits for confirmation when the checkout becomes free`](../../../packages/agent-app/tests/finishing-919.browser.tsx) |
| [MUS-SPEC-01-950A](01-chat-and-composer.md#mus-spec-01-950a) | A split header keeps its title and primary actions. | [`compact headers prioritize the title while keeping the conversation menu`](../../../packages/agent-app/tests/finishing-919.browser.tsx) |
| [MUS-SPEC-01-928A](01-chat-and-composer.md#mus-spec-01-928a) | Every provider run uses the original directory; its file survives; cleanup does not offer that directory while a fork still uses it. | [`editing a scratch chat keeps its workspace through follow-ups, retry, nested forks and restart`](../../../packages/agent-app/tests/fork-edit.test.ts) |
| [MUS-SPEC-01-928B](01-chat-and-composer.md#mus-spec-01-928b) | Every provider run uses the selected checkout; the edited conversation retains the folder binding. | [`folder-backed edits and follow-ups stay in the selected checkout`](../../../packages/agent-app/tests/fork-edit.test.ts) |
| [MUS-SPEC-01-938A](01-chat-and-composer.md#mus-spec-01-938a) | The transcript follows the composer at wide and split widths without losing the draft. | [`the chat and composer share a reading column as the workspace resizes`](../../../packages/agent-app/tests/finishing-919.browser.tsx) |
| [MUS-SPEC-01-95A](01-chat-and-composer.md#mus-spec-01-95a) | An imported Codex chat and an imported Claude Code chat each record the model and provider their own session ran, in the import note. | [`an imported chat records the model and provider its own session ran`](../../../packages/agent-app/tests/conversation-import.test.ts) |
| [MUS-SPEC-01-95B](01-chat-and-composer.md#mus-spec-01-95b) | The imported-chat header chip reads only "From <source>"; its tooltip names the session model and provider, with no control to change them. | [`the imported chat note shows the session model and provider read-only`](../../../packages/agent-app/tests/import-origin-dom.tsx) |
| [MUS-SPEC-01-554A](01-chat-and-composer.md#mus-spec-01-554a) | The message box has `dir="auto"`, so it follows the direction of what is typed (the draft here is Arabic). | [`the message field follows the direction of what is typed`](../../../packages/agent-app/tests/composer-rtl-dom.tsx) |
| [MUS-SPEC-01-554B](01-chat-and-composer.md#mus-spec-01-554b) | Every chat title in the sidebar has `dir="auto"`, including an Arabic title. | [`sidebar chat titles follow their own text direction`](../../../packages/agent-app/tests/composer-rtl-dom.tsx) |
| [MUS-SPEC-01-554C](01-chat-and-composer.md#mus-spec-01-554c) | Each of your messages in the transcript has `dir="auto"`, for an Arabic message and an English one. | [`each user message takes its text direction from its own first strong character`](../../../packages/agent-app/tests/chat-rtl-dom.tsx) |
| [MUS-SPEC-01-554D](01-chat-and-composer.md#mus-spec-01-554d) | In an Arabic reply, the paragraph, the list and each list item have `dir="auto"`. | [`paragraphs and list items in a reply take their own text direction`](../../../packages/agent-app/tests/chat-rtl-dom.tsx) |
| [MUS-SPEC-01-555A](01-chat-and-composer.md#mus-spec-01-555a) | After a send finishes, the chip that was sent is gone from the composer, and a chip added while the send was in flight is still there. | [`a context chip added while a send is in flight is kept, and only the sent chip is cleared`](../../../packages/agent-app/tests/composer-inflight-chips-dom.tsx) |
| [MUS-SPEC-01-560A](01-chat-and-composer.md#mus-spec-01-560a) | Enter pressed to confirm an IME composition (or the key that follows it) leaves the search palette open and screen unchanged; a plain Enter opens the row. | [`Enter that confirms an IME composition does not open the highlighted search row`](../../../packages/agent-app/tests/ime-enter-dom.tsx) |
| [MUS-SPEC-01-560B](01-chat-and-composer.md#mus-spec-01-560b) | Search highlight ranges cover a whole emoji, merge adjacent emoji, and never split a surrogate pair. | [`fuzzyMatch ranges never cut an emoji in half`](../../../packages/agent-app/tests/spotlight-model.test.ts) |
| [MUS-SPEC-01-599A](01-chat-and-composer.md#mus-spec-01-599a) | In a reply, single newlines in prose, list items and quotes become line breaks; blank lines still split paragraphs; bold is kept; an explicit break is not doubled; code blocks and table rows get no breaks. Both when animated and not. | [`a single newline in assistant prose, lists and quotes shows as a line break`](../../../packages/agent-app/tests/markdown-breaks-dom.tsx) |
| [MUS-SPEC-01-599B](01-chat-and-composer.md#mus-spec-01-599b) | A streamed reply that adds lines one at a time keeps a break for each and fades in only the new lines. | [`streamed text that arrives on a new line still fades in with its line break`](../../../packages/agent-app/tests/markdown-breaks-dom.tsx) |
| [MUS-SPEC-01-670A](01-chat-and-composer.md#mus-spec-01-670a) | Clicking Clone a repository on the folder step closes the guide for the clone sheet and starts no interval timer. | [`cloning from the setup guide hands back through the clone sheet and leaves no background poll`](../../../packages/agent-app/tests/setup-clone-handoff-dom.tsx) |
| [MUS-SPEC-01-670B](01-chat-and-composer.md#mus-spec-01-670b) | After the clone sheet is closed without a clone, a folder that arrives in a later snapshot leaves the setup guide closed after more than a second. | [`a folder added later does not reopen the setup guide after an abandoned clone`](../../../packages/agent-app/tests/setup-clone-handoff-dom.tsx) |
| [MUS-SPEC-01-569A](01-chat-and-composer.md#mus-spec-01-569a) | Searching "checklist" in a message holding "İzmir" returns a highlight range that covers "checklist". | [`the index returns a correct highlight for such a message`](../../../packages/agent-app/tests/chat-search-casefold.test.ts) |
| [MUS-SPEC-01-569B](01-chat-and-composer.md#mus-spec-01-569b) | In "İİİİ İstanbul deploy notes" the one highlight covers "deploy". | [`a snippet after a dotted capital I highlights the matched word itself`](../../../packages/agent-app/tests/chat-search-casefold.test.ts) |
| [MUS-SPEC-01-569C](01-chat-and-composer.md#mus-spec-01-569c) | In a 200-"İ" message the snippet window holds "needle" and the highlight covers it. | [`a long message: the window is centred on the match, not shifted by earlier dotted capitals`](../../../packages/agent-app/tests/chat-search-casefold.test.ts) |
| [MUS-SPEC-01-403A](01-chat-and-composer.md#mus-spec-01-403a) | Generated titles keep question marks, exclamation marks, periods, colons, slashes, hashes and quotation marks through send and completion. | [`sending a first message keeps punctuation in its generated sidebar title`](../../../packages/agent-app/tests/sidebar-chrome-403-dom.tsx) |
| [MUS-SPEC-01-403B](01-chat-and-composer.md#mus-spec-01-403b) | New chat remembers the last selected project folder, avoids broad home folders and submits in the displayed folder. | [`New chat returns to the last project after a folderless or Documents chat`](../../../packages/agent-app/tests/sidebar-chrome-403-dom.tsx) |
| [MUS-SPEC-01-403C](01-chat-and-composer.md#mus-spec-01-403c) | A single turn leaves no stray minimap dash; multi-turn ticks jump to their matching user row and disappear when the conversation shrinks. | [`a one-turn transcript has no lone minimap dash and later turns remain reachable`](../../../packages/agent-app/tests/sidebar-chrome-403-dom.tsx) |
| [MUS-SPEC-01-403D](01-chat-and-composer.md#mus-spec-01-403d) | Duplicate chat names show distinct visible suffix hints, including same-folder chats; unique names stay plain. | [`duplicate sidebar chat names get distinct suffixes without renaming them`](../../../packages/agent-app/tests/sidebar-chrome-403-dom.tsx) |
| [MUS-SPEC-01-792A](01-chat-and-composer.md#mus-spec-01-792a) | A chat with no folder and one plain reply renders no summary card, and `.center` has no `data-summary`, so the transcript and composer keep the full width. | [`a chat with nothing to summarise shows no summary card and reserves no room`](../../../packages/agent-app/tests/summary-card-empty-dom.tsx) |
| [MUS-SPEC-01-792B](01-chat-and-composer.md#mus-spec-01-792b) | When the same chat edits a file, the summary card appears with a Sources section and `.center` gets its `data-summary` layout. | [`the summary card appears once the chat changes a file`](../../../packages/agent-app/tests/summary-card-empty-dom.tsx) |
| [MUS-SPEC-01-840A](01-chat-and-composer.md#mus-spec-01-840a) | Clicking the mic shows the recording state; clicking it again sends the fake recording to `dictation.transcribe`, the words land in the composer, and Enter sends them with `chat.send`. | [`clicking the mic records, the transcript fills the composer, and Enter sends it`](../../../packages/agent-app/tests/composer-dictation-840-dom.tsx) |
| [MUS-SPEC-01-840B](01-chat-and-composer.md#mus-spec-01-840b) | Esc while recording stops the microphone, makes no `dictation.transcribe` call and leaves the draft as it was. | [`Esc while recording cancels and keeps the draft unchanged`](../../../packages/agent-app/tests/composer-dictation-840-dom.tsx) |
| [MUS-SPEC-01-840C](01-chat-and-composer.md#mus-spec-01-840c) | Holding ⌘⇧D records while held and transcribes on release; the words are inserted. | [`holding the dictation shortcut records until the key is released`](../../../packages/agent-app/tests/composer-dictation-840-dom.tsx) |
| [MUS-SPEC-01-840D](01-chat-and-composer.md#mus-spec-01-840d) | When macOS microphone access is denied, the composer says how to turn it on and never opens the microphone. | [`a denied microphone shows how to allow it and records nothing`](../../../packages/agent-app/tests/composer-dictation-840-dom.tsx) |
| [MUS-SPEC-01-840E](01-chat-and-composer.md#mus-spec-01-840e) | While the chat runs, dictated words fill the composer and Enter steers them with `chat.steer`. | [`dictation works in the steer composer while a chat runs`](../../../packages/agent-app/tests/composer-dictation-840-dom.tsx) |
| [MUS-SPEC-01-840F](01-chat-and-composer.md#mus-spec-01-840f) | Settings › Chat shows Dictation; choosing Cloud and saving an endpoint, model and key calls `dictation.config.set`, and the key is not shown back. | [`Settings › Chat chooses the dictation service and saves a cloud key`](../../../packages/agent-app/tests/composer-dictation-840-dom.tsx) |
| [MUS-SPEC-01-840G](01-chat-and-composer.md#mus-spec-01-840g) | The cloud backend posts the audio as a multipart file to `<endpoint>/audio/transcriptions` with the saved key and model, returns the text, and writes no audio to disk or logs. | [`the cloud backend sends the recording to the chosen endpoint and keeps nothing`](../../../packages/agent-app/tests/dictation-840.test.ts) |
| [MUS-SPEC-01-840H](01-chat-and-composer.md#mus-spec-01-840h) | With dictation off or set to an on-device option that is not available, transcribing fails with a clear message and makes no network request. | [`audio never leaves the machine unless a cloud backend is chosen`](../../../packages/agent-app/tests/dictation-840.test.ts) |
| [MUS-SPEC-01-840I](01-chat-and-composer.md#mus-spec-01-840i) | Cloud dictation through a saved OpenAI-compatible connection uses that connection's endpoint and stored key. | [`the cloud backend can use a saved provider connection and its key`](../../../packages/agent-app/tests/dictation-840.test.ts) |
| [MUS-SPEC-01-840J](01-chat-and-composer.md#mus-spec-01-840j) | On macOS, microphone access asks the system once when undecided and returns a System Settings message when denied, without asking. | [`microphone access asks macOS when undecided and explains a denial`](../../../packages/agent-app/tests/microphone-840.test.ts) |
| [MUS-SPEC-01-840K](01-chat-and-composer.md#mus-spec-01-840k) | The window allows a media request only for audio from the app's own page; video, other permissions and other pages are refused. | [`only the app page may open the microphone, and only for audio`](../../../packages/agent-app/tests/microphone-840.test.ts) |
| [MUS-SPEC-01-401A](01-chat-and-composer.md#mus-spec-01-401a) | With the chat idle and the composer empty, the last turn's suggestion shows as ghost text in the composer (the textarea placeholder steps aside), and Tab puts exactly that text in the composer without sending. | [`the suggested follow-up shows as ghost text in an empty composer and Tab fills it`](../../../packages/agent-app/tests/follow-up-401-dom.tsx) |
| [MUS-SPEC-01-401B](01-chat-and-composer.md#mus-spec-01-401b) | Clicking the suggestion fills the composer and sends nothing; a Cmd/Ctrl-click sends the suggestion as the next message. | [`clicking the suggestion fills the composer, and a modifier-click sends it`](../../../packages/agent-app/tests/follow-up-401-dom.tsx) |
| [MUS-SPEC-01-401C](01-chat-and-composer.md#mus-spec-01-401c) | The suggestion is gone once anything is typed, and is not shown while a turn runs. | [`the suggestion hides once you type and while a turn runs`](../../../packages/agent-app/tests/follow-up-401-dom.tsx) |
| [MUS-SPEC-01-401D](01-chat-and-composer.md#mus-spec-01-401d) | A "Switched to <model> · <effort> effort" divider sits above each message whose turn ran a different model or effort than the turn before; none above the first message, an unchanged turn, or messages with no record. | [`a divider marks the message where the model or effort changed`](../../../packages/agent-app/tests/follow-up-401-dom.tsx) |
| [MUS-SPEC-01-920A](01-chat-and-composer.md#mus-spec-01-920a) | With the real stylesheet, the Fast row and the model button fit the composer at the smallest window, in both themes and at narrow widths, without clipping or squeezing the model list. | [`the Fast row and the model button fit the composer in the real stylesheet`](../../../packages/agent-app/tests/fast-920.browser.tsx) |
| [MUS-SPEC-01-975A](01-chat-and-composer.md#mus-spec-01-975a) | Switch recent chats without including hidden environments or sending a draft. | [`switch recent chats in included environments`](../../../packages/agent-app/tests/sidebar-navigation.tsx) |
| [MUS-SPEC-01-975B](01-chat-and-composer.md#mus-spec-01-975b) | Only unclaimed Escape interrupts; fork branches at the last complete answer. | [`interrupt and fork a busy chat`](../../../packages/agent-app/tests/composer-s3a-components.tsx) |
| [MUS-SPEC-01-975C](01-chat-and-composer.md#mus-spec-01-975c) | Review keys without inserting them and choose scoped commands. | [`review synthetic keys and choose route suggestions`](../../../packages/agent-app/tests/composer-s3a-components.tsx) |
| [MUS-SPEC-01-975D](01-chat-and-composer.md#mus-spec-01-975d) | An audio-capable model can stage an unsent voice attachment. | [`voice note is an unsent attachment, not a transcript`](../../../packages/agent-app/tests/composer-dictation-840-dom.tsx) |
| [MUS-SPEC-01-975E](01-chat-and-composer.md#mus-spec-01-975e) | A provider question never borrows or overwrites the message draft. | [`answer privately without using the chat draft`](../../../packages/agent-app/tests/composer-s3a-components.tsx) |
| [MUS-SPEC-01-1265A](01-chat-and-composer.md#mus-spec-01-1265a) | Mid-sentence /long offers no /goal and Enter sends the text; a name prefix and a leading / still find /goal. | [`a /word typed mid-sentence that is not a command name stays text and Enter sends it`](../../../packages/agent-app/tests/existing-ui-1265-dom.tsx) |
| [MUS-SPEC-01-1265B](01-chat-and-composer.md#mus-spec-01-1265b) | The goal field, note and buttons compute the same styles as the chat goal editor. | [`the new-chat goal box uses the goal editor field, note and buttons of a chat`](../../../packages/agent-app/tests/existing-ui-1265.browser.tsx) |
| [MUS-SPEC-01-1265C](01-chat-and-composer.md#mus-spec-01-1265c) | The running send button reads Queue Ctrl+Enter on Linux. | [`on Linux the send button names Ctrl+Enter, never the Mac key`](../../../packages/agent-app/tests/existing-ui-1265-dom.tsx) |
| [MUS-SPEC-01-1318A](01-chat-and-composer.md#mus-spec-01-1318a) | The no-provider prompt is hidden while the chat works and for five minutes after its provider answered, and shown otherwise when nothing is ready. | [`the composer never asks to enable a provider while the chat runs or right after its provider answered`](../../../packages/agent-app/tests/provider-live-1318.test.ts) |
| [MUS-SPEC-01-1357A](01-chat-and-composer.md#mus-spec-01-1357a) | A new chat opens on the last model and effort picked, until the Settings default changes. | [`a new chat opens on the model and effort last picked, until the Settings default changes`](../../../packages/agent-app/tests/new-chat-last-model-1357-dom.tsx) |
| [MUS-SPEC-01-1357B](01-chat-and-composer.md#mus-spec-01-1357b) | A folder default wins over the last pick in its folder. | [`a folder default still wins over the last pick in its folder`](../../../packages/agent-app/tests/new-chat-last-model-1357-dom.tsx) |
| [MUS-SPEC-01-1356A](01-chat-and-composer.md#mus-spec-01-1356a) | Memory a turn used is one row of its work log, never a caption above the reply. | [`memory use sits in the turn’s work log as one row, never as a caption above the reply`](../../../packages/agent-app/tests/memory-context-row-1356-dom.tsx) |

### Imported chats keep their own model

<a id="mus-spec-01-95a"></a>
#### MUS-SPEC-01-95A: An imported chat records the model and provider its session ran

- Precondition: A Codex rollout whose session ran `gpt-6-codex` on provider `openai`, and a Claude Code transcript whose assistant turns ran `claude-fable-5-1`. The app's default model is a different one.
- Action: Import both sessions.
- Expected result: Each chat's import note holds the session's own model and provider (`gpt-6-codex` on `openai`, `claude-fable-5-1` on `anthropic`), not the app default.
- Test: `packages/agent-app/tests/conversation-import.test.ts::an imported chat records the model and provider its own session ran`
- Environment: Node test runner; the agent service with a fake provider; fixture sessions in a temp folder.
- Known gaps: ChatGPT export sessions are not covered (the export names no model). The chat's own model field stays a model Muster can run, so the next message runs on that, not on the imported model.
- Evidence: UNVERIFIED

<a id="mus-spec-01-95b"></a>
#### MUS-SPEC-01-95B: The imported-chat note shows the session model read-only

- Precondition: An imported chat whose import note holds the model `gpt-6-codex` and the provider `openai`.
- Action: Open the chat, and look at the origin chip in the chat header.
- Expected result: The chip reads only "From Codex", with no line of its own under the header. Its tooltip and accessible name name the model and the provider. It has no button, input or menu for either. A chip with no model recorded shows no model text.
- Test: `packages/agent-app/tests/import-origin-dom.tsx::the imported chat note shows the session model and provider read-only`
- Environment: DOM suite in linkedom; the real ImportOrigin component.
- Known gaps: Does not render the whole chat screen.
- Evidence: UNVERIFIED

### Text direction

<a id="mus-spec-01-554a"></a>
#### MUS-SPEC-01-554A: The message box follows the direction of what is typed

- Precondition: A chat is open and its draft is Arabic text.
- Action: Render the composer.
- Expected result: The message box has `dir="auto"`, so Arabic text lines up on the right and English text on the left.
- Test: `packages/agent-app/tests/composer-rtl-dom.tsx::the message field follows the direction of what is typed`
- Environment: Real Composer and Sidebar in a DOM suite (linkedom); fake app bridge; no network.
- Known gaps: Checks the `dir` attribute only. Real text layout and the caret are decided by the browser and are not tested.
- Evidence: UNVERIFIED

<a id="mus-spec-01-554b"></a>
#### MUS-SPEC-01-554B: Chat titles in the sidebar follow their own direction

- Precondition: The sidebar lists a chat called "مراجعة الملف" and a chat with an English title.
- Action: Render the sidebar.
- Expected result: Every chat title in the list has `dir="auto"`.
- Test: `packages/agent-app/tests/composer-rtl-dom.tsx::sidebar chat titles follow their own text direction`
- Environment: Real Composer and Sidebar in a DOM suite (linkedom); fake app bridge; no network.
- Known gaps: Checks the `dir` attribute only, not how the browser lays the title out.
- Evidence: UNVERIFIED

<a id="mus-spec-01-554c"></a>
#### MUS-SPEC-01-554C: Each message in the transcript follows its own direction

- Precondition: The transcript holds an Arabic user message and an English user message.
- Action: Render the transcript.
- Expected result: Both user messages have `dir="auto"`. Each one decides its direction from its own first strong character, not from the app language.
- Test: `packages/agent-app/tests/chat-rtl-dom.tsx::each user message takes its text direction from its own first strong character`
- Environment: Real transcript component in a DOM suite (linkedom); no network.
- Known gaps: Checks the `dir` attribute only. Does not cover the Markdown body of a reply (see MUS-SPEC-01-554D).
- Evidence: UNVERIFIED

<a id="mus-spec-01-554d"></a>
#### MUS-SPEC-01-554D: Paragraphs and lists in a reply follow their own direction

- Precondition: The transcript holds an Arabic reply with a paragraph and a two-item bullet list.
- Action: Render the transcript.
- Expected result: The paragraph, the list and each list item have `dir="auto"`, so the bullet markers switch sides with the text.
- Test: `packages/agent-app/tests/chat-rtl-dom.tsx::paragraphs and list items in a reply take their own text direction`
- Environment: Real transcript component in a DOM suite (linkedom); no network.
- Known gaps: Checks the `dir` attribute on the first paragraph, list and item only. Code blocks and tables are not covered.
- Evidence: UNVERIFIED

### Context chips and sending

<a id="mus-spec-01-555a"></a>
#### MUS-SPEC-01-555A: Context added while a message is sending is kept

- Precondition: A context chip ("sent-chip") is on the composer and the draft has text. The user presses send, and the send has not finished yet.
- Action: Add a second context chip ("late-chip") while the send is in flight, then let the send finish.
- Expected result: The composer's context area no longer shows "sent-chip", and still shows "late-chip" for the next message. Before the change, both were cleared.
- Test: `packages/agent-app/tests/composer-inflight-chips-dom.tsx::a context chip added while a send is in flight is kept, and only the sent chip is cleared`
- Environment: Real Composer in a DOM suite (linkedom); fake app bridge with a send that waits until released; no network.
- Known gaps: Uses the app bridge fake, not a running agent. It covers a selection chip only; the in-text mention chips use the same fix but are not tested.
- Evidence: UNVERIFIED

### Typing with an IME and emoji

<a id="mus-spec-01-560a"></a>
#### MUS-SPEC-01-560A: Enter that confirms an IME composition does not run the search row

- Precondition: The search palette is open with the query "OSS-12", so one row is highlighted.
- Action: Press Enter flagged as part of a composition; then Enter with key code 229 (the key event some browsers send right after the composition ends); then a plain Enter.
- Expected result: The first two keys do nothing: the screen stays the same and the palette stays open. The plain Enter opens the row.
- Test: `packages/agent-app/tests/ime-enter-dom.tsx::Enter that confirms an IME composition does not open the highlighted search row`
- Environment: Real SpotlightSearchHost in a DOM suite (linkedom); fake app bridge; no network.
- Known gaps: Only the search palette is driven. The same helper is applied to quick open, chat and folder rename, the branch picker, the owner picker and the add-resource menu, and those have no test here. Real IME input is not tested; the events are made by hand.
- Evidence: UNVERIFIED

<a id="mus-spec-01-560b"></a>
#### MUS-SPEC-01-560B: Search highlights keep an emoji whole

- Precondition: The search text is an emoji, or two emoji in a row, and the result text has them inside other letters.
- Action: Match the text and split the result into highlighted and plain parts.
- Expected result: The highlight covers the whole emoji (both halves of its surrogate pair). Adjacent emoji form one span. Every part is well-formed text.
- Test: `packages/agent-app/tests/spotlight-model.test.ts::fuzzyMatch ranges never cut an emoji in half`
- Environment: Node test runner; no UI and no network.
- Known gaps: Unit test of the matcher and the splitter, not the rendered highlight in the palette.
- Evidence: UNVERIFIED

### Line breaks in replies

<a id="mus-spec-01-599a"></a>
#### MUS-SPEC-01-599A: A single newline in a reply shows as a line break

- Precondition: An assistant reply has three lines with no blank line between them (with bold and inline code), a list item that continues on the next line, a two-line quote, a line that ends with an explicit Markdown break, a fenced code block, an indented code block and a two-row table.
- Action: Render the reply, once plain and once with the streaming fade turned on.
- Expected result: The first paragraph holds 2 line breaks and keeps its bold text. A blank line still starts a new paragraph. The list item and the quote each hold 1 line break. The explicit break gives 1 line break, not 2. Both code blocks keep their text with the newline inside, no break element appears in code or the table, and the table still has its two rows.
- Test: `packages/agent-app/tests/markdown-breaks-dom.tsx::a single newline in assistant prose, lists and quotes shows as a line break`
- Environment: Real MessageBody in a DOM suite (linkedom); no network.
- Known gaps: Checks the break elements in the DOM, not how the text is laid out on screen. The code and table assertions already hold on main (they guard against over-fixing). The same suite also checks that a Markdown file opened as a document keeps soft breaks as spaces; that check passes on main too, so it carries no case.
- Evidence: UNVERIFIED

<a id="mus-spec-01-599b"></a>
#### MUS-SPEC-01-599B: Streamed lines keep their break and still fade in

- Precondition: A reply is streaming and has one line of text.
- Action: A second, then a third line arrive, one at a time.
- Expected result: The new lines ("Line two arrives" and "Line three") fade in, the first line does not, and the reply holds 2 line breaks.
- Test: `packages/agent-app/tests/markdown-breaks-dom.tsx::streamed text that arrives on a new line still fades in with its line break`
- Environment: Real MessageBody in a DOM suite (linkedom); no network.
- Known gaps: Does not run a real stream; the test sends the growing text itself. The fade is checked by its class, not by looking at it.
- Evidence: UNVERIFIED

### Cloning from the setup guide (#670)

<a id="mus-spec-01-670a"></a>
#### MUS-SPEC-01-670A: Cloning from the setup guide leaves no background timer

- Precondition: The setup guide is open on the folder step, with git available and no folder added yet.
- Action: Click "Clone a repository…".
- Expected result: The guide closes to make room for the clone sheet, and no interval timer is started, so nothing keeps watching for new folders in the background.
- Test: `packages/agent-app/tests/setup-clone-handoff-dom.tsx::cloning from the setup guide hands back through the clone sheet and leaves no background poll`
- Environment: DOM suite on linkedom, built and run by scripts/test-renderer.mjs; the runtime is a fake; no network or git.
- Known gaps: Does not run a clone to the end, so it does not show the guide reopening on the folder step when the clone lands or the new "setup continues once it lands" hint. It counts calls to setInterval during the click, so a timer made another way is not seen.
- Evidence: UNVERIFIED

<a id="mus-spec-01-670b"></a>
#### MUS-SPEC-01-670B: A folder added later does not reopen the setup guide

- Precondition: The user clicked "Clone a repository…" from the setup guide, so the guide is closed, and then closed the clone sheet without cloning.
- Action: A new folder arrives in an app snapshot (added another way), and the test waits 1.3 seconds.
- Expected result: The setup guide is still closed.
- Test: `packages/agent-app/tests/setup-clone-handoff-dom.tsx::a folder added later does not reopen the setup guide after an abandoned clone`
- Environment: DOM suite on linkedom, built and run by scripts/test-renderer.mjs; the runtime is a fake; no network or git.
- Known gaps: The 1.3 second wait covers the old one-second poll but not its 10-minute limit. It does not show a finished clone reopening the guide.
- Evidence: UNVERIFIED

### Search highlights

<a id="mus-spec-01-569a"></a>
#### MUS-SPEC-01-569A: Chat search highlights the right word in a message with "İ"

- Precondition: A chat message reads "İzmir İzmir release checklist".
- Action: Search the chat index for "checklist".
- Expected result: The first hit's highlight range covers exactly "checklist".
- Test: `packages/agent-app/tests/chat-search-casefold.test.ts::the index returns a correct highlight for such a message`
- Environment: Node test runner; no network, no provider.
- Known gaps: Checks the range from the index, not the highlight drawn in the search panel.
- Evidence: UNVERIFIED

<a id="mus-spec-01-569b"></a>
#### MUS-SPEC-01-569B: A snippet after "İİİİ" highlights the matched word

- Precondition: Text that starts with several dotted capital I letters.
- Action: Build the search snippet for "deploy".
- Expected result: There is one highlight range and it covers exactly "deploy".
- Test: `packages/agent-app/tests/chat-search-casefold.test.ts::a snippet after a dotted capital I highlights the matched word itself`
- Environment: Node test runner; no network, no provider.
- Known gaps: Tests the snippet builder directly.
- Evidence: UNVERIFIED

<a id="mus-spec-01-569c"></a>
#### MUS-SPEC-01-569C: A long message with many "İ" shows the match in its snippet

- Precondition: A message with 200 "İ" characters, filler, then "needle here".
- Action: Build the search snippet for "needle".
- Expected result: One highlight range, covering exactly "needle".
- Test: `packages/agent-app/tests/chat-search-casefold.test.ts::a long message: the window is centred on the match, not shifted by earlier dotted capitals`
- Environment: Node test runner; no network, no provider.
- Known gaps: Tests the snippet builder directly.
- Evidence: UNVERIFIED

### Sidebar and conversation chrome

<a id="mus-spec-01-403a"></a>
#### MUS-SPEC-01-403A: Generated titles keep question marks, exclamation marks, periods, colons, slashes, hashes and quotation marks through send and completion.

- Precondition: A new chat draft and a temporary durable chat store.
- Action: Send first messages containing punctuation, finish each exchange and inspect the sidebar title.
- Expected result: The generated sidebar titles keep their punctuation both during and after the exchange; a custom rename still wins.
- Test: `packages/agent-app/tests/sidebar-chrome-403-dom.tsx::sending a first message keeps punctuation in its generated sidebar title`
- Environment: The renderer bridge uses the real AgentStore title lifecycle with a scripted send; no external provider.
- Known gaps: No external provider or native desktop; browser screenshots cover both themes separately.
- Evidence: local; node packages/agent-app/dist/tests/sidebar-chrome-403-dom/sidebar-chrome-403-dom.mjs; exit 0; 4 passed, 0 failed, 0 skipped; commit 3d6bdf75f2454256e508cbebff87d2d923443774

<a id="mus-spec-01-403b"></a>
#### MUS-SPEC-01-403B: New chat remembers the last selected project folder, avoids broad home folders and submits in the displayed folder.

- Precondition: Two project folders, a folderless chat and an old chat in the home Documents folder.
- Action: Select a project chat, switch to a folderless chat and open New chat; send, then repeat from Documents and after removing the remembered folder.
- Expected result: The draft and chat.create use the last selected valid project folder. Explicit No folder remains available; missing folders and broad home paths are never implicit defaults.
- Test: `packages/agent-app/tests/sidebar-chrome-403-dom.tsx::New chat returns to the last project after a folderless or Documents chat`
- Environment: DOM suite with a fake runtime and in-memory browser storage; no desktop or filesystem writes.
- Known gaps: No external provider or native desktop; browser screenshots cover both themes separately.
- Evidence: local; node packages/agent-app/dist/tests/sidebar-chrome-403-dom/sidebar-chrome-403-dom.mjs; exit 0; 4 passed, 0 failed, 0 skipped; commit 3d6bdf75f2454256e508cbebff87d2d923443774

<a id="mus-spec-01-403c"></a>
#### MUS-SPEC-01-403C: A single turn leaves no stray minimap dash; multi-turn ticks jump to their matching user row and disappear when the conversation shrinks.

- Precondition: A transcript with one user message and its reply.
- Action: Render it, add another exchange, click each turn marker, then replace it with a one-turn and empty transcript.
- Expected result: No turn tick for zero or one turn. Each tick in a longer conversation targets its own user row; conversation search still opens for a single turn.
- Test: `packages/agent-app/tests/sidebar-chrome-403-dom.tsx::a one-turn transcript has no lone minimap dash and later turns remain reachable`
- Environment: DOM suite rendering the real Timeline with virtualized layout measurements.
- Known gaps: No external provider or native desktop; browser screenshots cover both themes separately.
- Evidence: local; node packages/agent-app/dist/tests/sidebar-chrome-403-dom/sidebar-chrome-403-dom.mjs; exit 0; 4 passed, 0 failed, 0 skipped; commit 3d6bdf75f2454256e508cbebff87d2d923443774

<a id="mus-spec-01-403d"></a>
#### MUS-SPEC-01-403D: Duplicate chat names show distinct visible suffix hints, including same-folder chats; unique names stay plain.

- Precondition: Chats with the same title across folders and inside one folder, plus a unique title.
- Action: Render the sidebar, select duplicate rows, then rename one chat so its title becomes unique.
- Expected result: Every duplicate has a distinct visible suffix; selection still targets the correct chat, titles remain verbatim and the obsolete hint disappears.
- Test: `packages/agent-app/tests/sidebar-chrome-403-dom.tsx::duplicate sidebar chat names get distinct suffixes without renaming them`
- Environment: DOM suite rendering the real Sidebar; no provider or desktop.
- Known gaps: No external provider or native desktop; browser screenshots cover both themes separately.
- Evidence: local; node packages/agent-app/dist/tests/sidebar-chrome-403-dom/sidebar-chrome-403-dom.mjs; exit 0; 4 passed, 0 failed, 0 skipped; commit 3d6bdf75f2454256e508cbebff87d2d923443774

### Summary card with nothing to summarise (#792)

<a id="mus-spec-01-792a"></a>
#### MUS-SPEC-01-792A: A chat with nothing to summarise shows no summary card

- Precondition: A chat with no folder, no changed files, no processes, no subagents and no tasks has one user message and one reply that used no tools.
- Action: Open the chat.
- Expected result: No `.summary-card` is rendered, and `.center` has no `data-summary` attribute, so no room is reserved beside the transcript and the composer is not shifted. Before the change, an empty card (`<div class="summary-card-body"></div>`) rendered with `data-summary="reserve"`.
- Test: `packages/agent-app/tests/summary-card-empty-dom.tsx::a chat with nothing to summarise shows no summary card and reserves no room`
- Environment: Real SummaryCard inside a `.center` element in a DOM suite (linkedom); fake app bridge; no network.
- Known gaps: Layout width is not measured in linkedom, so the check is on the `data-summary` attribute that drives the reserve CSS, not on pixel positions.
- Evidence: local; node packages/agent-app/dist/tests/summary-card-empty-dom.mjs; exit 0; 2 passed, 0 failed, 0 skipped; commit 51d98019fafa5b2fe3842c1acb1a3e7c3cbe9d56

<a id="mus-spec-01-792b"></a>
#### MUS-SPEC-01-792B: The summary card appears as soon as there is a section

- Precondition: The chat from MUS-SPEC-01-792A is open with no summary card.
- Action: A completed tool row that edits `src/app.ts` arrives in the chat's timeline.
- Expected result: The summary card renders with a Sources section listing `app.ts`, and `.center` has a `data-summary` layout value.
- Test: `packages/agent-app/tests/summary-card-empty-dom.tsx::the summary card appears once the chat changes a file`
- Environment: Real SummaryCard inside a `.center` element in a DOM suite (linkedom); fake app bridge; no network.
- Known gaps: Covers the Sources section only; folders, processes, subagents and scheduled automations use the same visibility check but are not each tested here.
- Evidence: local; node packages/agent-app/dist/tests/summary-card-empty-dom.mjs; exit 0; 2 passed, 0 failed, 0 skipped; commit 51d98019fafa5b2fe3842c1acb1a3e7c3cbe9d56

### Dictation (#840)

<a id="mus-spec-01-840a"></a>
#### MUS-SPEC-01-840A: Clicking the mic records and the transcript fills the composer

- Precondition: A chat is open with an empty draft. Dictation is set to Cloud and ready. The microphone is allowed. A fake MediaRecorder stands in for the microphone and a fake `dictation.transcribe` returns "ship the release notes".
- Action: Click the mic, then click it again, then press Enter.
- Expected result: While recording, the mic has `aria-pressed="true"` and the status line says Listening and that Esc cancels. After the second click the recording (as base64 webm) goes to `dictation.transcribe`, the status shows Transcribing, and then the composer holds "ship the release notes". The fake microphone track is stopped. Enter calls `chat.send` with that text.
- Test: `packages/agent-app/tests/composer-dictation-840-dom.tsx::clicking the mic records, the transcript fills the composer, and Enter sends it`
- Environment: Real Composer in a DOM suite (linkedom); fake MediaRecorder, fake getUserMedia and fake app bridge; no network, no real microphone.
- Known gaps: A real MediaRecorder, real audio and the system microphone prompt are not exercised; that needs the packaged app.
- Evidence: UNVERIFIED

<a id="mus-spec-01-840b"></a>
#### MUS-SPEC-01-840B: Esc while recording cancels dictation

- Precondition: A chat is open with the draft "keep me". Dictation is ready.
- Action: Click the mic, then press Esc in the composer.
- Expected result: Recording stops, the fake microphone track is stopped, `dictation.transcribe` is never called, the mic is no longer pressed, and the draft is still "keep me".
- Test: `packages/agent-app/tests/composer-dictation-840-dom.tsx::Esc while recording cancels and keeps the draft unchanged`
- Environment: Real Composer in a DOM suite (linkedom); fake MediaRecorder and app bridge; no network, no real microphone.
- Known gaps: None known.
- Evidence: UNVERIFIED

<a id="mus-spec-01-840c"></a>
#### MUS-SPEC-01-840C: Holding the dictation shortcut records until it is released

- Precondition: A chat is open with an empty draft. Dictation is ready.
- Action: In the composer press ⌘⇧D, hold it for longer than the hold threshold, then release D.
- Expected result: Recording starts on the key press and stops on release; the recording is transcribed and the words are inserted into the composer.
- Test: `packages/agent-app/tests/composer-dictation-840-dom.tsx::holding the dictation shortcut records until the key is released`
- Environment: Real Composer in a DOM suite (linkedom); fake MediaRecorder and app bridge; no network, no real microphone.
- Known gaps: A quick tap toggles recording on instead; that path is not asserted here. Key repeat timing of a real keyboard is not simulated.
- Evidence: UNVERIFIED

<a id="mus-spec-01-840d"></a>
#### MUS-SPEC-01-840D: A denied microphone shows how to allow it

- Precondition: Dictation is ready but `dictation.microphone` reports that macOS denied access.
- Action: Click the mic.
- Expected result: The composer shows a message that names System Settings › Privacy & Security › Microphone, getUserMedia is never called and the mic is not pressed.
- Test: `packages/agent-app/tests/composer-dictation-840-dom.tsx::a denied microphone shows how to allow it and records nothing`
- Environment: Real Composer in a DOM suite (linkedom); fake app bridge; no network, no real microphone.
- Known gaps: The real macOS prompt and System Settings pane are not shown in tests.
- Evidence: UNVERIFIED

<a id="mus-spec-01-840e"></a>
#### MUS-SPEC-01-840E: Dictation works in the steer composer

- Precondition: The chat is running and Enter while running is set to Steer. Dictation is ready.
- Action: Click the mic twice, then press Enter.
- Expected result: The transcript fills the composer, and Enter calls `chat.steer` with it (not `chat.send`).
- Test: `packages/agent-app/tests/composer-dictation-840-dom.tsx::dictation works in the steer composer while a chat runs`
- Environment: Real Composer in a DOM suite (linkedom); fake MediaRecorder and app bridge; no network, no real microphone.
- Known gaps: The new-chat screen uses the same dictation hook but is not driven here.
- Evidence: UNVERIFIED

<a id="mus-spec-01-840f"></a>
#### MUS-SPEC-01-840F: Settings › Chat chooses the dictation service

- Precondition: Settings is open on Chat. Dictation is Off.
- Action: Choose Cloud, enter an endpoint, a model and an API key, and press Save.
- Expected result: `dictation.config.set` is called with backend `cloud`, the endpoint, the model and the key; after saving, the key field is empty and the row says a key is saved. The description says audio leaves the computer only for a cloud service.
- Test: `packages/agent-app/tests/composer-dictation-840-dom.tsx::Settings › Chat chooses the dictation service and saves a cloud key`
- Environment: Real PreferencesScreen in a DOM suite (linkedom); fake app bridge; no network.
- Known gaps: Keychain encryption of the key is covered by the secret store's own tests, not here.
- Evidence: UNVERIFIED

<a id="mus-spec-01-840g"></a>
#### MUS-SPEC-01-840G: The cloud backend sends the recording and keeps nothing

- Precondition: Dictation is set to Cloud with endpoint host `speech.example` (path `/v1`), model `whisper-1` and a saved key, in a temp data folder. A fake fetch answers `{"text":"hello there"}`.
- Action: Call `dictation.transcribe` with a base64 webm recording.
- Expected result: One POST goes to that endpoint's `/v1/audio/transcriptions` with `Authorization: Bearer <key>` and a multipart body holding the audio file and the model; the result is "hello there". No file in the data folder holds the audio bytes, and nothing logged to the console holds them.
- Test: `packages/agent-app/tests/dictation-840.test.ts::the cloud backend sends the recording to the chosen endpoint and keeps nothing`
- Environment: Runtime dictation domain with real files in a temp folder; fake fetch and an in-memory secret box; no network.
- Known gaps: A real transcription service is not called; its answer shape is the OpenAI-compatible `{text}`.
- Evidence: UNVERIFIED

<a id="mus-spec-01-840h"></a>
#### MUS-SPEC-01-840H: Audio stays on the machine unless a cloud backend is chosen

- Precondition: Dictation is Off; then it is set to macOS on-device, which this build does not ship.
- Action: Call `dictation.transcribe` in each state.
- Expected result: Each call fails with a message that says how to choose a dictation service, and the fake fetch is never called.
- Test: `packages/agent-app/tests/dictation-840.test.ts::audio never leaves the machine unless a cloud backend is chosen`
- Environment: Runtime dictation domain with a temp folder; fake fetch; no network.
- Known gaps: None known.
- Evidence: UNVERIFIED

<a id="mus-spec-01-840i"></a>
#### MUS-SPEC-01-840I: Cloud dictation can use a saved provider connection

- Precondition: A saved OpenAI-compatible connection has endpoint host `router.example` (path `/v1`) and a key in the secret store. Dictation is set to Cloud through that connection.
- Action: Call `dictation.transcribe`.
- Expected result: The POST goes to `/v1/audio/transcriptions` on `router.example` with that connection's key.
- Test: `packages/agent-app/tests/dictation-840.test.ts::the cloud backend can use a saved provider connection and its key`
- Environment: Runtime dictation domain with a temp folder; fake connection list, fake fetch and in-memory secret box; no network.
- Known gaps: Whether a given router supports transcription is only known when it answers; a 404 is reported as unsupported.
- Evidence: UNVERIFIED

<a id="mus-spec-01-840j"></a>
#### MUS-SPEC-01-840J: Microphone access asks macOS when undecided

- Precondition: On macOS, microphone access is first not determined, then denied.
- Action: Call the main process microphone check in each state.
- Expected result: Not determined: `askForMediaAccess('microphone')` is called and its answer is returned. Denied: it is not called, and the message names System Settings › Privacy & Security › Microphone.
- Test: `packages/agent-app/tests/microphone-840.test.ts::microphone access asks macOS when undecided and explains a denial`
- Environment: Main-process helper with a fake systemPreferences; no Electron, no real microphone.
- Known gaps: The Info.plist usage string and the audio-input entitlement are only checked in a packaged build.
- Evidence: UNVERIFIED

<a id="mus-spec-01-840k"></a>
#### MUS-SPEC-01-840K: Only the app page may open the microphone

- Precondition: The main window's permission handler is set.
- Action: Ask for media with audio only from the app page, with video, with another permission, and from another page.
- Expected result: Only the audio-only request from the app's own page in its window is allowed.
- Test: `packages/agent-app/tests/microphone-840.test.ts::only the app page may open the microphone, and only for audio`
- Environment: Main-process helper with plain inputs; no Electron.
- Known gaps: None known.
- Evidence: UNVERIFIED

### Suggested follow-up and model markers (#401)

<a id="mus-spec-01-401a"></a>
#### MUS-SPEC-01-401A: The suggested follow-up shows as ghost text and Tab takes it

- Precondition: Suggested follow-ups are on in Settings › Chat. An idle chat whose last message carries a suggested follow-up ("Run the tests again"), with an empty composer.
- Action: Look at the composer, then press Tab in it.
- Expected result: The composer shows the suggestion as ghost text in place of the usual placeholder, with a Tab hint. Tab puts exactly "Run the tests again" in the composer. Nothing is sent.
- Test: `packages/agent-app/tests/follow-up-401-dom.tsx::the suggested follow-up shows as ghost text in an empty composer and Tab fills it`
- Environment: Real Composer and store in a DOM suite (linkedom); fake app bridge; no network.
- Known gaps: Where the ghost text sits on screen (over the first line of the field) is CSS and is checked in the real app, not here.
- Evidence: UNVERIFIED

<a id="mus-spec-01-401b"></a>
#### MUS-SPEC-01-401B: Clicking the suggestion fills the composer; a modifier-click sends it

- Precondition: The chat from MUS-SPEC-01-401A, composer empty, suggestion shown.
- Action: Click the suggestion. Clear the composer, then Cmd-click (Ctrl-click off macOS) the suggestion.
- Expected result: The click puts the suggestion in the composer and sends nothing. The modifier-click sends one `chat.send` whose text is the suggestion.
- Test: `packages/agent-app/tests/follow-up-401-dom.tsx::clicking the suggestion fills the composer, and a modifier-click sends it`
- Environment: Real Composer and store in a DOM suite (linkedom); fake app bridge; no network.
- Known gaps: None known.
- Evidence: UNVERIFIED

<a id="mus-spec-01-401c"></a>
#### MUS-SPEC-01-401C: The suggestion hides once you type and while a turn runs

- Precondition: The chat from MUS-SPEC-01-401A, suggestion shown.
- Action: Type one letter. Then clear the draft and mark the chat as running.
- Expected result: With a letter typed, no suggestion is shown. With the chat running and the draft empty, no suggestion is shown either.
- Test: `packages/agent-app/tests/follow-up-401-dom.tsx::the suggestion hides once you type and while a turn runs`
- Environment: Real Composer and store in a DOM suite (linkedom); fake app bridge; no network.
- Known gaps: None known.
- Evidence: UNVERIFIED

<a id="mus-spec-01-401d"></a>
#### MUS-SPEC-01-401D: A divider marks where the model or effort changed

- Precondition: A transcript of four messages. The first two ran "GPT-5.5" at medium effort, the third ran "GPT-5.5" at high effort, the fourth ran "Fable 5" at high effort. A fifth, older-style message has no record of what it ran with.
- Action: Show the transcript.
- Expected result: A divider reading "Switched to GPT-5.5 · high effort" sits above the third message and one reading "Switched to Fable 5 · high effort" above the fourth. No divider sits above the first, the second or the message with no record. The dividers use the day divider's style.
- Test: `packages/agent-app/tests/follow-up-401-dom.tsx::a divider marks the message where the model or effort changed`
- Environment: Real Timeline in a DOM suite (linkedom); no network.
- Known gaps: Messages sent before this change carry no record, so they never get a divider. The model name comes from the provider list loaded at the time; a model no longer listed shows its id.
- Evidence: UNVERIFIED

<a id="mus-spec-01-938a"></a>
#### MUS-SPEC-01-938A: The chat and composer share a reading column as the workspace resizes

- Precondition: A chat with a reply and a draft beside an open workspace.
- Action: Resize the conversation between 400, 780 and 960 pixels.
- Expected result: Reply text aligns with the composer input text, the draft survives, and the input remains editable. Collapsed activity and its individual actions show disclosure arrows before hover.
- Test: `packages/agent-app/tests/finishing-919.browser.tsx::the chat and composer share a reading column as the workspace resizes`
- Environment: Headless Chrome with both desktop themes and reduced motion.
- Known gaps: Synthetic chat and browser.
- Evidence: UNVERIFIED

### Agents in every draft's @ menu (#1372)

<a id="mus-spec-01-1372a"></a>
#### MUS-SPEC-01-1372A: The New chat @ menu lists the user's agents and the folder's Claude Code agent types

- Precondition: The user has a named agent Mira (and an archived one); the shop-demo folder defines code-reviewer in .claude/agents; New chat is aimed at shop-demo, not a Project.
- Action: Type @, then @rev, then pick code-reviewer.
- Expected result: The menu's Agents section lists Mira and code-reviewer above Files, with no Project agents. Typing filters it. Picking the agent type writes @agent-code-reviewer, which asks Claude Code to use that agent.
- Test: `packages/agent-app/tests/agent-mentions-1372-dom.tsx::#1372 the New chat @ menu lists the user's agents and the folder's Claude Code agent types outside a Project`
- Environment: Renderer DOM suite (linkedom) with the real NewChatScreen and Composer and a stubbed bridge.
- Known gaps: Whether Claude Code acts on @agent-<name> is the provider's behaviour and is not run here.
- Evidence: UNVERIFIED

<a id="mus-spec-01-1372b"></a>
#### MUS-SPEC-01-1372B: Picking a named agent in New chat outside a Project starts that agent with the message

- Precondition: As above.
- Action: Pick Mira from the @ menu, type the message and send.
- Expected result: The message goes to Mira's own chat as typed, the way a message typed there would; no new chat is made and no team message is sent; Mira's chat opens and the draft closes.
- Test: `packages/agent-app/tests/agent-mentions-1372-dom.tsx::#1372 picking one of the user's agents in New chat outside a Project and sending starts that agent with the message`
- Environment: Renderer DOM suite (linkedom) with the real NewChatScreen and Composer and a stubbed bridge.
- Known gaps: Only the renderer: chat.send is answered by a stub.
- Evidence: UNVERIFIED

<a id="mus-spec-01-1372c"></a>
#### MUS-SPEC-01-1372C: A folder chat's @ menu lists the agents and a picked named agent gets the message

- Precondition: An existing chat in shop-demo, not in a Project.
- Action: Type @, pick Mira, type the message and send.
- Expected result: The menu lists Mira and code-reviewer under Agents and no Project agents. The message goes to Mira's chat and it opens.
- Test: `packages/agent-app/tests/agent-mentions-1372-dom.tsx::#1372 a folder chat's @ menu lists the user's agents and the folder's Claude Code agent types, and a picked agent gets the message`
- Environment: Renderer DOM suite (linkedom) with the real NewChatScreen and Composer and a stubbed bridge.
- Known gaps: Only the renderer: chat.send is answered by a stub.
- Evidence: UNVERIFIED

<a id="mus-spec-01-1372d"></a>
#### MUS-SPEC-01-1372D: A Project chat keeps its Project agents beside the other agents

- Precondition: A chat in a Project whose folder defines planner; the Project has the agent Lead.
- Action: Type @.
- Expected result: Project agents lists Lead, above Agents, which lists Mira and planner. The team-message path for Project agents is unchanged.
- Test: `packages/agent-app/tests/agent-mentions-1372-dom.tsx::#1372 a Project chat's @ menu keeps its Project agents and also lists the user's agents and the folder's agent types`
- Environment: Renderer DOM suite (linkedom) with the real NewChatScreen and Composer and a stubbed bridge.
- Known gaps: None known.
- Evidence: UNVERIFIED

### Fast mode in the composer (#920)

The model button says Fast when the chat will ask for the faster tier and Fast paused when it asked but the account's credits do not cover it. The picker holds the switch and the credits line.

<a id="mus-spec-01-920a"></a>
#### MUS-SPEC-01-920A: The Fast row and the model button fit the composer in the real stylesheet

- Precondition: The real composer stylesheet in headless Chrome at the app's smallest window (760 by 480) and at 1320 by 800; the chat's model lists a faster tier; Fast is on, paused or off.
- Action: Open the model picker; measure the model button, the Fast row, the model list and the popover; repeat with the composer narrowed to 420 pixels, in light and dark themes.
- Expected result: The toolbar does not scroll sideways. The model button shows Fast in the accent colour, or Fast paused muted, on one line inside the button; at the narrow width the label is hidden. The accessible name and tooltip keep the active or paused state at every width. The Fast row sits inside the popover and the popover inside the window, with no clipped text, a 32 by 18 switch that reports aria-checked, and a model list at least 96 pixels tall. The credits line is the one the account gave, and the fallback line shows only when Fast is paused.
- Test: `packages/agent-app/tests/fast-920.browser.tsx::the Fast row and the model button fit the composer in the real stylesheet`
- Environment: Isolated headless Chrome driven over CDP with the real stylesheet; four window and theme configurations. No network.
- Known gaps: No native window resizing; the fixture is not the packaged app.
- Evidence: local; node packages/agent-app/tests/run-fast-920.mjs; exit 0; 4 passed, 0 failed, 0 skipped; commit e57a765549a678e3129ab283861382e40e0d43eb


<a id="mus-spec-01-928a"></a>
#### MUS-SPEC-01-928A: editing a scratch chat keeps its workspace through follow-ups, retry, nested forks and restart

- Precondition: A scratch chat has an existing file.
- Action: Edit its prompt, send a follow-up, retry, fork again, delete the origin and restart.
- Expected result: Every provider run uses the original directory; its file survives; cleanup does not offer that directory while a fork still uses it.
- Test: `packages/agent-app/tests/fork-edit.test.ts::editing a scratch chat keeps its workspace through follow-ups, retry, nested forks and restart`
- Environment: Real runtime and SQLite with a synthetic provider and temporary local files; no network.
- Known gaps: No packaged-app or real-provider validation. Existing forks that already received a separate scratch directory are not moved or rewritten. Sandbox allocation is unchanged.
- Evidence: local; cd packages/agent-app && node --max-old-space-size=1536 --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/fork-edit.test.ts tests/edit-restore.test.ts; exit 0; 13 passed, 0 failed, 0 skipped; commit 8cd5033b0f7508ae16ef5d276cd8aeb84fed5e61


<a id="mus-spec-01-928b"></a>
#### MUS-SPEC-01-928B: folder-backed edits and follow-ups stay in the selected checkout

- Precondition: A chat is attached to a folder.
- Action: Send, edit and resend, then send a follow-up.
- Expected result: Every provider run uses the selected checkout; the edited conversation retains the folder binding.
- Test: `packages/agent-app/tests/fork-edit.test.ts::folder-backed edits and follow-ups stay in the selected checkout`
- Environment: Real runtime and SQLite with a synthetic provider and temporary local files; no network.
- Known gaps: No packaged-app or real-provider validation. Existing forks that already received a separate scratch directory are not moved or rewritten. Sandbox allocation is unchanged.
- Evidence: local; cd packages/agent-app && node --max-old-space-size=1536 --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/fork-edit.test.ts tests/edit-restore.test.ts; exit 0; 13 passed, 0 failed, 0 skipped; commit 8cd5033b0f7508ae16ef5d276cd8aeb84fed5e61

<a id="mus-spec-01-950a"></a>
#### MUS-SPEC-01-950A: Readable titles in split headers

- Precondition: A conversation with its workspace open and sidebar collapsed.
- Action: Narrow the conversation to 480px and widen it again.
- Expected result: The title has at least 140px without overlapping controls. Summary, conversation actions and pane toggle stay visible. The folder and quick actions return on expansion.
- Test: `packages/agent-app/tests/finishing-919.browser.tsx::compact headers prioritize the title while keeping the conversation menu`
- Environment: Chrome and isolated Electron.
- Known gaps: Native menu selection is covered separately.
- Evidence: UNVERIFIED

<a id="mus-spec-01-978a"></a>
#### MUS-SPEC-01-978A: System scrollbars preserve alignment

- Precondition: An open conversation with a draft and a non-overlay scrollbar.
- Action: Force a 15px scrollbar and resize the conversation.
- Expected result: Reply text starts at the input text edge across the reading widths.
- Test: `packages/agent-app/tests/finishing-919.browser.tsx::a reserved scrollbar keeps the reply aligned with the draft`
- Environment: Real Chromium, dark and light themes.
- Known gaps: System scaling can round fractional pixels.
- Evidence: UNVERIFIED

<a id="mus-spec-01-974a"></a>
#### MUS-SPEC-01-974A: Refresh the checkout warning as runs settle

- Precondition: A chat that edited the same uncommitted file as a running chat in its folder tries to send. A new chat never asks (#1355).
- Action: Interrupt the blocker, start a different sibling, finish it and confirm Send now.
- Expected result: Only current blockers appear. The draft never sends silently, and confirmation sends exactly once.
- Test: `packages/agent-app/tests/finishing-919.browser.tsx::the checkout warning follows the current run and waits for confirmation when the checkout becomes free`
- Environment: Browser with simulated runtime snapshots.
- Known gaps: Simultaneous writes from unrelated applications cannot be detected.
- Evidence: UNVERIFIED

<a id="mus-spec-01-975a"></a>
#### MUS-SPEC-01-975A: Switch between recent chats in the included environments

- Precondition: Three chats have been visited out of sidebar order. Two are on the host and one uses a sandbox.
- Action: Filter environments, tap Ctrl+Tab twice, hold to cycle in both directions, cancel and then commit.
- Expected result: Visits come before recency fill. Hidden chats are skipped. A tap switches without flashing a list, a hold shows a stable list, Escape and blur cancel, and release selects once. No draft is submitted.
- Test: `packages/agent-app/tests/sidebar-navigation.tsx::switch recent chats in included environments`
- Environment: Renderer DOM fixture and simulated IPC; native menu declaration tested separately.
- Known gaps: Browser-reserved shortcuts may not reach the renderer outside the desktop app.
- Evidence: UNVERIFIED

<a id="mus-spec-01-975b"></a>
#### MUS-SPEC-01-975B: Interrupt and branch safely in a busy chat

- Precondition: A prior answer, a tool and an unfinished turn exist. A draft is open.
- Action: Press Escape during composition, with an overlay and then without; choose /fork while a new reply streams.
- Expected result: Only a plain unclaimed Escape stops once. Draft text survives. The fork uses the last completed answer before this turn, never the live tail or a partial chunk. A missing answer does not send /fork. Late completion cannot steal another chat.
- Test: `packages/agent-app/tests/composer-s3a-components.tsx::interrupt and fork a busy chat`
- Environment: Renderer, simulated IPC; existing scratch continuity suite exercises local storage.
- Known gaps: No live provider.
- Evidence: UNVERIFIED

<a id="mus-spec-01-975c"></a>
#### MUS-SPEC-01-975C: Review pasted keys and use scoped suggestions

- Precondition: A project chat with a local skill and a route advertising native commands.
- Action: Paste two synthetic assignments, remove one and opt in to saving the other; pick /skill:name and a provider command.
- Expected result: No values reach drafts, history, error messages or send. Only explicit save to encrypted project storage is allowed. Unknown keys and duplicate names are never silently saved. Suggestions attach the selected skill or insert the chosen route's command without sending.
- Test: `packages/agent-app/tests/composer-s3a-components.tsx::review synthetic keys and choose route suggestions`
- Environment: Renderer with a fake vault and provider inventory.
- Known gaps: No live vault or provider access.
- Evidence: UNVERIFIED

<a id="mus-spec-01-975d"></a>
#### MUS-SPEC-01-975D: Record a voice attachment without dictating it

- Precondition: A recorder and an explicitly audio-capable model are available.
- Action: Start and finish a note; switch to a route without audio support.
- Expected result: Only the opted-in note stages an audio attachment. It is not sent or transcribed automatically. Other models offer dictation instead.
- Test: `packages/agent-app/tests/composer-dictation-840-dom.tsx::voice note is an unsent attachment, not a transcript`
- Environment: Renderer with fake microphone and fake attachment IPC.
- Known gaps: Provider capability and delivery depend on the runtime.
- Evidence: UNVERIFIED

<a id="mus-spec-01-975e"></a>
#### MUS-SPEC-01-975E: Keep provider answers separate from the chat draft

- Precondition: An unsent chat draft exists when the provider asks for a private answer.
- Action: Advance by digit in a multi-question request. In a private question, paste and type a synthetic answer, let autosave run, collapse and reopen, retry after a failed submission, then dismiss a new request.
- Expected result: Keyboard focus follows the next question. The private answer starts empty and stays masked, including on retry. Neither the draft, chat history, key review, notices, transport diagnostics, local storage nor other IPC receives it. Only explicit submission sends it to the question handler, preserving whitespace. The original draft survives unchanged.
- Test: `packages/agent-app/tests/composer-s3a-components.tsx::answer privately without using the chat draft`
- Environment: Renderer with an in-memory question handler and fake storage.
- Known gaps: No live provider or OS input method.
- Evidence: UNVERIFIED

<a id="mus-spec-01-1369a"></a>
#### MUS-SPEC-01-1369A: An image sent from New chat leaves the new chat's composer

- Precondition: New chat is open on a folder, with an image attached and a message typed. The runtime answers the send after a short delay, so the new chat opens, and its composer restores the image still staged there, before the send is accepted.
- Action: Press Send and wait for the send to be accepted.
- Expected result: The send carries the image. Once it is accepted, the new chat's composer shows no attachment tile.
- Test: `packages/agent-app/tests/new-chat-attachments-1369-dom.tsx::an image sent from New chat is gone from the new chat composer once the send is accepted`
- Environment: Node script with a fake DOM (linkedom), the real New chat screen, composer and store, and a stub bridge that stages files and marks them sent when chat.send is accepted.
- Known gaps: Not the built app. The runtime's own staged-to-sent change is covered by the attachment tests; here a stub plays it.
- Evidence: UNVERIFIED

<a id="mus-spec-01-1369b"></a>
#### MUS-SPEC-01-1369B: A failed New chat send keeps its image in the new chat's composer

- Precondition: As in MUS-SPEC-01-1369A, but the runtime refuses the send.
- Action: Press Send and wait for the refusal.
- Expected result: The image is still staged in the runtime, and the new chat's composer shows it, so it can be sent again.
- Test: `packages/agent-app/tests/new-chat-attachments-1369-dom.tsx::an image from a New chat send that fails stays in the new chat composer`
- Environment: As in MUS-SPEC-01-1369A.
- Known gaps: As in MUS-SPEC-01-1369A.
- Evidence: UNVERIFIED

<a id="mus-spec-01-1275a"></a>
#### MUS-SPEC-01-1275A: A fresh New chat draft lists project agents in its @ menu

- Precondition: A project with two active agents and a primary folder. No chat exists in it yet. New chat is open, aimed at the project.
- Action: Type @ in the New chat draft, then type @des.
- Expected result: The @ menu shows a "Project agents" section with both agents, above the Files and Folders sections, the same rows a project chat's composer shows. With @des, only the matching agent is listed.
- Test: `packages/agent-app/tests/new-chat-agents-1275-dom.tsx::a fresh New chat draft in a project lists the project agents in the @ menu, above its files`
- Environment: jsdom with the real New chat screen and store, and a stub bridge that answers the project roster.
- Known gaps: jsdom, not the built app. The roster comes from a stub; the runtime side of project.members.list is covered elsewhere.
- Evidence: UNVERIFIED

<a id="mus-spec-01-1275b"></a>
#### MUS-SPEC-01-1275B: A team message can start from the New chat draft

- Precondition: The New chat draft from MUS-SPEC-01-1275A, with the @ menu open.
- Action: Pick an agent, finish the message, and press Send.
- Expected result: Muster creates the chat in the project's primary folder, sends one team message to the picked agent with the typed text, does not send it as a plain chat message, closes the draft and opens the new chat.
- Test: `packages/agent-app/tests/new-chat-agents-1275-dom.tsx::picking an agent in the New chat draft and sending makes the project chat and sends a team message to that agent`
- Environment: jsdom with the real New chat screen and store, and a stub bridge.
- Known gaps: The runtime handling of project.team.message is not run here; it is the same call a project chat's composer makes. The "Allow edits" toggle of a project chat is not offered in the draft, so a team message from New chat is sent with the default access.
- Evidence: UNVERIFIED

<a id="mus-spec-01-1265a"></a>
#### MUS-SPEC-01-1265A: A /word typed mid-sentence that is not a command name stays text and Enter sends it

- Precondition: A chat composer and a new-chat composer, each with the draft "Write the migration plan /long".
- Action: Look at the / menu, then press Enter. Also type "Finish the docs /go" and "/long" on its own.
- Expected result: Mid-sentence, /goal is not offered (it matched "long" only through its keywords) and Enter sends "Write the migration plan /long" as typed; the goal box stays closed. "Finish the docs /go" still offers /goal first, and "/long" at the start of the input still finds /goal by keyword.
- Test: `packages/agent-app/tests/existing-ui-1265-dom.tsx::a /word typed mid-sentence that is not a command name stays text and Enter sends it`
- Environment: Node script with a fake DOM (linkedom), the platform pinned to Linux and the clock to India (UTC+5:30); the real components and store; no Electron.
- Known gaps: Mid-sentence matches use the start of a command or skill name only; a skill whose description holds the word is not offered there either. No real keyboard.
- Evidence: UNVERIFIED

<a id="mus-spec-01-1265b"></a>
#### MUS-SPEC-01-1265B: The new-chat goal box looks like the goal editor of a chat

- Precondition: A new chat with "/goal" typed, and a chat goal editor on the same page.
- Action: Press Enter to open the new-chat goal box.
- Expected result: The goal field has the same font, size, line height, colours, border, resize and padding as the chat goal editor, is not the browser default monospace box, and fills the popover. Its note and Clear/Done buttons match the editor's note and Cancel/Set goal buttons.
- Test: `packages/agent-app/tests/existing-ui-1265.browser.tsx::the new-chat goal box uses the goal editor field, note and buttons of a chat`
- Environment: Headless Chromium, dark and light theme, real stylesheets and components; no Electron.
- Known gaps: Compares computed styles with the existing editor; the look of that editor itself is not judged.
- Evidence: UNVERIFIED

<a id="mus-spec-01-1265c"></a>
#### MUS-SPEC-01-1265C: On Windows and Linux the send button names Ctrl+Enter

- Precondition: A running chat with a follow-up draft, on Linux.
- Action: Read the send button label.
- Expected result: It reads "Steer (Enter) · Queue Ctrl+Enter" with no ⌘ or ⌥.
- Test: `packages/agent-app/tests/existing-ui-1265-dom.tsx::on Linux the send button names Ctrl+Enter, never the Mac key`
- Environment: Node script with a fake DOM (linkedom), the platform pinned to Linux and the clock to India (UTC+5:30); the real components and store; no Electron.
- Known gaps: The other composer labels (Alt+Enter for a background chat) use the same formatter but are not read by this test.
- Evidence: UNVERIFIED

<a id="mus-spec-01-1318a"></a>
#### MUS-SPEC-01-1318A: The composer never asks to enable a provider while the chat works or right after its provider answered

- Precondition: The provider list has no ready provider.
- Action: Read whether the composer shows "Enable a provider to send a message" and the "Connect a model" card for a chat that is running, stopping, waiting, queued, reconnecting or waiting on background work; one whose provider answered two minutes ago; one idle for half an hour; one whose last turn failed; and a new chat with no provider.
- Expected result: Not shown while the chat works or within five minutes of its provider answering. Shown for the idle, failed and new chats. Never shown when a provider is ready.
- Test: `packages/agent-app/tests/provider-live-1318.test.ts::the composer never asks to enable a provider while the chat runs or right after its provider answered`
- Environment: Node test runner; the pure rule the composer uses; no DOM.
- Known gaps: The composer's use of the rule is read, not rendered, by this test.
- Evidence: UNVERIFIED

<a id="mus-spec-01-1357a"></a>
#### MUS-SPEC-01-1357A: A new chat opens on the last model and effort picked

- Precondition: Settings › General's default model is Advisor with no effort, and nothing has been picked yet.
- Action: Open New chat, pick Fable at High and send. Open New chat again and send without picking. Then change the Settings default and open New chat.
- Expected result: Before any pick the draft shows Advisor. The second draft opens on Fable · High, and its chat runs its first message on Fable at High. After the Settings default changes, the draft shows that default again.
- Test: `packages/agent-app/tests/new-chat-last-model-1357-dom.tsx::a new chat opens on the model and effort last picked, until the Settings default changes`
- Environment: linkedom DOM with the real New chat draft and renderer store; the bridge is faked.
- Known gaps: Picks made in a chat's composer are checked in composer-components, not in this flow.
- Evidence: UNVERIFIED

<a id="mus-spec-01-1357b"></a>
#### MUS-SPEC-01-1357B: A folder default wins over the last pick in its folder

- Precondition: A model was picked last, and the target folder has its own default model.
- Action: Open New chat in that folder, then remove the folder default.
- Expected result: The draft shows the folder default. Without it, the draft shows the last pick again.
- Test: `packages/agent-app/tests/new-chat-last-model-1357-dom.tsx::a folder default still wins over the last pick in its folder`
- Environment: linkedom DOM with the real New chat draft and renderer store; the bridge is faked.
- Known gaps: Project defaults follow the same rule and are covered by the unit test only.
- Evidence: UNVERIFIED

<a id="mus-spec-01-1356a"></a>
#### MUS-SPEC-01-1356A: Memory a turn used sits in its work log, not above the reply

- Precondition: A chat has a prose-only turn and a turn that ran a command, and recalled notes joined both runs ("Context from Memory (5)").
- Action: Open the chat, then open and fold the latest turn's work log.
- Expected result: No "Context from Memory" caption shows above either reply. The prose-only turn shows no work log for it. The latest turn starts folded with no memory row showing. Opened, its work log lists one "Context from Memory (5)" row, naming the recalled notes on hover, and folding hides it.
- Test: `packages/agent-app/tests/memory-context-row-1356-dom.tsx::memory use sits in the turn’s work log as one row, never as a caption above the reply`
- Environment: linkedom DOM with the real transcript and runtime store rows; the bridge is faked.
- Known gaps: No layout: row heights are fixed by the test.
- Evidence: UNVERIFIED

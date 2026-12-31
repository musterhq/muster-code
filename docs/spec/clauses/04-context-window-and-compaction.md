# MUS-SPEC-04: Context window and compaction

The context window is how much of a chat the model can read at once. Compaction shortens a long chat so it fits again. The context meter in the composer shows how full the window is.

What the user can do:
- see how full the window is, and where the size came from;
- set their own window size for a model in Settings › Models, which wins over every other source;
- compact a chat by hand at any time.

Boundaries:
- Muster compacts a chat on its own only when the window size is declared (set by the user, a model catalog, a router listing or the provider). It never compacts on a guess.
- The meter and the compaction trigger always use the same window.
- When the engine reports a window clearly smaller than the catalog or router listing (under 95% of it), the engine's window is used: it is the one the model really runs with. A report counts only for the model that made it.
- An engine that may not know the model is told the declared window (yours, the catalog's or the router listing's), never a report or a guess.
- Which models exist and their prices are clause [03](03-providers-models-and-accounts.md). Token counts and cost are clause [17](17-usage-cost-and-ledger.md).

## Acceptance cases

| Case | What the assertions check | Test |
|---|---|---|
| [MUS-SPEC-04-1A](04-context-window-and-compaction.md#mus-spec-04-1a) | The window comes from your setting first, then the catalog, the router listing, the provider report, observed usage and finally the 128K default. A provider report smaller than the catalog or listing wins over them. | [`#668 resolver order: override > catalog > listing > reported > observed > default`](../../../packages/agent-app/tests/context-window-668.test.ts) |
| [MUS-SPEC-04-1B](04-context-window-and-compaction.md#mus-spec-04-1b) | Observed usage raises a guessed or listed window that is too small, and never lowers a window or overrides a catalog or reported one. | [`#668 observed usage only raises a guess: it never lowers a window and never overrides a declared one`](../../../packages/agent-app/tests/context-window-668.test.ts) |
| [MUS-SPEC-04-2A](04-context-window-and-compaction.md#mus-spec-04-2a) | A chat on a default or observed window is never compacted automatically; a window you set compacts at 85%. | [`#668 a default or observed window never starts a proactive compaction; a declared one does`](../../../packages/agent-app/tests/context-window-668.test.ts) |
| [MUS-SPEC-04-2B](04-context-window-and-compaction.md#mus-spec-04-2b) | The meter shows the same window size and compaction point that the trigger uses. | [`#668 the meter and the trigger resolve the same window`](../../../packages/agent-app/tests/context-window-668.test.ts) |
| [MUS-SPEC-04-2C](04-context-window-and-compaction.md#mus-spec-04-2c) | Through a running chat on a router model with no listed window, three turns at 300K tokens each complete on the same thread with no automatic compaction and no compaction request. | [`#668 a router combo with no listed window keeps working at 300K tokens: no automatic compaction, turns complete`](../../../packages/agent-app/tests/compaction-426.test.ts) |
| [MUS-SPEC-04-5A](04-context-window-and-compaction.md#mus-spec-04-5a) | Through a running Codex chat on a model listed at 1M that Codex runs at 258,400, the meter reads 58% at 151K, marks compaction at 85% of 258,400, and Muster compacts once the chat passes 95% of 258,400. | [`#739 a Codex chat on a router model listed at 1M that Codex runs at 258,400: the meter reads the real fill and Muster compacts before the window is full`](../../../packages/agent-app/tests/engine-window-739.test.ts) |
| [MUS-SPEC-04-5B](04-context-window-and-compaction.md#mus-spec-04-5b) | Codex is launched with a compaction point of 85% of the window it reported when that window is smaller than ours, and keeps 850K when it took the 1M window. | [`#739 the compaction point Codex is launched with is never above the window Codex reported`](../../../packages/agent-app/tests/engine-window-739.test.ts) |
| [MUS-SPEC-04-5C](04-context-window-and-compaction.md#mus-spec-04-5c) | After a chat switches models, the window the old model reported no longer sets the meter, the launch or Muster's trigger; it applies again, after a restart too, when the chat switches back. | [`#739 a window one model reported never caps the model the chat switches to, and it is back when the chat switches back`](../../../packages/agent-app/tests/engine-window-739.test.ts) |
| [MUS-SPEC-04-5D](04-context-window-and-compaction.md#mus-spec-04-5d) | For a report of 950,000 (Codex took 1M) and of 258,400, the meter marks compaction at the same point Codex is launched with. | [`#739 when Codex adopts the listed window the meter and the launch agree on one compaction point`](../../../packages/agent-app/tests/engine-window-739.test.ts) |
| [MUS-SPEC-04-910A](04-context-window-and-compaction.md#mus-spec-04-910a) | Claude Code on a router model it does not know starts with the listed window as CLAUDE_CODE_MAX_CONTEXT_TOKENS and compacts at 400K, or at the window when that is smaller. | [`#910 a router alias Claude Code does not know runs with the listed window declared, compacting at 400K at most`](../../../packages/agent-app/tests/declare-window-910.test.ts) |
| [MUS-SPEC-04-910B](04-context-window-and-compaction.md#mus-spec-04-910b) | A Claude id, an id with [1m] and a model with no declared window start Claude Code with no window variable. | [`#910 a Claude id Claude Code knows, and an alias with no declared window, keep Claude Code's own window`](../../../packages/agent-app/tests/declare-window-910.test.ts) |
| [MUS-SPEC-04-910C](04-context-window-and-compaction.md#mus-spec-04-910c) | Your window for a router model is the one Claude Code and Codex are launched with, including the Codex catalog entry. | [`#910 your own window for a router alias reaches both engines: Claude Code, and Codex with its catalog entry`](../../../packages/agent-app/tests/declare-window-910.test.ts) |
| [MUS-SPEC-04-3A](04-context-window-and-compaction.md#mus-spec-04-3a) | On an observed window the meter reads "at least N" with no percentage and no compaction point; a default estimate is labelled as one. | [`#668 meter: observed usage reads "at least N" with no percentage; a default estimate is labelled and never compacts`](../../../packages/agent-app/tests/context-window-668.test.ts) |
| [MUS-SPEC-04-4A](04-context-window-and-compaction.md#mus-spec-04-4a) | Saved per-model windows keep only valid sizes on valid model keys; invalid sizes are refused with a plain message. | [`#668 the policy keeps valid windows per model and drops the rest`](../../../packages/agent-app/tests/context-window-668.test.ts) |
| [MUS-SPEC-04-4B](04-context-window-and-compaction.md#mus-spec-04-4b) | The Settings field accepts 1M, 1.5m, 200k and 1,000,000, and rejects text that is not a size. | [`#668 the Settings field reads 1M, 200k and 1,000,000`](../../../packages/agent-app/tests/context-window-668.test.ts) |
| [MUS-SPEC-04-887A](04-context-window-and-compaction.md#mus-spec-04-887a) | Through a running chat that reads 24 screenshots of 1.6 MB in one turn, every request stays under 32 MB, the oldest images become a short note, the newest screenshot is still sent, the turn and the next one complete, and the transcript says once that older images were left out. | [`#887 a chat that reads many screenshots keeps every request under 32 MB, keeps the newest images and says once that older ones were left out`](../../../packages/agent-app/tests/request-size-887.test.ts) |
| [MUS-SPEC-04-887B](04-context-window-and-compaction.md#mus-spec-04-887b) | When the provider refuses a turn with "Request too large (max 32MB)", the chat ends that turn as a settled failure and offers to continue in a fresh thread with a summary, saying earlier images are left out. | [`#887 a "Request too large (max 32MB)" refusal offers a fresh thread with a summary instead of failing every turn`](../../../packages/agent-app/tests/request-size-887.test.ts) |
| [MUS-SPEC-04-1247A](04-context-window-and-compaction.md#mus-spec-04-1247a) | Through a running default Agent chat on a model without tool search, "hi" carries at most 1,500 tokens of Muster tool schemas, the browser and computer-use servers are still registered, the notes say how to reach every tool, and the tool list is the same on the next turn. | [`#1247 a plain hi in a default Agent chat on a model without tool search carries at most 1500 tokens of Muster tool schemas`](../../../packages/agent-app/tests/context-budget.test.ts) |
| [MUS-SPEC-04-1247B](04-context-window-and-compaction.md#mus-spec-04-1247b) | After the chat used the browser, its next turn lists all 21 browser tools while computer use stays on demand; after it used computer use, all 12 computer-use tools are back and the notes name the tools directly. | [`#1247 a chat that used the browser gets every browser tool on its later turns, and computer use once it used that too`](../../../packages/agent-app/tests/context-budget.test.ts) |
| [MUS-SPEC-04-1247C](04-context-window-and-compaction.md#mus-spec-04-1247c) | A lazy server lists one tool; calling it without a tool returns every tool's description and parameters and runs nothing; a named call runs the real tool with its arguments; a missing argument or unknown tool runs nothing; a read-only chat still cannot click. | [`#1247 an on-demand browser or computer-use tool runs in the same turn through its proxy, with the same rules`](../../../packages/agent-app/tests/tool-packs.test.ts) |
| [MUS-SPEC-04-1247D](04-context-window-and-compaction.md#mus-spec-04-1247d) | On Codex, a proxy call reaches the transcript as the real tool and the approval prompt names the real action; a tool-search model and Claude Code get the full lists and notes. | [`#1247 the transcript and approvals see the real tool, and routes that do not need packs keep every tool`](../../../packages/agent-app/tests/tool-packs.test.ts) |
| [MUS-SPEC-04-1247E](04-context-window-and-compaction.md#mus-spec-04-1247e) | A plain chat lists only office_tool and its notes say how to reach office_setup, office_render and office_verify; a message that names an office file lists all three office tools in that turn and later turns; a chat that used office_tool gets all three next turn. | [`#1247 an office request gets every office tool, office_verify included, and a plain chat reaches them through office_tool`](../../../packages/agent-app/tests/context-budget.test.ts) |
| [MUS-SPEC-04-1247F](04-context-window-and-compaction.md#mus-spec-04-1247f) | office_tool runs office_verify and office_render, answers with every office tool's parameters, runs nothing on a missing path or unknown tool; the stdio server lists the proxy only when started on demand; plain messages do not count as office requests. | [`#1247 office_tool runs office_verify and the other office tools in the same turn`](../../../packages/agent-app/tests/tool-packs.test.ts) |

### Which window a chat uses

<a id="mus-spec-04-1a"></a>
#### MUS-SPEC-04-1A: Your window wins, then the declared sources, then the default

- Precondition: A model has a catalog window of 200K, a provider report of 400K, observed usage of 900K, and the user has set 1M for it.
- Action: Resolve the window for that model, then remove each source in turn. Then resolve a 200K catalog window with a 64K report, and a 1M listed window with a 258,400 report.
- Expected result: The user's 1M wins over everything. Without it, the order is catalog, router listing, provider report, observed usage, then the 128K default, and each result names its source. A report under 95% of the catalog or listing wins: 64K and 258,400, both marked as reported.
- Test: `packages/agent-app/tests/context-window-668.test.ts::#668 resolver order: override > catalog > listing > reported > observed > default`
- Environment: Node test runner; no provider or network.
- Known gaps: Calls the shared resolver directly, not through a running chat. MUS-SPEC-04-2B ties it to the meter and the trigger.
- Evidence: UNVERIFIED

<a id="mus-spec-04-1b"></a>
#### MUS-SPEC-04-1B: Observed usage only raises a guess

- Precondition: A model with no declared window, one with a 128K router listing, one with a 200K catalog window, and one with a 500K provider report.
- Action: Resolve each window after the chat has accepted 100K, 300K or 900K tokens.
- Expected result: Usage under the 128K guess changes nothing. Usage above a listed window raises it to the observed amount. A catalog window and a provider-reported window are kept.
- Test: `packages/agent-app/tests/context-window-668.test.ts::#668 observed usage only raises a guess: it never lowers a window and never overrides a declared one`
- Environment: Node test runner; no provider or network.
- Known gaps: Does not show where observed usage is recorded during a live turn.
- Evidence: UNVERIFIED

### When Muster compacts

<a id="mus-spec-04-2a"></a>
#### MUS-SPEC-04-2A: No automatic compaction on a guessed window

- Precondition: A router chat whose model lists no window has accepted about 300K tokens.
- Action: Ask the trigger where the chat should compact, with no window set, then with the user's 1M window, then with a 100K window the chat is already over.
- Expected result: With no declared window the chat never compacts on its own. With 1M it compacts at 850K (85%). With 100K and 95K used it compacts at 85K.
- Test: `packages/agent-app/tests/context-window-668.test.ts::#668 a default or observed window never starts a proactive compaction; a declared one does`
- Environment: Node test runner; no provider or network.
- Known gaps: Does not run a real compaction turn or check the "too long" error retry.
- Evidence: UNVERIFIED

<a id="mus-spec-04-2b"></a>
#### MUS-SPEC-04-2B: The meter and the trigger agree

- Precondition: A model with a 128K router listing and a user window of 1M; the chat has used about 300K tokens.
- Action: Build the composer's meter view and the compaction trigger for the same chat.
- Expected result: Both use the 1M window marked "set by you", the meter shows 30% and the meter's compaction point equals the trigger's 850K.
- Test: `packages/agent-app/tests/context-window-668.test.ts::#668 the meter and the trigger resolve the same window`
- Environment: Node test runner; renderer view model only, no DOM.
- Known gaps: Checks the meter's view model, not the rendered composer.
- Evidence: UNVERIFIED

<a id="mus-spec-04-2c"></a>
#### MUS-SPEC-04-2C: A chat on a router model with no listed window keeps working

- Precondition: A chat on an HTTP router model that lists no context window. Each turn reports 300K tokens used, past 85% of the 128K default.
- Action: Send three messages in a row through the running app.
- Expected result: All three reach the model and complete on the same provider thread. No automatic compaction row appears and the provider is never asked to compact.
- Test: `packages/agent-app/tests/compaction-426.test.ts::#668 a router combo with no listed window keeps working at 300K tokens: no automatic compaction, turns complete`
- Environment: Node test runner; the agent service with a fake provider that reports token usage; no network.
- Known gaps: Uses a fake provider, not a live router.
- Evidence: UNVERIFIED

### When the engine runs a smaller window

<a id="mus-spec-04-5a"></a>
#### MUS-SPEC-04-5A: The meter and Muster's trigger follow the window Codex runs

- Precondition: A Codex chat on a router model listed at 1M. Codex reports a 258,400 window with each turn's usage (its fallback for a model it has no metadata for).
- Action: Send a message that leaves 151K tokens in use and read the meter. Send another, then two more at 250K in use.
- Expected result: The meter shows 258,400 as the window, 58% used and compaction at 219,640. The second launch is told the reported 258,400. Under the safety net nothing compacts; past 95% of 258,400 one automatic compaction row appears, reading "250K of 258K tokens".
- Test: `packages/agent-app/tests/engine-window-739.test.ts::#739 a Codex chat on a router model listed at 1M that Codex runs at 258,400: the meter reads the real fill and Muster compacts before the window is full`
- Environment: Node test runner; the agent service with a fake Codex provider that reports usage and window; no network.
- Known gaps: Uses a fake provider, not the Codex binary; the meter is checked through its view model, not the rendered composer.
- Evidence: UNVERIFIED

<a id="mus-spec-04-5b"></a>
#### MUS-SPEC-04-5B: Codex compacts inside the window it reported

- Precondition: A Codex route whose model is listed at 1M.
- Action: Launch a chat with no reported window, then one whose last report was 258,400, then one whose last report was 950,000.
- Expected result: The first and third launches carry model_auto_compact_token_limit=850000. The second carries 219640 (85% of 258,400), never 850000.
- Test: `packages/agent-app/tests/engine-window-739.test.ts::#739 the compaction point Codex is launched with is never above the window Codex reported`
- Environment: Node test runner; the provider adapter with a fake Codex core that records launch overrides.
- Known gaps: Does not run the Codex binary, so it does not show Codex honouring the limit.
- Evidence: UNVERIFIED

<a id="mus-spec-04-5c"></a>
#### MUS-SPEC-04-5C: A reported window belongs to the model that reported it

- Precondition: A Codex chat with two router models listed at 1M. Codex runs advisor at 258,400 and says so; wide reports usage without a window, as Claude Code and HTTP routes do.
- Action: Send on advisor at 151K, switch the chat to wide, send two messages at 300K, switch back to advisor, restart Muster and read the meter.
- Expected result: On advisor the meter reads 58%. After the switch it reads 15% of 1M, wide's launch carries no reported window, 300K reads 30% and nothing compacts. Back on advisor after the restart the window is 258,400 again and the meter reads 100%.
- Test: `packages/agent-app/tests/engine-window-739.test.ts::#739 a window one model reported never caps the model the chat switches to, and it is back when the chat switches back`
- Environment: Node test runner; the agent service with a fake provider, reopened on the same data directory; no network.
- Known gaps: Uses a fake provider; the meter is checked through its view model, not the rendered composer.
- Evidence: UNVERIFIED

<a id="mus-spec-04-5d"></a>
#### MUS-SPEC-04-5D: The meter marks the point Codex compacts at

- Precondition: A Codex route whose model is listed at 1M.
- Action: Launch with a last report of 950,000, then of 258,400, and read the meter with each report.
- Expected result: For 950,000 the meter keeps the 1M window and both the meter and the launch say 850,000. For 258,400 both say 219,640.
- Test: `packages/agent-app/tests/engine-window-739.test.ts::#739 when Codex adopts the listed window the meter and the launch agree on one compaction point`
- Environment: Node test runner; the provider adapter with a fake Codex core that records launch overrides, and the meter's view model.
- Known gaps: Does not run the Codex binary.
- Evidence: UNVERIFIED

### Telling the engine the window

<a id="mus-spec-04-910a"></a>
#### MUS-SPEC-04-910A: Claude Code is told the window of a router model it does not know

- Precondition: A router whose listing gives intelligent-planner a 1M window and advisor a 300K window. The router says both run Claude models, and Claude Code is installed.
- Action: Send a message in a Full access chat on each model.
- Expected result: Claude Code starts with CLAUDE_CODE_MAX_CONTEXT_TOKENS=1000000 and CLAUDE_CODE_AUTO_COMPACT_WINDOW=400000 for intelligent-planner, and with 300000 and 300000 for advisor. Neither start sets CLAUDE_CODE_DISABLE_UNKNOWN_MODEL_WINDOW_ENFORCEMENT or DISABLE_COMPACT.
- Test: `packages/agent-app/tests/declare-window-910.test.ts::#910 a router alias Claude Code does not know runs with the listed window declared, compacting at 400K at most`
- Environment: Node test runner; the agent service, provider adapter and Claude Code adapter with a fake `claude` that records its environment, a fake router and a fake Codex client; no network.
- Known gaps: Does not run the real Claude Code, so it does not show Claude Code honouring the variables. Their names and limits were checked in Claude Code 2.1.322.
- Evidence: UNVERIFIED

<a id="mus-spec-04-910b"></a>
#### MUS-SPEC-04-910B: A model Claude Code knows, or one with no declared window, keeps Claude Code's own window

- Precondition: The same router, with cc/claude-opus-5-5 and opus[1m] listed at 1M and combo-unlisted listed with no window. The router says all three run Claude models.
- Action: Send a message in a Full access chat on each model.
- Expected result: None of the three Claude Code starts sets CLAUDE_CODE_MAX_CONTEXT_TOKENS, CLAUDE_CODE_AUTO_COMPACT_WINDOW, CLAUDE_CODE_DISABLE_UNKNOWN_MODEL_WINDOW_ENFORCEMENT or DISABLE_COMPACT.
- Test: `packages/agent-app/tests/declare-window-910.test.ts::#910 a Claude id Claude Code knows, and an alias with no declared window, keep Claude Code's own window`
- Environment: Node test runner; the agent service, provider adapter and Claude Code adapter with a fake `claude` that records its environment, a fake router and a fake Codex client; no network.
- Known gaps: Muster treats every id that names a Claude model as known, including a prefixed one such as cc/claude-opus-5-5; whether Claude Code resolves that prefix is up to Claude Code.
- Evidence: UNVERIFIED

<a id="mus-spec-04-910c"></a>
#### MUS-SPEC-04-910C: Your window reaches both engines

- Precondition: The router lists intelligent-planner at 1M, and Settings › Models sets it to 300,000. The router's models are added to the Codex launcher's merged catalog.
- Action: Send a message in a Full access chat on intelligent-planner (Claude Code). Then, with Claude Code not installed, send one in a Workspace chat on it (the Codex client).
- Expected result: Claude Code starts with CLAUDE_CODE_MAX_CONTEXT_TOKENS=300000 and CLAUDE_CODE_AUTO_COMPACT_WINDOW=300000. Codex is launched with model_context_window=300000 and model_auto_compact_token_limit=255000, and the launcher's merged catalog entry for intelligent-planner has context_window and max_context_window 300000. Other router models keep their listed window.
- Test: `packages/agent-app/tests/declare-window-910.test.ts::#910 your own window for a router alias reaches both engines: Claude Code, and Codex with its catalog entry`
- Environment: Node test runner; the agent service with its models domain, provider adapter and Claude Code adapter with a fake `claude`, a fake router, a fake Codex client, and the Codex launcher's catalog merge on a one-model catalog; no network.
- Known gaps: Does not run Codex, so it does not show Codex honouring the entry. A router route with no model catalog of its own gets no merged catalog, so Codex still runs its models at its 272K fallback.
- Evidence: UNVERIFIED

### What the meter says

<a id="mus-spec-04-3a"></a>
#### MUS-SPEC-04-3A: An observed window is not shown as 100% full

- Precondition: A chat with no declared window has used 299,984 tokens; another has used 40K.
- Action: Build the meter view for each.
- Expected result: The first reads "observed (at least 299,984)" with no percentage, no remaining count and no compaction point. The second shows 31% of the 128K estimate, is labelled as an estimate and has no compaction point.
- Test: `packages/agent-app/tests/context-window-668.test.ts::#668 meter: observed usage reads "at least N" with no percentage; a default estimate is labelled and never compacts`
- Environment: Node test runner; renderer view model only, no DOM.
- Known gaps: Checks the view model text, not the rendered tooltip.
- Evidence: UNVERIFIED

### Setting your own window

<a id="mus-spec-04-4a"></a>
#### MUS-SPEC-04-4A: Only valid window sizes are saved

- Precondition: Saved settings hold windows for a valid model key, a size of 5 tokens, a key without a provider, and a fractional size.
- Action: Load the settings, then validate 1,000,000, NaN and 999 as new sizes.
- Expected result: Only the valid model keeps its 1M window. 1,000,000 is accepted. NaN and 999 are refused with "whole number of tokens".
- Test: `packages/agent-app/tests/context-window-668.test.ts::#668 the policy keeps valid windows per model and drops the rest`
- Environment: Node test runner; no provider or network.
- Known gaps: Does not drive the Settings › Models form.
- Evidence: UNVERIFIED

<a id="mus-spec-04-4b"></a>
#### MUS-SPEC-04-4B: The Settings field reads common ways of writing a size

- Precondition: The context window field in Settings › Models.
- Action: Read "1M", "1.5m", "200k", "1,000,000", "lots" and an empty value.
- Expected result: They read as 1,000,000, 1,500,000, 200,000 and 1,000,000. "lots" and an empty value are not a size.
- Test: `packages/agent-app/tests/context-window-668.test.ts::#668 the Settings field reads 1M, 200k and 1,000,000`
- Environment: Node test runner; no provider or network.
- Known gaps: Calls the field's parser, not the rendered field.
- Evidence: UNVERIFIED

### When images make the request too large

<a id="mus-spec-04-887a"></a>
#### MUS-SPEC-04-887A: Many images in a chat never push a request over 32 MB

- Precondition: A chat on a router model that takes images, run over the router's Messages API. The router refuses any request over 32 MB, as Anthropic does. The folder holds 24 screenshots of about 1.6 MB each.
- Action: Send a message; the model reads the 24 screenshots one by one in the same turn, then answers. Then send a second message.
- Expected result: No request the router receives is over 32 MB, so none is refused. The oldest screenshots are replaced in the request by a one-line note; the newest screenshot is still sent as an image. Both turns complete. One notice in the transcript says that older images were left out to stay under the provider's size limit.
- Test: `packages/agent-app/tests/request-size-887.test.ts::#887 a chat that reads many screenshots keeps every request under 32 MB, keeps the newest images and says once that older ones were left out`
- Environment: Node test runner; the agent service with a fake router (fetch) that enforces the 32 MB limit; real PNG files in a temp folder; no network.
- Known gaps: Uses a fake router, not a live provider. Images are left out, not downscaled. Claude Code and Codex keep their own history, so Muster cannot trim their requests; MUS-SPEC-04-887B covers what those routes show instead.
- Evidence: UNVERIFIED

<a id="mus-spec-04-887b"></a>
#### MUS-SPEC-04-887B: A request-size refusal offers a fresh thread

- Precondition: A chat on a router model run over the Messages API. The router answers the turn with HTTP 413 and "Request too large (max 32MB)", as a provider does when its own history (Claude Code, Codex) has grown too large.
- Action: Send a message.
- Expected result: The turn ends as a settled failure, not an unconfirmed one. A notice says the conversation grew past the provider's request size limit, that continuing in a fresh thread with a summary leaves earlier images out, and offers that action.
- Test: `packages/agent-app/tests/request-size-887.test.ts::#887 a "Request too large (max 32MB)" refusal offers a fresh thread with a summary instead of failing every turn`
- Environment: Node test runner; the agent service with a fake router (fetch); no network.
- Known gaps: Does not click the action; the fresh-thread path itself is covered by the compaction cases. Uses a fake router, not the Claude Code or Codex binary.
- Evidence: UNVERIFIED

### Tool schemas on every turn

<a id="mus-spec-04-1247a"></a>
#### MUS-SPEC-04-1247A: A plain message carries few tool schemas when the chat has not used the browser, computer use or office tools

- Precondition: A default Agent chat (Workspace access, not in a project) on a model without tool search. The in-app browser bridge and Muster's computer use are available, as on a Mac. Before this change such a chat carried about 5,950 tokens of Muster tool schemas on every request (browser about 2,960, computer use about 1,630).
- Action: Send "hi", then send another message.
- Expected result: The run carries at most 1,500 tokens of Muster tool schemas (counted as characters / 4 over what each server lists). The browser and computer-use servers are still registered. The notes tell the agent how to reach every browser, computer-use and office tool. The second turn has the same tool list, so the provider can cache it.
- Test: `packages/agent-app/tests/context-budget.test.ts::#1247 a plain hi in a default Agent chat on a model without tool search carries at most 1500 tokens of Muster tool schemas`
- Environment: Node test runner; the agent service with a fake provider; the browser and computer-use servers' own handlers answer tools/list; no network.
- Known gaps: Tokens are estimated as characters / 4, not counted by a tokenizer. Does not run the Codex binary or a live model, so it does not show how often a model asks for parameters before a first call.
- Evidence: UNVERIFIED

<a id="mus-spec-04-1247b"></a>
#### MUS-SPEC-04-1247B: Using the browser or computer use brings back its full tool list

- Precondition: The chat from MUS-SPEC-04-1247A.
- Action: In one turn the agent opens a page through the browser proxy; send another message. Then in one turn the agent reads an app's state; send another message.
- Expected result: The turn after the browser call lists all 21 browser tools, and computer use still lists only its proxy. The turn after the computer-use call lists all 12 computer-use tools, and the notes name the tools directly again.
- Test: `packages/agent-app/tests/context-budget.test.ts::#1247 a chat that used the browser gets every browser tool on its later turns, and computer use once it used that too`
- Environment: Node test runner; the agent service with a fake provider that reports the tool calls; no network.
- Known gaps: Which packs a chat used is kept in memory, so after Muster restarts a chat starts on demand again (its tools still work through the proxy).
- Evidence: UNVERIFIED

<a id="mus-spec-04-1247c"></a>
#### MUS-SPEC-04-1247C: An on-demand tool works in the same turn

- Precondition: The browser server and the computer-use server started with on-demand tools, as for a chat that has not used them. The computer-use chat is read-only.
- Action: List the tools. Call the proxy without a tool, with a browser tool and its arguments, with arguments sent as a JSON string, with a required argument missing, with an unknown tool, and ask computer use to click.
- Expected result: Each server lists one tool. A call without a tool returns every tool's description and parameters and runs nothing. A named call runs the real tool with its arguments, the same way a direct call does. A missing argument or an unknown tool runs nothing and says what is needed. The read-only computer-use chat is offered only the read tools, and a click is refused with the same read-only message as before. Without on-demand tools both servers list every tool.
- Test: `packages/agent-app/tests/tool-packs.test.ts::#1247 an on-demand browser or computer-use tool runs in the same turn through its proxy, with the same rules`
- Environment: Node test runner; the servers' message handlers with a fake bridge and a fake helper; no network.
- Known gaps: Does not start the server processes over stdio.
- Evidence: UNVERIFIED

<a id="mus-spec-04-1247d"></a>
#### MUS-SPEC-04-1247D: The transcript and approvals show the real tool; other routes keep every tool

- Precondition: A chat with on-demand browser and computer-use tools, on a Codex route with one model without tool search and one with it, and a Claude Code route.
- Action: Run a turn in which the agent clicks through the browser proxy and computer use asks for approval through its proxy. Run the same chat on the tool-search model and on Claude Code.
- Expected result: The transcript gets a muster_browser / browser_click row with the click's own arguments. The approval prompt names "click", not the proxy. The tool-search model and Claude Code get the full tool lists and the usual notes, with no proxy.
- Test: `packages/agent-app/tests/tool-packs.test.ts::#1247 the transcript and approvals see the real tool, and routes that do not need packs keep every tool`
- Environment: Node test runner; the provider adapter with a fake Codex core; no network.
- Known gaps: The approval prompt text comes from Codex; the test uses the shape seen in Codex 0.180. HTTP routes keep their native browser tools unchanged.
- Evidence: UNVERIFIED

<a id="mus-spec-04-1247e"></a>
#### MUS-SPEC-04-1247E: Office tools stay one call away and load in full for an office request

- Precondition: The chat from MUS-SPEC-04-1247A. The muster_office server offers office_setup, office_render and office_verify (about 450 tokens of schemas since office_verify was added; with them listed in full a plain "hi" carried about 1,665 tokens).
- Action: Send "hi". Then send a message that names budget.xlsx and a Word document, then "thanks". In a second chat, the agent calls office_verify through office_tool; send another message.
- Expected result: After "hi" the office server lists only office_tool, and the notes name office_tool "office_setup", "office_render" and "office_verify". The office request turn and the turn after it list all three office tools, and the notes name muster_office office_verify directly. The second chat lists all three office tools after its proxy call.
- Test: `packages/agent-app/tests/context-budget.test.ts::#1247 an office request gets every office tool, office_verify included, and a plain chat reaches them through office_tool`
- Environment: Node test runner; the agent service with a fake provider that reports tool calls; no network.
- Known gaps: An office request is spotted from words and file names in the newest message and its attachments; a request worded otherwise still reaches every office tool through office_tool in the same turn. Like the other packs, which chats used office tools is kept in memory.
- Evidence: UNVERIFIED

<a id="mus-spec-04-1247f"></a>
#### MUS-SPEC-04-1247F: office_tool runs the real office tools

- Precondition: The office tool host, as the muster_office server reaches it for a chat with on-demand office tools.
- Action: Call office_tool without a tool, with office_verify and no path, with office_verify on a broken .docx, with office_render, and with an unknown tool. Read the stdio server source. Check a few messages for office requests.
- Expected result: Without a tool it returns every office tool's description and parameters. office_verify without a path runs nothing and says so. office_verify on the broken file runs and fails it. office_render runs. An unknown tool lists the office tools. The server lists only office_tool when started on demand and every office tool otherwise. "write it up as report.docx" and "Make a spreadsheet of these costs" count as office requests; "hi", "fix the word count bug" and "refactor the presentation layer" do not.
- Test: `packages/agent-app/tests/tool-packs.test.ts::#1247 office_tool runs office_verify and the other office tools in the same turn`
- Environment: Node test runner; the office tool host without its HTTP endpoint, with a fake renderer; no network.
- Known gaps: Does not start the stdio server process.
- Evidence: UNVERIFIED

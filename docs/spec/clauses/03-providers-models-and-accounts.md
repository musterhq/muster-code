# MUS-SPEC-03: Providers, models and accounts

A provider is where the agent's model runs: a local coding agent CLI, an HTTP model router, or a custom endpoint. An account is the sign-in or key the provider uses.

What the user can do:
- connect, sign in to and remove providers, including custom OpenAI-compatible endpoints;
- see each provider's models, hide models, set default models and prices, and pick a model and reasoning effort per chat;
- see when a provider is missing, signed out or failing, with a plain fix.

Boundaries:
- Keys and tokens live in the system secret store, never in plain settings files (clause [19](19-security-and-redaction.md)).
- A model list that cannot be read falls back to the last good list or a built-in one, and says so.
- Context window sizes are clause [04](04-context-window-and-compaction.md). Usage and cost are clause [17](17-usage-cost-and-ledger.md).

## Acceptance cases

| Case | What the assertions check | Test |
|---|---|---|
| [MUS-SPEC-03-1156W](03-providers-models-and-accounts.md#mus-spec-03-1156w) | Only parent reentry separates the replies. The revised answer appears once and input closes after its result. An interrupted reentry cannot return the previous success. | [`a returning parent streams the revised reply once`](../../../packages/agent-app/tests/steering-433.test.ts) |
| [MUS-SPEC-03-1156V](03-providers-models-and-accounts.md#mus-spec-03-1156v) | Both updates follow the tool result in order. One boundary separates the draft from the final reply. The saved conversation retains both replies, signed blocks and each update once. | [`only the revised reply completes a steered Messages turn`](../../../packages/agent-app/tests/claude-messages-driver.test.ts) |
| [MUS-SPEC-03-944B](03-providers-models-and-accounts.md#mus-spec-03-944b) | No tool runs and no follow-up is sent when the stream closes after a tool delta or reports a length cutoff. | [`a truncated HTTP tool call cannot write a file`](../../../packages/agent-app/tests/http-router-384.test.ts) |
| [MUS-SPEC-03-944A](03-providers-models-and-accounts.md#mus-spec-03-944a) | Both adapters show the partial text, report a failed dispatched attempt and do not resend. A final stop reason or explicit end marker succeeds. | [`HTTP replies require a completion signal before reporting success`](../../../packages/agent-app/tests/http-router-384.test.ts) |
| [MUS-SPEC-03-398B](03-providers-models-and-accounts.md#mus-spec-03-398b) | A gateway reports non-chat exclusions alongside its live chat list. | [`a gateway catalog reports the non-chat models omitted from its live list`](../../../packages/agent-app/tests/codex-catalog-merge-588.test.ts) |
| [MUS-SPEC-03-398A](03-providers-models-and-accounts.md#mus-spec-03-398a) | The card says Not checked yet, labels chat models, and reports the excluded models. | [`an unprobed gateway says not checked yet and explains its model count`](../../../packages/agent-app/tests/ui-sweep-dom.tsx) |
| [MUS-SPEC-03-721H](03-providers-models-and-accounts.md#mus-spec-03-721h) | With no Codex, npm, Node or other app on the machine, installing Codex gives a managed copy that reports its version, and chats run that native binary. | [`MUS-SPEC-03-721H: on a machine with no Codex, npm or Node, one click installs a Codex that runs`](../../../packages/agent-app/tests/cli-maintenance.test.ts) |
| [MUS-SPEC-03-721I](03-providers-models-and-accounts.md#mus-spec-03-721i) | A download whose checksum does not match the registry's fails with a message naming the checksum, leaves no files and does not change which Codex chats use. | [`MUS-SPEC-03-721I: a download that fails its checksum installs nothing`](../../../packages/agent-app/tests/cli-maintenance.test.ts) |
| [MUS-SPEC-03-1A](03-providers-models-and-accounts.md#mus-spec-03-1a) | All four turns complete without reconnecting; one request per turn with valid credentials; real counters preserved. | [`router usage compatibility: two independent chats complete successive turns without reconnecting`](../../../packages/agent-app/tests/router-usage-workflow.test.ts) |
| [MUS-SPEC-03-1B](03-providers-models-and-accounts.md#mus-spec-03-1b) | The first turn completes and the truncated one fails, on the same thread. | [`router usage compatibility: a genuinely truncated stream still fails`](../../../packages/agent-app/tests/router-usage-workflow.test.ts) |
| [MUS-SPEC-03-1C](03-providers-models-and-accounts.md#mus-spec-03-1c) | 404 without the private path; nothing forwarded; the real request is forwarded unchanged. | [`router bridge: a request without the private path prefix is refused and never forwarded`](../../../packages/agent-app/tests/responses-compat.test.ts) |
| [MUS-SPEC-03-1D](03-providers-models-and-accounts.md#mus-spec-03-1d) | 502 naming ECONNREFUSED, with no credentials or address in it. | [`router bridge: when the router cannot be reached the 502 says why, without the address or credentials`](../../../packages/agent-app/tests/responses-compat.test.ts) |
| [MUS-SPEC-03-588A](03-providers-models-and-accounts.md#mus-spec-03-588a) | A ChatGPT route with an older profile catalog also offers the newer models in Codex's own account cache, after the catalog's models, each once. | [`a stale profile catalog does not hide the newer models the account cache lists`](../../../packages/agent-app/tests/codex-catalog-merge-588.test.ts) |
| [MUS-SPEC-03-588B](03-providers-models-and-accounts.md#mus-spec-03-588b) | Models the cache or the profile catalog marks hidden, and ids that are not OpenAI's, are not added; a gateway profile catalog is not extended. | [`hidden models and non-OpenAI ids stay out of the merged list, and a gateway catalog is not extended`](../../../packages/agent-app/tests/codex-catalog-merge-588.test.ts) |
| [MUS-SPEC-03-463A](03-providers-models-and-accounts.md#mus-spec-03-463a) | After a busy turn full of tool rows, the digest for the new provider still holds the first request, every later user message, the last assistant summary and the folder's branch and changes; the repo's own hook does not run. | [`digest on a busy turn still leads with the task: first request, every user message, last summary and git state`](../../../packages/agent-app/tests/fork-edit.test.ts) |
| [MUS-SPEC-03-567A](03-providers-models-and-accounts.md#mus-spec-03-567a) | The Gemini arguments carry the whole message in `--prompt=…` or as a token that does not start with "-". | [`Gemini: a prompt starting with a dash is never a separate argv token after --prompt`](../../../packages/agent-app/tests/cli-dash-prompt.test.ts) |
| [MUS-SPEC-03-567B](03-providers-models-and-accounts.md#mus-spec-03-567b) | For the message "--version is wrong in package.json, fix it" the OpenCode argument holding it does not start with a dash. | [`OpenCode: a message starting with dashes is not passed as a flag`](../../../packages/agent-app/tests/cli-dash-prompt.test.ts) |
| [MUS-SPEC-03-568A](03-providers-models-and-accounts.md#mus-spec-03-568a) | About 90 KB of three-byte characters from run_command comes back with no "�" and in the right order. | [`run_command output keeps multi-byte characters that straddle pipe chunks`](../../../packages/agent-app/tests/http-tools-encoding.test.ts) |
| [MUS-SPEC-03-568B](03-providers-models-and-accounts.md#mus-spec-03-568b) | Reading a file larger than the limit that is made of two-byte characters returns text with no "�". | [`read_file cut at the size limit does not end in a broken character`](../../../packages/agent-app/tests/http-tools-encoding.test.ts) |
| [MUS-SPEC-03-568C](03-providers-models-and-accounts.md#mus-spec-03-568c) | A Latin-1 file is either left byte-for-byte unchanged with a message that names UTF-8, or only the edited bytes change. | [`edit_file refuses a file that is not UTF-8 instead of rewriting its other bytes`](../../../packages/agent-app/tests/http-tools-encoding.test.ts) |
| [MUS-SPEC-03-568D](03-providers-models-and-accounts.md#mus-spec-03-568d) | After keeping the newest 80 messages the history starts with a user message even when two user messages came in a row. | [`trimming to the newest 80 messages never leaves the history starting with a reply`](../../../packages/agent-app/tests/http-history-shape.test.ts) |
| [MUS-SPEC-03-568E](03-providers-models-and-accounts.md#mus-spec-03-568e) | After a size trim the history still starts with a user message. | [`trimming by size never leaves the history starting with a reply`](../../../packages/agent-app/tests/http-history-shape.test.ts) |
| [MUS-SPEC-03-568F](03-providers-models-and-accounts.md#mus-spec-03-568f) | A saved file that starts with a reply and holds an empty reply is resumed as q, "(no reply)", q2, a. | [`a history saved by an older build is resent from its first user message, with no empty reply`](../../../packages/agent-app/tests/http-history-shape.test.ts) |
| [MUS-SPEC-03-568G](03-providers-models-and-accounts.md#mus-spec-03-568g) | After a turn that only streamed reasoning, the next request to the Anthropic API holds no empty message. | [`a turn that produced no text is not resent as an empty assistant message`](../../../packages/agent-app/tests/http-history-shape.test.ts) |
| [MUS-SPEC-03-688A](03-providers-models-and-accounts.md#mus-spec-03-688a) | The second request carries the first reply's thinking block, with its text and signature exactly as received, then the tool call, then the tool result. | [`a tool round sends the signed thinking and tool call back exactly as received`](../../../packages/agent-app/tests/claude-messages-driver.test.ts) |
| [MUS-SPEC-03-688B](03-providers-models-and-accounts.md#mus-spec-03-688b) | The request for the second turn holds the first turn's user message, every assistant block (thinking with signature, tool call, final text) and the tool result, unchanged, before the new message. | [`the next turn resends every earlier block unchanged`](../../../packages/agent-app/tests/claude-messages-driver.test.ts) |
| [MUS-SPEC-03-688C](03-providers-models-and-accounts.md#mus-spec-03-688c) | The next request carries the redacted_thinking block with its data unchanged. | [`redacted thinking is sent back unchanged`](../../../packages/agent-app/tests/claude-messages-driver.test.ts) |
| [MUS-SPEC-03-688D](03-providers-models-and-accounts.md#mus-spec-03-688d) | The thinking text reaches the chat's reasoning stream, and the answer text reaches the reply, in order. | [`thinking and text stream to the chat as they arrive`](../../../packages/agent-app/tests/claude-messages-driver.test.ts) |
| [MUS-SPEC-03-688E](03-providers-models-and-accounts.md#mus-spec-03-688e) | Each request offers the tools that access level allows, in the Messages tool format: Read only can only read and list, Workspace can also edit files, Full access can also run commands. | [`the tools offered follow the chat's access level`](../../../packages/agent-app/tests/claude-messages-driver.test.ts) |
| [MUS-SPEC-03-688F](03-providers-models-and-accounts.md#mus-spec-03-688f) | The turn fails with the router's error message, and nothing is resent. | [`a router error fails the turn with its message`](../../../packages/agent-app/tests/claude-messages-driver.test.ts) |
| [MUS-SPEC-03-688G](03-providers-models-and-accounts.md#mus-spec-03-688g) | The request carries the saved earlier blocks, signatures included, unchanged. | [`a restart continues with the saved blocks unchanged`](../../../packages/agent-app/tests/claude-messages-driver.test.ts) |
| [MUS-SPEC-03-688H](03-providers-models-and-accounts.md#mus-spec-03-688h) | The router receives a Messages request (not a Codex run) with the chat's prompt and tools; the Codex client is never started; the instructions sent do not mention tools the Messages route lacks. | [`a Claude model in a Full access chat on a router gateway runs over the Messages API, with the overrides the service adds`](../../../packages/agent-app/tests/claude-messages-lane.test.ts) |
| [MUS-SPEC-03-688I](03-providers-models-and-accounts.md#mus-spec-03-688i) | The combo whose probe reports a Claude model runs over the Messages API; the one that reports a GPT model runs on Codex; each is probed once inside the cache window; after it, the chat already on the Messages API is not probed again and a new chat is. | [`a router combo runs over the Messages API only when its probe reports a Claude model, and the answer is cached`](../../../packages/agent-app/tests/claude-messages-lane.test.ts) |
| [MUS-SPEC-03-688J](03-providers-models-and-accounts.md#mus-spec-03-688j) | Both turns run on the Codex client; the router receives no Messages request. | [`Workspace chats and turns with project tools stay on the Codex route`](../../../packages/agent-app/tests/claude-messages-lane.test.ts) |
| [MUS-SPEC-03-688K](03-providers-models-and-accounts.md#mus-spec-03-688k) | A Codex chat given Full access continues its Codex thread with no notice. A Messages chat set to Workspace runs on Codex in a fresh thread whose prompt holds the earlier exchange, with one notice recording `lane-unavailable`; given Full access again it stays on that Codex thread. | [`a Codex chat given Full access stays on its Codex thread; a Messages chat set to Workspace moves to Codex with a summary, not its thread`](../../../packages/agent-app/tests/claude-messages-lane.test.ts) |
| [MUS-SPEC-03-688L](03-providers-models-and-accounts.md#mus-spec-03-688l) | The turn is retried once with a freshly fetched token and completes; the second request carries the new token. | [`a 401 is retried once with a fresh token before the turn fails`](../../../packages/agent-app/tests/claude-messages-lane.test.ts) |
| [MUS-SPEC-03-688M](03-providers-models-and-accounts.md#mus-spec-03-688m) | The Messages-lane chat is interrupted with no recovery needed and the provider is never asked; the same chat on the Codex client still needs recovery. | [`a run on the Messages lane that was open when Muster closed is interrupted, never asked about at the provider`](../../../packages/agent-app/tests/claude-messages-lane.test.ts) |
| [MUS-SPEC-03-688N](03-providers-models-and-accounts.md#mus-spec-03-688n) | The saved conversation starts with a user message that holds the person's own text, stays within its limits and holds no image data. | [`saved Claude history never starts with an assistant message`](../../../packages/agent-app/tests/claude-messages-driver.test.ts) |
| [MUS-SPEC-03-688O](03-providers-models-and-accounts.md#mus-spec-03-688o) | An error event before any content is retried once and the turn completes; an error after text has streamed fails the turn without resending; every request asks for high effort. | [`an error event before any content is sent once more; after content it fails the turn`](../../../packages/agent-app/tests/claude-messages-driver.test.ts) |
| [MUS-SPEC-03-688P](03-providers-models-and-accounts.md#mus-spec-03-688p) | The turn runs over the Messages API with a native ask_user tool offered; the call returns the default at once, a non-blocking question card is posted, and the turn completes on the Messages lane. | [`a Full access Claude turn still runs over the Messages API when the service adds the ask_user server, and ask_user returns the default`](../../../packages/agent-app/tests/claude-messages-lane.test.ts) |
| [MUS-SPEC-03-866A](03-providers-models-and-accounts.md#mus-spec-03-866a) | With the device tool server added, the turn still runs over the Messages API (the Codex client never runs), completes on the Messages lane, and the request carries no device tool and no device note. | [`a Full access Claude turn with device tools on still runs over the Messages API, without the device server or its note`](../../../packages/agent-app/tests/claude-messages-lane.test.ts) |
| [MUS-SPEC-03-866B](03-providers-models-and-accounts.md#mus-spec-03-866b) | With the device tool server added, the turn through Claude Code loads `muster_device` in its MCP config next to the user's server. | [`with device tools on, a router Claude turn through Claude Code keeps the device server`](../../../packages/agent-app/tests/router-claude-code-730.test.ts) |
| [MUS-SPEC-03-716A](03-providers-models-and-accounts.md#mus-spec-03-716a) | When the copy of the thread is refused too, one fresh thread starts with a summary of the earlier messages; the chat ends completed on it, with one notice for the copy and one for the summary. | [`when the copy is refused too, one fresh conversation starts with a summary`](../../../packages/agent-app/tests/replay-expired-716.test.ts) |
| [MUS-SPEC-03-716B](03-providers-models-and-accounts.md#mus-spec-03-716b) | If the copy and the fresh conversation are both refused there is no fourth attempt and the error is shown through the usual recovery notice. | [`when the copy and the fresh conversation are refused with the same 409 there is no fourth attempt and the error is shown`](../../../packages/agent-app/tests/replay-expired-716.test.ts) |
| [MUS-SPEC-03-767A](03-providers-models-and-accounts.md#mus-spec-03-767a) | Through the real coding client, a router that refuses the thread's session gets the turn from a new session whose request carries every earlier user message and reply as history, with no digest; one notice says the chat continues in a copy; later turns keep working. | [`a router that refuses a thread's session continues the turn with the whole earlier conversation`](../../../packages/agent-app/tests/router-refused-session-767.test.ts) |
| [MUS-SPEC-03-767B](03-providers-models-and-accounts.md#mus-spec-03-767b) | A resume refused with "replay state expired or is unavailable" before output is retried once in a copy of the saved thread (`thread/fork`), with no summary; the message reaches the provider twice at most and the chat ends completed on the copy. | [`a resumed router thread whose replay state expired continues in one copy of the thread, without a summary`](../../../packages/agent-app/tests/replay-expired-716.test.ts) |
| [MUS-SPEC-03-716C](03-providers-models-and-accounts.md#mus-spec-03-716c) | A 409 with other text, or the same text after the turn produced output, does not start a fresh conversation. | [`a 409 with other text, or after the turn produced output, does not start a fresh conversation`](../../../packages/agent-app/tests/replay-expired-716.test.ts) |
| [MUS-SPEC-03-722A](03-providers-models-and-accounts.md#mus-spec-03-722a) | After the router loses an earlier tool call's replay state, the next message completes on the same thread with the earlier tool output still in the history: one refused request, one accepted retry, no fresh-conversation notice, and the turn after it is not refused. | [`a router that lost an old tool call's replay state does not reset the chat: same thread, full history, no fresh conversation`](../../../packages/agent-app/tests/router-replay-722.test.ts) |
| [MUS-SPEC-03-722B](03-providers-models-and-accounts.md#mus-spec-03-722b) | Only the replay refusal is retried, and only once; any other 409 reaches the coding client unchanged with its request sent as is. | [`the bridge retries only the replay refusal, only once, and passes every other 409 through unchanged`](../../../packages/agent-app/tests/router-replay-722.test.ts) |
| [MUS-SPEC-03-724A](03-providers-models-and-accounts.md#mus-spec-03-724a) | The first message on the new provider carries a summary of the earlier conversation ahead of the new text and says so in a notice; later messages continue the new provider conversation without it. | [`switching a chat to a model on another provider keeps the conversation: the first message there carries the earlier one`](../../../packages/agent-app/tests/provider-switch-context-724.test.ts) |
| [MUS-SPEC-03-724B](03-providers-models-and-accounts.md#mus-spec-03-724b) | The next message continues the same provider thread with no summary added. | [`another model on the same provider account continues the same provider conversation without a summary`](../../../packages/agent-app/tests/provider-switch-context-724.test.ts) |
| [MUS-SPEC-03-720A](03-providers-models-and-accounts.md#mus-spec-03-720a) | The chat runs in Muster's own coding-client home under its data folder: no thread or thread index is written to the person's home, the person's profile is untouched, and follow-ups continue the same thread. | [`a new chat runs in Muster’s own coding-client home: nothing is written to the person’s home, which keeps its configuration`](../../../packages/agent-app/tests/own-codex-home-720.test.ts) |
| [MUS-SPEC-03-720B](03-providers-models-and-accounts.md#mus-spec-03-720b) | A chat started before the change continues on its own thread with its earlier messages, and the person's copy of that thread is not written to again. | [`a chat started before the change continues its own thread with its history, without writing to the person’s home again`](../../../packages/agent-app/tests/own-codex-home-720.test.ts) |
| [MUS-SPEC-03-720C](03-providers-models-and-accounts.md#mus-spec-03-720c) | Usage limits recorded in the person's home by their other coding apps still show for that account, the newest reading winning. | [`usage limits recorded by the person’s other coding apps still show for a chat that runs in Muster’s own home`](../../../packages/agent-app/tests/own-codex-home-720.test.ts) |
| [MUS-SPEC-03-730A](03-providers-models-and-accounts.md#mus-spec-03-730a) | Claude Code starts once in the chat folder against the router URL with the route token, the chosen model with every alias pinned to it, no Anthropic API key, Workspace's permission mode and the user's tool server; the Codex client and the Messages API are not used; the answer shows and the thread is a Claude Code thread. | [`a Workspace router Claude turn with a user tool server runs through Claude Code against the router, never the Codex client`](../../../packages/agent-app/tests/router-claude-code-730.test.ts) |
| [MUS-SPEC-03-730B](03-providers-models-and-accounts.md#mus-spec-03-730b) | The second turn resumes the first turn's Claude Code session with the new message alone. | [`the next router Claude turn resumes the same Claude Code session without a summary`](../../../packages/agent-app/tests/router-claude-code-730.test.ts) |
| [MUS-SPEC-03-730C](03-providers-models-and-accounts.md#mus-spec-03-730c) | A GPT model, a GPT combo and a connector turn on the same router run on the Codex client; only the Claude combo's turn starts Claude Code. | [`on one router, only the Claude turn runs through Claude Code; GPT models, GPT combos and connector turns stay on the Codex client`](../../../packages/agent-app/tests/router-claude-code-730.test.ts) |
| [MUS-SPEC-03-730D](03-providers-models-and-accounts.md#mus-spec-03-730d) | After Claude Code is installed, the chat's next turn continues its Codex thread with no notice and Claude Code does not start; a new chat on the same model runs through Claude Code with no earlier messages. | [`a chat whose earlier turns ran on the Codex client stays there after Claude Code is installed; a new chat uses Claude Code`](../../../packages/agent-app/tests/router-claude-code-730.test.ts) |
| [MUS-SPEC-03-740A](03-providers-models-and-accounts.md#mus-spec-03-740a) | With a Codex profile inherited from the parent shell, a config.toml provider route still lists its models and answers a chat with its own provider. | [`(b) a Codex config.toml provider with [auth] command: models listed and a chat answered with the command’s token`](../../../packages/agent-app/tests/provider-auth-e2e.test.ts) |
| [MUS-SPEC-03-384A](03-providers-models-and-accounts.md#mus-spec-03-384a) | A follow-up after restarting the adapter answers from the earlier file result, without reading the deleted file again. | [`an HTTP follow-up after restart can answer from an earlier tool result`](../../../packages/agent-app/tests/http-router-384.test.ts) |
| [MUS-SPEC-03-384B](03-providers-models-and-accounts.md#mus-spec-03-384b) | A command runs once; its next model request survives a 429 and a 503 with identical history and completes. | [`HTTP tool rounds retry a 429 and a 503 without executing a command twice`](../../../packages/agent-app/tests/http-router-384.test.ts) |
| [MUS-SPEC-03-384C](03-providers-models-and-accounts.md#mus-spec-03-384c) | A persistent outage gets four attempts, a bad key one, and Stop ends a server-requested wait promptly. | [`HTTP retries stop at a bound, do not retry credentials, and Stop interrupts backoff`](../../../packages/agent-app/tests/http-router-384.test.ts) |
| [MUS-SPEC-03-384D](03-providers-models-and-accounts.md#mus-spec-03-384d) | Both the model and the bounded timeline output keep the command opening and final test summary. | [`a long HTTP command preserves its opening and final test summary for the model and timeline`](../../../packages/agent-app/tests/http-router-384.test.ts) |
| [MUS-SPEC-03-384E](03-providers-models-and-accounts.md#mus-spec-03-384e) | A read-only chat finds a source line by glob and text and reads a later byte range; search refuses a link outside the folder. | [`a read-only HTTP chat can search by glob and text and read beyond the first file page`](../../../packages/agent-app/tests/http-router-384.test.ts) |
| [MUS-SPEC-03-384F](03-providers-models-and-accounts.md#mus-spec-03-384f) | The model receives mailbox data and project rules without instructions for unavailable canvas, desktop, background, sandbox or mailbox tools. | [`an HTTP request keeps mailbox data but only describes tools the route can execute`](../../../packages/agent-app/tests/http-router-384.test.ts) |
| [MUS-SPEC-03-384G](03-providers-models-and-accounts.md#mus-spec-03-384g) | A long follow-up fits 85% of the declared window on the first request, with an earlier-history summary, recent messages and the current question. | [`an HTTP follow-up fits the declared window while retaining a summary and recent messages`](../../../packages/agent-app/tests/http-router-384.test.ts) |
| [MUS-SPEC-03-384H](03-providers-models-and-accounts.md#mus-spec-03-384h) | A later round refused for context overflow retries with shorter output, keeps the result head and tail and paired tool call, and completes without running the tool again. | [`an HTTP context overflow in a later tool round shrinks old output and continues without repeating the tool`](../../../packages/agent-app/tests/http-router-384.test.ts) |
| [MUS-SPEC-03-160A](03-providers-models-and-accounts.md#mus-spec-03-160a) | Thoughts, the plan, tool rows and the answer appear; the session runs in the folder with the chosen model. | [`ACP: thoughts, the plan, tool calls and the answer stream into the chat, with the chosen model`](../../../packages/agent-app/tests/acp-route-160.test.ts) |
| [MUS-SPEC-03-160B](03-providers-models-and-accounts.md#mus-spec-03-160b) | The card, the allow answer, the written file and the diff on the row. | [`ACP in Workspace: an edit waits for the approval card, shows its diff and is written inside the folder once approved`](../../../packages/agent-app/tests/acp-route-160.test.ts) |
| [MUS-SPEC-03-160C](03-providers-models-and-accounts.md#mus-spec-03-160c) | The reject answer, no write and a completed turn. | [`ACP in Workspace: a declined edit is refused to the agent, the file is unchanged and the turn completes`](../../../packages/agent-app/tests/acp-route-160.test.ts) |
| [MUS-SPEC-03-160D](03-providers-models-and-accounts.md#mus-spec-03-160d) | Auto settles the routine edit, asks for the install; Full access never asks. | [`ACP in Auto: an edit inside the folder settles itself, an install still asks; Full access never asks`](../../../packages/agent-app/tests/acp-route-160.test.ts) |
| [MUS-SPEC-03-160E](03-providers-models-and-accounts.md#mus-spec-03-160e) | Outside writes refused in Workspace, all writes refused in Read only, outside writes allowed in Full access. | [`ACP file access follows the access level: Workspace writes stay in the folder, Read only writes nothing and refuses edits`](../../../packages/agent-app/tests/acp-route-160.test.ts) |
| [MUS-SPEC-03-160F](03-providers-models-and-accounts.md#mus-spec-03-160f) | session/cancel sent, turn stopped, process gone. | [`ACP Stop sends session/cancel, ends the turn as stopped and leaves no agent process`](../../../packages/agent-app/tests/acp-route-160.test.ts) |
| [MUS-SPEC-03-160G](03-providers-models-and-accounts.md#mus-spec-03-160g) | load, resume and the summary fallback. | [`ACP follow-ups continue the saved session: session/load (replay not shown again), session/resume, or a summary when neither`](../../../packages/agent-app/tests/acp-route-160.test.ts) |
| [MUS-SPEC-03-160H](03-providers-models-and-accounts.md#mus-spec-03-160h) | Three plain messages, none of them a stack trace. | [`ACP errors are plain: a missing command, a command that is not an ACP agent, and an agent that needs a sign-in`](../../../packages/agent-app/tests/acp-route-160.test.ts) |
| [MUS-SPEC-03-160I](03-providers-models-and-accounts.md#mus-spec-03-160i) | Presets, the check, the catalog row and secret storage. | [`ACP agents in Settings: presets are commands only, a check reads models and modes, variables stay in the secret store`](../../../packages/agent-app/tests/acp-route-160.test.ts) |
| [MUS-SPEC-03-160J](03-providers-models-and-accounts.md#mus-spec-03-160j) | Cancel, then the steer in the same session, then a completed turn. | [`ACP steering: a message sent mid-turn cancels the turn and goes to the agent next, in the same session`](../../../packages/agent-app/tests/acp-route-160.test.ts) |
| [MUS-SPEC-03-160K](03-providers-models-and-accounts.md#mus-spec-03-160k) | Preset fill, install hint, plain error, model count and the saved draft. | [`Add ACP agent: a preset fills the command and shows how to install it; Test starts it, Save keeps it`](../../../packages/agent-app/tests/add-acp-agent-160-dom.tsx) |
| [MUS-SPEC-03-160L](03-providers-models-and-accounts.md#mus-spec-03-160l) | Arguments split correctly and only the draft is removed. | [`Add ACP agent: cancelling an untested draft removes only that draft`](../../../packages/agent-app/tests/add-acp-agent-160-dom.tsx) |
| [MUS-SPEC-03-147A](03-providers-models-and-accounts.md#mus-spec-03-147a) | The ACP chat is refused: the agent is not installed on the host, with install guidance and that Muster never installs anything. | [`a CLI missing on the host, an API route and a signed-out CLI each say what to do, and nothing runs here`](../../../packages/agent-app/tests/ssh-agents-147.test.ts) |
| [MUS-SPEC-03-147B](03-providers-models-and-accounts.md#mus-spec-03-147b) | The default is the host’s own sign-in and the CLI gets no key; after choosing to pass the key, the chat's notice says so. | [`the host signs in itself by default; a key Muster holds goes only when chosen, as a variable, never on disk`](../../../packages/agent-app/tests/ssh-agents-147.test.ts) |
| [MUS-SPEC-03-147C](03-providers-models-and-accounts.md#mus-spec-03-147c) | The ACP agent answers in the chat. | [`Codex and an ACP agent run on the host too, with the host’s own config and files`](../../../packages/agent-app/tests/ssh-agents-147.test.ts) |
| [MUS-SPEC-03-910A](03-providers-models-and-accounts.md#mus-spec-03-910a) | The third turn resumes the same Claude Code session with no summary of the earlier turns; the Codex client never runs; the router was probed once, when the chat started; no fresh-conversation notice is written; the chat keeps its Claude Code thread. | [`a Claude-lane chat whose probe fails on turn 3 continues the same thread on turn 3, and no reset notice is written`](../../../packages/agent-app/tests/sticky-lane-910.test.ts) |
| [MUS-SPEC-03-910B](03-providers-models-and-accounts.md#mus-spec-03-910b) | The planner chat resumes its Claude Code session and the executor chat continues its Codex thread, with no notices. The new planner chat runs on the Codex client, where the combo goes now. | [`a combo whose routed model changes keeps each chat on the lane it started on; a new chat follows the router`](../../../packages/agent-app/tests/sticky-lane-910.test.ts) |
| [MUS-SPEC-03-910C](03-providers-models-and-accounts.md#mus-spec-03-910c) | All three turns run over the Messages API; Claude Code never starts; the Codex client never runs; no notice is written; the chat keeps its Messages thread. | [`a Messages API chat stays there when the probe fails and when Claude Code is installed later`](../../../packages/agent-app/tests/sticky-lane-910.test.ts) |
| [MUS-SPEC-03-910D](03-providers-models-and-accounts.md#mus-spec-03-910d) | The router is probed twice (one failure, one retry), past the one-minute failure cache, and the turn runs through Claude Code. | [`a new chat asks the router again when its first probe fails, then runs on the lane the answer picks`](../../../packages/agent-app/tests/sticky-lane-910.test.ts) |
| [MUS-SPEC-03-910E](03-providers-models-and-accounts.md#mus-spec-03-910e) | The new planner chat is probed twice, then runs through Claude Code in a session of its own, the lane its model last ran on. The executor chat is probed twice, then runs on the Codex client, as before #910. | [`a new chat whose probe and retry both fail uses the lane its model last ran on; a model with none uses the Codex client`](../../../packages/agent-app/tests/sticky-lane-910.test.ts) |
| [MUS-SPEC-03-910F](03-providers-models-and-accounts.md#mus-spec-03-910f) | The planner turn resumes the Claude Code session with the new model and no notice. The GPT turn runs on the Codex client in a fresh thread seeded with a summary of the earlier messages; its notice keeps its text and records `user-model-change`. The provider switch notice keeps its text and records `kind: thread-reset` and `user-model-change`. | [`picking another model moves the chat only when that model runs another way, and the notice records the user’s change`](../../../packages/agent-app/tests/sticky-lane-910.test.ts) |
| [MUS-SPEC-03-910G](03-providers-models-and-accounts.md#mus-spec-03-910g) | The turn runs on the Codex client in a fresh thread seeded with a summary of the earlier messages; the notice keeps its text and records `engine-missing`; the chat's thread is now a Codex thread. | [`a Claude Code chat whose Claude Code is gone moves to the Codex client, and the notice records the missing engine`](../../../packages/agent-app/tests/sticky-lane-910.test.ts) |
| [MUS-SPEC-03-910H](03-providers-models-and-accounts.md#mus-spec-03-910h) | The notices record `replay-forked`, `replay-forked`, `replay-expired` and `missing-thread`, in that order; the fresh thread gets a summary of the earlier messages and becomes the chat's thread. Notice texts are unchanged. | [`replay refusals and a lost Codex thread record why the conversation started over`](../../../packages/agent-app/tests/sticky-lane-910.test.ts) |
| [MUS-SPEC-03-910I](03-providers-models-and-accounts.md#mus-spec-03-910i) | The goal's kickoff turn resumes the chat's Claude Code session; the Codex client never runs; no notice is written; Muster's own goal loop sees the goal reported complete. | [`a goal set on a Claude Code chat runs in that chat’s Claude Code session`](../../../packages/agent-app/tests/sticky-lane-910.test.ts) |
| [MUS-SPEC-03-910J](03-providers-models-and-accounts.md#mus-spec-03-910j) | The connector turn runs on the Codex client in a fresh thread seeded with a summary of the earlier messages; its notice keeps its text and records `connectors`. The next turn continues that Codex thread with no second notice. | [`a connector request on a Claude Code chat moves it to the Codex client, records why, and the chat stays there`](../../../packages/agent-app/tests/sticky-lane-910.test.ts) |
| [MUS-SPEC-03-910K](03-providers-models-and-accounts.md#mus-spec-03-910k) | The core's thread-reset callback gets the old thread id and `missing-thread`. | [`the Codex client reports a thread it cannot resume as a missing thread`](../../../packages/agent-app/tests/codex-lifecycle-380.test.ts) |
| [MUS-SPEC-03-910L](03-providers-models-and-accounts.md#mus-spec-03-910l) | All 120 requests appear in full, word for word and in order, after the first. The newest reply and the newest tool steps appear (tools as their label only). No tool output appears. No line says anything was left out, because nothing was. The handover stays inside its budget. | [`a handover quotes every request in a long chat word for word, in order, with the replies and no tool output`](../../../packages/agent-app/tests/handover-910.test.ts) |
| [MUS-SPEC-03-910M](03-providers-models-and-accounts.md#mus-spec-03-910m) | In the first, the ordinary requests are quoted whole and the pasted log keeps its start and its end with a line saying how many characters were left out of the message. In the second, the first request and the newest are kept, a line says how many earlier requests were left out, and the requests quoted plus that count make 3,000. Both handovers stay inside the budget. | [`when the budget cannot hold everything, requests are shortened last and the digest says what it left out`](../../../packages/agent-app/tests/handover-910.test.ts) |
| [MUS-SPEC-03-910N](03-providers-models-and-accounts.md#mus-spec-03-910n) | All 40 requests are carried. The newest reply is carried, cut to 4 KB. Older replies are carried newest first, each cut to 4 KB, until the budget is full; the oldest are the first to go and one line says how many earlier replies were left out. The handover stays inside the budget. | [`replies fill what the requests leave, newest first and shortened to 4 KB, and the newest reply is always carried`](../../../packages/agent-app/tests/handover-910.test.ts) |
| [MUS-SPEC-03-910O](03-providers-models-and-accounts.md#mus-spec-03-910o) | Small, unknown and invalid windows get 24 KB. 128,000 tokens gets 102,400 bytes and 272,000 gets 217,600, a fifth of the window at four bytes a token. 2,000,000 tokens is capped at 256 KB. | [`the handover budget follows the new model’s window: a fifth of it at four bytes a token, never under 24 KB or over 256 KB`](../../../packages/agent-app/tests/handover-910.test.ts) |
| [MUS-SPEC-03-910P](03-providers-models-and-accounts.md#mus-spec-03-910p) | The first message on the new engine carries all 30 requests word for word for the large-window model. For the small-window model it carries the first and the newest request, is under half the size of the other and stays near the 24 KB floor. | [`after an engine switch the first message there carries every earlier request word for word, sized by the new model’s window`](../../../packages/agent-app/tests/handover-910.test.ts) |
| [MUS-SPEC-03-910Q](03-providers-models-and-accounts.md#mus-spec-03-910q) | The text the callback returns holds all 40 earlier requests word for word and does not repeat the request being sent. | [`a thread that went missing is reseeded with every earlier request, not the one being sent`](../../../packages/agent-app/tests/handover-910.test.ts) |
| [MUS-SPEC-03-910R](03-providers-models-and-accounts.md#mus-spec-03-910r) | All 60 requests are quoted word for word and in order, with no reply, no tool output and no "left out" line. | [`the asks ledger quotes every earlier request word for word, in order, with no replies and no tool output, and is empty for a chat with no requests`](../../../packages/agent-app/tests/handover-910.test.ts) |
| [MUS-SPEC-03-910S](03-providers-models-and-accounts.md#mus-spec-03-910s) | Messages 1 to 6 and 8 and 9 carry no ledger. | [`after the provider compacts its own thread the next message carries every earlier request once, and no other message does`](../../../packages/agent-app/tests/handover-910.test.ts) |
| [MUS-SPEC-03-910T](03-providers-models-and-accounts.md#mus-spec-03-910t) | Message 3 carries no ledger. | [`the ledger is carried again until a message that carried it completes, and it survives a restart`](../../../packages/agent-app/tests/handover-910.test.ts) |
| [MUS-SPEC-03-910U](03-providers-models-and-accounts.md#mus-spec-03-910u) | Messages 3 and 6 carry the ledger of earlier requests; message 11, on the new engine, carries all ten earlier requests word for word and no ledger; messages 12 and every other message carry neither. | [`after three compactions and a switch of engine the chat can still quote every request, and each reminder is sent once`](../../../packages/agent-app/tests/handover-910.test.ts) |
| [MUS-SPEC-03-1323E](03-providers-models-and-accounts.md#mus-spec-03-1323e) | For an 8K and a 1M window the ledger names the stored file, quotes the long request's start, a heading from its middle and its end, quotes short requests whole, stays in its budget and under 8 KB; the stored text is the whole request; short requests are not stored; with no storage it shortens as before. | [`a long request is kept whole outside the ledger, which carries its path and a quoted extract; short requests stay inline`](../../../packages/agent-app/tests/ask-ledger-1323.test.ts) |
| [MUS-SPEC-03-1323F](03-providers-models-and-accounts.md#mus-spec-03-1323f) | Messages 3, 5 and 7 each carry a ledger that points at one file under the chat's attachments, with the request's last line and every short request whole, under 8 KB; the file reads back as the full 70 KB request and is removed with the chat. | [`a 70 KB requirement survives several compactions: each ledger points at the same stored file, which reads back whole`](../../../packages/agent-app/tests/ask-ledger-1323.test.ts) |
| [MUS-SPEC-03-914A](03-providers-models-and-accounts.md#mus-spec-03-914a) | The merged catalog adds entries only for the launch's chat and sub-agent models and stays within the source size plus two entries; catalog models are unchanged; added entries keep freeform apply_patch, direct tools and the person's 300K window. | [`a listing of 300 router models gives a merged catalog about the size of the source: only the chat and sub-agent models are added`](../../../packages/agent-app/tests/catalog-size-914.test.ts) |
| [MUS-SPEC-03-914B](03-providers-models-and-accounts.md#mus-spec-03-914b) | After every launch the folder holds at most four catalog files, the one in use among them; the 50 MB copies go at the first launch; a reused file counts as recent; files not named like Muster's catalogs stay. | [`repeated launches keep the catalog folder bounded: the current file survives, old and oversized copies go, other files stay`](../../../packages/agent-app/tests/catalog-size-914.test.ts) |
| [MUS-SPEC-03-914C](03-providers-models-and-accounts.md#mus-spec-03-914c) | A running launch's catalog survives six later launches; once that launcher is killed, the next launch clears its claim and removes its file. | [`a running app-server keeps its catalog through other launches, and the claim of a killed launcher is cleared`](../../../packages/agent-app/tests/catalog-size-914.test.ts) |
| [MUS-SPEC-03-920A](03-providers-models-and-accounts.md#mus-spec-03-920a) | A turn asks for the faster tier only with Fast on, a model that lists it and credits confirmed on the account; every other case, including unknown coverage, does not ask. | [`Fast asks for the faster tier only when it is on, supported and the account confirms credits`](../../../packages/agent-app/tests/fast-mode-920.test.ts) |
| [MUS-SPEC-03-920B](03-providers-models-and-accounts.md#mus-spec-03-920b) | A snapshot older than the age limit, dated in the future, unreadable or taken for another account or route is stale or account-changed and never asks for the tier. | [`a snapshot that is old, from the future or for another account never covers a turn`](../../../packages/agent-app/tests/fast-mode-920.test.ts) |
| [MUS-SPEC-03-920C](03-providers-models-and-accounts.md#mus-spec-03-920c) | A model with a faster tier sends an explicit standard-speed value whenever it does not ask; a model without one sends no tier field. | [`a model with a faster tier states standard speed explicitly, a model without one sends nothing`](../../../packages/agent-app/tests/fast-mode-920.test.ts) |
| [MUS-SPEC-03-920D](03-providers-models-and-accounts.md#mus-spec-03-920d) | The available reason states the higher potential spend; every reason that does not ask says the message uses standard speed. | [`the composer wording names the fallback and the higher spend, and never repeats a raw provider error`](../../../packages/agent-app/tests/fast-mode-920.test.ts) |
| [MUS-SPEC-03-920E](03-providers-models-and-accounts.md#mus-spec-03-920e) | The catalog's priority tier becomes the model's Fast tier with its speed and higher-usage flag; other tiers and malformed entries give none. | [`the catalog gives the Fast tier of a model and ignores other tiers and malformed entries`](../../../packages/agent-app/tests/fast-mode-920.test.ts) |
| [MUS-SPEC-03-920F](03-providers-models-and-accounts.md#mus-spec-03-920f) | turn/start carries the chosen tier, an explicit null for standard speed, and no field when none was given; model and effort are untouched. | [`turn/start carries the tier the caller chose, an explicit null for standard speed, and nothing when none was given`](../../../packages/agent-app/tests/fast-core-920.test.ts) |
| [MUS-SPEC-03-920G](03-providers-models-and-accounts.md#mus-spec-03-920g) | An account query runs the app-server with the route's own environment, so it reads that route's account. | [`a read-only account query runs the provider with the route’s own environment`](../../../packages/agent-app/tests/fast-core-920.test.ts) |
| [MUS-SPEC-03-920H](03-providers-models-and-accounts.md#mus-spec-03-920h) | Credits are read from the account's credit fields only; the rate-limit windows neither block nor allow Fast. | [`credits come from the account snapshot only: a full rate window does not block Fast and an empty one does not allow it`](../../../packages/agent-app/tests/fast-coverage-920.test.ts) |
| [MUS-SPEC-03-920I](03-providers-models-and-accounts.md#mus-spec-03-920i) | API-key, signed-out and other accounts and blocked spend never ask for the tier; an ordinary rate limit does not count as a credit shortage. | [`an API-key account, a signed-out one and a blocked spend never get a tier request`](../../../packages/agent-app/tests/fast-coverage-920.test.ts) |
| [MUS-SPEC-03-920J](03-providers-models-and-accounts.md#mus-spec-03-920j) | Account reads use the route's environment, are shared between concurrent callers, are reused for thirty seconds and are never shared across bindings. | [`the read uses the route’s own environment, is shared between callers and is reused for a short time`](../../../packages/agent-app/tests/fast-coverage-920.test.ts) |
| [MUS-SPEC-03-920K](03-providers-models-and-accounts.md#mus-spec-03-920k) | A failed read is unknown and never throws; an earlier snapshot is kept only as evidence that the decision calls stale once it is old. | [`a read that fails is unknown, an old snapshot is kept only as stale evidence, and nothing throws`](../../../packages/agent-app/tests/fast-coverage-920.test.ts) |
| [MUS-SPEC-03-920L](03-providers-models-and-accounts.md#mus-spec-03-920l) | A credit-exhausted notice downgrades the snapshot at once; a sparse notice cannot restore credits; an account update forces a fresh read. | [`a live credit-exhausted notice downgrades the snapshot, a sparse update never upgrades it, and an account update drops it`](../../../packages/agent-app/tests/fast-coverage-920.test.ts) |
| [MUS-SPEC-03-920M](03-providers-models-and-accounts.md#mus-spec-03-920m) | A Fast turn on a covered account sends the priority tier; the model and the reasoning level are the same as without Fast. | [`Fast on with credits on the selected account asks for the faster tier and changes nothing else`](../../../packages/agent-app/tests/fast-dispatch-920.test.ts) |
| [MUS-SPEC-03-920N](03-providers-models-and-accounts.md#mus-spec-03-920n) | A turn without Fast sends an explicit standard-speed tier and makes no account read. | [`Fast off states standard speed for a model with a faster tier and reads no account`](../../../packages/agent-app/tests/fast-dispatch-920.test.ts) |
| [MUS-SPEC-03-920O](03-providers-models-and-accounts.md#mus-spec-03-920o) | A model without a faster tier and a remote-host run send no tier field and make no account read. | [`a model without a faster tier and a remote run send no tier and read no account`](../../../packages/agent-app/tests/fast-dispatch-920.test.ts) |
| [MUS-SPEC-03-920P](03-providers-models-and-accounts.md#mus-spec-03-920p) | No credits, a blocked spend, a failed read, an API-key account or unreported credits send standard speed and give the reason. | [`no credits, a failed read, an API-key account or a blocked spend run at standard speed with the reason`](../../../packages/agent-app/tests/fast-dispatch-920.test.ts) |
| [MUS-SPEC-03-920Q](03-providers-models-and-accounts.md#mus-spec-03-920q) | After switching account, the next Fast turn reads the new account and does not use the old account's credits. | [`switching to another account reads that account and never reuses the first one’s credits`](../../../packages/agent-app/tests/fast-dispatch-920.test.ts) |
| [MUS-SPEC-03-920R](03-providers-models-and-accounts.md#mus-spec-03-920r) | A credit-exhausted notice stops the next turn from asking for Fast, without a new read. | [`credits that run out mid-session stop the next turn from asking, without another read`](../../../packages/agent-app/tests/fast-dispatch-920.test.ts) |
| [MUS-SPEC-03-920S](03-providers-models-and-accounts.md#mus-spec-03-920s) | A failed or refused Fast turn is sent once and never retried at another speed. | [`a turn is dispatched once: a failed Fast turn is not resent at standard speed`](../../../packages/agent-app/tests/fast-dispatch-920.test.ts) |
| [MUS-SPEC-03-920T](03-providers-models-and-accounts.md#mus-spec-03-920t) | Fast is off by default; the Settings default applies until a chat makes its own choice, and a choice belongs to its chat. | [`Fast is off until chosen; the Settings default applies until the chat makes its own choice`](../../../packages/agent-app/tests/fast-service-920.test.ts) |
| [MUS-SPEC-03-920U](03-providers-models-and-accounts.md#mus-spec-03-920u) | A queued message is sent with the choice in force at dispatch, so turning Fast off applies to it. | [`a queued message follows the choice in force when it is sent, so turning Fast off stops it for the next one`](../../../packages/agent-app/tests/fast-service-920.test.ts) |
| [MUS-SPEC-03-920V](03-providers-models-and-accounts.md#mus-spec-03-920v) | A fallback to standard speed adds one transcript note per reason; a used Fast and a deliberate Fast off add none. | [`a message that asked for Fast and ran at standard speed says why once per reason; a used or declined Fast adds no note`](../../../packages/agent-app/tests/fast-service-920.test.ts) |
| [MUS-SPEC-03-920W](03-providers-models-and-accounts.md#mus-spec-03-920w) | The Fast status is read for the chat's own account and model, and a provider that cannot report is treated as not supported. | [`the Fast status is read for the chat’s current account and model, and says so when it cannot be read`](../../../packages/agent-app/tests/fast-service-920.test.ts) |
| [MUS-SPEC-03-920X](03-providers-models-and-accounts.md#mus-spec-03-920x) | After Fast has been asked for, the chat's queued messages are sent by Muster with the choice in force and are not left to the app-server. | [`once Fast has been asked for, the chat’s queue is sent by Muster, not by the app-server that would keep the tier`](../../../packages/agent-app/tests/fast-service-920.test.ts) |
| [MUS-SPEC-03-920Y](03-providers-models-and-accounts.md#mus-spec-03-920y) | The picker shows Fast with the account credits; the choice shows on the model button, travels with the message, pauses when credits run out and is absent for models without a faster tier. | [`the picker offers Fast with the account credits, a choice shows on the model button and travels with the message, and a model without a faster tier shows none`](../../../packages/agent-app/tests/composer-fast-920-dom.tsx) |
| [MUS-SPEC-03-920Z](03-providers-models-and-accounts.md#mus-spec-03-920z) | Settings has Use Fast when available, off by default, with the higher-spend text; a chat with its own choice keeps it and any other follows the default. | [`Settings › Conversations has Use Fast when available, off by default, and saves the default`](../../../packages/agent-app/tests/composer-fast-920-dom.tsx) |
| [MUS-SPEC-03-975A](03-providers-models-and-accounts.md#mus-spec-03-975a) | A deferred update requests exactly the displayed CLI version. | [`a deferred CLI update authorizes only the displayed release`](../../../packages/agent-app/tests/settings-shell.tsx) |
| [MUS-SPEC-03-1226A](03-providers-models-and-accounts.md#mus-spec-03-1226a) | Requests to OpenRouter carry `provider.allow_fallbacks: false`; other OpenAI-compatible endpoints get no `provider` field. | [`an OpenRouter request asks the gateway not to switch hosts, and other endpoints get no provider field`](../../../packages/agent-app/tests/http-chat-no-fallback.test.ts) |
| [MUS-SPEC-03-1226B](03-providers-models-and-accounts.md#mus-spec-03-1226b) | When the gateway can't serve the chosen model, the turn is not retried and the error names that model and says Muster did not switch to another. | [`when the chosen model is unavailable the error names it and says nothing else answered`](../../../packages/agent-app/tests/http-chat-no-fallback.test.ts) |
| [MUS-SPEC-03-1324A](03-providers-models-and-accounts.md#mus-spec-03-1324a) | A 403 "model not allowed" in each lane's shape is model access, not retried and not sign-in; 401, expired or revoked tokens and a plain 403 stay sign-in; 429, 5xx and 404 keep their paths. | [`a 403 model-not-allowed is model access in every lane’s shape; 401, expired tokens, 429 and 5xx keep their paths`](../../../packages/agent-app/tests/model-access-1324.test.ts) |
| [MUS-SPEC-03-1324B](03-providers-models-and-accounts.md#mus-spec-03-1324b) | An HTTP route (OpenAI-compatible and Anthropic Messages) answering 403 model-not-allowed gets exactly one request and the model-access recovery. | [`an HTTP route that answers 403 model-not-allowed gets exactly one request and the model-access recovery`](../../../packages/agent-app/tests/model-access-1324.test.ts) |
| [MUS-SPEC-03-1324C](03-providers-models-and-accounts.md#mus-spec-03-1324c) | An app-server route stops at the first 403 model-not-allowed error: one request, no Reconnecting notice, the model-access recovery. | [`an app-server route whose provider answers 403 model-not-allowed stops at the first error: no reconnect, one request, model access`](../../../packages/agent-app/tests/model-access-1324.test.ts) |
| [MUS-SPEC-03-1324D](03-providers-models-and-accounts.md#mus-spec-03-1324d) | The error card shows the plain model-access message and one action that asks the composer to open the model picker; no Sign in, no Retry. | [`a model-access failure offers the model picker, never Sign in or Retry`](../../../packages/agent-app/tests/recovery-notice.tsx) |
| [MUS-SPEC-03-1324E](03-providers-models-and-accounts.md#mus-spec-03-1324e) | Asking a chat's composer to open its model picker opens it for that chat only. | [`asking the composer to open its model picker opens it for that chat only`](../../../packages/agent-app/tests/composer-fast-920-dom.tsx) |
| [MUS-SPEC-03-1226C](03-providers-models-and-accounts.md#mus-spec-03-1226c) | A reply that comes from a different model leaves one chat notice naming both models. | [`a reply from a different model leaves a notice naming both models`](../../../packages/agent-app/tests/http-chat-no-fallback.test.ts) |
| [MUS-SPEC-03-1318A](03-providers-models-and-accounts.md#mus-spec-03-1318a) | Claude Code stays ready (and marked as checking) while its sign-in is re-checked after each `.claude.json` write; a failing re-check makes it unavailable with the reason. | [`Claude Code stays ready while a run rewrites its own .claude.json, and a sign-out found by the re-check still shows`](../../../packages/agent-app/tests/provider-live-1318.test.ts) |
| [MUS-SPEC-03-1318B](03-providers-models-and-accounts.md#mus-spec-03-1318b) | A listing taken while a provider is re-checked emits nothing; when the checks settle the watch lists again and emits the sign-out. | [`a re-check that keeps a ready answer still reaches the window once it ends, without another file change`](../../../packages/agent-app/tests/provider-live-1318.test.ts) |
| [MUS-SPEC-03-1318C](03-providers-models-and-accounts.md#mus-spec-03-1318c) | After a listing shows a provider being checked, the watch lists again once checks settle and emits it ready. | [`a check that ends after a write still refreshes the window when the provider turns ready again`](../../../packages/agent-app/tests/provider-live-1318.test.ts) |
| [MUS-SPEC-03-1318D](03-providers-models-and-accounts.md#mus-spec-03-1318d) | The `claude auth status` fallback receives the path of the `claude` the provider list found. | [`the Claude Code sign-in status check runs the claude Muster found, not whatever claude is first on Muster's own PATH`](../../../packages/agent-app/tests/provider-live-1318.test.ts) |

### Configured routers

<a id="mus-spec-03-1a"></a>
#### MUS-SPEC-03-1A: A router reply that leaves out usage counters still completes

- Precondition: Two chats use a configured Responses router signed in through a credential helper. The router's completed replies leave out `cached_tokens` and `reasoning_tokens`.
- Action: Send two messages in each chat, through Muster and the real coding client.
- Expected result: All four turns complete with their answer and no reconnect. Each turn sends one request with the user's credentials, each chat keeps its own thread, and counters the router does send (2 cached, 1 reasoning) are kept.
- Test: `packages/agent-app/tests/router-usage-workflow.test.ts::router usage compatibility: two independent chats complete successive turns without reconnecting`
- Environment: Node test runner; a local mock router; the real coding client installed (CI pins it and sets MUSTER_REQUIRE_CODEX_E2E=1 so the test cannot skip).
- Known gaps: Skips when the coding client is not installed and MUSTER_REQUIRE_CODEX_E2E is unset. Does not repair a router's signed thinking history.
- Evidence: UNVERIFIED

<a id="mus-spec-03-1b"></a>
#### MUS-SPEC-03-1B: A cut-off router reply still fails

- Precondition: A configured Responses router has completed one turn with missing usage counters, then ends the next reply without its completion event.
- Action: Send the next message in the same chat.
- Expected result: The first turn completes without reconnecting. The cut-off turn fails with a stream or completion error, keeps the chat's thread, and every request keeps the user's credentials and model.
- Test: `packages/agent-app/tests/router-usage-workflow.test.ts::router usage compatibility: a genuinely truncated stream still fails`
- Environment: Node test runner; a local mock router; the real coding client installed.
- Known gaps: Skips when the coding client is not installed and MUSTER_REQUIRE_CODEX_E2E is unset.
- Evidence: UNVERIFIED

<a id="mus-spec-03-1c"></a>
#### MUS-SPEC-03-1C: Only Muster's own client can use the router connection

- Precondition: Muster has opened its local connection to a configured router.
- Action: Send one request without the connection's private path and one with it.
- Expected result: The request without the private path is refused with 404 and never reaches the router. The real request reaches the router at its own path with the user's credentials unchanged.
- Test: `packages/agent-app/tests/responses-compat.test.ts::router bridge: a request without the private path prefix is refused and never forwarded`
- Environment: Node test runner; a local mock router; no network.
- Known gaps: Another program on the same computer that learns the private path could still use it while the chat runs.
- Evidence: UNVERIFIED

<a id="mus-spec-03-1d"></a>
#### MUS-SPEC-03-1D: A router that cannot be reached says why

- Precondition: A configured router address where nothing is listening.
- Action: Send a request through Muster's router connection.
- Expected result: It fails with 502 and a message that names the cause (ECONNREFUSED). The message holds no credentials and no address.
- Test: `packages/agent-app/tests/responses-compat.test.ts::router bridge: when the router cannot be reached the 502 says why, without the address or credentials`
- Environment: Node test runner; no network.
- Known gaps: Only the system error code is shown, not the router's own error text.
- Evidence: UNVERIFIED

### Model lists that go stale

<a id="mus-spec-03-588a"></a>
#### MUS-SPEC-03-588A: A stale profile catalog does not hide newer account models

- Precondition: The ChatGPT sign-in has a profile whose `model_catalog_json` lists GPT-5.5 and GPT-5.6 Luna. Codex's own account cache (`models_cache.json`) lists those and also GPT-6.1 Sol, GPT-6 Sol and GPT-6 Luna.
- Action: Open the model list for OpenAI (ChatGPT sign-in).
- Expected result: All five models are offered, once each. The profile's models keep their order and come first; the newer ones follow in the cache's order. The route's detail line says how many came from the account cache.
- Test: `packages/agent-app/tests/codex-catalog-merge-588.test.ts::a stale profile catalog does not hide the newer models the account cache lists`
- Environment: Node test runner; a temp Codex home with a profile, a catalog, a cache and a fake sign-in.
- Known gaps: Does not run Codex. Muster does not fetch the account list itself; it reads what Codex last saved. There is no refresh button or last-updated time.
- Evidence: UNVERIFIED

<a id="mus-spec-03-588b"></a>
#### MUS-SPEC-03-588B: Hidden models and other providers' catalogs stay as they are

- Precondition: The same ChatGPT profile catalog marks one model hidden. The cache lists that model as visible, another model as hidden, and one non-OpenAI id. A second profile for a gateway lists its own models, and the cache lists others.
- Action: Open the model lists for both routes.
- Expected result: The ChatGPT route does not offer the model its catalog hides, the model the cache hides, or the non-OpenAI id. The gateway route offers exactly its own catalog.
- Test: `packages/agent-app/tests/codex-catalog-merge-588.test.ts::hidden models and non-OpenAI ids stay out of the merged list, and a gateway catalog is not extended`
- Environment: Node test runner; a temp Codex home.
- Known gaps: A model removed from the cache stays offered while the profile catalog still lists it.
- Evidence: UNVERIFIED

### Switching provider keeps the task

<a id="mus-spec-03-463a"></a>
#### MUS-SPEC-03-463A: A new provider is told the task, even after a long run of tool calls

- Precondition: A chat has a first request, eight user messages, an assistant summary and then 30 more tool rows, in a folder that is a git repo on branch `feature-x` with one untracked file.
- Action: Build the digest the new provider receives when the chat is switched to it.
- Expected result: The digest holds the first request, every later user message (the handover keeps all of them; see 910L), the last assistant summary, the branch name and the changed file. The task comes before the late tool rows and the digest stays inside its size cap. A repo hook set as `core.fsmonitor` does not run.
- Test: `packages/agent-app/tests/fork-edit.test.ts::digest on a busy turn still leads with the task: first request, every user message, last summary and git state`
- Environment: Node test runner; a temporary git repo and the `git` binary; no provider or network.
- Known gaps: Calls the digest builder directly, not through a provider switch in a running chat.
- Evidence: local; cd packages/agent-app && node --max-old-space-size=1536 --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/fork-edit.test.ts; exit 0; 8 passed, 0 failed, 0 skipped; commit a60b720fcc91546815699b31d12242bed9e42986

### Messages that start with a dash

<a id="mus-spec-03-567a"></a>
#### MUS-SPEC-03-567A: A message starting with "-" reaches Gemini CLI as the message

- Precondition: The user sends "- fix the list bullets" to a Gemini CLI chat.
- Action: Build the Gemini CLI arguments for that message.
- Expected result: The message is passed as `--prompt=<message>` (or a value that does not start with a dash), so the CLI does not read it as options.
- Test: `packages/agent-app/tests/cli-dash-prompt.test.ts::Gemini: a prompt starting with a dash is never a separate argv token after --prompt`
- Environment: Node test runner; no network, no provider.
- Known gaps: Checks the arguments, not a run of the real Gemini CLI. The fake-CLI test in cli-agents.test.ts follows the new form.
- Evidence: UNVERIFIED

<a id="mus-spec-03-567b"></a>
#### MUS-SPEC-03-567B: A message starting with "--" reaches OpenCode as the message

- Precondition: The user sends "--version is wrong in package.json, fix it" to an OpenCode chat.
- Action: Run the OpenCode adapter with a fake process and read the arguments it spawned.
- Expected result: The argument that holds the message does not start with "-", so the CLI does not read it as an option.
- Test: `packages/agent-app/tests/cli-dash-prompt.test.ts::OpenCode: a message starting with dashes is not passed as a flag`
- Environment: Node test runner; no network, no provider. Fake child process; nothing is launched.
- Known gaps: Checks the arguments, not a run of the real OpenCode.
- Evidence: UNVERIFIED

### HTTP routes: text and history

<a id="mus-spec-03-568a"></a>
#### MUS-SPEC-03-568A: Command output keeps multi-byte characters

- Precondition: A chat on a router or API route; the agent runs a command that prints 30,000 "€" characters.
- Action: Run the command through the route's `run_command` tool.
- Expected result: The result holds no "�" replacement characters and starts with the expected text.
- Test: `packages/agent-app/tests/http-tools-encoding.test.ts::run_command output keeps multi-byte characters that straddle pipe chunks`
- Environment: Node test runner; no network, no provider. POSIX shell; the test skips itself on Windows.
- Known gaps: Calls the tool handler directly, not a full model turn.
- Evidence: UNVERIFIED

<a id="mus-spec-03-568b"></a>
#### MUS-SPEC-03-568B: A large file read is cut on a character boundary

- Precondition: A file bigger than the read limit made of two-byte "é" characters.
- Action: Read it with the route's `read_file` tool.
- Expected result: The text is cut at the limit without ending in a broken character.
- Test: `packages/agent-app/tests/http-tools-encoding.test.ts::read_file cut at the size limit does not end in a broken character`
- Environment: Node test runner; no network, no provider.
- Known gaps: Calls the tool handler directly, not a full model turn.
- Evidence: UNVERIFIED

<a id="mus-spec-03-568c"></a>
#### MUS-SPEC-03-568C: edit_file does not damage a file that is not UTF-8

- Precondition: A Latin-1 file `latin1.txt` with an accented letter.
- Action: Ask `edit_file` to change `value = 2` to `value = 3`.
- Expected result: Either the edit is refused, the file is unchanged and the message says UTF-8, or the file differs only in the edited text.
- Test: `packages/agent-app/tests/http-tools-encoding.test.ts::edit_file refuses a file that is not UTF-8 instead of rewriting its other bytes`
- Environment: Node test runner; no network, no provider.
- Known gaps: The test allows both outcomes. The shipped behaviour is to refuse, so a fix that edits correctly would also pass.
- Evidence: UNVERIFIED

<a id="mus-spec-03-568d"></a>
#### MUS-SPEC-03-568D: Trimming a long history by count keeps it starting with your message

- Precondition: A saved history with two user messages in a row at the start, followed by 40 reply and message pairs.
- Action: Save it and open the thread again.
- Expected result: The first message is from the user.
- Test: `packages/agent-app/tests/http-history-shape.test.ts::trimming to the newest 80 messages never leaves the history starting with a reply`
- Environment: Node test runner; no network, no provider.
- Known gaps: Tests the history store, not a request to the Anthropic API.
- Evidence: UNVERIFIED

<a id="mus-spec-03-568e"></a>
#### MUS-SPEC-03-568E: Trimming a long history by size keeps it starting with your message

- Precondition: A history with a small size limit and a steer message sent with no reply in between.
- Action: Save it and open the thread again.
- Expected result: The first message is from the user.
- Test: `packages/agent-app/tests/http-history-shape.test.ts::trimming by size never leaves the history starting with a reply`
- Environment: Node test runner; no network, no provider.
- Known gaps: Tests the history store, not a request to the Anthropic API.
- Evidence: UNVERIFIED

<a id="mus-spec-03-568f"></a>
#### MUS-SPEC-03-568F: A history saved by an older build is repaired when resumed

- Precondition: A thread file on disk that starts with an assistant message and has an empty assistant message in it.
- Action: Open that thread.
- Expected result: The history starts at the first user message and the empty reply reads "(no reply)".
- Test: `packages/agent-app/tests/http-history-shape.test.ts::a history saved by an older build is resent from its first user message, with no empty reply`
- Environment: Node test runner; no network, no provider. Temp folder.
- Known gaps: Tests the history store, not a request to the Anthropic API.
- Evidence: UNVERIFIED

<a id="mus-spec-03-568g"></a>
#### MUS-SPEC-03-568G: A reply with no text is not resent as an empty message

- Precondition: An Anthropic route chat whose first turn streamed only reasoning and no text.
- Action: Send a second message in the same thread and read the request body.
- Expected result: No message in the request has empty text.
- Test: `packages/agent-app/tests/http-history-shape.test.ts::a turn that produced no text is not resent as an empty assistant message`
- Environment: Node test runner; no network, no provider. Fake `fetch` returns canned streams; no network.
- Known gaps: Uses a fake API, so the real API's reaction to an empty message is not shown.
- Evidence: UNVERIFIED

### Claude models on a configured router

<a id="mus-spec-03-688a"></a>
#### MUS-SPEC-03-688A: Signed thinking is sent back unchanged across tool rounds

- Precondition: A chat on a Claude model of a configured router. The router answers in the Messages format: a thinking block with its signature, then a tool call; then a final answer.
- Action: Send one message that makes the model read a file with a tool.
- Expected result: The second request carries the first reply's thinking block, with its text and signature exactly as received, then the tool call, then the tool result. The turn completes with the final answer.
- Test: `packages/agent-app/tests/claude-messages-driver.test.ts::a tool round sends the signed thinking and tool call back exactly as received`
- Environment: Node test runner; the adapter talks to a fake router over fetch; no network.
- Known gaps: The router is a local fake; the live router is checked by hand (see the PR). Only Full access chats with no Project, mailbox, terminal, SSH, sandbox or user tool servers and no goal run on this route; Workspace and Read-only chats, sandbox chats and those turns stay on the Codex client.
- Evidence: UNVERIFIED

<a id="mus-spec-03-688b"></a>
#### MUS-SPEC-03-688B: The next turn keeps the earlier turns' blocks

- Precondition: The chat from 688A finished one turn that used a tool.
- Action: Send a second message.
- Expected result: The request for the second turn holds the first turn's user message, every assistant block (thinking with signature, tool call, final text) and the tool result, unchanged, before the new message.
- Test: `packages/agent-app/tests/claude-messages-driver.test.ts::the next turn resends every earlier block unchanged`
- Environment: Node test runner; the adapter talks to a fake router over fetch; no network.
- Known gaps: Uses the same fake router.
- Evidence: UNVERIFIED

<a id="mus-spec-03-688c"></a>
#### MUS-SPEC-03-688C: Redacted thinking is kept as received

- Precondition: The router's reply holds a redacted_thinking block and a tool call.
- Action: Send a message and let the tool round run.
- Expected result: The next request carries the redacted_thinking block with its data unchanged.
- Test: `packages/agent-app/tests/claude-messages-driver.test.ts::redacted thinking is sent back unchanged`
- Environment: Node test runner; the adapter talks to a fake router over fetch; no network.
- Known gaps: None known.
- Evidence: UNVERIFIED

<a id="mus-spec-03-688d"></a>
#### MUS-SPEC-03-688D: Thinking streams to the chat and text streams to the answer

- Precondition: The router streams thinking deltas, then text deltas.
- Action: Send a message.
- Expected result: The thinking text reaches the chat's reasoning stream, and the answer text reaches the reply, in order.
- Test: `packages/agent-app/tests/claude-messages-driver.test.ts::thinking and text stream to the chat as they arrive`
- Environment: Node test runner; the adapter talks to a fake router over fetch; no network.
- Known gaps: Checks the adapter's callbacks, not the rendered transcript.
- Evidence: UNVERIFIED

<a id="mus-spec-03-688e"></a>
#### MUS-SPEC-03-688E: Tools follow the chat's access level

- Precondition: Three chats on the same Claude route: Read only, Workspace and Full access.
- Action: Send a message in each.
- Expected result: Each request offers the tools that access level allows, in the Messages tool format: Read only can only read and list, Workspace can also edit files, Full access can also run commands.
- Test: `packages/agent-app/tests/claude-messages-driver.test.ts::the tools offered follow the chat's access level`
- Environment: Node test runner; the adapter talks to a fake router over fetch; no network.
- Known gaps: None known.
- Evidence: UNVERIFIED

<a id="mus-spec-03-688f"></a>
#### MUS-SPEC-03-688F: A failed reply says why

- Precondition: The router answers a request with a 400 error.
- Action: Send a message.
- Expected result: The turn fails with the router's error message, and nothing is resent.
- Test: `packages/agent-app/tests/claude-messages-driver.test.ts::a router error fails the turn with its message`
- Environment: Node test runner; the adapter talks to a fake router over fetch; no network.
- Known gaps: None known.
- Evidence: UNVERIFIED

<a id="mus-spec-03-688g"></a>
#### MUS-SPEC-03-688G: A restart continues the same conversation

- Precondition: A chat finished a tool turn, and its conversation is saved to disk.
- Action: Start a new adapter on the same folder (as after a restart) and send the next message on the same thread.
- Expected result: The request carries the saved earlier blocks, signatures included, unchanged.
- Test: `packages/agent-app/tests/claude-messages-driver.test.ts::a restart continues with the saved blocks unchanged`
- Environment: Node test runner; the adapter talks to a fake router over fetch; no network.
- Known gaps: Uses a temp folder for the saved conversation.
- Evidence: UNVERIFIED

<a id="mus-spec-03-688h"></a>
#### MUS-SPEC-03-688H: A Claude model in a Full access chat runs over the Messages API

- Precondition: Claude Code is not installed. A Full access Agent chat on a router gateway route (a Codex configuration), model `cc/claude-opus-5-5`. The service adds its usual per-chat tool servers (browser, canvas, background commands).
- Action: Send a message.
- Expected result: The router receives a Messages request (not a Codex run) with the chat's prompt and tools; the Codex client is never started; the instructions sent do not mention tools the Messages route lacks.
- Test: `packages/agent-app/tests/claude-messages-lane.test.ts::a Claude model in a Full access chat on a router gateway runs over the Messages API, with the overrides the service adds`
- Environment: Node test runner; the real service and domains with a fake router over fetch and a fake Codex client; no network.
- Known gaps: With Claude Code installed these turns run through Claude Code instead (730A). Without it, Workspace and Read-only chats, chats in a sandbox and turns with Project, mailbox, terminal, SSH or user tool servers or an active goal stay on the Codex client (688J). The canvas, background-command and computer-use tools are not offered on the Messages route.
- Evidence: UNVERIFIED

<a id="mus-spec-03-688i"></a>
#### MUS-SPEC-03-688I: A router combo is routed by the model it really runs

- Precondition: Claude Code is not installed. Two Full access chats on a router gateway route, one on a combo (`intelligent-planner`) whose Messages answer reports `claude-opus-5-5`, one on a combo (`executor`) whose answer reports `gpt-5.6-terra`.
- Action: Send two messages in each chat, then wait past the cache window, send one more in the first, and send one in a new chat on the first combo.
- Expected result: The combo whose probe reports a Claude model runs over the Messages API; the one that reports a GPT model runs on Codex; each is probed once inside the cache window. After it, the first chat keeps the Messages API without a probe (#910) and the new chat is probed again; all four planner turns run over the Messages API.
- Test: `packages/agent-app/tests/claude-messages-lane.test.ts::a router combo runs over the Messages API only when its probe reports a Claude model, and the answer is cached`
- Environment: Node test runner; a fake router over fetch, a fake Codex client and a fake clock; no network.
- Known gaps: A combo that sends different requests to different backends is routed by what the probe saw. A chat keeps the lane it started on even when the router later sends its combo to the other family (910B).
- Evidence: UNVERIFIED

<a id="mus-spec-03-688j"></a>
#### MUS-SPEC-03-688J: Without Claude Code, Workspace chats and turns with project tools stay on Codex

- Precondition: Claude Code is not installed. A Claude model on a router gateway route. One chat has Workspace access. Another has Full access, but the turn carries a user tool server.
- Action: Send a message in each.
- Expected result: Both turns run on the Codex client; the router receives no Messages request.
- Test: `packages/agent-app/tests/claude-messages-lane.test.ts::Workspace chats and turns with project tools stay on the Codex route`
- Environment: Node test runner; a fake router over fetch and a fake Codex client; no network.
- Known gaps: Claude models in these turns still hit the signed-thinking failure (#688) and the Codex client's reconnects. With Claude Code installed they run through it instead (730A).
- Evidence: UNVERIFIED

<a id="mus-spec-03-688k"></a>
#### MUS-SPEC-03-688K: Access changes move a chat between the Messages route and Codex only when its lane cannot run

- Precondition: Claude Code is not installed. One chat on `cc/claude-opus-5-5` finished a turn on the Codex client (Workspace access) and then gets Full access. Another chat on the same model finished a turn over the Messages API (Full access) and is then set to Workspace.
- Action: Send a message in each; then give the second chat Full access again and send one more.
- Expected result: The first chat continues its Codex thread; the router gets no Messages turn and no notice is written (#910). The second chat's turn runs on the Codex client in a fresh thread (the Messages thread id is never offered to it) whose prompt holds a summary of the first exchange; one notice says a fresh conversation started and records `lane-unavailable`. With Full access again it stays on that Codex thread, with no second notice.
- Test: `packages/agent-app/tests/claude-messages-lane.test.ts::a Codex chat given Full access stays on its Codex thread; a Messages chat set to Workspace moves to Codex with a summary, not its thread`
- Environment: Node test runner; the real service with a fake router over fetch and a fake Codex client; no network.
- Known gaps: A Claude-model chat that started on the Codex client stays there, with its signed-thinking and replay-expired exposure, until the user picks another model. Context blocks the Messages thread held are sent again with the summary.
- Evidence: UNVERIFIED

<a id="mus-spec-03-688l"></a>
#### MUS-SPEC-03-688L: An expired router token is refreshed once

- Precondition: A Full access chat on a Claude model of a router gateway route whose auth helper hands out a new token when asked to refresh. The router answers 401 to the old token.
- Action: Send a message.
- Expected result: The turn is retried once with a freshly fetched token and completes; the second request carries the new token.
- Test: `packages/agent-app/tests/claude-messages-lane.test.ts::a 401 is retried once with a fresh token before the turn fails`
- Environment: Node test runner; a fake router over fetch; no network.
- Known gaps: A second 401 fails the turn with the router's message.
- Evidence: UNVERIFIED

<a id="mus-spec-03-688m"></a>
#### MUS-SPEC-03-688M: A Messages-route run cut off by closing Muster needs no recovery

- Precondition: A chat was running on the Messages route when Muster closed. Another chat was running on the Codex client.
- Action: Start Muster again and reconcile the first chat.
- Expected result: The Messages-lane chat is interrupted with no recovery needed and the provider is never asked; the same chat on the Codex client still needs recovery.
- Test: `packages/agent-app/tests/claude-messages-lane.test.ts::a run on the Messages lane that was open when Muster closed is interrupted, never asked about at the provider`
- Environment: Node test runner; a temporary data folder; no network.
- Known gaps: None known.
- Evidence: UNVERIFIED

<a id="mus-spec-03-688n"></a>
#### MUS-SPEC-03-688N: Saved Claude history always starts with the person's message

- Precondition: A conversation with far more tool rounds than the saved history keeps, and tool results that carried images.
- Action: Save it and open it again.
- Expected result: The saved conversation starts with a user message that holds the person's own text, stays within its limits and holds no image data.
- Test: `packages/agent-app/tests/claude-messages-driver.test.ts::saved Claude history never starts with an assistant message`
- Environment: Node test runner; no network.
- Known gaps: When one turn alone exceeds the limits its history is dropped, and the next turn starts with only the new message.
- Evidence: UNVERIFIED

<a id="mus-spec-03-688o"></a>
#### MUS-SPEC-03-688O: A router hiccup before any output is retried once

- Precondition: A Claude model on a configured router. The router sometimes answers a streamed request with an error event before any content ("Claude returned an empty response"), as seen on the live router.
- Action: Send a message when the first answer is such an error, then send one whose error arrives after some text has streamed.
- Expected result: The first turn sends the same request once more and completes with the second answer. The second turn fails with the router's message and nothing is resent, because text already reached the chat. Every request asks the router for at least high effort, so tool turns keep their thinking.
- Test: `packages/agent-app/tests/claude-messages-driver.test.ts::an error event before any content is sent once more; after content it fails the turn`
- Environment: Node test runner; a scripted router; no network.
- Known gaps: Only one retry; a router that keeps failing fails the turn. The live router's effort behaviour is measured, not documented by the router.
- Evidence: UNVERIFIED

<a id="mus-spec-03-688p"></a>
#### MUS-SPEC-03-688P: The ask_user server does not move a Claude turn off the Messages API

- Precondition: A Full access Agent chat on a router gateway route, model `cc/claude-opus-5-5`. The service adds its usual per-chat tool servers, including the `muster_ask` server (#476). The router's first answer is an `ask_user` call with a default.
- Action: Send a message.
- Expected result: The turn runs over the Messages API (the Codex client never starts) and the request offers a native `ask_user` tool. The call returns at once with the default, a non-blocking question card is posted, and the turn continues and completes on the Messages lane.
- Test: `packages/agent-app/tests/claude-messages-lane.test.ts::a Full access Claude turn still runs over the Messages API when the service adds the ask_user server, and ask_user returns the default`
- Environment: Node test runner; the real service, ask_user tool host and provider adapter with a fake router over fetch and a fake Codex client; no network.
- Known gaps: The `muster_ask` MCP server itself is dropped on this lane (it has no MCP client); the native tool takes its place.
- Evidence: UNVERIFIED

<a id="mus-spec-03-866a"></a>
#### MUS-SPEC-03-866A: Device tools do not move a Claude turn off the Messages API

- Precondition: A Full access Agent chat on a router gateway route, model `cc/claude-opus-5-5`, Claude Code not installed. "Let agents use devices" is on, so the service adds the `muster_device` server and the device note to the turn, next to its usual per-chat servers.
- Action: Send a message.
- Expected result: The turn runs over the Messages API and the Codex client never starts. The request offers no device tool and its system text has no device note. The turn completes on the Messages lane.
- Test: `packages/agent-app/tests/claude-messages-lane.test.ts::a Full access Claude turn with device tools on still runs over the Messages API, without the device server or its note`
- Environment: Node test runner; the real service, computer domain and provider adapter with a fake router over fetch and a fake Codex client; no network. Every tool launcher the service reads from the environment is set or cleared by the test, so a launcher in the caller's environment (as inside Muster) does not change the result.
- Known gaps: The Messages lane has no device tools, so the agent cannot drive a device on this route; the device server itself is not started.
- Evidence: UNVERIFIED

<a id="mus-spec-03-866b"></a>
#### MUS-SPEC-03-866B: Claude Code on a router keeps the device tools

- Precondition: A Workspace Agent chat on a router gateway route, model `cc/claude-opus-5-5`, with Claude Code installed (a fake `claude` executable). "Let agents use devices" is on and the chat has a user tool server.
- Action: Send a message.
- Expected result: The turn runs through Claude Code, and the MCP config Claude Code starts with lists `muster_device` as well as the user's server.
- Test: `packages/agent-app/tests/router-claude-code-730.test.ts::with device tools on, a router Claude turn through Claude Code keeps the device server`
- Environment: Node test runner; the real service, provider adapter and Claude Code adapter with a fake `claude` executable, a fake router and a fake Codex client; no network.
- Known gaps: A guard for the route that keeps the device server: it also passes before the #866 change, which only touches the Messages lane.
- Evidence: UNVERIFIED

<a id="mus-spec-03-767a"></a>
#### MUS-SPEC-03-767A: A refused router thread continues with the whole conversation

- Precondition: A chat on a configured Responses router has two completed turns. The router then refuses every request for that thread's session with HTTP 409 "replay state expired or is unavailable", while a new session with the same history works (seen on the live router on 2026-10-27, #767).
- Action: Send a third message, then a fourth, through Muster and the real coding client.
- Expected result: The third turn completes. The accepted request comes from a new session and carries the first and second user messages and both earlier replies as history items, not a digest. The chat shows one notice that it continues in a copy of the conversation with its full history, and no refusal error. The fourth turn completes on the copy with the whole history.
- Test: `packages/agent-app/tests/router-refused-session-767.test.ts::a router that refuses a thread's session continues the turn with the whole earlier conversation`
- Environment: Node test runner; a local mock router; the real coding client installed (CI sets MUSTER_REQUIRE_CODEX_E2E=1 so the test cannot skip).
- Known gaps: The live router's refusal could not be reproduced on demand, so the mock models the observed behaviour (refusal keyed by the `session-id` header).
- Evidence: UNVERIFIED

<a id="mus-spec-03-767b"></a>
#### MUS-SPEC-03-767B: An expired thread continues in one copy first

- Precondition: A chat on a Claude model of a router gateway route has a saved provider thread. Resuming it is refused with HTTP 409 "replay state expired or is unavailable" before the turn produces output.
- Action: Send a message.
- Expected result: Muster tries the saved thread once, then runs the same message once in a copy of it (`thread/fork`), with no summary. The message reaches the provider twice at most. One notice says the chat continues in a copy with its full history; the chat ends completed on the copy. The expired-state error is not shown.
- Test: `packages/agent-app/tests/replay-expired-716.test.ts::a resumed router thread whose replay state expired continues in one copy of the thread, without a summary`
- Environment: Node test runner; the real service and provider adapter with a fake Codex client; no network.
- Known gaps: Recognised by the router's words, not by model id.
- Evidence: UNVERIFIED

<a id="mus-spec-03-716a"></a>
#### MUS-SPEC-03-716A: When the copy is refused too, a fresh conversation starts with a summary

- Precondition: As MUS-SPEC-03-767B, but the router also refuses the copy with the same 409.
- Action: Send a message.
- Expected result: After the refused resume and the refused copy, Muster runs the message once more on a fresh thread that resumes and copies nothing and starts with a summary of the earlier messages, then "Current user request:" and the message. The chat shows one notice for the copy and one that a fresh one started with a summary, ends completed, and keeps the new thread.
- Test: `packages/agent-app/tests/replay-expired-716.test.ts::when the copy is refused too, one fresh conversation starts with a summary`
- Environment: Node test runner; the real service and provider adapter with a fake Codex client; no network.
- Known gaps: Recognised by the router's words, not by model id; the live router is not exercised.
- Evidence: UNVERIFIED

<a id="mus-spec-03-716b"></a>
#### MUS-SPEC-03-716B: An expired conversation is retried a bounded number of times, never looped

- Precondition: As MUS-SPEC-03-716A, but the router also refuses the fresh conversation with the same 409.
- Action: Send a message.
- Expected result: The provider is asked three times (the resume, one copy, one fresh attempt), never a fourth. The chat shows the usual recovery notice with the provider's words, plus one notice for the copy and one for the fresh attempt.
- Test: `packages/agent-app/tests/replay-expired-716.test.ts::when the copy and the fresh conversation are refused with the same 409 there is no fourth attempt and the error is shown`
- Environment: Node test runner; the real service and provider adapter with a fake Codex client; no network.
- Known gaps: None known.
- Evidence: UNVERIFIED

<a id="mus-spec-03-716c"></a>
#### MUS-SPEC-03-716C: Other 409 errors and failures after output are not retried as new conversations

- Precondition: A chat with a saved provider thread. One resume is refused with a 409 that says something else; another is refused with the replay-state text but only after the turn was accepted and streamed output.
- Action: Send a message in each chat.
- Expected result: Each message reaches the provider once, no fresh conversation starts and no "fresh conversation" notice appears.
- Test: `packages/agent-app/tests/replay-expired-716.test.ts::a 409 with other text, or after the turn produced output, does not start a fresh conversation`
- Environment: Node test runner; the real service and provider adapter with a fake Codex client; no network.
- Known gaps: None known.
- Evidence: UNVERIFIED

### Claude tool history on a configured router

<a id="mus-spec-03-722a"></a>
#### MUS-SPEC-03-722A: A chat keeps its thread when the router lost an old tool call's replay state

- Precondition: A chat on a Claude route of a configured Responses router (for example `intelligent-planner`) ran a tool in an earlier turn. The router keeps each tool call's signed thinking itself and has since dropped it (expiry, eviction or restart), so it refuses any request whose history contains that call with HTTP 409 "replay state expired or is unavailable".
- Action: Send the next message in the chat, through Muster and the real coding client, then one more.
- Expected result: Both messages complete on the chat's original thread. The router sees one refused request and one accepted retry in which the earlier tool exchange is plain text that still contains its output; the following turn is accepted on its first request. No "fresh conversation" notice appears.
- Test: `packages/agent-app/tests/router-replay-722.test.ts::a router that lost an old tool call's replay state does not reset the chat: same thread, full history, no fresh conversation`
- Environment: Node test runner; a local mock router that applies the live router's rule; the real coding client installed (CI sets MUSTER_REQUIRE_CODEX_E2E=1 so the test cannot skip).
- Known gaps: Skips when the coding client is not installed and MUSTER_REQUIRE_CODEX_E2E is unset. Which ids are stale is remembered for the life of the coding client process; after a restart the first request is refused once more and retried.
- Evidence: UNVERIFIED

<a id="mus-spec-03-722b"></a>
#### MUS-SPEC-03-722B: Only the replay refusal is retried, once

- Precondition: The router bridge forwards a request that contains a tool exchange.
- Action: The router answers a 409 with other text; then it answers the replay refusal to both the request and its retry.
- Expected result: The other 409 reaches the client with its headers and body, after exactly one request sent unchanged. The replay refusal causes exactly one retry, with the tool exchange as plain messages that keep the output, and the second refusal is passed to the client.
- Test: `packages/agent-app/tests/router-replay-722.test.ts::the bridge retries only the replay refusal, only once, and passes every other 409 through unchanged`
- Environment: Node test runner; the bridge against a local fixture server; no network.
- Known gaps: None known.
- Evidence: UNVERIFIED

### Changing a chat's model

<a id="mus-spec-03-724a"></a>
#### MUS-SPEC-03-724A: A switch to another provider keeps the conversation

- Precondition: A chat has exchanged messages on one provider account (for example a Codex sign-in model).
- Action: Pick a model on a different provider or account (for example a router model) and send a message; then send one more.
- Expected result: The first message on the new provider carries a summary of the earlier conversation ahead of the new text, and the chat says so in one notice. The next message continues the new provider's conversation with only its own text.
- Test: `packages/agent-app/tests/provider-switch-context-724.test.ts::switching a chat to a model on another provider keeps the conversation: the first message there carries the earlier one`
- Environment: Node test runner; the real service with a fake provider adapter that keeps its own conversations per provider; no network.
- Known gaps: The summary is bounded (first request, recent messages, last reply, recent activity and workspace state), not the full transcript.
- Evidence: UNVERIFIED

<a id="mus-spec-03-724b"></a>
#### MUS-SPEC-03-724B: Another model on the same account continues the thread

- Precondition: A chat has exchanged messages on one provider account.
- Action: Pick another model on the same account and send a message.
- Expected result: The message continues the same provider thread, with no summary added (the provider still holds the conversation).
- Test: `packages/agent-app/tests/provider-switch-context-724.test.ts::another model on the same provider account continues the same provider conversation without a summary`
- Environment: Node test runner; the real service with a fake provider adapter; no network.
- Known gaps: Guard for existing behaviour, so it passes on main by design; it keeps the fix from adding a summary where none is needed.
- Evidence: UNVERIFIED

### Muster's own coding-client home

<a id="mus-spec-03-720a"></a>
#### MUS-SPEC-03-720A: A new chat runs in Muster's own home

- Precondition: The person has a coding-client home with a sign-in or profile (here a router profile with an auth helper).
- Action: Start a chat on that profile, send a message, then a follow-up.
- Expected result: The run reaches the router through the person's profile; the thread is stored under `<dataDir>/codex-home/<id>/sessions`, the person's home gets no rollout and no thread index, the profile file is unchanged, and the follow-up continues the same thread.
- Test: `packages/agent-app/tests/own-codex-home-720.test.ts::a new chat runs in Muster’s own coding-client home: nothing is written to the person’s home, which keeps its configuration`
- Environment: Node test runner; the real service, provider adapter and installed coding client against a local mock router; temporary home and data folders.
- Known gaps: A ChatGPT sign-in kept only in the Keychain is tied to the home's path, so that route keeps the person's home; Windows without symlink rights copies shared files instead of linking them.
- Evidence: UNVERIFIED

<a id="mus-spec-03-720b"></a>
#### MUS-SPEC-03-720B: A chat from before the change keeps its thread

- Precondition: A chat ran on an earlier build, so its thread is in the person's home.
- Action: Open it on this build and send a message that depends on the earlier one.
- Expected result: The chat keeps its provider thread, the model sees the earlier message, the person's copy of the thread does not grow, and no new thread appears there.
- Test: `packages/agent-app/tests/own-codex-home-720.test.ts::a chat started before the change continues its own thread with its history, without writing to the person’s home again`
- Environment: Node test runner; the real service, provider adapter and installed coding client against a local mock router; temporary home and data folders.
- Known gaps: None known.
- Evidence: UNVERIFIED

<a id="mus-spec-03-720c"></a>
#### MUS-SPEC-03-720C: Usage limits still show

- Precondition: A chat has run in Muster's own home, and another coding app has since recorded a newer rate-limit reading for the same account in the person's home.
- Action: Read the usage for that account.
- Expected result: The newer reading from the person's home is shown.
- Test: `packages/agent-app/tests/own-codex-home-720.test.ts::usage limits recorded by the person’s other coding apps still show for a chat that runs in Muster’s own home`
- Environment: Node test runner; the real service, provider adapter and installed coding client against a local mock router; temporary home and data folders.
- Known gaps: None known.
- Evidence: UNVERIFIED

<a id="mus-spec-03-730a"></a>
#### MUS-SPEC-03-730A: A router Claude turn with the user's tool servers runs through Claude Code against the router

- Precondition: Claude Code is installed. A Workspace chat on a router gateway route (credentials `Bearer test-token`, base URL `router.test/v1`), model `cc/claude-opus-5-5`. The turn carries a user tool server (`projectdb`). The machine also has an Anthropic API key in its environment.
- Action: Send a message.
- Expected result: Claude Code is started once, in the chat folder, against `router.test` (base URL without `/v1`) with the route's token, the model `cc/claude-opus-5-5` and every model alias pinned to it, no Anthropic API key, Workspace's permission mode and the `projectdb` server in its tool config. The Codex client never runs and the router receives no Messages request. The chat shows Claude Code's answer and completes, and its thread is recorded as a Claude Code thread.
- Test: `packages/agent-app/tests/router-claude-code-730.test.ts::a Workspace router Claude turn with a user tool server runs through Claude Code against the router, never the Codex client`
- Environment: Node test runner; the real service, domains, provider adapter and Claude Code adapter, with a fake `claude` executable that records its arguments and environment and answers in Claude Code's stream-json; a fake router over fetch and a fake Codex client; no network.
- Known gaps: The fake executable stands in for Claude Code; the real CLI against the router was checked by hand (see #730). A route whose token is fetched by a command is read once per turn, so a token that expires during a single long turn is not refreshed mid-turn.
- Evidence: UNVERIFIED

<a id="mus-spec-03-730b"></a>
#### MUS-SPEC-03-730B: The next turn continues the same Claude Code session

- Precondition: The chat from 730A has finished one turn through Claude Code.
- Action: Send a second message.
- Expected result: Claude Code is started with `--resume` and the first turn's session id, the prompt is the new message alone (no summary of earlier messages), and the turn completes.
- Test: `packages/agent-app/tests/router-claude-code-730.test.ts::the next router Claude turn resumes the same Claude Code session without a summary`
- Environment: As 730A.
- Known gaps: None known.
- Evidence: UNVERIFIED

<a id="mus-spec-03-730c"></a>
#### MUS-SPEC-03-730C: On one router, only Claude turns run through Claude Code

- Precondition: Claude Code is installed. On the same router gateway route, a Full access chat on `gpt-5.6-terra`, a Full access chat on the combo `executor` (whose probe reports a GPT model), a Full access chat on `cc/claude-opus-5-5` whose turn asks for app connectors, and a Full access chat on the combo `intelligent-planner` (whose probe reports a Claude model).
- Action: Send a message in each.
- Expected result: The GPT, GPT-combo and connector turns run on the Codex client. Claude Code is started once, for the `intelligent-planner` turn, and that chat's thread is a Claude Code thread. The router receives no Messages turn.
- Test: `packages/agent-app/tests/router-claude-code-730.test.ts::on one router, only the Claude turn runs through Claude Code; GPT models, GPT combos and connector turns stay on the Codex client`
- Environment: As 730A.
- Known gaps: App connectors are only offered by the Codex client, so a Claude turn that asks for them still runs there; a Claude Code chat that asks for them moves there and stays (910J).
- Evidence: UNVERIFIED

<a id="mus-spec-03-730d"></a>
#### MUS-SPEC-03-730D: A chat whose earlier turns ran on the Codex client keeps its conversation there

- Precondition: A router Claude chat (Workspace access) finished a turn on the Codex client before Claude Code was installed, so it has a Codex thread. Claude Code is now installed.
- Action: Send a message in that chat, then one in a new chat on the same model.
- Expected result: The chat's turn runs on the Codex client and continues its Codex thread; Claude Code does not start and no fresh-conversation notice is written (#910). The new chat's turn runs through Claude Code and its prompt holds none of the other chat's messages.
- Test: `packages/agent-app/tests/router-claude-code-730.test.ts::a chat whose earlier turns ran on the Codex client stays there after Claude Code is installed; a new chat uses Claude Code`
- Environment: As 730A.
- Known gaps: The chat keeps the Codex client's signed-thinking and replay-expired exposure until the user picks another model (910F).
- Evidence: UNVERIFIED

<a id="mus-spec-03-740a"></a>
#### MUS-SPEC-03-740A: A route ignores a Codex profile inherited from the parent shell

- Precondition: Muster starts with `MUSTER_CODEX_PROFILE` already set by its parent shell (as in a terminal opened inside Muster). The user's `config.toml` has a `[model_providers.mockroute]` table with an `[auth]` command and no catalog.
- Action: Let Muster discover the route, then send a chat on it.
- Expected result: The route lists the router's models with the command's token, and the chat completes on mockroute. Codex never tries to load the inherited profile.
- Test: `packages/agent-app/tests/provider-auth-e2e.test.ts::(b) a Codex config.toml provider with [auth] command: models listed and a chat answered with the command’s token`
- Environment: Node test runner; the real Codex binary against a local mock router; skipped when no Codex binary is installed.
- Known gaps: Covers a provider route; a profile route clears the inherited provider the same way but has no case of its own.
- Evidence: UNVERIFIED

<a id="mus-spec-03-398a"></a>
#### MUS-SPEC-03-398A: An unprobed gateway says not checked yet and explains its model count

- Precondition: A local gateway profile is runnable but has no reachability check; its catalog includes non-chat exclusions.
- Action: Open Accounts & providers.
- Expected result: The card says Not checked yet, labels chat models, and reports the excluded models.
- Test: `packages/agent-app/tests/ui-sweep-dom.tsx::an unprobed gateway says not checked yet and explains its model count`
- Environment: Node and linkedom with the real renderer and a fixture bridge; responsive navigation uses a window media-query fixture. No desktop app or network.
- Known gaps: Does not exercise a live provider or imported history database. Visual layout is checked separately in a browser harness.
- Evidence: UNVERIFIED

<a id="mus-spec-03-398b"></a>
#### MUS-SPEC-03-398B: A gateway explains non-chat models omitted from its catalog

- Precondition: A gateway profile has a catalog; its live endpoint returns two chat models and one image model.
- Action: Discover providers and wait for the live listing.
- Expected result: Both chat models are selectable and one non-chat exclusion is reported for the provider card.
- Test: `packages/agent-app/tests/codex-catalog-merge-588.test.ts::a gateway catalog reports the non-chat models omitted from its live list`
- Environment: Node runner; profile files in a temporary directory, fixture model-list response, no network or CLI execution.
- Known gaps: Reads the provider view consumed by the renderer; the provider-card DOM is covered by MUS-SPEC-03-398A.
- Evidence: UNVERIFIED

<a id="mus-spec-03-384a"></a>
#### MUS-SPEC-03-384A: An HTTP follow-up after restart can answer from an earlier tool result

- Precondition: A file names a release animal. One HTTP turn reads it and finishes with an answer that does not repeat the animal; conversation memory is saved to disk.
- Action: Delete the file, construct a new adapter with a fresh memory instance reading that disk history, and ask which animal the earlier file named.
- Expected result: A follow-up after restarting the adapter answers from the earlier file result, without reading the deleted file again.
- Test: `packages/agent-app/tests/http-router-384.test.ts::an HTTP follow-up after restart can answer from an earlier tool result`
- Environment: Node test runner; real adapter, real loopback HTTP server, temporary folders; POSIX shell for command cases.
- Known gaps: No live provider or desktop UI; token budgeting uses the existing character estimate, and old output is summarized with excerpts rather than a model-generated summary.
- Evidence: UNVERIFIED

<a id="mus-spec-03-384b"></a>
#### MUS-SPEC-03-384B: HTTP tool rounds retry a 429 and a 503 without executing a command twice

- Precondition: A Full access HTTP turn runs a shell command that appends one line to a counter file.
- Action: Refuse the next model request with 429, then 503, then stream a successful answer.
- Expected result: A command runs once; its next model request survives a 429 and a 503 with identical history and completes.
- Test: `packages/agent-app/tests/http-router-384.test.ts::HTTP tool rounds retry a 429 and a 503 without executing a command twice`
- Environment: Node test runner; real adapter, real loopback HTTP server, temporary folders; POSIX shell for command cases.
- Known gaps: No live provider or desktop UI; token budgeting uses the existing character estimate, and old output is summarized with excerpts rather than a model-generated summary.
- Evidence: UNVERIFIED

<a id="mus-spec-03-384c"></a>
#### MUS-SPEC-03-384C: HTTP retries stop at a bound, do not retry credentials, and Stop interrupts backoff

- Precondition: Local HTTP endpoints simulate a persistent 503, a bad key, a disconnected request, a partially streamed answer and a one-second rate-limit wait.
- Action: Run a turn against each endpoint; press Stop during the rate-limit wait.
- Expected result: A persistent outage gets four attempts, a bad key one, and Stop ends a server-requested wait promptly.
- Test: `packages/agent-app/tests/http-router-384.test.ts::HTTP retries stop at a bound, do not retry credentials, and Stop interrupts backoff`
- Environment: Node test runner; real adapter, real loopback HTTP server, temporary folders; POSIX shell for command cases.
- Known gaps: No live provider or desktop UI; token budgeting uses the existing character estimate, and old output is summarized with excerpts rather than a model-generated summary.
- Evidence: UNVERIFIED

<a id="mus-spec-03-384d"></a>
#### MUS-SPEC-03-384D: A long HTTP command preserves its opening and final test summary for the model and timeline

- Precondition: A Full access HTTP turn runs a command producing 300,000 filler characters between its opening and its final test summary.
- Action: Ask the fake model to report the summary from the tool result, and inspect the command timeline event.
- Expected result: Both the model and the bounded timeline output keep the command opening and final test summary.
- Test: `packages/agent-app/tests/http-router-384.test.ts::a long HTTP command preserves its opening and final test summary for the model and timeline`
- Environment: Node test runner; real adapter, real loopback HTTP server, temporary folders; POSIX shell for command cases.
- Known gaps: No live provider or desktop UI; token budgeting uses the existing character estimate, and old output is summarized with excerpts rather than a model-generated summary.
- Evidence: UNVERIFIED

<a id="mus-spec-03-384e"></a>
#### MUS-SPEC-03-384E: A read-only HTTP chat can search by glob and text and read beyond the first file page

- Precondition: A read-only chat has a source file containing a known line, a file larger than the first read page, and a link to a separate temporary folder.
- Action: Search with a file glob and literal text, read a later byte range, then try to search through the outside link.
- Expected result: A read-only chat finds a source line by glob and text and reads a later byte range; search refuses a link outside the folder.
- Test: `packages/agent-app/tests/http-router-384.test.ts::a read-only HTTP chat can search by glob and text and read beyond the first file page`
- Environment: Node test runner; real adapter, real loopback HTTP server, temporary folders; POSIX shell for command cases.
- Known gaps: No live provider or desktop UI; token budgeting uses the existing character estimate, and old output is summarized with excerpts rather than a model-generated summary.
- Evidence: UNVERIFIED

<a id="mus-spec-03-384f"></a>
#### MUS-SPEC-03-384F: An HTTP request keeps mailbox data but only describes tools the route can execute

- Precondition: The route has no MCP client or browser bridge. Its system notes include canvas, desktop, background-command, browser and sandbox instructions; its prompt holds mailbox data and a mailbox tool hint.
- Action: Send the turn through the real route-note preparation and HTTP adapter.
- Expected result: The model receives mailbox data and project rules without instructions for unavailable canvas, desktop, background, sandbox or mailbox tools.
- Test: `packages/agent-app/tests/http-router-384.test.ts::an HTTP request keeps mailbox data but only describes tools the route can execute`
- Environment: Node test runner; real adapter, real loopback HTTP server, temporary folders; POSIX shell for command cases.
- Known gaps: No live provider or desktop UI; token budgeting uses the existing character estimate, and old output is summarized with excerpts rather than a model-generated summary.
- Evidence: UNVERIFIED

<a id="mus-spec-03-384g"></a>
#### MUS-SPEC-03-384G: An HTTP follow-up fits the declared window while retaining a summary and recent messages

- Precondition: Saved HTTP history holds twelve large user/reply pairs. The selected model has an 8,000-token window.
- Action: Send a follow-up to a fake endpoint that refuses any request larger than 85% of that window by the character estimate.
- Expected result: A long follow-up fits 85% of the declared window on the first request, with an earlier-history summary, recent messages and the current question.
- Test: `packages/agent-app/tests/http-router-384.test.ts::an HTTP follow-up fits the declared window while retaining a summary and recent messages`
- Environment: Node test runner; real adapter, real loopback HTTP server, temporary folders; POSIX shell for command cases.
- Known gaps: No live provider or desktop UI; token budgeting uses the existing character estimate, and old output is summarized with excerpts rather than a model-generated summary.
- Evidence: UNVERIFIED

<a id="mus-spec-03-384h"></a>
#### MUS-SPEC-03-384H: An HTTP context overflow in a later tool round shrinks old output and continues without repeating the tool

- Precondition: An HTTP tool round reads a large file with useful facts at both ends; a second scenario has an 80-round tool workflow and a 4,000-token window.
- Action: Refuse the large-file continuation once with context overflow, then accept the reduced request. Run the long workflow against an endpoint that checks every request budget.
- Expected result: A later round refused for context overflow retries with shorter output, keeps the result head and tail and paired tool call, and completes without running the tool again.
- Test: `packages/agent-app/tests/http-router-384.test.ts::an HTTP context overflow in a later tool round shrinks old output and continues without repeating the tool`
- Environment: Node test runner; real adapter, real loopback HTTP server, temporary folders; POSIX shell for command cases.
- Known gaps: No live provider or desktop UI; token budgeting uses the existing character estimate, and old output is summarized with excerpts rather than a model-generated summary.
- Evidence: UNVERIFIED

<a id="mus-spec-03-721h"></a>
#### MUS-SPEC-03-721H: Codex installs on a clean machine without npm, Node or another app

- Precondition: No Codex on PATH or in standard locations, no other desktop app bundle, no npm and no Node (`PATH` is empty). The registry publishes `@openai/codex` with a build for this machine.
- Action: Install Codex from Settings or the setup guide (`providers.cli.update` for `codex`).
- Expected result: The latest version is read from the registry, the platform build is downloaded and checked against the registry's sha512, and the managed copy reports its version. `MUSTER_CODEX_COMMAND` points at the native binary inside its package layout, so starting it needs no Node.
- Test: `packages/agent-app/tests/cli-maintenance.test.ts::MUS-SPEC-03-721H: on a machine with no Codex, npm or Node, one click installs a Codex that runs`
- Environment: Node test runner; a local registry serving a stand-in binary; skipped on platforms with no Codex build. A manual run against the real registry is in the PR evidence.
- Known gaps: Claude Code and OpenCode still install through npm.
- Evidence: UNVERIFIED

<a id="mus-spec-03-721i"></a>
#### MUS-SPEC-03-721I: A Codex download that fails its checksum installs nothing

- Precondition: As 721H, but the registry's checksum does not match the download.
- Action: Install Codex.
- Expected result: The install fails with "nothing changed" and a reason naming the checksum; the version folder is removed and `MUSTER_CODEX_COMMAND` is unchanged.
- Test: `packages/agent-app/tests/cli-maintenance.test.ts::MUS-SPEC-03-721I: a download that fails its checksum installs nothing`
- Environment: As 721H.
- Known gaps: None known.
- Evidence: UNVERIFIED

### A chat keeps the way it runs (#910)

A chat's lane (Claude Code, the router's Messages API or the Codex client) is chosen when its provider conversation starts and is saved with it, with the model. Later turns on that model keep the lane without asking the router; only a model the user picks, or a lane that can no longer run the turn, moves the chat. Every fresh-conversation notice records why in its data.

<a id="mus-spec-03-910a"></a>
#### MUS-SPEC-03-910A: A chat keeps its lane when the router cannot be asked

- Precondition: Claude Code is installed. A Workspace chat on the combo `intelligent-planner` (whose probe reports a Claude model) ran two turns through Claude Code. The router's answer has expired and every probe now fails.
- Action: Send a third message.
- Expected result: The third turn resumes the same Claude Code session with no summary of the earlier turns; the Codex client never runs; the router was probed once, when the chat started; no fresh-conversation notice is written; the chat keeps its Claude Code thread.
- Test: `packages/agent-app/tests/sticky-lane-910.test.ts::a Claude-lane chat whose probe fails on turn 3 continues the same thread on turn 3, and no reset notice is written`
- Environment: Node test runner; the real service, domains, provider adapter, Claude lane and Claude Code adapter with a fake `claude` executable, a fake router over fetch, a fake Codex client and a fake clock; no network.
- Known gaps: A chat that was placed on the wrong lane stays there until the user picks another model.
- Evidence: UNVERIFIED

<a id="mus-spec-03-910b"></a>
#### MUS-SPEC-03-910B: A combo whose routed model changes does not move existing chats

- Precondition: Claude Code is installed. A Workspace chat on `intelligent-planner` ran a turn through Claude Code and one on `executor` ran a turn on the Codex client. The router then sends each combo to the other family, and its earlier answers have expired.
- Action: Send one more message in each chat, then one in a new chat on `intelligent-planner`.
- Expected result: The planner chat resumes its Claude Code session and the executor chat continues its Codex thread, with no notices. The new planner chat runs on the Codex client, where the combo goes now.
- Test: `packages/agent-app/tests/sticky-lane-910.test.ts::a combo whose routed model changes keeps each chat on the lane it started on; a new chat follows the router`
- Environment: As 910A.
- Known gaps: An existing chat on a combo the router moved keeps running the way it started; the router decides which backend each request reaches.
- Evidence: UNVERIFIED

<a id="mus-spec-03-910c"></a>
#### MUS-SPEC-03-910C: A Messages API chat stays on the Messages API

- Precondition: Claude Code is not installed. A Full access chat on `intelligent-planner` ran a turn over the router's Messages API.
- Action: Let the router's answer expire and make every probe fail, send a message; then install Claude Code and send another.
- Expected result: All three turns run over the Messages API; Claude Code never starts; the Codex client never runs; no notice is written; the chat keeps its Messages thread.
- Test: `packages/agent-app/tests/sticky-lane-910.test.ts::a Messages API chat stays there when the probe fails and when Claude Code is installed later`
- Environment: As 910A.
- Known gaps: The chat moves when its access drops below Full (688K) or the user picks a model that runs another way (910F).
- Evidence: UNVERIFIED

<a id="mus-spec-03-910d"></a>
#### MUS-SPEC-03-910D: A new chat asks the router again when its first probe fails

- Precondition: Claude Code is installed. The router's first probe fails; the next one answers that `intelligent-planner` runs a Claude model.
- Action: Create a chat on `intelligent-planner` and send a message.
- Expected result: The router is probed twice (one failure, one retry), past the one-minute failure cache, and the turn runs through Claude Code.
- Test: `packages/agent-app/tests/sticky-lane-910.test.ts::a new chat asks the router again when its first probe fails, then runs on the lane the answer picks`
- Environment: As 910A.
- Known gaps: A probe that times out waits up to 15 seconds before the retry, so a new chat can wait up to 30 seconds before it starts. A 404 is retried too.
- Evidence: UNVERIFIED

<a id="mus-spec-03-910e"></a>
#### MUS-SPEC-03-910E: A new chat uses the lane its model last ran on when the router cannot answer

- Precondition: Claude Code is installed. A chat on `intelligent-planner` ran a turn through Claude Code. The router's answer has expired and every probe now fails.
- Action: Send a message in a new chat on `intelligent-planner`, then in a new chat on `executor`, which has never run on this route.
- Expected result: The new planner chat is probed twice, then runs through Claude Code in a session of its own, the lane its model last ran on. The executor chat is probed twice, then runs on the Codex client, as before #910.
- Test: `packages/agent-app/tests/sticky-lane-910.test.ts::a new chat whose probe and retry both fail uses the lane its model last ran on; a model with none uses the Codex client`
- Environment: As 910A.
- Known gaps: The remembered lane is per route account and model id, kept in the app database, and is updated only by a completed turn whose lane the router picked.
- Evidence: UNVERIFIED

<a id="mus-spec-03-910f"></a>
#### MUS-SPEC-03-910F: Picking another model moves the chat only when that model runs another way

- Precondition: Claude Code is installed. A Workspace chat on `cc/claude-opus-5-5` ran a turn through Claude Code.
- Action: Pick `intelligent-planner` (a Claude model) and send; pick `gpt-5.6-terra` and send; then pick a model on another provider.
- Expected result: The planner turn resumes the Claude Code session with the new model and no notice. The GPT turn runs on the Codex client in a fresh thread seeded with a summary of the earlier messages; its notice keeps its text and records `user-model-change`. The provider switch notice keeps its text and records `kind: thread-reset` and `user-model-change`.
- Test: `packages/agent-app/tests/sticky-lane-910.test.ts::picking another model moves the chat only when that model runs another way, and the notice records the user’s change`
- Environment: As 910A, with a second provider route.
- Known gaps: A chat from before #910 has no saved model with its thread; its first model change records the model it had, so the change is seen.
- Evidence: UNVERIFIED

<a id="mus-spec-03-910g"></a>
#### MUS-SPEC-03-910G: A Claude Code chat whose Claude Code is gone moves to the Codex client

- Precondition: A Workspace chat on `cc/claude-opus-5-5` ran a turn through Claude Code. Claude Code is then no longer installed.
- Action: Send a message.
- Expected result: The turn runs on the Codex client in a fresh thread seeded with a summary of the earlier messages; the notice keeps its text and records `engine-missing`; the chat's thread is now a Codex thread.
- Test: `packages/agent-app/tests/sticky-lane-910.test.ts::a Claude Code chat whose Claude Code is gone moves to the Codex client, and the notice records the missing engine`
- Environment: As 910A.
- Known gaps: When Claude Code comes back the chat stays on the Codex client (910A).
- Evidence: UNVERIFIED

<a id="mus-spec-03-910h"></a>
#### MUS-SPEC-03-910H: Replay refusals and a lost thread record why the conversation started over

- Precondition: A Workspace chat on `gpt-5.6-terra` ran a turn on the Codex client.
- Action: The router refuses the thread once (a copy continues); then it refuses the thread and the copy (a fresh thread continues); then the Codex client cannot find the saved thread and names no reason.
- Expected result: The notices record `replay-forked`, `replay-forked`, `replay-expired` and `missing-thread`, in that order; the fresh thread gets a summary of the earlier messages and becomes the chat's thread. Notice texts are unchanged.
- Test: `packages/agent-app/tests/sticky-lane-910.test.ts::replay refusals and a lost Codex thread record why the conversation started over`
- Environment: As 910A.
- Known gaps: The reason is stored data only; nothing in the chat shows it.
- Evidence: UNVERIFIED

<a id="mus-spec-03-910i"></a>
#### MUS-SPEC-03-910I: A goal on a Claude Code chat runs in its Claude Code session

- Precondition: Claude Code is installed. A Workspace chat on `cc/claude-opus-5-5` ran a turn through Claude Code.
- Action: Set a goal on the chat.
- Expected result: The goal's kickoff turn resumes the chat's Claude Code session; the Codex client never runs; no notice is written; Muster's own goal loop sees the goal reported complete.
- Test: `packages/agent-app/tests/sticky-lane-910.test.ts::a goal set on a Claude Code chat runs in that chat’s Claude Code session`
- Environment: As 910A.
- Known gaps: A goal on a new chat, or on a chat on the Codex client, still runs with the Codex client's goal feature.
- Evidence: UNVERIFIED

<a id="mus-spec-03-910j"></a>
#### MUS-SPEC-03-910J: A connector request moves a Claude Code chat to the Codex client and it stays there

- Precondition: Claude Code is installed. A Workspace chat on `cc/claude-opus-5-5` ran a turn through Claude Code.
- Action: Ask it to use an app connector; then send another message.
- Expected result: The connector turn runs on the Codex client in a fresh thread seeded with a summary of the earlier messages; its notice keeps its text and records `connectors`. The next turn continues that Codex thread with no second notice.
- Test: `packages/agent-app/tests/sticky-lane-910.test.ts::a connector request on a Claude Code chat moves it to the Codex client, records why, and the chat stays there`
- Environment: As 910A.
- Known gaps: App connectors are served only by the Codex client (its built-in apps server, with its own sign-in). Running them on Claude Code needs a Muster-run tool server that reaches that apps server with the Codex sign-in, scoped to the chat's connectors, with approvals and token refresh.
- Evidence: UNVERIFIED

<a id="mus-spec-03-910k"></a>
#### MUS-SPEC-03-910K: The Codex client names a thread it cannot resume

- Precondition: The bundled core runs a fake app-server that has no saved thread `th-old`.
- Action: Run a turn that resumes `th-old`.
- Expected result: The turn completes in a fresh thread, and the core's thread-reset callback gets the old thread id and `missing-thread`.
- Test: `packages/agent-app/tests/codex-lifecycle-380.test.ts::the Codex client reports a thread it cannot resume as a missing thread`
- Environment: Node test runner; the real bundled core over stdio against a fake app-server; skipped when the core bundle is not built.
- Known gaps: None known.
- Evidence: UNVERIFIED

<a id="mus-spec-03-910l"></a>
#### MUS-SPEC-03-910L: A handover carries every request, word for word

- Precondition: A chat of 120 requests, each followed by a tool step that produced output and an assistant reply.
- Action: Build the handover for a model with a 128,000-token window (a budget of 102,400 bytes).
- Expected result: All 120 requests appear in full, word for word and in order, after the first. The newest reply and the newest tool steps appear (tools as their label only). No tool output appears. No line says anything was left out, because nothing was. The handover stays inside its budget.
- Test: `packages/agent-app/tests/handover-910.test.ts::a handover quotes every request in a long chat word for word, in order, with the replies and no tool output`
- Environment: Node test runner; no provider, no network.
- Known gaps: The digest builder is called directly. Bytes stand in for tokens at four bytes a token; a model that tokenises a language poorly may still use more of its window than that.
- Evidence: local; cd packages/agent-app && node --max-old-space-size=1536 --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/handover-910.test.ts; exit 0; 6 passed, 0 failed, 0 skipped; commit a60b720fcc91546815699b31d12242bed9e42986

<a id="mus-spec-03-910m"></a>
#### MUS-SPEC-03-910M: Requests are shortened last, and what is left out is counted

- Precondition: A budget of 24 KB. One chat holds a 660 KB pasted log among 21 ordinary requests; another holds 3,000 requests of about 400 bytes.
- Action: Build the handover for each chat.
- Expected result: In the first, the ordinary requests are quoted whole and the pasted log keeps its start and its end with a line saying how many characters were left out of the message. In the second, the first request and the newest are kept, a line says how many earlier requests were left out, and the requests quoted plus that count make 3,000. Both handovers stay inside the budget.
- Test: `packages/agent-app/tests/handover-910.test.ts::when the budget cannot hold everything, requests are shortened last and the digest says what it left out`
- Environment: Node test runner; no provider, no network.
- Known gaps: The cut for a long request keeps 70% head and 30% tail; whether the middle mattered is not judged.
- Evidence: local; cd packages/agent-app && node --max-old-space-size=1536 --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/handover-910.test.ts; exit 0; 6 passed, 0 failed, 0 skipped; commit a60b720fcc91546815699b31d12242bed9e42986

<a id="mus-spec-03-910n"></a>
#### MUS-SPEC-03-910N: Replies fill what the requests leave

- Precondition: A budget of 24 KB. A chat of 40 short requests, each answered by a 10 KB reply.
- Action: Build the handover.
- Expected result: All 40 requests are carried. The newest reply is carried, cut to 4 KB. Older replies are carried newest first, each cut to 4 KB, until the budget is full; the oldest are the first to go and one line says how many earlier replies were left out. The handover stays inside the budget.
- Test: `packages/agent-app/tests/handover-910.test.ts::replies fill what the requests leave, newest first and shortened to 4 KB, and the newest reply is always carried`
- Environment: Node test runner; no provider, no network.
- Known gaps: Replies are cut by their start; the end of a long reply (often its conclusion) is not kept.
- Evidence: local; cd packages/agent-app && node --max-old-space-size=1536 --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/handover-910.test.ts; exit 0; 6 passed, 0 failed, 0 skipped; commit a60b720fcc91546815699b31d12242bed9e42986

<a id="mus-spec-03-910o"></a>
#### MUS-SPEC-03-910O: The budget follows the model that will read it

- Precondition: None.
- Action: Ask for the handover budget for windows of 8,000, unknown, not-a-number, 128,000, 272,000 and 2,000,000 tokens.
- Expected result: Small, unknown and invalid windows get 24 KB. 128,000 tokens gets 102,400 bytes and 272,000 gets 217,600, a fifth of the window at four bytes a token. 2,000,000 tokens is capped at 256 KB.
- Test: `packages/agent-app/tests/handover-910.test.ts::the handover budget follows the new model’s window: a fifth of it at four bytes a token, never under 24 KB or over 256 KB`
- Environment: Node test runner.
- Known gaps: The four bytes a token and the fifth are estimates, not measurements of any one tokenizer.
- Evidence: local; cd packages/agent-app && node --max-old-space-size=1536 --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/handover-910.test.ts; exit 0; 6 passed, 0 failed, 0 skipped; commit a60b720fcc91546815699b31d12242bed9e42986

<a id="mus-spec-03-910p"></a>
#### MUS-SPEC-03-910P: An engine switch carries the earlier requests

- Precondition: Two chats of 30 requests of about 2.6 KB each (about 78 KB), one on a model with a 1,000,000-token window and one on a model with an 8,000-token window, then each is switched to the other engine.
- Action: Send the next message in each chat.
- Expected result: The first message on the new engine carries all 30 requests word for word for the large-window model. For the small-window model it carries the first and the newest request, is under half the size of the other and stays near the 24 KB floor.
- Test: `packages/agent-app/tests/handover-910.test.ts::after an engine switch the first message there carries every earlier request word for word, sized by the new model’s window`
- Environment: Node test runner; the service with a scripted provider; no network.
- Known gaps: A scripted provider stands in for the engines; what a real model does with the handover is not tested.
- Evidence: local; cd packages/agent-app && node --max-old-space-size=1536 --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/handover-910.test.ts; exit 0; 6 passed, 0 failed, 0 skipped; commit a60b720fcc91546815699b31d12242bed9e42986

<a id="mus-spec-03-910q"></a>
#### MUS-SPEC-03-910Q: A missing thread is reseeded with every earlier request

- Precondition: A chat of 40 requests on one engine whose provider then reports that its saved thread is gone.
- Action: Send a 41st request; the provider calls the thread-reset callback while starting the turn.
- Expected result: The text the callback returns holds all 40 earlier requests word for word and does not repeat the request being sent.
- Test: `packages/agent-app/tests/handover-910.test.ts::a thread that went missing is reseeded with every earlier request, not the one being sent`
- Environment: Node test runner; the service with a scripted provider; no network.
- Known gaps: The reset is triggered by the scripted provider, not by a real expired thread.
- Evidence: local; cd packages/agent-app && node --max-old-space-size=1536 --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/handover-910.test.ts; exit 0; 6 passed, 0 failed, 0 skipped; commit a60b720fcc91546815699b31d12242bed9e42986

<a id="mus-spec-03-910r"></a>
#### MUS-SPEC-03-910R: The ledger of earlier requests is exact and bounded

- Precondition: The `askLedger` function given a 60-request chat with replies and tool output, then 3000 long requests, then a chat with no request.
- Action: Build the ledger with the budget for a 128K-token window.
- Expected result: All 60 requests are quoted word for word and in order, with no reply, no tool output and no "left out" line. The 3000-request chat keeps the first and the newest request and states how many it left out, so quoted plus left-out is 3000, inside the budget. A chat with no request gives an empty string. The ledger budget is smaller than a full handover and is 12 KB for an unknown window.
- Test: `packages/agent-app/tests/handover-910.test.ts::the asks ledger quotes every earlier request word for word, in order, with no replies and no tool output, and is empty for a chat with no requests`
- Environment: Node test runner; a pure function; no network.
- Known gaps: The "decisions" a person made in replies are not extracted: that needs a model. The provider's own summary holds them.
- Evidence: local; cd packages/agent-app && node --max-old-space-size=1536 --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/handover-910.test.ts; exit 0; 9 passed, 0 failed, 0 skipped; commit b0fb7181a7bb6d730a2f89bfdf7d4f5b95756297

<a id="mus-spec-03-910s"></a>
#### MUS-SPEC-03-910S: The next message after a provider compaction carries every earlier request once

- Precondition: A chat of nine messages on one engine whose provider reports `thread/compacted` while it runs the sixth.
- Action: Send the nine messages one after the other.
- Expected result: Messages 1 to 6 and 8 and 9 carry no ledger. Message 7 carries an `<earlier-requests>` block quoting requests 1 to 6 word for word, not request 7, and still ends with `Current user request:` and its own text.
- Test: `packages/agent-app/tests/handover-910.test.ts::after the provider compacts its own thread the next message carries every earlier request once, and no other message does`
- Environment: Node test runner; the service with a scripted provider; no network.
- Known gaps: The compaction is reported by the scripted provider; a real Codex or Claude Code compaction was not run (it spends a paid session).
- Evidence: local; cd packages/agent-app && node --max-old-space-size=1536 --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/handover-910.test.ts; exit 0; 9 passed, 0 failed, 0 skipped; commit b0fb7181a7bb6d730a2f89bfdf7d4f5b95756297

<a id="mus-spec-03-910t"></a>
#### MUS-SPEC-03-910T: The ledger is owed until a message that carried it completes, and it survives a restart

- Precondition: A chat on one engine whose provider compacts during message 3, then fails message 4 after the engine took it, then the app is closed and reopened.
- Action: Send messages 1 to 4, restart the service on the same data directory, then send messages 5 and 6.
- Expected result: Message 3 carries no ledger. Message 4 carries requests 1 to 3 and fails. After the restart message 5 carries requests 1 to 4 (the ledger was still owed) and completes. Message 6 carries no ledger.
- Test: `packages/agent-app/tests/handover-910.test.ts::the ledger is carried again until a message that carried it completes, and it survives a restart`
- Environment: Node test runner; the service with a scripted provider and a real on-disk store; no network.
- Known gaps: A compaction that happens during the very message that carried the ledger re-arms it by design; that case is read from the code, not tested.
- Evidence: local; cd packages/agent-app && node --max-old-space-size=1536 --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/handover-910.test.ts; exit 0; 9 passed, 0 failed, 0 skipped; commit b0fb7181a7bb6d730a2f89bfdf7d4f5b95756297

<a id="mus-spec-03-910u"></a>
#### MUS-SPEC-03-910U: Three compactions and an engine switch lose no request

- Precondition: A chat on one engine whose provider compacts its own thread during messages 2, 5 and 10.
- Action: Send messages 1 to 10, switch the chat to the other engine, then send messages 11 and 12.
- Expected result: Message 3 carries requests 1 and 2 and message 6 carries requests 1 to 5, each in an `<earlier-requests>` block. Message 11, the first on the new engine, carries requests 1 to 10 word for word in the handover and no `<earlier-requests>` block, although a ledger was owed from the compaction in message 10. Message 12 carries neither the handover nor a ledger.
- Test: `packages/agent-app/tests/handover-910.test.ts::after three compactions and a switch of engine the chat can still quote every request, and each reminder is sent once`
- Environment: Node test runner; the service with a scripted provider that reports `thread/compacted`; no network.
- Known gaps: The compactions are reported by a scripted provider; a real Codex or Claude Code summary was not produced.
- Evidence: local; cd packages/agent-app && node --max-old-space-size=1536 --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/handover-910.test.ts; exit 0; 10 passed, 0 failed, 0 skipped; commit 0b05929a3e302bc165b14f98c7cb1f75532bb34b

<a id="mus-spec-03-1323e"></a>
#### MUS-SPEC-03-1323E: A long request is kept whole, and the ledger points at it

- Precondition: A chat whose requests are a 70 KB requirements paste with headings and a closing question, then two short requests; storage that keeps a request as a file.
- Action: Build the asks ledger for an 8K-token and a 1M-token window, and once with no storage.
- Expected result: The ledger names the stored file, quotes the paste's start, its headings and its end exactly, and quotes both short requests whole, within the ledger's budget and under 8 KB. The stored text is the whole paste; short requests are not stored. With no storage the paste is shortened as before.
- Test: `packages/agent-app/tests/ask-ledger-1323.test.ts::a long request is kept whole outside the ledger, which carries its path and a quoted extract; short requests stay inline`
- Environment: Node test runner; pure function and a temporary folder.
- Known gaps: The extract quotes the request; it does not reword it, so it cannot say what the middle asks beyond its headings. The agent has to read the file for that.
- Evidence: UNVERIFIED

<a id="mus-spec-03-1323f"></a>
#### MUS-SPEC-03-1323F: A long request survives several compactions

- Precondition: A chat on a model with a 200K window whose provider compacts its thread during messages 2, 4 and 6.
- Action: Send the 70 KB requirement, then six short steps; read the file the ledger names; delete the chat.
- Expected result: Messages 3, 5 and 7 each carry the ledger; each names the same file under the chat's attachments folder, quotes the paste's closing question and every earlier short step whole, and is under 8 KB. The file reads back as the whole request, and it is removed with the chat.
- Test: `packages/agent-app/tests/ask-ledger-1323.test.ts::a 70 KB requirement survives several compactions: each ledger points at the same stored file, which reads back whole`
- Environment: Node test runner; the real service with a scripted provider; no network.
- Known gaps: A run on an SSH host gets a path on this computer it cannot read.
- Evidence: UNVERIFIED

### Merged model catalogs (#914)

When a router serves models the person's Codex catalog lacks, Muster's launcher gives Codex a merged copy of the catalog under `<CODEX_HOME>/muster-catalogs/<16 hex>.json`. Each added entry is a full copy of the catalog's first model (about 23 KB, mostly its instructions). Codex needs those instructions in every entry and reads the file again for each new thread.

<a id="mus-spec-03-914a"></a>
#### MUS-SPEC-03-914A: A large router listing gives a merged catalog about the size of the person's own

- Precondition: The person's Codex catalog lists three models, each entry about 23 KB like a real one; the router lists 300 models the catalog lacks; the person set a 300K window for one of them in Settings › Models.
- Action: Start the Codex client through Muster's launcher on that router model, with another router model for sub-agents; then start it on a catalog model, with a third router model for sub-agents.
- Expected result: Each merged catalog holds the catalog's models unchanged plus an entry for only the launch's own chat and sub-agent models, and is at most the source size plus two entries plus 4 KB. Each added entry copies the first catalog model with the router's id and name, direct tools and the freeform apply_patch tool. The chat model's entry carries the 300K window. The second launch adds only its sub-agent model.
- Test: `packages/agent-app/tests/catalog-size-914.test.ts::a listing of 300 router models gives a merged catalog about the size of the source: only the chat and sub-agent models are added`
- Environment: Node test runner; the real launcher in a child process with a stand-in Codex that records the catalog it is given; a temporary CODEX_HOME holding a profile and a catalog in Codex's schema with invented instruction text. No network.
- Known gaps: A sub-agent that the model starts with an explicit model other than the launch's two, and that the person's catalog lacks, gets Codex's "Unknown model" tool error. Codex lists only the first 16 catalog models to the model, so router models were not offered there before either. Codex itself is not run.
- Evidence: UNVERIFIED

<a id="mus-spec-03-914b"></a>
#### MUS-SPEC-03-914B: The catalog folder stays small across launches

- Precondition: `muster-catalogs` holds five 50 MB copies left by earlier versions, a notes file, a catalog of the person's own, a file named in capital hex and a folder with a catalog-shaped name.
- Action: Launch the Codex client ten times, one after another, each with a different window for the chat model; launch the ninth settings again; then launch three new settings.
- Expected result: After every launch the folder holds at most four `<16 hex>.json` files, and the file that launch uses is one of them. The other kept copies total 32 MB at most, so the 50 MB copies are gone after the first launch. The ninth settings reuse the same file, which counts as recent and survives the three new launches. The other files and the folder are untouched, and no claims of finished launches are left.
- Test: `packages/agent-app/tests/catalog-size-914.test.ts::repeated launches keep the catalog folder bounded: the current file survives, old and oversized copies go, other files stay`
- Environment: As 914A; the old copies are sparse files.
- Known gaps: Only files Muster names `<16 hex>.json` are ever removed.
- Evidence: UNVERIFIED

<a id="mus-spec-03-914c"></a>
#### MUS-SPEC-03-914C: A running Codex client keeps its catalog

- Precondition: One launch's Codex client is still running.
- Action: Run six more launches with other windows; then kill that launcher outright, so it cannot clean up, and launch once more.
- Expected result: The running client's catalog survives all six launches, though it is no longer among the newest four. After the kill, the next launch clears that launcher's claim in `muster-catalogs/leases` and removes its file.
- Test: `packages/agent-app/tests/catalog-size-914.test.ts::a running app-server keeps its catalog through other launches, and the claim of a killed launcher is cleared`
- Environment: As 914A; the stand-in Codex for the running launch waits for its input to close.
- Known gaps: A Codex client started by an earlier Muster version holds no claim, so its catalog is kept only while it is among the newest four. If two launches clean up at the same moment, a file touched between one launch's last check and its removal can still go; that window is one system call.
- Evidence: UNVERIFIED

### Fast mode (#920)

Some models list a faster tier (Fast). It is off until the person turns it on, for a chat in the model picker or for all chats in Settings. It keeps the model and the reasoning level and can use more credits than standard speed. The decision is made when a message is sent, from the credits the chat's own account reports: Fast is requested only when the account is a ChatGPT account whose credits are confirmed, from a reading that is recent and for that account. Rate-limit windows are shown separately. When Fast is not requested the message goes at standard speed and the composer says why. A dispatched turn is never sent again to change speed.

<a id="mus-spec-03-920a"></a>
#### MUS-SPEC-03-920A: Fast asks for the faster tier only when it is on, supported and the account confirms credits

- Precondition: A model lists a faster tier (Fast, 1.5x speed, can use more credits). A ChatGPT-account snapshot read one second ago shows a balance of 12.
- Action: Decide a turn with Fast on; with Fast off; with a model that has no faster tier; with no snapshot; with credits unknown, none and unlimited; with an API-key account and another account type; and with a snapshot where the backend says spend is blocked or credits are depleted.
- Expected result: Only Fast on with a balance or unlimited credits asks for the tier (status available). Off gives off, a model without the tier gives unsupported, no snapshot or unknown credits gives unknown, an API-key account gives unsupported, and no credits or a blocked spend gives insufficient. None of those ask.
- Test: `packages/agent-app/tests/fast-mode-920.test.ts::Fast asks for the faster tier only when it is on, supported and the account confirms credits`
- Environment: Node test runner; pure functions; no network and no provider.
- Known gaps: What a provider does with the tier is outside this check.
- Evidence: local; cd packages/agent-app && node --max-old-space-size=1536 --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/fast-mode-920.test.ts tests/fast-core-920.test.ts tests/fast-coverage-920.test.ts tests/fast-dispatch-920.test.ts tests/fast-service-920.test.ts; exit 0; 24 passed, 0 failed, 0 skipped; commit e57a765549a678e3129ab283861382e40e0d43eb

<a id="mus-spec-03-920b"></a>
#### MUS-SPEC-03-920B: A snapshot that is old, from the future or for another account never covers a turn

- Precondition: As 920A.
- Action: Decide with a snapshot exactly at the age limit, one millisecond older, dated in the future, with an unreadable date, older than a limit the caller set, and taken for another account or another route.
- Expected result: A snapshot at the limit still covers the turn. An older, future-dated, unreadable or over-limit one is stale. One for another account or route is account-changed. None of the stale or changed ones ask for the tier.
- Test: `packages/agent-app/tests/fast-mode-920.test.ts::a snapshot that is old, from the future or for another account never covers a turn`
- Environment: Node test runner; pure functions; no network and no provider.
- Known gaps: The age limit is five minutes; there is no setting for it.
- Evidence: local; cd packages/agent-app && node --max-old-space-size=1536 --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/fast-mode-920.test.ts tests/fast-core-920.test.ts tests/fast-coverage-920.test.ts tests/fast-dispatch-920.test.ts tests/fast-service-920.test.ts; exit 0; 24 passed, 0 failed, 0 skipped; commit e57a765549a678e3129ab283861382e40e0d43eb

<a id="mus-spec-03-920c"></a>
#### MUS-SPEC-03-920C: A model with a faster tier states standard speed explicitly, a model without one sends nothing

- Precondition: As 920A.
- Action: Work out the tier a turn sends for a model with a faster tier when Fast is off, when credits are none and when there is no snapshot; then for a model without a faster tier, with Fast on and off.
- Expected result: The model with a faster tier sends an explicit null (standard speed) in each case where it does not ask. The model without one sends no tier field at all.
- Test: `packages/agent-app/tests/fast-mode-920.test.ts::a model with a faster tier states standard speed explicitly, a model without one sends nothing`
- Environment: Node test runner; pure functions; no network and no provider.
- Known gaps: Whether a real app-server treats an explicit null as clearing an earlier tier is UNVERIFIED (see 920F).
- Evidence: local; cd packages/agent-app && node --max-old-space-size=1536 --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/fast-mode-920.test.ts tests/fast-core-920.test.ts tests/fast-coverage-920.test.ts tests/fast-dispatch-920.test.ts tests/fast-service-920.test.ts; exit 0; 24 passed, 0 failed, 0 skipped; commit e57a765549a678e3129ab283861382e40e0d43eb

<a id="mus-spec-03-920d"></a>
#### MUS-SPEC-03-920D: The composer wording names the fallback and the higher spend, and never repeats a raw provider error

- Precondition: As 920A.
- Action: Read the reason text for an available decision, for a tier flagged as using no extra credits, and for no snapshot, no credits, another account, a stale snapshot and an unsupported model.
- Expected result: The available reason says Fast can use more of the person's credits; a tier not flagged as using more says no such thing. Every reason that does not ask says the message uses standard speed.
- Test: `packages/agent-app/tests/fast-mode-920.test.ts::the composer wording names the fallback and the higher spend, and never repeats a raw provider error`
- Environment: Node test runner; pure functions; no network and no provider.
- Known gaps: The wording is English only.
- Evidence: local; cd packages/agent-app && node --max-old-space-size=1536 --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/fast-mode-920.test.ts tests/fast-core-920.test.ts tests/fast-coverage-920.test.ts tests/fast-dispatch-920.test.ts tests/fast-service-920.test.ts; exit 0; 24 passed, 0 failed, 0 skipped; commit e57a765549a678e3129ab283861382e40e0d43eb

<a id="mus-spec-03-920e"></a>
#### MUS-SPEC-03-920E: The catalog gives the Fast tier of a model and ignores other tiers and malformed entries

- Precondition: Model catalog entries in the Codex app-server's shape, with `service_tiers` or `serviceTiers`.
- Action: Read the Fast tier from an entry with a priority tier described as 1.5x speed with increased usage, one described as 2x speed, one with only another tier, empty and non-array lists, an entry with only `additional_speed_tiers`, an empty entry, and a list holding null, a number and a bare id.
- Expected result: The priority tier becomes Fast with its speed and a flag for higher usage (set only when the description says so). Another tier, empty or malformed lists and `additional_speed_tiers` give no Fast tier. A bare priority id still gives Fast with no speed.
- Test: `packages/agent-app/tests/fast-mode-920.test.ts::the catalog gives the Fast tier of a model and ignores other tiers and malformed entries`
- Environment: Node test runner; pure functions; no network and no provider.
- Known gaps: Only a tier whose id is priority counts; its label is the name the catalog gives, or Fast when it gives none.
- Evidence: local; cd packages/agent-app && node --max-old-space-size=1536 --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/fast-mode-920.test.ts tests/fast-core-920.test.ts tests/fast-coverage-920.test.ts tests/fast-dispatch-920.test.ts tests/fast-service-920.test.ts; exit 0; 24 passed, 0 failed, 0 skipped; commit e57a765549a678e3129ab283861382e40e0d43eb

<a id="mus-spec-03-920f"></a>
#### MUS-SPEC-03-920F: turn/start carries the tier the caller chose, an explicit null for standard speed, and nothing when none was given

- Precondition: A stand-in app-server that records every request it gets and ends the turn at once. It never reaches a model.
- Action: Run a turn through the vendored core client with serviceTier priority, with null, and with no serviceTier option.
- Expected result: turn/start carries serviceTier priority, then an explicit serviceTier null, then no serviceTier field. No turn carries a model or an effort field.
- Test: `packages/agent-app/tests/fast-core-920.test.ts::turn/start carries the tier the caller chose, an explicit null for standard speed, and nothing when none was given`
- Environment: Node test runner; the real vendored client against a stand-in server in a child process. No network.
- Known gaps: UNVERIFIED against a real provider: that a null clears a tier the app-server kept from an earlier turn needs a paid call, and none was made. The stand-in only shows what Muster sends.
- Evidence: local; cd packages/agent-app && node --max-old-space-size=1536 --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/fast-mode-920.test.ts tests/fast-core-920.test.ts tests/fast-coverage-920.test.ts tests/fast-dispatch-920.test.ts tests/fast-service-920.test.ts; exit 0; 24 passed, 0 failed, 0 skipped; commit e57a765549a678e3129ab283861382e40e0d43eb

<a id="mus-spec-03-920g"></a>
#### MUS-SPEC-03-920G: A read-only account query runs the provider with the route's own environment

- Precondition: The same stand-in app-server; its answer depends on an environment variable.
- Action: Query account/read once with the route's environment and once without it.
- Expected result: The first answer shows the route's variable and the second does not, so the account read runs with the route's own Codex home and not the app's.
- Test: `packages/agent-app/tests/fast-core-920.test.ts::a read-only account query runs the provider with the route’s own environment`
- Environment: As 920F.
- Known gaps: None.
- Evidence: local; cd packages/agent-app && node --max-old-space-size=1536 --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/fast-mode-920.test.ts tests/fast-core-920.test.ts tests/fast-coverage-920.test.ts tests/fast-dispatch-920.test.ts tests/fast-service-920.test.ts; exit 0; 24 passed, 0 failed, 0 skipped; commit e57a765549a678e3129ab283861382e40e0d43eb

<a id="mus-spec-03-920h"></a>
#### MUS-SPEC-03-920H: Credits come from the account snapshot only: a full rate window does not block Fast and an empty one does not allow it

- Precondition: Account and rate-limit reads shaped like the app-server's real answers, with the primary rate window at 100% used.
- Action: Build a snapshot from credits of a 42 balance, no credits with both windows at 0%, unlimited, missing or malformed credits, an absent rate-limit result, and a balance that is not a number.
- Expected result: A 42 balance is a balance and Fast is still allowed with the window full. No credits is none and Fast is insufficient with the windows empty. Unlimited is unlimited. Missing or malformed credits are unknown and do not ask. A balance that is not a number is kept as available but not shown.
- Test: `packages/agent-app/tests/fast-coverage-920.test.ts::credits come from the account snapshot only: a full rate window does not block Fast and an empty one does not allow it`
- Environment: Node test runner; pure functions; no network and no provider.
- Known gaps: The balance is shown as the app-server reports it; no currency conversion.
- Evidence: local; cd packages/agent-app && node --max-old-space-size=1536 --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/fast-mode-920.test.ts tests/fast-core-920.test.ts tests/fast-coverage-920.test.ts tests/fast-dispatch-920.test.ts tests/fast-service-920.test.ts; exit 0; 24 passed, 0 failed, 0 skipped; commit e57a765549a678e3129ab283861382e40e0d43eb

<a id="mus-spec-03-920i"></a>
#### MUS-SPEC-03-920I: An API-key account, a signed-out one and a blocked spend never get a tier request

- Precondition: As 920H.
- Action: Build snapshots for an API-key account, a signed-out account, another account type, a ChatGPT account with spend control reached, one whose limit type says workspace credits are depleted, and one whose limit type is an ordinary rate limit.
- Expected result: The API-key account is unsupported. The signed-out and other account types do not ask. Spend control reached and depleted workspace credits are insufficient. A reached rate window is not a credit shortage, so Fast is still allowed.
- Test: `packages/agent-app/tests/fast-coverage-920.test.ts::an API-key account, a signed-out one and a blocked spend never get a tier request`
- Environment: Node test runner; pure functions; no network and no provider.
- Known gaps: Other account types are never asked for Fast until their coverage is understood.
- Evidence: local; cd packages/agent-app && node --max-old-space-size=1536 --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/fast-mode-920.test.ts tests/fast-core-920.test.ts tests/fast-coverage-920.test.ts tests/fast-dispatch-920.test.ts tests/fast-service-920.test.ts; exit 0; 24 passed, 0 failed, 0 skipped; commit e57a765549a678e3129ab283861382e40e0d43eb

<a id="mus-spec-03-920j"></a>
#### MUS-SPEC-03-920J: The read uses the route's own environment, is shared between callers and is reused for a short time

- Precondition: A fake query function that records each call and its environment.
- Action: Read the same route twice at once; read again just inside and just outside the reuse window; then read a route with another binding.
- Expected result: The two callers share one account read and one rate-limit read, both run with the route's Codex home. A read inside the window is reused; one outside it reads again. The other binding gets its own reads with its own home, never the first one's snapshot.
- Test: `packages/agent-app/tests/fast-coverage-920.test.ts::the read uses the route’s own environment, is shared between callers and is reused for a short time`
- Environment: Node test runner; pure functions; no network and no provider.
- Known gaps: The reuse window is thirty seconds.
- Evidence: local; cd packages/agent-app && node --max-old-space-size=1536 --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/fast-mode-920.test.ts tests/fast-core-920.test.ts tests/fast-coverage-920.test.ts tests/fast-dispatch-920.test.ts tests/fast-service-920.test.ts; exit 0; 24 passed, 0 failed, 0 skipped; commit e57a765549a678e3129ab283861382e40e0d43eb

<a id="mus-spec-03-920k"></a>
#### MUS-SPEC-03-920K: A read that fails is unknown, an old snapshot is kept only as stale evidence, and nothing throws

- Precondition: A fake query function that can time out on either read.
- Action: Read with the account read failing, then with the rate-limit read failing; read successfully, then fail ten minutes later; forget the account; read an API-key account whose rate-limit read fails.
- Expected result: A failed read gives no snapshot and does not throw. The earlier snapshot is returned after a later failure, and the decision calls it stale once it is old, but still allows it a second later. After the account is forgotten nothing is returned. An API-key account keeps its account type though its credit read fails.
- Test: `packages/agent-app/tests/fast-coverage-920.test.ts::a read that fails is unknown, an old snapshot is kept only as stale evidence, and nothing throws`
- Environment: Node test runner; pure functions; no network and no provider.
- Known gaps: None.
- Evidence: local; cd packages/agent-app && node --max-old-space-size=1536 --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/fast-mode-920.test.ts tests/fast-core-920.test.ts tests/fast-coverage-920.test.ts tests/fast-dispatch-920.test.ts tests/fast-service-920.test.ts; exit 0; 24 passed, 0 failed, 0 skipped; commit e57a765549a678e3129ab283861382e40e0d43eb

<a id="mus-spec-03-920l"></a>
#### MUS-SPEC-03-920L: A live credit-exhausted notice downgrades the snapshot, a sparse update never upgrades it, and an account update drops it

- Precondition: A funded snapshot for one account and the app-server's rate-limit and account notices for it.
- Action: Send an update with only window figures; one with no credits; one with credits restored; an account update; an update for another account; and one with spend control reached.
- Expected result: A window-only update changes nothing. A no-credits update makes the snapshot none and Fast insufficient. A later update claiming credits cannot restore them. An account update makes the next turn read the account again. Another account's update changes nothing here. Spend control reached marks the spend as blocked.
- Test: `packages/agent-app/tests/fast-coverage-920.test.ts::a live credit-exhausted notice downgrades the snapshot, a sparse update never upgrades it, and an account update drops it`
- Environment: Node test runner; pure functions; no network and no provider.
- Known gaps: None.
- Evidence: local; cd packages/agent-app && node --max-old-space-size=1536 --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/fast-mode-920.test.ts tests/fast-core-920.test.ts tests/fast-coverage-920.test.ts tests/fast-dispatch-920.test.ts tests/fast-service-920.test.ts; exit 0; 24 passed, 0 failed, 0 skipped; commit e57a765549a678e3129ab283861382e40e0d43eb

<a id="mus-spec-03-920m"></a>
#### MUS-SPEC-03-920M: Fast on with credits on the selected account asks for the faster tier and changes nothing else

- Precondition: A fake core client that records each turn and each account query; the chat's model lists a faster tier; its account has a balance.
- Action: Send a turn with Fast on, then another with Fast not asked for.
- Expected result: The Fast turn carries the priority tier and the available reason, after one account read and one rate-limit read with the route's home. Apart from the tier and per-turn plumbing, the two turns carry identical arguments, so the model and the reasoning level are unchanged.
- Test: `packages/agent-app/tests/fast-dispatch-920.test.ts::Fast on with credits on the selected account asks for the faster tier and changes nothing else`
- Environment: Node test runner; the real provider adapter with a fake core. Nothing reaches a provider and nothing is spent.
- Known gaps: The fake core shows what Muster sends, not what the provider does with it.
- Evidence: local; cd packages/agent-app && node --max-old-space-size=1536 --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/fast-mode-920.test.ts tests/fast-core-920.test.ts tests/fast-coverage-920.test.ts tests/fast-dispatch-920.test.ts tests/fast-service-920.test.ts; exit 0; 24 passed, 0 failed, 0 skipped; commit e57a765549a678e3129ab283861382e40e0d43eb

<a id="mus-spec-03-920n"></a>
#### MUS-SPEC-03-920N: Fast off states standard speed for a model with a faster tier and reads no account

- Precondition: As 920M.
- Action: Send a turn without asking for Fast.
- Expected result: The turn carries an explicit null tier, the decision is off, and no account or rate-limit read is made.
- Test: `packages/agent-app/tests/fast-dispatch-920.test.ts::Fast off states standard speed for a model with a faster tier and reads no account`
- Environment: As 920M.
- Known gaps: None.
- Evidence: local; cd packages/agent-app && node --max-old-space-size=1536 --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/fast-mode-920.test.ts tests/fast-core-920.test.ts tests/fast-coverage-920.test.ts tests/fast-dispatch-920.test.ts tests/fast-service-920.test.ts; exit 0; 24 passed, 0 failed, 0 skipped; commit e57a765549a678e3129ab283861382e40e0d43eb

<a id="mus-spec-03-920o"></a>
#### MUS-SPEC-03-920O: A model without a faster tier and a remote run send no tier and read no account

- Precondition: As 920M, plus a model with no faster tier.
- Action: Ask for Fast on that model; then ask for Fast on a run that goes to a remote host.
- Expected result: Neither turn carries a tier field. The first decision is unsupported; the second says the run is on a remote host. No account is read for either.
- Test: `packages/agent-app/tests/fast-dispatch-920.test.ts::a model without a faster tier and a remote run send no tier and read no account`
- Environment: As 920M.
- Known gaps: Fast on a remote host is not offered: Muster cannot read the remote account.
- Evidence: local; cd packages/agent-app && node --max-old-space-size=1536 --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/fast-mode-920.test.ts tests/fast-core-920.test.ts tests/fast-coverage-920.test.ts tests/fast-dispatch-920.test.ts tests/fast-service-920.test.ts; exit 0; 24 passed, 0 failed, 0 skipped; commit e57a765549a678e3129ab283861382e40e0d43eb

<a id="mus-spec-03-920p"></a>
#### MUS-SPEC-03-920P: No credits, a failed read, an API-key account or a blocked spend run at standard speed with the reason

- Precondition: As 920M, with five accounts: no credits, spend blocked, a read that times out, an API-key account, and credits not reported.
- Action: Ask for Fast on each in turn.
- Expected result: Each turn carries an explicit null tier. The decisions are insufficient, insufficient, unknown, unsupported and unknown, and each reason says the message uses standard speed.
- Test: `packages/agent-app/tests/fast-dispatch-920.test.ts::no credits, a failed read, an API-key account or a blocked spend run at standard speed with the reason`
- Environment: As 920M.
- Known gaps: The reason is for the composer; the raw provider error is never shown.
- Evidence: local; cd packages/agent-app && node --max-old-space-size=1536 --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/fast-mode-920.test.ts tests/fast-core-920.test.ts tests/fast-coverage-920.test.ts tests/fast-dispatch-920.test.ts tests/fast-service-920.test.ts; exit 0; 24 passed, 0 failed, 0 skipped; commit e57a765549a678e3129ab283861382e40e0d43eb

<a id="mus-spec-03-920q"></a>
#### MUS-SPEC-03-920Q: Switching to another account reads that account and never reuses the first one's credits

- Precondition: As 920M with two accounts: the first funded, the second without credits.
- Action: Send a Fast turn on the first account, switch the chat's route to the second binding, then send another Fast turn.
- Expected result: The first turn asks for the tier. The second reads the second account's own home, finds no credits, and sends standard speed. The two rate-limit reads name different homes.
- Test: `packages/agent-app/tests/fast-dispatch-920.test.ts::switching to another account reads that account and never reuses the first one’s credits`
- Environment: As 920M.
- Known gaps: None.
- Evidence: local; cd packages/agent-app && node --max-old-space-size=1536 --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/fast-mode-920.test.ts tests/fast-core-920.test.ts tests/fast-coverage-920.test.ts tests/fast-dispatch-920.test.ts tests/fast-service-920.test.ts; exit 0; 24 passed, 0 failed, 0 skipped; commit e57a765549a678e3129ab283861382e40e0d43eb

<a id="mus-spec-03-920r"></a>
#### MUS-SPEC-03-920R: Credits that run out mid-session stop the next turn from asking, without another read

- Precondition: As 920M; a first Fast turn has run and its session is still open.
- Action: The app-server reports that the credit balance is gone, then the next Fast turn is sent.
- Expected result: The next turn sends standard speed with an insufficient decision and makes no further account read: the recent snapshot was downgraded by the notice.
- Test: `packages/agent-app/tests/fast-dispatch-920.test.ts::credits that run out mid-session stop the next turn from asking, without another read`
- Environment: As 920M.
- Known gaps: None.
- Evidence: local; cd packages/agent-app && node --max-old-space-size=1536 --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/fast-mode-920.test.ts tests/fast-core-920.test.ts tests/fast-coverage-920.test.ts tests/fast-dispatch-920.test.ts tests/fast-service-920.test.ts; exit 0; 24 passed, 0 failed, 0 skipped; commit e57a765549a678e3129ab283861382e40e0d43eb

<a id="mus-spec-03-920s"></a>
#### MUS-SPEC-03-920S: A turn is dispatched once: a failed Fast turn is not resent at standard speed

- Precondition: As 920M; the core fails the turn after dispatch, or refuses it before dispatch.
- Action: Send a Fast turn against each failure.
- Expected result: The turn that failed after dispatch ran once, with the priority tier, and is reported as failed. The refused one also ran once. Neither is sent again at another speed.
- Test: `packages/agent-app/tests/fast-dispatch-920.test.ts::a turn is dispatched once: a failed Fast turn is not resent at standard speed`
- Environment: As 920M.
- Known gaps: The person can send the message again; nothing does that for them.
- Evidence: local; cd packages/agent-app && node --max-old-space-size=1536 --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/fast-mode-920.test.ts tests/fast-core-920.test.ts tests/fast-coverage-920.test.ts tests/fast-dispatch-920.test.ts tests/fast-service-920.test.ts; exit 0; 24 passed, 0 failed, 0 skipped; commit e57a765549a678e3129ab283861382e40e0d43eb

<a id="mus-spec-03-920t"></a>
#### MUS-SPEC-03-920T: Fast is off until chosen; the Settings default applies until the chat makes its own choice

- Precondition: A fake provider whose models list a faster tier; the Settings default is off.
- Action: Send a message; turn the default on and send; send with Fast off; send again; turn the default off and send; choose Fast for the chat and send; then send in a new chat. Also set the choice and send with values that are not booleans.
- Expected result: The turns ask in the order: no, yes, no, no, no, yes. A choice made with a message stays for the next ones, and the default decides only while the chat has made no choice. A new chat does not inherit the choice. A non-boolean choice is rejected with "Invalid Fast choice".
- Test: `packages/agent-app/tests/fast-service-920.test.ts::Fast is off until chosen; the Settings default applies until the chat makes its own choice`
- Environment: Node test runner; the real service with a fake provider. No network.
- Known gaps: The choice is held by the runtime only while it runs; the composer stores it and puts it back (see 920Y).
- Evidence: local; cd packages/agent-app && node --max-old-space-size=1536 --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/fast-mode-920.test.ts tests/fast-core-920.test.ts tests/fast-coverage-920.test.ts tests/fast-dispatch-920.test.ts tests/fast-service-920.test.ts; exit 0; 24 passed, 0 failed, 0 skipped; commit e57a765549a678e3129ab283861382e40e0d43eb

<a id="mus-spec-03-920u"></a>
#### MUS-SPEC-03-920U: A queued message follows the choice in force when it is sent, so turning Fast off stops it for the next one

- Precondition: As 920T; a long Fast turn is running.
- Action: Queue a message while Fast is on, turn Fast off, and let the long turn finish.
- Expected result: The long turn asked for Fast. The queued message is sent afterwards at standard speed.
- Test: `packages/agent-app/tests/fast-service-920.test.ts::a queued message follows the choice in force when it is sent, so turning Fast off stops it for the next one`
- Environment: As 920T.
- Known gaps: None.
- Evidence: local; cd packages/agent-app && node --max-old-space-size=1536 --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/fast-mode-920.test.ts tests/fast-core-920.test.ts tests/fast-coverage-920.test.ts tests/fast-dispatch-920.test.ts tests/fast-service-920.test.ts; exit 0; 24 passed, 0 failed, 0 skipped; commit e57a765549a678e3129ab283861382e40e0d43eb

<a id="mus-spec-03-920v"></a>
#### MUS-SPEC-03-920V: A message that asked for Fast and ran at standard speed says why once per reason; a used or declined Fast adds no note

- Precondition: As 920T; the chat has chosen Fast; the provider reports a decision for each turn.
- Action: Send two messages that fall back for the same reason; one that uses Fast; another that falls back; and one with Fast off.
- Expected result: The transcript holds one note with the reason after the first two, a second note after Fast was used and fell back again, and no note for Fast off. The chat's Fast status reports the newest outcome.
- Test: `packages/agent-app/tests/fast-service-920.test.ts::a message that asked for Fast and ran at standard speed says why once per reason; a used or declined Fast adds no note`
- Environment: As 920T.
- Known gaps: None.
- Evidence: local; cd packages/agent-app && node --max-old-space-size=1536 --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/fast-mode-920.test.ts tests/fast-core-920.test.ts tests/fast-coverage-920.test.ts tests/fast-dispatch-920.test.ts tests/fast-service-920.test.ts; exit 0; 24 passed, 0 failed, 0 skipped; commit e57a765549a678e3129ab283861382e40e0d43eb

<a id="mus-spec-03-920w"></a>
#### MUS-SPEC-03-920W: The Fast status is read for the chat's current account and model, and says so when it cannot be read

- Precondition: As 920T with two accounts, one funded and one without credits, and a model without a faster tier.
- Action: Read the chat's Fast status; switch the chat to the second account and read; switch to the model without a tier and read; and read through a provider that cannot report.
- Expected result: The first status is supported and available with the balance, the second is insufficient, and each read names that chat's own account and model. The model without a tier is not supported and has no tier. A provider that cannot report is not assumed to cover Fast.
- Test: `packages/agent-app/tests/fast-service-920.test.ts::the Fast status is read for the chat’s current account and model, and says so when it cannot be read`
- Environment: As 920T.
- Known gaps: The status is a reading at one moment; the decision is made again when a message is sent.
- Evidence: local; cd packages/agent-app && node --max-old-space-size=1536 --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/fast-mode-920.test.ts tests/fast-core-920.test.ts tests/fast-coverage-920.test.ts tests/fast-dispatch-920.test.ts tests/fast-service-920.test.ts; exit 0; 24 passed, 0 failed, 0 skipped; commit e57a765549a678e3129ab283861382e40e0d43eb

<a id="mus-spec-03-920x"></a>
#### MUS-SPEC-03-920X: Once Fast has been asked for, the chat's queue is sent by Muster, not by the app-server that would keep the tier

- Precondition: As 920T; the chat holds a live app-server thread.
- Action: Queue a message in a chat that never used Fast, then choose Fast and queue another; finish the turn; then turn Fast off, start another long turn and queue a third.
- Expected result: The first message is mirrored to the app-server's queue, then taken back when Fast is chosen. The second is not mirrored. Muster sends each queued message itself with the choice in force, and never asks the app-server to start a row. After Fast is turned off the third is still not mirrored and is sent at standard speed.
- Test: `packages/agent-app/tests/fast-service-920.test.ts::once Fast has been asked for, the chat’s queue is sent by Muster, not by the app-server that would keep the tier`
- Environment: As 920T.
- Known gaps: A goal the app-server continues by itself after Fast was turned off may inherit the last tier, because the protocol has no request to change a thread's tier. This is a known limit, not tested.
- Evidence: local; cd packages/agent-app && node --max-old-space-size=1536 --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/fast-mode-920.test.ts tests/fast-core-920.test.ts tests/fast-coverage-920.test.ts tests/fast-dispatch-920.test.ts tests/fast-service-920.test.ts; exit 0; 24 passed, 0 failed, 0 skipped; commit e57a765549a678e3129ab283861382e40e0d43eb

<a id="mus-spec-03-920y"></a>
#### MUS-SPEC-03-920Y: The picker offers Fast with the account credits, a choice shows on the model button and travels with the message, and a model without a faster tier shows none

- Precondition: A composer on a chat whose model lists a faster tier; the runtime is a fake that answers the Fast status and records what it is sent. Nothing is spent.
- Action: Open the model picker; turn Fast on and send; let the credits run out; turn Fast off and send; open the status card; make the runtime refuse a choice; switch to a model without a faster tier.
- Expected result: The picker shows a Fast row with the higher-spend text and a credits line. Turning it on sends the choice to the runtime, the model button says Fast and the message carries fast true. When credits run out the button says Fast paused and the picker explains the fallback while the switch stays on. Off sends fast false. The status card has a Credits row apart from its Rate limits row. A refused choice shows an alert and the switch stays off. A model without a tier shows no row, no label and makes no status read.
- Test: `packages/agent-app/tests/composer-fast-920-dom.tsx::the picker offers Fast with the account credits, a choice shows on the model button and travels with the message, and a model without a faster tier shows none`
- Environment: Real Composer, ModelPicker and status card in a DOM suite (linkedom); a fake runtime. No network.
- Known gaps: The very first message of a new chat has no Fast control; the Settings default applies to it, and the chat gets its own control afterwards.
- Evidence: local; node packages/agent-app/dist/tests/composer-fast-920-dom.mjs; exit 0; 2 passed, 0 failed, 0 skipped; commit e57a765549a678e3129ab283861382e40e0d43eb

<a id="mus-spec-03-920z"></a>
#### MUS-SPEC-03-920Z: Settings › Conversations has Use Fast when available, off by default, and saves the default

- Precondition: The Settings screen, General section; the runtime is a fake.
- Action: Open General in Settings; read the Fast row; turn it on; show a chat that had chosen standard speed; then clear that chat's own choice and show it again.
- Expected result: The row is off by default and says Fast can use more credits than standard speed and is used only when the account's credits cover it. Turning it on saves chats.fastByDefault. A chat that chose standard speed keeps it. A chat with no choice of its own follows the default.
- Test: `packages/agent-app/tests/composer-fast-920-dom.tsx::Settings › Conversations has Use Fast when available, off by default, and saves the default`
- Environment: Real Settings screen and Composer in a DOM suite (linkedom); a fake runtime. No network.
- Known gaps: None.
- Evidence: local; node packages/agent-app/dist/tests/composer-fast-920-dom.mjs; exit 0; 2 passed, 0 failed, 0 skipped; commit e57a765549a678e3129ab283861382e40e0d43eb

### ACP agents (#160)

Any agent that speaks the Agent Client Protocol (JSON-RPC over stdio) can be added in Settings › Providers and runs as a route: Muster streams its updates into the chat, answers its permission requests through the approval flow, and serves its file reads and writes inside the chat folder.

<a id="mus-spec-03-160a"></a>
#### MUS-SPEC-03-160A: Streaming from an ACP agent: reasoning, plan, tool rows and the answer

- Precondition: An ACP agent route whose fake agent reports a model option (fast, smart) and modes; a Workspace chat in a folder with the model "smart" selected.
- Action: Send "STREAM". The agent sends a thought chunk, a plan, a read tool call that completes, and two message chunks.
- Expected result: The thought is a reasoning row, the plan a Plan row with its steps and statuses, the read a completed file-read row with its output, and the reply reads "Hello from ACP.". Muster sends `initialize` with protocol version 1 offering file reads and writes but no terminals, opens the session in the chat folder, chooses "smart" through `session/set_config_option`, and saves the ACP session id as the chat's thread.
- Test: `packages/agent-app/tests/acp-route-160.test.ts::ACP: thoughts, the plan, tool calls and the answer stream into the chat, with the chosen model`
- Environment: Node test runner; the agent service with a real child process (a fake ACP agent script); no network.
- Known gaps: A fake agent, not a real one; image and audio prompt content and agent-reported token usage are covered only by the shapes the fake sends.
- Evidence: UNVERIFIED

<a id="mus-spec-03-160b"></a>
#### MUS-SPEC-03-160B: An ACP edit waits for the approval card and is written inside the folder

- Precondition: A Workspace chat on the fake ACP agent; list.txt in the folder holds one, two, three.
- Action: Send "EDIT <list.txt>". The agent reports an edit tool call with a diff and asks `session/request_permission`; approve the card.
- Expected result: A file-change approval card is shown and the file is unchanged until it is answered. After approval the agent gets the allow option, writes through `fs/write_text_file`, and the file reads one, TWO, three. The tool row is completed and holds a unified diff (`@@ -1,3 +1,3 @@`, ` one`, `-two`, `+TWO`).
- Test: `packages/agent-app/tests/acp-route-160.test.ts::ACP in Workspace: an edit waits for the approval card, shows its diff and is written inside the folder once approved`
- Environment: Node test runner; agent service; real fake-agent process; temporary folders.
- Known gaps: The card is answered through the service command, not by clicking the rendered card.
- Evidence: UNVERIFIED

<a id="mus-spec-03-160c"></a>
#### MUS-SPEC-03-160C: A declined ACP edit is refused and the turn still completes

- Precondition: As 160B.
- Action: Send "EDIT <list.txt>" and decline the card.
- Expected result: The agent gets the reject option, never calls `fs/write_text_file`, the file is unchanged, the agent's reply ("Declined (reject).") shows and the chat ends completed.
- Test: `packages/agent-app/tests/acp-route-160.test.ts::ACP in Workspace: a declined edit is refused to the agent, the file is unchanged and the turn completes`
- Environment: As 160B.
- Known gaps: None known.
- Evidence: UNVERIFIED

<a id="mus-spec-03-160d"></a>
#### MUS-SPEC-03-160D: Auto and Full access on an ACP agent

- Precondition: An Auto chat and a Full access chat on the fake ACP agent.
- Action: In Auto, send an edit of a file inside the folder, then "RUN npm install left-pad" and decline its card. In Full access, send "RUN npm install left-pad".
- Expected result: In Auto the edit is approved without a card and its row records the Auto rule (inside the chat's folder); the install still shows a command card with its command. In Full access the command runs with no card.
- Test: `packages/agent-app/tests/acp-route-160.test.ts::ACP in Auto: an edit inside the folder settles itself, an install still asks; Full access never asks`
- Environment: As 160B. The fake agent ends each prompt 150 ms after its last words, and each follow-up is sent only once the previous turn has settled (#877).
- Known gaps: Auto's rules themselves are clause 05 (#841); this checks that ACP requests reach them.
- Evidence: UNVERIFIED

<a id="mus-spec-03-160e"></a>
#### MUS-SPEC-03-160E: ACP file reads and writes follow the access level

- Precondition: Workspace, Read only and Full access chats on the fake ACP agent; a folder beside the chat folder.
- Action: Ask the agent to write a file outside the folder and inside it, and to read a line range; in Read only, to write and to edit; in Full access, to write outside the folder.
- Expected result: Workspace refuses the outside write (the agent gets an error naming the working folder and no file appears), writes the inside file, and returns line 2 of a file for `line: 2, limit: 1`. Read only refuses the write (error says read-only), rejects the edit's permission request without a card, leaves the file unchanged and switches the agent to its plan mode. Full access writes outside the folder.
- Test: `packages/agent-app/tests/acp-route-160.test.ts::ACP file access follows the access level: Workspace writes stay in the folder, Read only writes nothing and refuses edits`
- Environment: As 160B. The fake agent ends each prompt 150 ms after its last words, and each follow-up is sent only once the previous turn has settled (#877).
- Known gaps: Links inside the folder are refused by the same check as the HTTP tools (MUS-SPEC-03-384E) and are not exercised again here.
- Evidence: UNVERIFIED

<a id="mus-spec-03-160f"></a>
#### MUS-SPEC-03-160F: Stop cancels an ACP turn and leaves no process

- Precondition: A Full access chat whose agent is running a long tool call.
- Action: Press Stop (`chat.stop`).
- Expected result: The agent receives `session/cancel`; the chat does not end completed; the open tool row is no longer running; the agent process has exited.
- Test: `packages/agent-app/tests/acp-route-160.test.ts::ACP Stop sends session/cancel, ends the turn as stopped and leaves no agent process`
- Environment: As 160B.
- Known gaps: An agent that ignores `session/cancel` is ended by SIGTERM then SIGKILL after the grace period; that path is not exercised here.
- Evidence: UNVERIFIED

<a id="mus-spec-03-160g"></a>
#### MUS-SPEC-03-160G: ACP follow-ups continue the same session

- Precondition: Three chats: an agent that advertises `loadSession`, one that advertises `sessionCapabilities.resume`, and one with neither.
- Action: Send two messages in each chat.
- Expected result: With `loadSession` the second turn sends `session/load` with the first turn's session id, no second `session/new`, and the replayed messages are not added to the transcript. With resume it sends `session/resume` and no `session/load`. With neither it starts a new session whose first prompt carries a summary of the earlier messages before the new one.
- Test: `packages/agent-app/tests/acp-route-160.test.ts::ACP follow-ups continue the saved session: session/load (replay not shown again), session/resume, or a summary when neither`
- Environment: As 160B.
- Known gaps: Each turn starts the agent process again; a long-lived process per chat is not kept.
- Evidence: UNVERIFIED

<a id="mus-spec-03-160h"></a>
#### MUS-SPEC-03-160H: Plain errors for a missing command, a non-ACP command and a sign-in

- Precondition: The ACP route with a command that does not exist, a command that prints text and exits, and an agent that answers `session/new` with `auth_required`.
- Action: Run one turn on each.
- Expected result: The missing command fails before dispatch with "`<command>` was not found" and the install hint; the non-ACP command fails before dispatch saying it did not answer as an Agent Client Protocol agent; the sign-in case says the agent needs you to sign in first.
- Test: `packages/agent-app/tests/acp-route-160.test.ts::ACP errors are plain: a missing command, a command that is not an ACP agent, and an agent that needs a sign-in`
- Environment: Node test runner; the adapter with a real child process.
- Known gaps: Agents that offer `authenticate` methods are not signed in from Muster; the person signs in with the agent's own CLI.
- Evidence: UNVERIFIED

<a id="mus-spec-03-160i"></a>
#### MUS-SPEC-03-160I: Saving and checking an ACP agent in Settings

- Precondition: An empty data folder with an encrypting secret store.
- Action: Save an agent (command, arguments, one variable), check it, list it through the provider catalog, save and check a non-ACP command, then remove the first.
- Expected result: Every preset has a command, an install hint and a link, and none runs a package downloader. The saved agent is not offered until checked; the variable's value is not in acp-agents.json but reaches a run. The check reads the agent's models (current first) and names its modes; the catalog runs it as an `acp-agent` route and the store stops listing it twice. The non-ACP command is listed with an error. Removing the agent clears its stored variables.
- Test: `packages/agent-app/tests/acp-route-160.test.ts::ACP agents in Settings: presets are commands only, a check reads models and modes, variables stay in the secret store`
- Environment: Node test runner; the store and catalog with a real fake-agent process; temporary folders.
- Known gaps: The secret store uses a stand-in encryption box, not the system keychain.
- Evidence: UNVERIFIED

<a id="mus-spec-03-160j"></a>
#### MUS-SPEC-03-160J: Steering an ACP turn

- Precondition: A Full access chat whose agent is running a long tool call.
- Action: Send a steer ("actually just say hi") while it runs.
- Expected result: The steer is accepted; the agent receives `session/cancel`, then a second `session/prompt` with the steer text in the same session; its answer shows and the chat ends completed. A steer while an approval card is open is refused with a reason (not exercised here).
- Test: `packages/agent-app/tests/acp-route-160.test.ts::ACP steering: a message sent mid-turn cancels the turn and goes to the agent next, in the same session`
- Environment: As 160B.
- Known gaps: ACP has no way to add a message to a running turn, so the running turn is cancelled first; the refusal during an open approval is covered only by reading the code.
- Evidence: UNVERIFIED

<a id="mus-spec-03-160k"></a>
#### MUS-SPEC-03-160K: Adding an ACP agent from a preset in Settings

- Precondition: Settings › Accounts & providers with a fake bridge.
- Action: Open Add provider, choose the ACP agent card, pick the Gemini CLI preset, enter a variable, Test (first failing, then passing), then Save.
- Expected result: The card says Agent Client Protocol. The sheet lists presets plus "Other command"; the preset fills name, command and arguments and shows "Muster does not install it" with the install command, without running anything. A failed check shows the plain error. A passing check says how many models it found. Both tests update the same draft with the command, arguments, variables and preset; Save closes the sheet and keeps the agent.
- Test: `packages/agent-app/tests/add-acp-agent-160-dom.tsx::Add ACP agent: a preset fills the command and shows how to install it; Test starts it, Save keeps it`
- Environment: DOM suite (linkedom) rendering the real ProvidersScreen; fake bridge.
- Known gaps: Layout is not checked; the sheet reuses the existing provider sheet styles and no screenshot of the running app was taken.
- Evidence: UNVERIFIED

<a id="mus-spec-03-160l"></a>
#### MUS-SPEC-03-160L: Cancelling an untested ACP agent

- Precondition: As 160K.
- Action: Enter a command path and arguments with a quoted value, Test (it fails), then Cancel.
- Expected result: The arguments are split like a shell (`--label "two words"` is one argument) and only the draft this sheet saved is removed.
- Test: `packages/agent-app/tests/add-acp-agent-160-dom.tsx::Add ACP agent: cancelling an untested draft removes only that draft`
- Environment: As 160K.
- Known gaps: None known.
- Evidence: UNVERIFIED

### Agents on an SSH host (#147)

<a id="mus-spec-03-147a"></a>
#### MUS-SPEC-03-147A: A CLI missing on the host, an API route and a signed-out CLI each say what to do on a host

- Precondition: A remote folder whose host has Claude Code only; chats bound to an ACP agent, an API route and Claude Code.
- Action: Send in each chat; Claude Code’s run fails because it is signed out on the host.
- Expected result: The ACP chat is refused: the agent is not installed on the host, with install guidance and that Muster never installs anything; the API route is refused: only Claude Code, Codex and ACP agents run on a host; the Claude Code run fails with a retryable sentence to sign in on the host. Nothing runs on this computer.
- Test: `packages/agent-app/tests/ssh-agents-147.test.ts::a CLI missing on the host, an API route and a signed-out CLI each say what to do, and nothing runs here`
- Environment: Node test runner with the real agent service (Claude Code, Codex and ACP routes whose local binaries do not exist), a temp data folder and a temp HOME; a stand-in `ssh` on PATH (`tests/fixtures/fake-ssh/`) that runs the remote commands under /bin/sh on this machine with a host PATH of its own, relays reverse forwards over real 127.0.0.1 sockets, and starts each session in its own process group; the fake Claude Code (`fake-ssh/fake-claude.cjs`), the fake Codex app-server and the fake ACP agent "installed on the host". No network, no real host.
- Known gaps: Sign-in failures are recognised from the CLI’s own words; a CLI that words it differently keeps its message.
- Evidence: UNVERIFIED

<a id="mus-spec-03-147b"></a>
#### MUS-SPEC-03-147B: The host signs in itself by default; a key Muster holds goes only when chosen, as a variable, never on disk

- Precondition: Muster holds ANTHROPIC_API_KEY; a Claude Code chat in a remote folder.
- Action: Run once with the default, choose "pass my key" for the host, run again; then remove the key from Muster and run.
- Expected result: The default is the host’s own sign-in and the CLI gets no key; after the choice the CLI gets the key in its environment for that run, the key is on no ssh command line and in no file on the host, and the chat's notice says the run uses the person's key instead of the host's own sign-in; an invalid choice is refused; with no key to pass, the send is refused with a sentence.
- Test: `packages/agent-app/tests/ssh-agents-147.test.ts::the host signs in itself by default; a key Muster holds goes only when chosen, as a variable, never on disk`
- Environment: Node test runner with the real agent service (Claude Code, Codex and ACP routes whose local binaries do not exist), a temp data folder and a temp HOME; a stand-in `ssh` on PATH (`tests/fixtures/fake-ssh/`) that runs the remote commands under /bin/sh on this machine with a host PATH of its own, relays reverse forwards over real 127.0.0.1 sockets, and starts each session in its own process group; the fake Claude Code (`fake-ssh/fake-claude.cjs`), the fake Codex app-server and the fake ACP agent "installed on the host". No network, no real host.
- Known gaps: Codex reading OPENAI_API_KEY from its environment is not checked against a real Codex.
- Evidence: UNVERIFIED

<a id="mus-spec-03-147c"></a>
#### MUS-SPEC-03-147C: Codex and ACP agents run on the host with the host’s own config and files

- Precondition: A remote folder whose host has the Codex app-server and an ACP agent.
- Action: Send in an ACP chat and in a Codex chat.
- Expected result: The ACP agent answers in the chat; it was told Muster serves no file reads or writes (it uses its own on the host) and its session is in the host folder; Codex starts as `app-server` on the host, its thread starts in the host folder, Muster’s tools in its thread config are the relay with the run’s token (never in argv), and no path on this computer (the sudo helper) is sent.
- Test: `packages/agent-app/tests/ssh-agents-147.test.ts::Codex and an ACP agent run on the host too, with the host’s own config and files`
- Environment: Node test runner with the real agent service (Claude Code, Codex and ACP routes whose local binaries do not exist), a temp data folder and a temp HOME; a stand-in `ssh` on PATH (`tests/fixtures/fake-ssh/`) that runs the remote commands under /bin/sh on this machine with a host PATH of its own, relays reverse forwards over real 127.0.0.1 sockets, and starts each session in its own process group; the fake Claude Code (`fake-ssh/fake-claude.cjs`), the fake Codex app-server and the fake ACP agent "installed on the host". No network, no real host.
- Known gaps: The fake Codex completes a turn without text; a real Codex turn with tool calls on a host is not driven.
- Evidence: UNVERIFIED

<a id="mus-spec-03-944a"></a>
#### MUS-SPEC-03-944A: HTTP replies require a completion signal before reporting success

- Precondition: An HTTP provider streams a reply over a loopback connection.
- Action: End the response after a delta and compare the result to a clean stop.
- Expected result: Both adapters show the partial text, report a failed dispatched attempt and do not resend. A final stop reason or explicit end marker succeeds.
- Test: `packages/agent-app/tests/http-router-384.test.ts::HTTP replies require a completion signal before reporting success`
- Environment: Node and a temporary workspace.
- Known gaps: No hosted account or paid request.
- Evidence: UNVERIFIED

<a id="mus-spec-03-944b"></a>
#### MUS-SPEC-03-944B: a truncated HTTP tool call cannot write a file

- Precondition: An HTTP provider streams a reply over a loopback connection.
- Action: End the response after a delta and compare the result to a clean stop.
- Expected result: No tool runs and no follow-up is sent when the stream closes after a tool delta or reports a length cutoff.
- Test: `packages/agent-app/tests/http-router-384.test.ts::a truncated HTTP tool call cannot write a file`
- Environment: Node and a temporary workspace.
- Known gaps: No hosted account or paid request.
- Evidence: UNVERIFIED

<a id="mus-spec-03-975a"></a>
#### MUS-SPEC-03-975A: Authorize only the displayed provider CLI release

- Precondition: A managed CLI has a newer release, and a chat is running.
- Action: Open Providers, check for updates, choose Update after runs and then cancel.
- Expected result: No implicit check or update. Send the exact tool and advertised version only after the user asks; pending work can be withdrawn.
- Test: `packages/agent-app/tests/settings-shell.tsx::a deferred CLI update authorizes only the displayed release`
- Environment: Renderer fixture; no network or executable changes.
- Known gaps: No unattended update policy.
- Evidence: UNVERIFIED

<a id="mus-spec-03-1156v"></a>
#### MUS-SPEC-03-1156V: only the revised reply completes a steered Messages turn

- Precondition: A Messages route streams a draft and calls a tool.
- Action: Revise the instructions during output and again during tool execution, then resume the conversation.
- Expected result: Both updates follow the tool result in order. One boundary separates the draft from the final reply. The saved conversation retains both replies, signed blocks and each update once.
- Test: `packages/agent-app/tests/claude-messages-driver.test.ts::only the revised reply completes a steered Messages turn`
- Environment: Local runtime with scripted Messages streams.
- Known gaps: No external account.
- Evidence: UNVERIFIED

<a id="mus-spec-03-1156w"></a>
#### MUS-SPEC-03-1156W: a returning parent streams the revised reply once

- Precondition: A local CLI streamed a draft and accepted a steer.
- Action: A child reports progress, the parent reenters the same session and replies without text deltas or exits before replying.
- Expected result: Only parent reentry separates the replies. The revised answer appears once and input closes after its result. An interrupted reentry cannot return the previous success.
- Test: `packages/agent-app/tests/steering-433.test.ts::a returning parent streams the revised reply once`
- Environment: Local runtime with scripted process streams.
- Known gaps: No external account.
- Evidence: UNVERIFIED

<a id="mus-spec-03-1226a"></a>
#### MUS-SPEC-03-1226A: an OpenRouter request asks the gateway not to switch hosts, and other endpoints get no provider field

- Precondition: Two OpenAI-compatible connections: one to OpenRouter (`openrouter.ai`), one to another endpoint.
- Action: Send a message through each, and ask for a follow-up suggestion through the OpenRouter one.
- Expected result: Every request to OpenRouter carries `provider: {allow_fallbacks: false}`. The other endpoint's request has no `provider` field.
- Test: `packages/agent-app/tests/http-chat-no-fallback.test.ts::an OpenRouter request asks the gateway not to switch hosts, and other endpoints get no provider field`
- Environment: Local runtime with a scripted fetch.
- Known gaps: Not run against the live OpenRouter service. There is no setting yet to allow other hosts on purpose.
- Evidence: UNVERIFIED

<a id="mus-spec-03-1226b"></a>
#### MUS-SPEC-03-1226B: when the chosen model is unavailable the error names it and says nothing else answered

- Precondition: An OpenRouter connection whose chosen model has no host that can serve it.
- Action: Send a message. The gateway answers HTTP 404 "No endpoints found".
- Expected result: The turn fails once, without automatic retries. The error names the chosen model, says Muster did not switch to another model, and keeps the gateway's own reason.
- Test: `packages/agent-app/tests/http-chat-no-fallback.test.ts::when the chosen model is unavailable the error names it and says nothing else answered`
- Environment: Local runtime with a scripted fetch.
- Known gaps: The wording of live gateway errors may change; the test uses OpenRouter's documented message.
- Evidence: UNVERIFIED

<a id="mus-spec-03-1226c"></a>
#### MUS-SPEC-03-1226C: a reply from a different model leaves a notice naming both models

- Precondition: An OpenRouter chat on one model.
- Action: The streamed reply reports another model in its `model` field.
- Expected result: The adapter reports the switch once per turn, and the chat shows one notice naming the gateway, the model that answered and the chosen model. A dated version of the chosen model is not a switch.
- Test: `packages/agent-app/tests/http-chat-no-fallback.test.ts::a reply from a different model leaves a notice naming both models`
- Environment: Local runtime with a scripted fetch and the agent service with a scripted provider.
- Known gaps: Only OpenRouter replies are compared. A router model chosen on purpose (`openrouter/auto`, presets) is not reported.
- Evidence: UNVERIFIED

### A model the key cannot use (#1324)

<a id="mus-spec-03-1324a"></a>
#### MUS-SPEC-03-1324A: a 403 model-not-allowed is model access; sign-in failures keep their path

- Precondition: Provider errors in the shapes each lane reports them: an HTTP route's "returned HTTP 403: …", a LiteLLM-style "key not allowed to access model", OpenAI's "does not have access to model", Anthropic's 403 permission error, the coding client's "unexpected status 403 Forbidden" text and notification, and a CLI's printed API error.
- Action: Classify each failure, and a 401, an expired or revoked token, a plain 403, a 429, a 5xx and a 404 "model does not exist".
- Expected result: Each 403 model refusal is a non-retryable failure of its own kind (model access) whose reason starts with the model-access message, with no sign-in marker. 401s, expired or revoked tokens and a plain 403 stay on the sign-in path. A 429, a 5xx and a 404 are never model access, and a 429 or 503 stays retryable.
- Test: `packages/agent-app/tests/model-access-1324.test.ts::a 403 model-not-allowed is model access in every lane’s shape; 401, expired tokens, 429 and 5xx keep their paths`
- Environment: Node test runner; pure classifier, no provider contacted.
- Known gaps: Recognises the wording of the providers above. A provider that refuses a model with other words and a bare 403 still shows the sign-in card.
- Evidence: UNVERIFIED

<a id="mus-spec-03-1324b"></a>
#### MUS-SPEC-03-1324B: an HTTP route's 403 model refusal is sent once

- Precondition: An OpenAI-compatible route and an Anthropic Messages route whose scripted fetch answers every request with 403 and a model-not-allowed body.
- Action: Run one turn on each route through the provider adapter and the admission retry.
- Expected result: Exactly one request per route, no retry wait, a failed result with the model-access recovery, no sign-in marker and no key in the result.
- Test: `packages/agent-app/tests/model-access-1324.test.ts::an HTTP route that answers 403 model-not-allowed gets exactly one request and the model-access recovery`
- Environment: Node test runner; scripted fetch.
- Known gaps: The service's continuation retry is covered by its 429/5xx-only condition, not by a run through the service.
- Evidence: UNVERIFIED

<a id="mus-spec-03-1324c"></a>
#### MUS-SPEC-03-1324C: an app-server route stops at the first 403 model refusal

- Precondition: An app-server route on a fake core whose turn reports an `error` notification with `willRetry`, HTTP status 403 and "model not allowed".
- Action: Start a turn and deliver that one error.
- Expected result: The turn ends at once with the model-access recovery: the core was asked to run once, its process is closed so it cannot retry, no "Reconnecting…" event reaches the chat, and later events from the abandoned process are dropped.
- Test: `packages/agent-app/tests/model-access-1324.test.ts::an app-server route whose provider answers 403 model-not-allowed stops at the first error: no reconnect, one request, model access`
- Environment: Node test runner; fake core client, no coding-client binary.
- Known gaps: The real coding client's notification shape is taken from its app-server protocol; not run against a live provider.
- Evidence: UNVERIFIED

<a id="mus-spec-03-1324d"></a>
#### MUS-SPEC-03-1324D: the error card offers the model picker, not Sign in

- Precondition: A chat whose last turn failed with the model-access recovery.
- Action: Render the chat's error card and press its action.
- Expected result: The heading is the model-access message, nothing says sign in, the only action is "Pick another model", pressing it asks this chat's composer to open the model picker, and the provider's words stay under Details.
- Test: `packages/agent-app/tests/recovery-notice.tsx::a model-access failure offers the model picker, never Sign in or Retry`
- Environment: Renderer DOM suite (linkedom).
- Known gaps: On a hosted team without model controls the action is hidden and the card shows the message only.
- Evidence: UNVERIFIED

<a id="mus-spec-03-1324e"></a>
#### MUS-SPEC-03-1324E: the composer opens its model picker when asked

- Precondition: A chat's composer is open with two models listed.
- Action: Ask another chat's composer to open its model picker, then this chat's.
- Expected result: The request for another chat is not taken and nothing opens; the request for this chat is taken and the model picker opens with the models to pick from.
- Test: `packages/agent-app/tests/composer-fast-920-dom.tsx::asking the composer to open its model picker opens it for that chat only`
- Environment: Renderer DOM suite (linkedom) with a fake runtime.
- Known gaps: None known.
- Evidence: UNVERIFIED

### A working Claude Code run never reads as "no provider" (#1318)

Claude Code rewrites `~/.claude.json`, which its sign-in check is stamped from, many times during a run. Each write used to reset the check to "checking", which listed Claude Code as unavailable; the window kept that answer until the next file change, so a chat that was working said "Enable a provider" and Settings showed the default model as Unavailable.

<a id="mus-spec-03-1318a"></a>
#### MUS-SPEC-03-1318A: Claude Code stays ready while a run rewrites its own files

- Precondition: Claude Code is installed (a fake `claude` that answers `--version`) and signed in, and its row is ready.
- Action: Rewrite `~/.claude.json` three times while the sign-in re-check is still running, as a running Claude Code does; let the re-check pass; then rewrite it again with a sign-in check that fails.
- Expected result: During the re-check the row stays available and ready, marked as being checked. After it passes the mark is gone. After the failing check the row is unavailable with the "not signed in" reason.
- Test: `packages/agent-app/tests/provider-live-1318.test.ts::Claude Code stays ready while a run rewrites its own .claude.json, and a sign-out found by the re-check still shows`
- Environment: Node test runner; the adapter catalog with a temp home, a fake spawn for `claude --version` and an injected sign-in check; no real Claude Code, no network.
- Known gaps: The sign-in check itself is injected; the file-based and Keychain checks are covered by setup-detection.test.ts.
- Evidence: UNVERIFIED

<a id="mus-spec-03-1318b"></a>
#### MUS-SPEC-03-1318B: A re-check that ends in a sign-out reaches the window without another file change

- Precondition: Provider detection has listed Claude Code as ready.
- Action: Its file changes; the listing keeps it ready while its sign-in is re-checked; the re-check then finds it signed out.
- Expected result: Nothing is announced while it is re-checked. As soon as the checks end, detection lists again and the window gets Claude Code as unavailable, with no second file change or window focus.
- Test: `packages/agent-app/tests/provider-live-1318.test.ts::a re-check that keeps a ready answer still reaches the window once it ends, without another file change`
- Environment: Node test runner; the provider watch with a scripted listing and a scripted "checks settled" signal; a temp file; no provider.
- Known gaps: None known.
- Evidence: UNVERIFIED

<a id="mus-spec-03-1318c"></a>
#### MUS-SPEC-03-1318C: A provider that turns ready again after a check is shown ready without another file change

- Precondition: Provider detection has listed a provider as ready.
- Action: A file change starts a fresh check, and the listing shows the provider as being checked (unavailable); the check then ends ready.
- Expected result: The window first gets the provider as unavailable, then, as soon as the check ends and with no second file change, as ready again.
- Test: `packages/agent-app/tests/provider-live-1318.test.ts::a check that ends after a write still refreshes the window when the provider turns ready again`
- Environment: Node test runner; the provider watch with a scripted listing and a scripted "checks settled" signal; a temp file; no provider.
- Known gaps: None known.
- Evidence: UNVERIFIED

<a id="mus-spec-03-1318d"></a>
#### MUS-SPEC-03-1318D: The Claude Code sign-in status check runs the claude Muster found

- Precondition: No API key, token, account file or Keychain item says Claude Code is signed in, so the check falls back to `claude auth status`.
- Action: Check the sign-in with the `claude` path the provider list found.
- Expected result: The status check runs that path, not a bare `claude` looked up on Muster's own PATH (which often lacks it when the app is opened from the desktop).
- Test: `packages/agent-app/tests/provider-live-1318.test.ts::the Claude Code sign-in status check runs the claude Muster found, not whatever claude is first on Muster's own PATH`
- Environment: Node test runner; the sign-in check with an injected status runner and a temp home; no real `claude`.
- Known gaps: The catalog passes its found path to this check; that wiring is read, not run, by this test.
- Evidence: UNVERIFIED

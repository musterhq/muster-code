/**
 * #688: which models of a router gateway run over its Messages API instead of through the Codex client.
 *
 * A Claude model answers with signed thinking blocks that Anthropic checks on the next request. The Codex client never
 * returns those blocks, so the router has to rebuild them and the request can fail with a 400. The Messages API keeps
 * them intact (see adapters/claude-messages.ts). A model id that names Claude (`cc/claude-…`, `claude/claude-…`,
 * `claude-…`) is Claude; a GPT-style id is not; any other id (a router's combos: planner, advisor, executor) is asked once
 * with a tiny streaming request and judged by the model the router reports in `message_start`.
 * #910: the answer is asked only when a chat's conversation starts (or the user picks another model); later turns keep
 * the chat's lane (see chooseLane in provider.ts).
 */
import {join} from 'node:path';
import {BROWSER_MCP, COMPUTER_MCP, COMPUTER_USE_NOTE, MUSTER_COMPUTER_NOTE} from '../shared/computer-use.ts';
import type {ChatPermissionMode} from '../shared/protocol.ts';
import {BACKGROUND_MCP, BACKGROUND_TOOL_NOTE} from './background-agent-tools.ts';
import {ASK_MCP} from './ask-user.ts';
import {CONNECTOR_MCP} from './connector-use.ts';
import {OFFICE_MCP, OFFICE_NOTE_PATTERN} from './office-agent-tools.ts';
import {CANVAS_MCP, CANVAS_NOTE} from './canvas-agent-tools.ts';
import {DELEGATION_MCP} from '../shared/domains/delegation-protocol.ts';
import {DEVICE_MCP, DEVICE_NOTE} from '../shared/device-protocol.ts';
import {ClaudeConversationMemory, claudeMessagesAdapter} from './adapters/claude-messages.ts';
import {sseEvents} from './adapters/shared.ts';
import type {RunnableAdapter} from './adapters/types.ts';

export const CLAUDE_MODEL_ID = /^(?:cc\/claude-|claude\/claude-|claude-)/;
const GPT_MODEL_ID = /^(?:gpt-|chatgpt-|o[1-9]|codex\/|openai\/)/i;
export const PROBE_TTL_MS = 10 * 60_000, PROBE_FAILURE_TTL_MS = 60_000, PROBE_TIMEOUT_MS = 15_000;
const MAX_PROBES = 256;

/** Tool servers the service adds to every Agent chat. The Messages lane has no MCP client: the browser and ask_user are
 *  offered as native tools, the others are simply not offered (their notes are dropped). Any other server carries user or
 *  Project state (mailbox, terminal consent, SSH, sandbox, Project tasks, the user's own servers) and keeps the turn on Codex.
 *  #44: delegation is offered to every agent chat above read-only, so it never holds a turn back; this route has no delegation tools.
 *  #866: the device tools ("Let agents use devices") are dropped the same way; Claude Code keeps them.
 *  #1323: the connector lookup only serves the app-server's connectors, so no other lane gets it and it never holds a turn back. */
const LANE_SERVERS: Record<string, true> = {[CONNECTOR_MCP]: true, [BROWSER_MCP]: true, [CANVAS_MCP]: true, [BACKGROUND_MCP]: true, [ASK_MCP]: true, [COMPUTER_MCP]: true, [OFFICE_MCP]: true, [DELEGATION_MCP]: true, [DEVICE_MCP]: true};
const SERVER_KEY = /^(?:secret\.)?mcp_servers\.([^.]+)\./;

/** Whether a turn may leave Codex: Full access, and no tool server or goal that only the Codex client can run. */
export function claudeLaneAllowed(access: ChatPermissionMode, overrides: Record<string, unknown> | undefined): boolean {
  if (access !== 'full') return false;
  return Object.entries(overrides ?? {}).every(([key, value]) => {
    const server = SERVER_KEY.exec(key)?.[1];
    return server ? LANE_SERVERS[server] === true : !(key === 'features.goals' && value === true);
  });
}

/** The run's notes without those for tools the Messages lane does not offer. */
export function withoutUnavailableToolNotes(instructions: string | undefined): string | undefined {
  if (!instructions) return instructions;
  const text = [CANVAS_NOTE, BACKGROUND_TOOL_NOTE, COMPUTER_USE_NOTE, MUSTER_COMPUTER_NOTE, DEVICE_NOTE].reduce((out, note) => out.replace(note, ''), instructions).replace(OFFICE_NOTE_PATTERN, '').replace(/\n{3,}/g, '\n\n').trim();
  return text || undefined;
}
/** Server names the lane drops from the run's tool servers (the browser has its own native tools). */
export const LANE_DROPPED_SERVERS: readonly string[] = [BROWSER_MCP, CANVAS_MCP, BACKGROUND_MCP, ASK_MCP, COMPUTER_MCP, OFFICE_MCP, DELEGATION_MCP, DEVICE_MCP];

export interface ClaudeLaneConfig {
  /** Router base URL, e.g. https://router.example/v1 ( /messages is appended). */
  endpoint: string;
  /** The route's own credentials, the same ones its model listing uses. `force` asks for a fresh token after a 401. */
  headers: (force?: boolean) => Promise<Record<string, string>>;
  label: string;
  fetch?: typeof fetch;
  /** #730: Claude Code, when it is installed. A Claude turn then runs through it, pointed at the router. */
  claudeCode?: () => RunnableAdapter | undefined;
}
export interface ClaudeLane {
  /** Runs one turn over the Messages API. */
  adapter: RunnableAdapter;
  /** Whether the model behind this id is Claude: by name, or by asking the router once (cached). Never throws. */
  isClaude(model: string): Promise<boolean>;
  /** #910: the same question with three answers: true (Claude), false (another model), undefined when the router could not
   *  be asked. `retry` asks once more after a failed probe, past a cached failure. Never throws. */
  claudeVerdict(model: string, options?: {retry?: boolean}): Promise<boolean | undefined>;
  /** Replaces the credentials and transport of the next requests (the route is rebuilt when its configuration changes). */
  configure(next: Pick<ClaudeLaneConfig, 'headers' | 'fetch'>): void;
  /** #730: Claude Code when it is installed (a Claude turn then runs through it instead of the Messages API). */
  claudeCode(): RunnableAdapter | undefined;
  /** #730: the environment that points Claude Code at the router with the route's own credentials, every model alias
   *  pinned to the chosen model (so sub-agents and background calls never ask the router for a model it lacks).
   *  #910: `window` is the model's declared window (see claudeCodeRouterEnv). */
  claudeCodeEnv(model: string, window?: number): Promise<Record<string, string>>;
}

/** #910: a router model on Claude Code compacts on its window, up to 400K; Claude Code ignores a compaction window under 100K. */
export const CLAUDE_CODE_COMPACT_WINDOW_CAP = 400_000, CLAUDE_CODE_MIN_COMPACT_WINDOW = 100_000;
/** #910: Claude Code sizes a Claude id, or one marked `[1m]`, itself. Any other id (a router's planner or advisor) gets its 200K fallback. */
export const claudeCodeKnowsModel = (model: string): boolean => CLAUDE_MODEL_ID.test(model) || /\[1m\]/i.test(model);

/** Claude Code's settings for a router: its base URL (without /v1), the route's bearer token and any other headers.
 *  #910: for a model id Claude Code does not know, `window` (yours, the catalog's or the listing's) becomes its window and
 *  its compaction window is that window up to CLAUDE_CODE_COMPACT_WINDOW_CAP; a known id keeps Claude Code's own. */
export function claudeCodeRouterEnv(endpoint: string, headers: Record<string, string>, model: string, window?: number): Record<string, string> {
  const env: Record<string, string> = {ANTHROPIC_BASE_URL: endpoint.replace(/\/+$/, '').replace(/\/v1$/, '')};
  const extra: string[] = [];
  for (const [name, value] of Object.entries(headers)) {
    const key = name.toLowerCase();
    if (key === 'authorization') env.ANTHROPIC_AUTH_TOKEN = value.replace(/^Bearer\s+/i, '');
    else if (key === 'x-api-key') env.ANTHROPIC_AUTH_TOKEN ??= value;
    else if (!/[\r\n]/.test(name + value)) extra.push(`${name}: ${value}`);
  }
  if (extra.length) env.ANTHROPIC_CUSTOM_HEADERS = extra.join('\n');
  for (const key of ['ANTHROPIC_MODEL', 'ANTHROPIC_DEFAULT_OPUS_MODEL', 'ANTHROPIC_DEFAULT_SONNET_MODEL', 'ANTHROPIC_DEFAULT_HAIKU_MODEL', 'ANTHROPIC_SMALL_FAST_MODEL', 'CLAUDE_CODE_SUBAGENT_MODEL']) env[key] = model;
  if (window !== undefined && Number.isFinite(window) && window > 0 && !claudeCodeKnowsModel(model)) {
    const tokens = Math.floor(window), compact = Math.min(tokens, CLAUDE_CODE_COMPACT_WINDOW_CAP);
    env.CLAUDE_CODE_MAX_CONTEXT_TOKENS = String(tokens);
    if (compact >= CLAUDE_CODE_MIN_COMPACT_WINDOW) env.CLAUDE_CODE_AUTO_COMPACT_WINDOW = String(compact);
  }
  return env;
}

export function createClaudeLane(options: ClaudeLaneConfig & {now?: () => number; dir?: () => string | undefined}): ClaudeLane {
  const now = options.now ?? Date.now;
  let current: Pick<ClaudeLaneConfig, 'headers' | 'fetch'> = {headers: options.headers, ...(options.fetch ? {fetch: options.fetch} : {})};
  const request = (...args: Parameters<typeof fetch>) => (current.fetch ?? fetch)(...args);
  const url = `${options.endpoint.replace(/\/+$/, '')}/messages`;
  const memory = new ClaudeConversationMemory(64, 2_000_000, () => { const dir = options.dir?.(); return dir ? join(dir, 'claude-conversations') : undefined; });
  const adapter = claudeMessagesAdapter({endpoint: options.endpoint, headers: force => current.headers(force), label: options.label, fetch: request as typeof fetch, memory});
  /** A failed probe is kept as undefined for PROBE_FAILURE_TTL_MS. */
  const answers = new Map<string, {at: number; ttl: number; value: boolean | undefined}>();
  const pending = new Map<string, Promise<boolean | undefined>>();

  /** The model the router reports for this id; undefined when the router cannot be asked. */
  async function reported(model: string): Promise<string | undefined> {
    const controller = new AbortController(), timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
    try {
      const send = async (force: boolean) => request(url, {method: 'POST', redirect: 'error', signal: controller.signal,
        headers: {...await current.headers(force), 'content-type': 'application/json', accept: 'text/event-stream', 'anthropic-version': '2023-06-01'},
        body: JSON.stringify({model, max_tokens: 16, stream: true, messages: [{role: 'user', content: 'hi'}]})});
      let response = await send(false);
      if (response.status === 401) { await response.body?.cancel().catch(() => {}); response = await send(true); }
      if (!response.ok || !response.body) { await response.body?.cancel().catch(() => {}); return undefined; }
      for await (const {event, data} of sseEvents(response.body)) {
        let payload: {type?: unknown; message?: {model?: unknown}};
        try { payload = JSON.parse(data) as typeof payload; } catch { continue; }
        const type = typeof payload.type === 'string' ? payload.type : event;
        if (type === 'error') return undefined;
        if (type === 'message_start') return typeof payload.message?.model === 'string' ? payload.message.model : undefined;
      }
      return undefined;
    } catch { return undefined; } finally { clearTimeout(timer); }
  }

  /** `fresh` asks again past a cached failure (never past a cached answer). */
  async function probe(model: string, fresh = false): Promise<boolean | undefined> {
    const hit = answers.get(model);
    if (hit && now() - hit.at < hit.ttl && !(fresh && hit.value === undefined)) return hit.value;
    const running = pending.get(model);
    if (running) return running;
    const started = (async () => {
      const name = await reported(model);
      const value = name === undefined ? undefined : name.startsWith('claude-');
      if (answers.size >= MAX_PROBES) answers.delete(answers.keys().next().value!);
      answers.set(model, {at: now(), ttl: name === undefined ? PROBE_FAILURE_TTL_MS : PROBE_TTL_MS, value});
      return value;
    })().finally(() => pending.delete(model));
    pending.set(model, started);
    return started;
  }
  async function verdict(model: string, retry: boolean): Promise<boolean | undefined> {
    if (CLAUDE_MODEL_ID.test(model)) return true;
    if (GPT_MODEL_ID.test(model)) return false;
    const first = await probe(model);
    return first === undefined && retry ? probe(model, true) : first;
  }

  return {
    adapter,
    configure(next) { current = {headers: next.headers, ...(next.fetch ? {fetch: next.fetch} : {})}; },
    claudeCode: () => options.claudeCode?.(),
    async claudeCodeEnv(model, window) { return claudeCodeRouterEnv(options.endpoint, await current.headers(false), model, window); },
    async isClaude(model) { return (await verdict(model, false)) === true; },
    claudeVerdict: (model, options) => verdict(model, options?.retry === true),
  };
}

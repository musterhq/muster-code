import {permissionResult, requestReply, type RequestResult} from './permission-result.ts';
import {networkReconnectGuard} from './network-failure.ts';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { homedir } from 'node:os';
import {awaitProviderListing,configuredProviderInstances,providerDataDir,providerListingsSettled,providerNode,type ProviderInstance,revalidateProviderInstances} from './provider-instances.ts';
import {createAdapterCatalog,type AdapterCatalog} from './adapters/index.ts';
import {readOwnedCommandOutputs} from './command-output-recovery.ts';
import {authFailureStatus, authRecovery, coreBudgetOptions, classifyProviderFailure, lifecycleDiagnostic, modelAccessDenied, modelAccessRecovery, providerErrorParts, requestWhileOwned, providerAccessPolicy, type ProviderBudgets, type ProviderRecovery} from './provider-run-lifecycle.ts';
import {currentProviderUsage, formatResetEta} from './provider-usage.ts';
import {asSentence} from './admission-retry.ts';
import {connectorAppIds, connectorCatalog, connectorPolicy, leanCodexFeatureOverrides, type ConnectorApp} from './context-budget.ts';
import {CONNECTOR_MCP, CONNECTOR_TOOL_NOTE} from './connector-use.ts';
import type { Chat, ChatPermissionMode, ProviderInfo } from '../shared/protocol.ts';
import {NativeUnavailableError} from './codex-native.ts';
import {splitSecretOverrides} from './thread-config.ts';
import {CODEX_LAUNCHER, envFromOverrides, mcpServersFromOverrides} from './adapters/shared.ts';
import type {RemoteRun} from './adapters/types.ts';
import { device } from '../shared/device-noun.ts';
import { REQUEST_TOO_LARGE, declaredContextWindow, withUserWindow } from '../shared/context-window.ts';
import { RICH_CONTENT_GUIDANCE } from '../shared/rich-block.ts';
import {codexSubagentOverrides,subagentSupport} from './subagent-routes.ts';
import {codexWindowOverrides, userCompactionKeys, withUserWindowEntry} from './codex-window-overrides.ts';
import {unpackedPath} from './unpacked-path.ts';
import {BROWSER_MCP, BROWSER_NOTE, browserToolStyle, routeBrowserNote} from '../shared/computer-use.ts';
import {fullToolPacks, unwrapPackParams} from '../shared/tool-packs.ts';
import {ASK_USER_METHOD, ASK_USER_RULE} from './ask-user.ts';
import {REQUEST_SECRET_METHOD, SECRET_RULE} from './secret-requests.ts';
import {DEVICE_MCP, DEVICE_NOTE} from '../shared/device-protocol.ts';
import type {McpServerSpec} from './adapters/types.ts';
import type {RunnableAdapter} from './adapters/types.ts';
import type {ConnectedServices} from './connected-services.ts';
import {autoApprovalSupported, CLAUDE_CODE_LANE_DRIVER, CLAUDE_LANE_DRIVER} from '../shared/provider-lanes.ts';
import {adoptCodexThread, prepareChatCodexHome} from './codex-home.ts';
import {musterSkillsDir} from './office-skills.ts';
import {claudeLaneAllowed, LANE_DROPPED_SERVERS, withoutUnavailableToolNotes} from './claude-lane.ts';
import {SANDBOX_MCP_SERVER} from '../shared/sandbox-routes.ts';
import {routeSandboxNote} from './sandbox-note.ts';
import {shellAccountEnvironment} from './git-shell-accounts.ts';
import {fastDecision, fastReport, serviceTierForTurn, type FastDecision, type FastReport} from '../shared/fast-mode.ts';
import {fastCoverageFor, noteAccountEvent, type CoverageQuery} from './fast-coverage.ts';

/** Identity of the test-only route `createProviderAdapter({available})` builds. */
export const FIXTURE_PROVIDER = {id: 'fixture', bindingId: 'fixture-binding', model: 'fixture-model'} as const;
/** The legacy-core turn ceiling is logged once, so a killed long turn is never a silent failure. */
let lifecycleWarned = false;

/** A router answers a resumed Claude thread with this (HTTP 409) once its replay state is gone. */
const REPLAY_STATE_EXPIRED = /replay state expired or is unavailable/i;
/** No in-memory provider session holds the chat's thread (new process, switched provider, retired after a stopped or failed turn). */
export const NO_LIVE_SESSION = 'No live provider session holds this thread. Send a message first, then compact.';
export class ProviderPreDispatchError extends Error {
  readonly dispatchState = 'not-dispatched' as const;
}
function beforeDispatch<T>(check: () => T): T {
  try { return check(); }
  catch (error) { throw new ProviderPreDispatchError(error instanceof Error ? error.message : 'Provider preflight failed.'); }
}
export interface ProviderInput {
  chat: Chat; cwd: string; prompt: string;
  /** Hosted runs only: the connected services of the person the server ran this turn for (list, tools, call; never the end of the run). */
  connectedServices?: ConnectedServices;
  /** #147 phase 2: the CLI runs on this SSH host, in `remote.root` there (Claude Code, Codex and ACP routes only). */
  remote?: RemoteRun;
  budgets?: ProviderBudgets;
  /** #1293: the run's shared count of failed provider calls; routes that retry a request themselves count against it. */
  attempts?: {fail(): boolean};
  /** Absolute local image paths; the core sends each as a localImage input. */
  images?: string[];
  reasoningEffort?: 'low' | 'medium' | 'high' | 'xhigh';
  /** Extra `-c key=value` overrides from domain run-options contributors. Access policy keys are ignored. String[] values become a TOML array. */
  configOverrides?: Record<string, string | number | boolean | string[]>;
  developerInstructions?: string;
  /** #729: the user picked a Claude Code skill or command. On a Claude Code run (its own route or the router's Claude Code
   *  lane) the message is exactly `text` (`/<name> <request>`), which Claude Code expands itself, and `context` (what
   *  `prompt` carries ahead of the request) joins this turn's system prompt. Every other run sends `prompt`, where Muster
   *  inlined the expansion. */
  claudeCommand?: {text: string; context: string};
  /** #739: the context window the engine reported on this chat's last turn, when it reported one. */
  engineWindow?: number;
  /** Effective per-model window resolved by the service, including a user's override. */
  contextWindow?: number;
  /** #910: your own window for the chat's model (Settings › Models). With the catalog or listing window it is what an engine
   *  that does not know the model is told (Claude Code's window variables, Codex's window and catalog entry). */
  userContextWindow?: number;
  /** #920: the person turned Fast on for this message. Only a Codex route whose model lists a faster tier and whose own account
   *  confirms credits asks for it; every other route or state runs at standard speed. Never changes the model or reasoning. */
  fast?: boolean;
  /** #920: what the Fast check decided before dispatch (also when Fast is off for a model that has the tier). */
  onFastDecision?(decision: FastDecision): void;
  /** The user's request names a ChatGPT connector; Codex apps stay loaded for this chat from then on. */
  connectorsRequested?: boolean;
  /** #756: the connectors this turn named (see requestedConnectorNames); only these load on a model without tool search. */
  connectorNames?: string[];
  /** #1323: connector app ids this chat already needs (used, loaded or named earlier; see connector-use.ts). They stay loaded,
   *  and only they, without changing the lane the way a connector request does. */
  chatConnectors?: string[];
  /** `driver` names the lane when the thread was not made by the route's own driver (the Messages lane, #688). */
  onThreadReady?(threadId: string, driver?: string): void;
  onTurnAccepted?(identity: {threadId: string; turnId: string; dispatchState: 'dispatched'; driver?: string}): void;
  onDelta(text: string): void;
  onReasoning(text: string): void;
  onEvent(method: string, params: Record<string, unknown>): void;
  /** #401: asks the route for one suggested next prompt after the turn (see AdapterRunInput.onSuggestion). Codex routes ignore it. */
  onSuggestion?(text: string): void;
  /** `options` come from the adapter, never from the provider's parameters: policyOnly asks only for the rules, the guard and a card for a threat or an ask (an adapter that runs its own tools). */
  onRequest(method: string, params: Record<string, unknown>, options?: {policyOnly?: boolean}): Promise<RequestResult>;
  /** H-5 / #1318: the chat's effective access now (providerAccessPolicy of the stored chat). Routes that admit or answer each tool call themselves (HTTP, Grok, ACP) apply it from the next call, narrower or wider. */
  liveAccess?(): ChatPermissionMode;
  /** The saved provider thread could not be resumed and a fresh one starts. Returns text (a digest of the earlier
   *  conversation) to send ahead of this turn's prompt. `reason` says why (#910, recorded with the notice). */
  onThreadReset?(previousThreadId: string, reason?: ThreadResetReason): string | undefined;
  /** #910: the lane this route last ran `model` on in a new conversation (CLAUDE_CODE_LANE_DRIVER, CLAUDE_LANE_DRIVER, or
   *  null for the route's own driver); undefined when none is known. Asked only when the router cannot say what the model is. */
  rememberedLane?(model: string): string | null | undefined;
  /** #910: the router's answer about `model` picked this lane (null: the route's own driver) for a new conversation. The
   *  service remembers it once the turn completes. */
  onLaneChosen?(model: string, driver: string | null): void;
}
/** #910: why a chat's provider conversation started over, stored in the notice's data (the text does not change).
 *  user-model-change: the user picked a model (or provider) that runs another way. engine-missing: Claude Code is no longer
 *  installed. lane-unavailable: the chat's lane cannot run this turn (access, a tool server, a run on another host, a route
 *  without the lane). connectors / goal: only the Codex client runs them. provider-change: the chat's provider changed under
 *  it (a fallback). replay-forked / replay-expired: the router refused the saved thread (#716/#767). missing-thread: the
 *  engine has no saved thread with that id. */
export type ThreadResetReason = 'user-model-change' | 'engine-missing' | 'lane-unavailable' | 'connectors' | 'goal' | 'provider-change' | 'replay-forked' | 'replay-expired' | 'missing-thread';
/** #910: the lane that runs one turn of a router route; `reset` says why the chat's saved thread on this route cannot continue. */
interface LaneChoice {driver?: string; model?: string; code?: RunnableAdapter; reset?: ThreadResetReason}
export interface ProviderResult { status: 'completed' | 'failed'; finalMessage: string; threadId?: string; errorMessage?: string; dispatchState?: 'not-dispatched' | 'dispatched' | 'unknown'; turnId?: string; recovery?: ProviderRecovery; threadReset?: boolean; /** The lane that ran the turn when it was not the route's own driver (#688). */ driver?: string; /** #729: the message was the picked `/command` and the turn's context went to the system prompt, not the thread. */ nativeCommand?: boolean; failure?: {kind: 'rpc-rejected' | 'request-timeout' | 'aborted'; method?: string; statusCode?: number; retryAfterMs?: number; requestId?: string} }
export interface ProviderAdapter {
  run(input: ProviderInput): Promise<ProviderResult>;
  /** True means an owned stop request settled locally; inspect recovery for remote certainty. */
  stop(chatId: string): Promise<boolean>;
  dispose(): void;
  info(): ProviderInfo[];
  hasActiveWork?(chatId:string):boolean;
  release?(chatId:string):Promise<void>;
  /** Only mark a refusal retryable if the provider definitely did not accept the write.
   * With requireConfirmation, throw on ambiguous delivery instead of assuming success. */
  steer?(chatId: string, text: string, options?: {requireConfirmation: true; canSend?: () => boolean}): Promise<boolean | {refused: string; retryable?: boolean}>;
  /** Codex `thread/compact/start` on the chat's idle live session. Rejects when no session holds the thread. */
  compact?(chatId: string): Promise<void>;
  /** Resolves once asynchronous provider checks (CLI probes, /models requests) have settled, so a listing is current. */
  ready?(): Promise<void>;
  /** Waits (up to timeoutMs) for the provider's live model listing when it is still loading, refreshing or failed; never throws. */
  awaitListing?(providerId: string, timeoutMs: number): Promise<void>;
  /** Thread identity of the chat's live Codex app-server session (native thread APIs), or undefined. */
  nativeThread?(chatId: string): {threadId: string; providerId: string; bindingId: string} | undefined;
  /** Calls a method on the chat's live Codex session. Throws NativeUnavailableError when none holds the thread. */
  nativeCall?(chatId: string, method: string, params: Record<string, unknown>, timeoutMs?: number): Promise<Record<string, unknown>>;
  /** #920: whether Fast applies to this model on this provider's current account, with the account's credits. Reads credits from
   *  the route's own account (no model call, nothing is sent to a model) and never throws. Undefined when the provider has no route. */
  fastStatus?(input: {providerId: string; model: string; cwd: string}): Promise<FastReport | undefined>;
  /** Host-level app-server call not tied to a chat (project/*), through a one-shot process. */
  nativeQuery?(method: string, params: Record<string, unknown>, timeoutMs?: number): Promise<Record<string, unknown>>;
  /** Events the chat's live session reports while Muster has no run in flight: turns the app-server starts
   *  itself (native goal continuations, native queue dispatch) and goal/queue notifications. */
  onIdleEvent?(listener: (chatId: string, method: string, params: Record<string, unknown>) => void): () => void;
  /** SBX-13: after a sleep, idle warm sessions may hold dead sockets. Marks them for re-check (a fresh app-server that
   *  resumes the same thread) before the next send and re-probes provider availability. Returns how many were marked. */
  markStale?(): number;
  /** #1323: the connector apps the provider's app-server route lists (its connector cache), for the muster_connectors lookup. */
  connectorCatalog?(providerId: string): ConnectorApp[];
}
export interface CoreClient {
  CODEX_RUN_LIFECYCLE_VERSION?: number;
  runCodexAppServer(input: Record<string, unknown>): Promise<ProviderResult>;
  callCodexConversation(key:string,method:string,params:Record<string,unknown>,options:Record<string,unknown>):Promise<Record<string,unknown>>;
  interruptActiveCodexTurn(owner: string, key: string): Promise<boolean>;
  steerActiveCodexTurn?(text: string, owner: string, key?: string): Promise<boolean>;
  clearCodexAppServerSessions(owner: string): void;
  /** Newer cores: whether a live app-server still serves the conversation. */
  hasLiveCodexConversation?(key: string, owner?: string): boolean;
  /** Newer cores: re-open a persisted thread on a warm app-server without starting a turn. */
  openCodexConversation?(input: Record<string, unknown>): Promise<{threadId: string}>;
  queryCodexAppServer?(method: string, params: Record<string, unknown>, options: Record<string, unknown>): Promise<Record<string, unknown>>;
}
const OWNER = 'muster-agent-app';
/** Grace for a native interrupt to settle before the chat's app-server is closed. */
const STOP_GRACE_MS = 5_000;
interface OwnedSession {
  owner: string; key:string; providerId:string; bindingId:string; controller: AbortController; active: boolean; activity: boolean; terminalTurns: Set<string>; liveTurns: Set<string>; workOverflow?: boolean; retired?: boolean;
  turnId?: string; threadId?: string; completed: Promise<void>; finish(): void;
  /** Launch configuration of the app-server this session last ran on (sandbox, access, mode, model, instructions). */
  signature?: string;
  /** Conversation mode of the last turn dispatched on this session. */
  mode?: Chat['mode'];
  /** SBX-13: set on wake; the next run replaces this idle app-server instead of trusting it. */
  stale?: boolean;
  stop?: Promise<boolean>; closeTimer?: ReturnType<typeof setTimeout>;
  /** A turn the app-server started on its own while no Muster run was in flight (goal continuation, queued item). */
  idleTurnId?: string;
  /** Launch configuration and observers of the last run, to re-open the thread after the idle timer closed its app-server. */
  reopen?: Record<string, unknown>;
}
const key = (id: string, providerId:string, bindingId:string) => `agent:${id}:${providerId}:${bindingId}`;
/** Maps Codex `turn/steer` errors: no active turn → decline; review/compact → refuse with a reason; a turn-id mismatch → retry once. */
/** Shown by the composer when a route's CLI or API cannot take a message while it works. */
export const NO_MID_RUN_STEER = 'This provider can’t take messages while it’s working.';
export function steerFailure(error: unknown): false | {refused: string} | 'retry' | 'uncertain' {
  const message = error instanceof Error ? error.message : String(error);
  if (/no active turn to steer/i.test(message)) return false;
  // A timed-out request may already have been accepted: sending it again (or queueing it) would deliver it twice.
  if (/timed out/i.test(message)) return 'uncertain';
  const kind = /cannot steer a (review|compact) turn/i.exec(message)?.[1]?.toLowerCase();
  if (kind) return {refused: `A ${kind} turn can’t be steered.`};
  return 'retry';
}

/** A steer that failed for a reason the user should see: the composer retains the draft and shows this. */
export function steerRefusal(error: unknown): {refused: string} {
  const message = (error instanceof Error ? error.message : String(error)).replace(/[\x00-\x1f]+/g, ' ').trim().slice(0, 200);
  return {refused: message ? `The agent couldn’t take this message mid-run (${message.replace(/[.\s]+$/, '')}).` : 'The agent couldn’t take this message mid-run.'};
}

/** Bundled from the existing headless core client; no VSCode or private provider APIs. */
const modeInstructions = (mode: Chat['mode'], subagents = true) => mode === 'ask' ? 'Answer and inspect only. Do not modify files, execute mutations or request expanded access.' : mode === 'plan' ? 'Produce a reviewable plan. Do not change files or request expanded access. ' + (subagents ? 'Do not spawn sub-agents to implement changes: implementation starts only after the user executes the plan. ' : 'Implementation starts only after the user executes the plan. ') + 'Put the complete plan in your final message.' : undefined;
/** Process ownership (F41/F50): the agent may only clean up what it started itself. */
export const PROCESS_OWNERSHIP_RULE = 'Process ownership (local machine only): do not stop, kill or restart local processes you did not start yourself in this conversation, such as the user\'s in-app terminals, Commands-tab commands and dev servers, even when they look orphaned. Never kill local processes by port or name without confirming you started them; if a local port you need is busy, pick another port. Stop long-running local processes you started (dev servers, watchers) before ending your turn unless the user asked you to keep them running. This rule does not apply to remote hosts (ssh, servers), systemd or launchd services, or anything the user explicitly asks you to stop, kill or restart: those are allowed.';
/** #385: agent mode keeps going on a task instead of ending turns with a permission question. #1325: but when the person is
 *  talking rather than handing over a task, it talks. Never added in ask or plan mode. Sent on every agent turn: keep it short. */
export const AGENT_AUTONOMY_RULE = 'When handed a task, work until it is done: do the next obvious step without asking; ask only before destructive or irreversible actions, or when a real ambiguity changes the outcome. Do not end with "Should I...?" or "Want me to...?" for work in the task: do it, then end with a short summary of what you did and what is left, not a question. When the person is talking, not handing over a task (asking your view, unsure, weighing options, venting, brainstorming), talk: answer directly first, give your view and why, say what you would do, and ask one real question only if the answer changes what happens next. Match their length and tone; short message, short reply.';
/** Full access: the user already granted everything, so a task turn never ends asking permission to proceed (#1325: this
 *  is about permission, not conversation). #1370: not needing to ask is not a reason to commit or push: that stays the
 *  user's call unless they asked for it or the task is about it. */
export const FULL_ACCESS_NO_ASKING_RULE = 'Never ask the user for permission or confirmation to proceed with a task ("reply go", "continue?"): Full access is granted. Install, restart and run commands yourself. Commit or push only when the user asked for it or the task is about committing or publishing. Ask only before irreversibly deleting user data or when blocked on facts only the user has. This is about permission, not conversation.';
/** Agent mode never ends a turn on a promise nothing keeps (#472). What it waits on is registered so Muster wakes it (#1280);
 *  what cannot be registered is waited for inside the turn. */
export const NO_PROMISE_RULE = 'Never end a turn promising future work that nothing will wake you for ("I\'ll report back when the build finishes", "I\'ll check once it is done"). Before you end a turn waiting on something, register it so Muster wakes you with the result: a chat you start with delegate_task, a command you start with run_background (monitor: true for a loop that watches for something), or a pull request\'s checks with watch_pull_request. Then end the turn saying what you are waiting on; your next turn starts with the result, so do not poll. If what you are waiting on cannot be registered (none of these tools in this chat, or work they do not cover), wait for it in this turn with a tool call (wait for the process, or sleep and then poll its output or status) and report the result before you end the turn.';
/** Every route, every mode: the app draws ```mermaid, ```chart and ```html-report fences (shared/rich-block.ts). */
export const runInstructions = (mode: Chat['mode'], extra?: string, subagents = true, permissionMode?: ChatPermissionMode) => [modeInstructions(mode, subagents), mode === 'agent' ? AGENT_AUTONOMY_RULE : undefined, mode === 'agent' ? ASK_USER_RULE : undefined, mode === 'agent' && permissionMode !== 'read-only' ? SECRET_RULE : undefined, mode === 'agent' ? NO_PROMISE_RULE : undefined, mode === 'agent' && permissionMode === 'full' ? FULL_ACCESS_NO_ASKING_RULE : undefined, mode === 'agent' ? PROCESS_OWNERSHIP_RULE : undefined, RICH_CONTENT_GUIDANCE, extra].filter(Boolean).join('\n\n') || undefined;
/** #424: the instructions, Muster's MCP servers and the native browser flag for a non-Codex route. Each route names the
 *  browser tools exactly as its model sees them, or says plainly that it has none; the browser server goes only to routes
 *  that load it (Claude Code, OpenCode, Grok), and HTTP routes get native browser tools wired to the same bridge. */
export function adapterBrowser(driver: string | undefined, mode: Chat['mode'], lazyInstructions: string | undefined, lazyOverrides: ProviderInput['configOverrides'], subagents = true, permissionMode?: ChatPermissionMode): {instructions?: string; mcpServers?: Record<string, McpServerSpec>; browserTools?: true} {
  // F06: on-demand packs (a proxy tool per server) are a Codex measure; every other route gets the full tool lists.
  const {instructions: developerInstructions, overrides} = fullToolPacks(lazyInstructions, lazyOverrides);
  const style = browserToolStyle(driver), offered = !!developerInstructions?.includes(BROWSER_NOTE);
  const servers = mcpServersFromOverrides(overrides);
  // Routes that load no MCP servers never hear about tools they cannot call: the browser (native routes get their own)
  // and the device tools (#363).
  const noMcp = style === 'native' || style === 'none';
  if (noMcp) { delete servers[BROWSER_MCP]; delete servers[DEVICE_MCP]; }
  // #1323: connectors (and so their lookup) exist only on the app-server route; no other route is offered or told about it.
  delete servers[CONNECTOR_MCP];
  if (driver === CLAUDE_LANE_DRIVER) for (const name of LANE_DROPPED_SERVERS) delete servers[name];
  const lookupless = developerInstructions?.includes(CONNECTOR_TOOL_NOTE) ? developerInstructions.replace(CONNECTOR_TOOL_NOTE, '').replace(/\n{3,}/g, '\n\n').trim() || undefined : developerInstructions;
  const notes = driver === CLAUDE_LANE_DRIVER ? withoutUnavailableToolNotes(lookupless) : lookupless;
  const withoutDevices = noMcp && notes?.includes(DEVICE_NOTE) ? notes.replace(DEVICE_NOTE, '').replace(/\n{3,}/g, '\n\n').trim() || undefined : notes;
  const instructions = runInstructions(mode, routeSandboxNote(routeBrowserNote(withoutDevices, style), driver), subagents, permissionMode);
  return {...(instructions ? {instructions} : {}), ...(Object.keys(servers).length ? {mcpServers: servers} : {}), ...(offered && style === 'native' ? {browserTools: true as const} : {})};
}
/** #653: a run carries the muster_sandbox server only while its chat is sandboxed (domains/sandbox.ts adds it). */
export const sandboxedRun = (overrides: ProviderInput['configOverrides']): boolean => typeof overrides?.[`mcp_servers.${SANDBOX_MCP_SERVER}.command`] === 'string';
/** #653: a sandboxed run's host access is read-only whatever the chat's own setting says, so no route can change this Mac
 *  while the Sandbox chip shows. Raising access goes through leaving the sandbox (sandbox.chatEnvironment.set). */
export const runAccessPolicy = (chat: Chat, overrides: ProviderInput['configOverrides']) => providerAccessPolicy(sandboxedRun(overrides) ? {...chat, permissionMode: 'read-only'} : chat);
/** #653: Codex's own shell tools are switched off for a sandboxed run; its read-only OS sandbox already refuses host writes. */
export const CODEX_SANDBOX_FEATURES = ['features.shell_tool=false', 'features.unified_exec=false'] as const;
/** Test runners construct many services; they opt into real CLI/API adapters by passing a catalog. */
const defaultCatalog = () => process.env.NODE_TEST_CONTEXT && process.env.MUSTER_PROVIDER_ADAPTERS !== '1' ? undefined : createAdapterCatalog();
interface AdapterRun {controller: AbortController; completed: Promise<void>; inputReady?: Set<() => void>; /** Set by adapters that accept mid-turn messages (Claude Code). */ steer?: (text: string) => boolean | {refused: string}}

export function createProviderAdapter(options: { hosted?: boolean; core?: CoreClient; available?: () => boolean; command?: string; instances?:()=>ProviderInstance[]; catalog?: AdapterCatalog } = {}): ProviderAdapter {
  // Each warm chat keeps a node proxy + codex app-server (~300 MB) alive; core defaults (8 chats, 30 min) held 1-2.5 GB idle.
  process.env.MUSTER_NATIVE_SESSION_CACHE_SIZE ??= '3';
  process.env.MUSTER_NATIVE_SESSION_IDLE_MS ??= String(5 * 60_000);
  let core: CoreClient | undefined = options.core;
  let disposed = false;
  const instance = randomUUID();
  const sessions = new Map<string, OwnedSession>();
  const adapterRuns = new Map<string, AdapterRun>();
  /** Chats that asked for a ChatGPT connector: apps stay on for them, so a thread's tool list does not flip back and forth. */
  const connectorChats = new Map<string, Set<string>>();
  /** The connectors an app-server route's home (and the person's own home it links) lists. */
  const routeConnectorCatalog = (route: ProviderInstance): ConnectorApp[] => {
    const home = route.env.CODEX_HOME ?? route.env.MUSTER_CODEX_SOURCE_HOME ?? (route.sessionsRoot ? dirname(route.sessionsRoot) : undefined);
    const source = route.env.MUSTER_CODEX_SOURCE_HOME;
    const apps = [...(home ? connectorCatalog(home) : []), ...(source && source !== home ? connectorCatalog(source) : [])];
    return apps.filter((app, index) => apps.findIndex(other => other.id === app.id) === index);
  };
  const idleListeners = new Set<(chatId: string, method: string, params: Record<string, unknown>) => void>();
  const catalog = options.catalog ?? (options.instances || options.available ? undefined : defaultCatalog());
  // Start CLI probes and model listings now so the first providers.list is already settled.
  catalog?.instances();
  const client = () => core ??= createRequire(__filename)(join(__dirname, 'core-client.cjs')) as CoreClient;
  // `available` is a test seam: one Codex-style route with a fixed identity, no configuration read.
  const instances = ():ProviderInstance[] => options.instances?.() ?? (options.available ? [{
    info:{id:FIXTURE_PROVIDER.id,name:'Fixture provider',driver:'codex-app-server',available:options.available(),identityMasked:'Account hidden',bindingId:FIXTURE_PROVIDER.bindingId,models:[{id:FIXTURE_PROVIDER.model,name:'Fixture model'}]},
    command:options.command??unpackedPath(join(__dirname,'resources',CODEX_LAUNCHER)),env:{},sessionsRoot:join(process.env.CODEX_HOME||join(homedir(),'.codex'),'sessions'),
  }] : [...configuredProviderInstances(), ...catalog?.instances() ?? []]);
  const close = (session: OwnedSession) => core?.clearCodexAppServerSessions(session.owner);
  /** Background turns recorded on a session whose app-server has since exited can never complete: forget them,
   *  or provider switch and release refuse until restart. */
  const settleDeadWork = (session: OwnedSession) => {
    if (session.active || session.stop || !(session.liveTurns.size || session.workOverflow)) return;
    if (typeof core?.hasLiveCodexConversation !== 'function' || core.hasLiveCodexConversation(session.key, session.owner)) return;
    session.liveTurns.clear(); session.workOverflow = false;
  };
  const busyWithBackground = (session: OwnedSession) => { settleDeadWork(session); return session.liveTurns.size > 0 || !!session.workOverflow; };
  const cancel = (id: string, session: OwnedSession): Promise<boolean> => {
    if (session.stop) return session.stop;
    session.controller.abort();
    // One bounded grace period lets a native interruption finish. Closing an
    // owner is chat-scoped; it must never terminate another chat's turn.
    // Interrupts that must tear down running tools (dev servers, installs) can take a few seconds.
    session.closeTimer = setTimeout(() => { session.closeTimer = undefined; close(session); }, STOP_GRACE_MS);
    const interrupted = core && !(core.CODEX_RUN_LIFECYCLE_VERSION === 1 && session.active) ? core.interruptActiveCodexTurn(session.owner, session.key).catch(() => false) : Promise.resolve(!!core);
    session.stop = (async () => {
      const acknowledged = await interrupted;
      if (!acknowledged) close(session);
      // Retain ownership until the actual core call settles. Closing a local
      // process is not proof that remote accepted work was cancelled.
      await session.completed;
      if (session.closeTimer) clearTimeout(session.closeTimer);
      session.closeTimer = undefined;
      close(session);
      if (sessions.get(id) === session) sessions.delete(id);
      return true;
    })();
    return session.stop;
  };
  /** Claude Code, OpenCode and HTTP routes: one owned local attempt per chat, no app-server session. */
  async function runAdapter(route: ProviderInstance, adapter: RunnableAdapter, input: ProviderInput, resumeThreadId: string | undefined, lane?: {driver: string; seed?: string; env?: Record<string, string>}): Promise<ProviderResult> {
    const access = beforeDispatch(() => runAccessPolicy(input.chat, input.configOverrides));
    const model = input.chat.model || route.info.models[0]?.id;
    if (!model) throw new ProviderPreDispatchError('The selected provider reports no models.');
    let finish!: () => void;
    const owned: AdapterRun = {controller: new AbortController(), completed: new Promise<void>(resolve => { finish = resolve; })};
    adapterRuns.set(input.chat.id, owned);
    const live = () => !owned.controller.signal.aborted && !disposed;
    let activity = false;
    // A slash command must open the message to be expanded, so a turn that also carries the earlier conversation (a lane
    // seed) keeps the inlined form: the summary has to stay in the thread.
    const native = (lane?.driver ?? route.info.driver) === CLAUDE_CODE_LANE_DRIVER && input.claudeCommand && !lane?.seed?.trim() ? input.claudeCommand : undefined;
    const routeAccess = (mode: ChatPermissionMode) => mode === 'auto' && !autoApprovalSupported(lane?.driver ?? route.info.driver) ? 'workspace' : mode;
    const browser = adapterBrowser(lane?.driver ?? route.info.driver, input.chat.mode, input.developerInstructions, input.configOverrides, subagentSupport(lane?.driver ?? route.info.driver) !== 'none', access.permissionMode);
    const instructions = native?.context ? [browser.instructions, native.context].filter(Boolean).join('\n\n') : browser.instructions;
    try {
      const result = await adapter.run({
        chat: input.chat, cwd: input.remote?.root ?? input.cwd, ...(input.remote ? {remote: input.remote} : {}), prompt: native ? native.text : lane?.seed?.trim() ? `${lane.seed.trim()}\n\nCurrent user request:\n${input.prompt}` : input.prompt, model, permissionMode: routeAccess(access.permissionMode), signal: owned.controller.signal,
        // A sandboxed run stays read-only on the host whatever the chat's access becomes (#653).
        ...(input.liveAccess ? {liveAccess: () => sandboxedRun(input.configOverrides) ? 'read-only' : routeAccess(input.liveAccess!())} : {}),
        contextWindow: input.contextWindow ?? route.info.models.find(entry => entry.id === model)?.contextWindow,
        ...(input.attempts ? {attempts: input.attempts} : {}),
        ...(sandboxedRun(input.configOverrides) ? {sandboxed: true} : {}),
        ...(input.images?.length ? {images: input.images} : {}), ...(route.info.models.find(entry => entry.id === model)?.images === true ? {vision: true} : {}), ...(input.reasoningEffort ? {reasoningEffort: input.reasoningEffort} : {}),
        ...(resumeThreadId ? {resumeThreadId} : {}),
        ...(options.hosted ? { chatOnly: true, ...(input.connectedServices ? {connectedServices: input.connectedServices} : {}) } : browser), ...(instructions ? {instructions} : {}),
        ...(Object.keys({...envFromOverrides(input.configOverrides), ...lane?.env}).length ? {env: {...envFromOverrides(input.configOverrides), ...lane?.env}} : {}),
        // The adapter runs its own tools (HTTP routes): they meet the same Project tool rules, user-process guard and approval cards as Codex's.
        authorize: async (method, params, options) => {
          if (!live()) return 'deny';
          const answer = await requestWhileOwned(owned.controller.signal, () => input.onRequest(method, params, options)).catch(() => undefined);
          return owned.controller.signal.aborted ? 'deny' : permissionResult(answer);
        },
        // ask_user never waits: the service posts the card and answers with the default at once.
        askUser: async args => {
          const answer = requestReply(live() ? await input.onRequest(ASK_USER_METHOD, args).catch(() => undefined) : undefined);
          return typeof answer?.text === 'string' ? answer.text : 'The question could not be shown. Continue with your default.';
        },
        // #842 request_secret waits for the person's private card; stopping the run stops the wait.
        ...(access.permissionMode !== 'read-only' ? {requestSecret: async (args: Record<string, unknown>) => {
          const answer = live() ? await requestWhileOwned(owned.controller.signal, () => input.onRequest(REQUEST_SECRET_METHOD, args)).catch(() => undefined) : undefined;
          const reply = answer && typeof answer === 'object' ? answer as {text?: unknown; isError?: unknown; env?: unknown} : undefined;
          if (typeof reply?.text !== 'string') return {text: 'The secret could not be requested. Continue without it.', isError: true};
          const env = reply.env && typeof reply.env === 'object' ? Object.fromEntries(Object.entries(reply.env as Record<string, unknown>).filter((entry): entry is [string, string] => typeof entry[1] === 'string')) : undefined;
          return {text: reply.text, ...(reply.isError === true ? {isError: true} : {}), ...(env && Object.keys(env).length ? {env} : {})};
        }} : {}),
        onThreadReady: threadId => { if (live()) input.onThreadReady?.(threadId, lane?.driver); },
        onTurnAccepted: identity => { activity = true; if (live()) input.onTurnAccepted?.({...identity, dispatchState: 'dispatched', ...(lane ? {driver: lane.driver} : {})}); },
        // A saved conversation this lane cannot find (a restart that lost it, a first turn that failed before saving): the earlier messages go again as a summary.
        onThreadReset: previousThreadId => live() ? input.onThreadReset?.(previousThreadId, 'missing-thread') : undefined,
        onDelta: text => { activity = true; if (live()) input.onDelta(text); },
        onReasoning: text => { activity = true; if (live()) input.onReasoning(text); },
        onEvent: (method, params) => { activity = true; if (live()) input.onEvent(method, params); },
        onSteerable: send => { owned.steer = send; owned.inputReady?.forEach(done => done()); },
        // Arrives after the run settled, so it is not tied to the run's lifetime; the service decides whether it still applies.
        ...(input.onSuggestion ? {onSuggestion: (text: string) => { if (!disposed) input.onSuggestion!(text); }} : {}),
      });
      const cancelled = owned.controller.signal.aborted || disposed;
      const notDispatched = result.dispatchState === 'not-dispatched' && !activity;
      // A settled local process or HTTP stream leaves no remote turn running, so these
      // attempts are terminal: cancelled or failed, never 'recovery-needed'.
      const recovery: ProviderRecovery | undefined = cancelled ? {kind: 'cancelled', retryable: false, reason: 'Stopped. This attempt will not resume automatically.'}
        : result.status === 'completed' ? undefined
        : notDispatched && (result.statusCode === 429 || result.statusCode === 503) ? {kind: 'admission-rejected', retryable: true, reason: `${asSentence(result.errorMessage ?? 'The provider is temporarily unavailable.')} The request was not accepted. Try again later.`}
        // #1324: the key cannot use this model. Not a sign-in problem, and never resent: picking another model fixes it.
        : modelAccessDenied(result.statusCode, notDispatched || result.statusCode === 401 || result.statusCode === 403 ? result.errorMessage : '') ? modelAccessRecovery(route.info, model, result.errorMessage)
        : authFailureStatus(result.statusCode, notDispatched ? result.errorMessage : '') ? authRecovery(route.info, authFailureStatus(result.statusCode, notDispatched ? result.errorMessage : '')!, result.errorMessage)
        // #887: a request refused for its size fails the same way every time; it is never resent automatically.
        // #1226: neither does a 404 (the chosen model is not there), so the person sees why at once.
        : {kind: 'failed', retryable: notDispatched && result.statusCode !== 413 && result.statusCode !== 404 && !REQUEST_TOO_LARGE.test(result.errorMessage ?? ''), reason: result.errorMessage ? `The provider attempt failed: ${result.errorMessage}` : 'The provider attempt failed.'};
      return {status: cancelled ? 'failed' : result.status, finalMessage: result.finalMessage, dispatchState: result.dispatchState, ...(lane ? {driver: lane.driver} : {}), ...(native ? {nativeCommand: true} : {}),
        ...(result.threadId ? {threadId: result.threadId} : {}), ...(result.turnId ? {turnId: result.turnId} : {}),
        ...(recovery ? {recovery, errorMessage: result.errorMessage ?? recovery.reason} : {}),
        ...(result.statusCode ? {failure: {kind: 'rpc-rejected' as const, statusCode: result.statusCode, retryAfterMs: result.retryAfterMs}} : {})};
    } catch (error) {
      const reason = `The provider attempt failed: ${error instanceof Error ? error.message : String(error)}`;
      return {status: 'failed', finalMessage: '', dispatchState: activity ? 'dispatched' : 'not-dispatched', errorMessage: reason, recovery: {kind: owned.controller.signal.aborted ? 'cancelled' : 'failed', retryable: !activity && !owned.controller.signal.aborted, reason}};
    } finally {
      if (adapterRuns.get(input.chat.id) === owned) adapterRuns.delete(input.chat.id);
      owned.inputReady?.forEach(done => done());
      finish();
    }
  }
  /** Which lane runs this turn of a Codex gateway route. A Claude model (by its id, or by asking the router for a combo) runs
   *  through Claude Code when it is installed (#730: at any access level, with every tool server), else over the router's
   *  Messages API when the turn allows it (#688: Full access, no tool server only the Codex client runs). Anything else, a
   *  connector turn and a run on an SSH host (#147) keep the Codex client; so does a goal, unless the chat already runs on a
   *  Claude lane (goals.ts then leaves Codex's goal feature off).
   *  #910: a chat keeps the lane its conversation started on while it stays on that model and the lane can still run the
   *  turn: the router is asked only for a new conversation or a model the user picked. When it cannot be asked (twice), the
   *  lane this model last ran on here is used. Returns a promise only when it has to ask, so every other turn dispatches
   *  in the same tick. */
  function chooseLane(route: ProviderInstance, input: ProviderInput, bindingId: string): LaneChoice | Promise<LaneChoice> {
    const chat = input.chat, lane = route.claudeLane;
    const thread = chat.providerThreadId && chat.providerThreadProviderId === route.info.id && chat.providerThreadBindingId === bindingId
      ? {driver: chat.providerThreadDriver || undefined, model: chat.providerThreadModel} : undefined;
    const model = chat.model || route.info.models[0]?.id;
    if (!lane || route.adapter || !model) return thread?.driver ? {reset: 'lane-unavailable'} : {};
    const closed: ThreadResetReason | undefined = input.remote ? 'lane-unavailable' : input.connectorsRequested ? 'connectors' : undefined;
    const goal = input.configOverrides?.['features.goals'] === true;
    const code = closed || goal ? undefined : lane.claudeCode();
    let messages = false;
    if (!closed) try { messages = claudeLaneAllowed(providerAccessPolicy(chat).permissionMode, input.configOverrides); } catch { messages = false; }
    const runs = (driver: string | undefined) => driver === undefined || (driver === CLAUDE_CODE_LANE_DRIVER ? !!code : driver === CLAUDE_LANE_DRIVER && messages);
    const claude = (isClaude: boolean) => isClaude ? (code ? CLAUDE_CODE_LANE_DRIVER : messages ? CLAUDE_LANE_DRIVER : undefined) : undefined;
    const choose = (driver: string | undefined): LaneChoice => {
      const reset: ThreadResetReason | undefined = !thread || thread.driver === driver ? undefined
        : thread.model !== undefined && thread.model !== model ? 'user-model-change'
        : closed ?? (thread.driver === CLAUDE_CODE_LANE_DRIVER && !lane.claudeCode() ? 'engine-missing' : goal ? 'goal' : 'lane-unavailable');
      return {driver, model, ...(driver === CLAUDE_CODE_LANE_DRIVER ? {code} : {}), ...(reset ? {reset} : {})};
    };
    // The same model on a lane that can run this turn (a thread from before #910 has no model: it counts as the same).
    if (thread && (thread.model ?? model) === model && runs(thread.driver)) return choose(thread.driver);
    if (!code && !messages) return choose(undefined);
    return lane.claudeVerdict(model, {retry: true}).then(verdict => {
      if (verdict !== undefined) { const driver = claude(verdict); input.onLaneChosen?.(model, driver ?? null); return choose(driver); }
      const remembered = input.rememberedLane?.(model);
      if (remembered !== undefined) return choose(runs(remembered ?? undefined) ? remembered ?? undefined : claude(remembered !== null));
      // Nothing known: a model change keeps the chat's lane when it can; a new conversation uses the Codex client, as before.
      return choose(thread && runs(thread.driver) ? thread.driver : undefined);
    });
  }

  return {
    info() { return instances().filter(instance => !options.hosted || instance.adapter?.kind === 'http').map(instance=>({...instance.info,available:!disposed&&instance.info.available})); },
    connectorCatalog(providerId) {
      if (options.hosted || disposed) return [];
      const route = instances().find(instance => instance.info.id === providerId);
      return route && !route.adapter ? routeConnectorCatalog(route) : [];
    },
    async awaitListing(providerId, timeoutMs) { await awaitProviderListing(instances().find(instance => instance.info.id === providerId)?.listingKey, timeoutMs); },
    async ready() { await Promise.all([catalog?.ready(), options.instances || options.available ? undefined : providerListingsSettled()]); },
    markStale() {
      revalidateProviderInstances();
      let marked = 0;
      for (const session of sessions.values()) if (!session.active && !session.stop && !busyWithBackground(session)) { session.stale = true; marked++; }
      return marked;
    },
    async run(input) {
      if (disposed) throw new ProviderPreDispatchError('Provider adapter has been disposed.');
      let previous = sessions.get(input.chat.id);
      if (previous?.active || previous?.stop || adapterRuns.has(input.chat.id)) throw new ProviderPreDispatchError('This chat already owns a provider attempt. Wait for it to settle before continuing.');
      revalidateProviderInstances();
      if (!input.chat.providerId) throw new ProviderPreDispatchError('No model is connected for this chat. Connect a model, then pick it in the composer.');
      const route = beforeDispatch(() => instances().find(instance=>instance.info.id===input.chat.providerId));
      if (!route) throw new ProviderPreDispatchError(`The provider “${input.chat.providerId}” is not available on ${device().lower}. Pick another model. No alternate provider was used.`);
      if (!route.info.available) throw new ProviderPreDispatchError('The selected provider is unavailable. No alternate provider was used.');
      // CLI providers can discover accounts and tools outside our overrides. Do not
      // start one (including a fallback lane) on a shared host.
      if (options.hosted) {
        if (route.adapter?.kind !== 'http' || input.remote) throw new ProviderPreDispatchError('Hosted chats require an HTTP provider without host tools.');
        input = { ...input, configOverrides: undefined };
      }
      if (input.chat.model && !route.info.models.some(model=>model.id===input.chat.model)) throw new ProviderPreDispatchError('This model is unavailable through the selected provider.');
      const bindingId=route.info.bindingId??route.info.id;
      if (input.chat.providerBindingId && input.chat.providerBindingId!==bindingId) throw new ProviderPreDispatchError('The selected provider account or profile changed. Select it again before running.');
      // #688/#730/#910: Claude Code, the router's Messages API or the Codex client (see chooseLane).
      // Only a turn that has to ask the router waits; every other turn dispatches in the same tick.
      const picked = chooseLane(route, input, bindingId);
      const chosen = picked instanceof Promise ? await picked : picked;
      if (picked instanceof Promise) {
        previous = sessions.get(input.chat.id);
        if (previous?.active || previous?.stop || adapterRuns.has(input.chat.id)) throw new ProviderPreDispatchError('This chat already owns a provider attempt. Wait for it to settle before continuing.');
      }
      const laneDriver = chosen.driver;
      if (previous && (previous.providerId!==route.info.id || previous.bindingId!==bindingId)) {
        if (busyWithBackground(previous)) throw new ProviderPreDispatchError('Background provider work must finish before switching providers.');
        previous.controller.abort();close(previous);sessions.delete(input.chat.id);previous=undefined;
      }
      const sameThreadRoute = input.chat.providerThreadProviderId===route.info.id && input.chat.providerThreadBindingId===bindingId;
      // A thread made by the other lane cannot be continued here: the earlier messages go again as a summary (the thread-reset path).
      const laneMatches = laneDriver ? input.chat.providerThreadDriver===laneDriver : !input.chat.providerThreadDriver;
      const resumeThread = sameThreadRoute && laneMatches ? input.chat.providerThreadId : undefined;
      const laneSeed = sameThreadRoute && !laneMatches && input.chat.providerThreadId ? input.onThreadReset?.(input.chat.providerThreadId, chosen.reset ?? 'lane-unavailable') : undefined;
      const adapter = route.adapter ?? (laneDriver === CLAUDE_CODE_LANE_DRIVER ? chosen.code : laneDriver === CLAUDE_LANE_DRIVER ? route.claudeLane!.adapter : undefined);
      let laneEnv: Record<string, string> | undefined;
      if (laneDriver === CLAUDE_CODE_LANE_DRIVER) {
        // #910: Claude Code is told the window Muster knows for a model id it does not know (never a report or a guess).
        const declared = declaredContextWindow(withUserWindow(route.info.models.find(entry => entry.id === chosen.model), input.userContextWindow));
        try { laneEnv = await route.claudeLane!.claudeCodeEnv(chosen.model!, declared); }
        catch (error) { throw new ProviderPreDispatchError(`The router credentials could not be read: ${error instanceof Error ? error.message : String(error)}`); }
      }
      if (adapter) {
        if (previous) {
          if (busyWithBackground(previous)) throw new ProviderPreDispatchError('Background provider work must finish before switching providers.');
          previous.controller.abort();close(previous);sessions.delete(input.chat.id);
        }
        return runAdapter(route, adapter, input, resumeThread, laneDriver ? {driver: laneDriver, ...(laneSeed ? {seed: laneSeed} : {}), ...(laneEnv ? {env: laneEnv} : {})} : undefined);
      }
      if(previous && input.chat.providerThreadId && !resumeThread) {
        if(busyWithBackground(previous)) throw new ProviderPreDispatchError('Background provider work must finish before replacing a stale continuation.');
        previous.controller.abort();close(previous);sessions.delete(input.chat.id);previous=undefined;
      }
      const lifecycleSupported = beforeDispatch(() => client().CODEX_RUN_LIFECYCLE_VERSION === 1);
      if (!lifecycleSupported && !lifecycleWarned) { lifecycleWarned = true; console.warn(lifecycleDiagnostic(false)); }
      const budgetOptions = beforeDispatch(() => coreBudgetOptions(input.budgets, lifecycleSupported));
      const access = beforeDispatch(() => runAccessPolicy(input.chat, input.configOverrides));
      // Retire the prior observer before changing callbacks or mode. The core
      // normally keeps this process warm; the same chat owner remains stable.
      previous?.controller.abort();
      // Root cause of F19/F45/F55: the core caches app-servers by launch config.
      // A permission/mode/model change produces a new config, so the core spawned
      // a second app-server and resumed the SAME thread while the previous warm
      // one still held it; that first turn failed instantly. (Retry worked only
      // because the failure closed every process of this owner.) Close the stale
      // process first so exactly one app-server owns the thread.
      const model0 = input.chat.model || route.info.models[0]?.id;
      if (!model0) throw new ProviderPreDispatchError('The selected provider reports no models.');
      // F06: a model with tool search defers MCP schemas itself, so its chats keep the full browser and computer-use lists.
      if (route.info.models.find(entry => entry.id === model0)?.toolSearch === true) {
        const full = fullToolPacks(input.developerInstructions, input.configOverrides);
        if (full.overrides !== input.configOverrides || full.instructions !== input.developerInstructions) input = {...input, developerInstructions: full.instructions, configOverrides: full.overrides};
      }
      // Mirrors the core's scope key (instruction-only changes are already evicted by the core).
      const needed = [...(input.connectorsRequested ? input.connectorNames ?? [] : []), ...input.chatConnectors ?? []];
      if (input.connectorsRequested || needed.length) { const named = connectorChats.get(input.chat.id) ?? new Set<string>(); for (const name of needed) named.add(name); connectorChats.set(input.chat.id, named); }
      const namedConnectors = [...connectorChats.get(input.chat.id) ?? []];
      const connectorApps = namedConnectors.length ? connectorAppIds(namedConnectors, routeConnectorCatalog(route)) : [];
      // Context budget (#1323): app-server features Muster does not use, and connector (apps) tool schemas, which stay off until
      // this chat needs a connector and then load only the connectors it needs, with or without deferred tool search.
      const featureOverrides = [...leanCodexFeatureOverrides({toolSearch: route.info.models.find(entry => entry.id === model0)?.toolSearch, connectorsRequested: connectorChats.has(input.chat.id), policy: connectorPolicy(), apps: connectorApps}),
        ...(sandboxedRun(input.configOverrides) ? CODEX_SANDBOX_FEATURES : [])];
      // #426: the model's own window and compaction point (catalog or router listing), unless the user set them in config.toml.
      const windowOverrides = codexWindowOverrides(withUserWindow(route.info.models.find(entry => entry.id === model0), input.userContextWindow), userCompactionKeys(route.sessionsRoot ? dirname(route.sessionsRoot) : undefined), input.engineWindow);
      // #910: your window also goes into the launcher's catalog entry for a router model, or Codex clamps it to the listed one.
      const extraModels = withUserWindowEntry(route.env.MUSTER_CODEX_EXTRA_MODELS, model0, input.userContextWindow);
      const routeEnv = extraModels === route.env.MUSTER_CODEX_EXTRA_MODELS ? route.env : {...route.env, MUSTER_CODEX_EXTRA_MODELS: extraModels!};
      // #720/#776: link the person's shared configuration into Muster's own home with only the chosen plugin versions; a
      // changed choice changes the signature, so a warm session restarts on this turn.
      const ownHome = route.env.MUSTER_CODEX_SOURCE_HOME && route.env.CODEX_HOME ? {source: route.env.MUSTER_CODEX_SOURCE_HOME, home: route.env.CODEX_HOME} : undefined;
      let pluginKey: string | undefined, prepareError: unknown;
      // #147: Codex on an SSH host uses the host's own ~/.codex; Muster's local Codex home is not touched for it.
      if (ownHome && !input.remote) try { pluginKey = prepareChatCodexHome(ownHome.source, ownHome.home, {dataDir: providerDataDir(), musterSkills: musterSkillsDir()}).key; } catch (error) { prepareError = error; }
      const signature = JSON.stringify([access, model0, input.reasoningEffort ?? 'medium', input.configOverrides ?? {}, featureOverrides, windowOverrides, input.cwd, input.remote?.command ?? route.command, route.info.id, routeEnv, pluginKey ?? null]);
      if (previous && ((previous.signature !== undefined && previous.signature !== signature) || previous.stale) && !busyWithBackground(previous)) close(previous);
      if (!previous && sessions.size >= 64) {
        // Bound retained observers without evicting known background work.
        for (const [id, idle] of sessions) {
          if (idle.active || idle.stop || busyWithBackground(idle)) continue;
          idle.controller.abort(); close(idle); sessions.delete(id); break;
        }
        if (sessions.size >= 64) throw new ProviderPreDispatchError('Provider session capacity reached. Stop an existing chat before starting another.');
      }
      let finish!: () => void;
      const completed = new Promise<void>(resolve => { finish = resolve; });
      const session: OwnedSession = { owner: previous?.owner ?? `${OWNER}:${instance}:${input.chat.id}:${route.info.id}:${bindingId}`, key:key(input.chat.id,route.info.id,bindingId), providerId:route.info.id,bindingId, controller: new AbortController(), active: true, activity: false, terminalTurns: new Set(), liveTurns: previous?.liveTurns ?? new Set(), workOverflow: previous?.workOverflow, threadId: resumeThread ?? previous?.threadId, completed, finish, signature, mode: input.chat.mode };
      sessions.set(input.chat.id, session);
      // Set when bounded network reconnects give up: later callbacks from the abandoned transport are dropped.
      let networkGaveUp = false;
      const lateCancellation = () => {
        if (!session.controller.signal.aborted && !disposed && !networkGaveUp) return false;
        // Legacy core has no pre-dispatch AbortSignal. Its late client is
        // closed on first callback/settlement; new core checks signal before dispatch.
        if (sessions.get(input.chat.id) === session) close(session);
        return true;
      };
      const reconnect = networkReconnectGuard();
      // #1324: the app-server client retries a 403 "model not allowed" as a dropped connection. The first such error ends the turn instead:
      // no further request, no "Reconnecting…", and the model-access recovery rather than a sign-in prompt.
      let modelRefused: string | undefined, refuseModel!: (detail: string) => void;
      const modelStopped: Promise<ProviderResult> = new Promise<string>(resolve => { refuseModel = resolve; }).then(detail => {
        modelRefused = detail;
        networkGaveUp = true;
        session.retired = true;
        close(session);
        return {status: 'failed' as const, finalMessage: '', dispatchState: 'not-dispatched' as const, errorMessage: detail, threadId: session.threadId, turnId: session.turnId};
      });
      let networkError: string | undefined;
      const networkStopped: Promise<ProviderResult> = reconnect.failed.then(reason => {
        networkError = `${reason} Automatic reconnects stopped. Earlier work may have reached the provider; review it before retrying.`;
        networkGaveUp = true;
        session.retired = true;
        close(session);
        return {status: 'failed' as const, finalMessage: '', dispatchState: 'unknown' as const, errorMessage: networkError, threadId: session.threadId, turnId: session.turnId};
      });
      try {
        const node = providerNode();
        const commands=new Map<string,{params:Record<string,unknown>;item:Record<string,unknown>;turnId:string;output:string}>();
        const model = model0;
        const reasoning = input.reasoningEffort ?? 'medium';
        // #920: faster processing is opt-in and confirmed against this route's own account before the turn is dispatched. The
        // check never throws and never delays a turn that did not ask for Fast. Nothing here retries a dispatched turn.
        const fastModel = input.remote ? undefined : route.info.models.find(entry => entry.id === model0)?.fast;
        const fastQuery = client().queryCodexAppServer as CoverageQuery | undefined;
        const fastRoute = {providerId: route.info.id, bindingId};
        // The snapshot is read first: its age is measured against the time of the decision, after the read.
        const fastCoverage = input.fast && fastModel && !input.remote && typeof fastQuery === 'function'
          ? await fastCoverageFor({...fastRoute, command: route.command, env: {MUSTER_PROVIDER_NODE: node.node, ...node.env, ...routeEnv}, cwd: input.cwd}, fastQuery)
          : undefined;
        const fastCheck: FastDecision = input.remote && input.fast
          ? {request: false, status: 'unsupported', reason: 'Fast reads credits from a local account, so it is not used on a remote host. This message uses standard speed.'}
          : fastDecision({enabled: !!input.fast, model: fastModel, route: fastRoute, coverage: fastCoverage, now: Date.now()});
        const serviceTier = serviceTierForTurn(fastModel, fastCheck);
        if (input.fast || serviceTier !== undefined) input.onFastDecision?.(fastCheck);
        const developerInstructions = runInstructions(input.chat.mode, input.developerInstructions, true, providerAccessPolicy(input.chat).permissionMode);
        const split = splitSecretOverrides(input.configOverrides);
        const extraOverrides = Object.entries(split.args).filter(([name]) => /^[A-Za-z0-9_.-]{1,128}$/.test(name) && !/^(sandbox|approval_policy)/.test(name)).map(([name, value]) => `${name}=${JSON.stringify(value)}`);
        // #720: link the person's shared configuration into Muster's own home, and bring over a thread from before.
        if (prepareError) throw prepareError;
        if (ownHome && !input.remote) adoptCodexThread(ownHome.source, ownHome.home, resumeThread);
        const launch = {
          cwd: input.remote?.root ?? input.cwd, command: input.remote?.command ?? route.command, model, reasoning,
          env: { MUSTER_PROVIDER_NODE: node.node, ...node.env, ...routeEnv, ...(input.remote ? {} : shellAccountEnvironment(process.env)) }, transportOwner: session.owner, cacheKey: session.key,
          sandbox: access.sandbox, networkAccess: access.networkAccess, approvalPolicy: access.approvalPolicy, developerInstructions,
          ...(split.threadConfig ? { threadConfig: split.threadConfig } : {}),
          // #427: sub-agents on, defaulting to the chat's own model (which this provider serves) in every chat type.
          configOverrides: [...codexSubagentOverrides(model, reasoning), ...featureOverrides, ...windowOverrides, ...extraOverrides, `sandbox_workspace_write.network_access=${access.networkAccess}`],
        };
        // What the model produced in the current attempt: reply or thinking text, or a request (an approval, a question).
        // Accepting a turn, or the user message coming back as an item, is not output: the router refuses after both (#716).
        let produced = false;
        const observers = {
          onEvent(method:string,raw:Record<string,unknown>){
            // F06: a proxy tool call (browser_tool, computer_tool) is the real tool call for everything downstream.
            const params = unwrapPackParams(method, raw);
            const turn = params.turn as Record<string, unknown> | undefined;
            const thread = params.thread as Record<string, unknown> | undefined;
            // A parent-thread turn that starts after this run's own turn ended (or between runs) was started
            // by the app-server itself: a native goal continuation or queued follow-up. Decide before
            // session.turnId moves on to it.
            const ownTurnEnded = !!session.threadId && !!session.turnId && session.terminalTurns.has(`${session.threadId}\0${session.turnId}`);
            if (method === 'turn/started' && session.threadId && params.threadId === session.threadId && typeof turn?.id === 'string' && (!session.active || ownTurnEnded)) session.idleTurnId = turn.id;
            const routeIdle = !session.active || !!session.idleTurnId;
            // A missing parent identity must not be guessed from a child's
            // turn. Older notifications without a root source remain unknown.
            if (method === 'thread/started' && !session.threadId && typeof thread?.id === 'string' &&
                typeof thread.source === 'string' && ['cli', 'vscode', 'exec', 'appServer'].includes(thread.source)) session.threadId = thread.id;
            if (method === 'turn/started' && session.threadId && params.threadId === session.threadId && typeof turn?.id === 'string') session.turnId = turn.id;
            if (typeof turn?.id === 'string' && typeof params.threadId === 'string') {
              const identity = `${params.threadId}\0${turn.id}`;
              if (method === 'turn/started') {
                if (session.liveTurns.size < 64) session.liveTurns.add(identity);
                else session.workOverflow = true;
              }
              if (method === 'turn/completed') {
                session.liveTurns.delete(identity);
                if (session.terminalTurns.size < 64) session.terminalTurns.add(identity);
              }
            }
            const itemEvent = method.startsWith('item/');
            if (itemEvent || method === 'turn/started') session.activity = true;
            if (lateCancellation()) return;
            if (routeIdle && sessions.get(input.chat.id) === session) {
              // Between Muster runs the warm session still reports turns the app-server starts itself.
              for (const listener of idleListeners) { try { listener(input.chat.id, method, params); } catch { /* observers must not break the stream */ } }
              if (method === 'turn/completed' && params.threadId === session.threadId && turn?.id === session.idleTurnId) session.idleTurnId = undefined;
            }
            if (method === 'error' && session.active && !modelRefused && (!session.threadId || !params.threadId || params.threadId === session.threadId)) {
              const refused = providerErrorParts(params.error);
              if (modelAccessDenied(refused.statusCode, refused.text)) { refuseModel(refused.text); return; }
            }
            // The core forwards every streamed delta here first as its item/* notification, so this is the one progress signal.
            if ((itemEvent ? reconnect.armed : method === 'error') && session.active
              && (!session.threadId || !params.threadId || params.threadId === session.threadId)) {
              if (itemEvent) reconnect.progress(); else reconnect.observe(params);
            }
            if (method.startsWith('account/')) noteAccountEvent(route.info.id, bindingId, method, params);
            input.onEvent(method,params);
            const item=params.item as Record<string,unknown>|undefined;
            if(method==='item/completed'&&item?.type==='commandExecution'&&typeof item.id==='string'&&typeof params.turnId==='string'){
              if(commands.size<64)commands.set(item.id,{params,item,turnId:params.turnId,output:typeof item.aggregatedOutput==='string'?item.aggregatedOutput:''});
            }
          },
          onRequest(method: string, raw: Record<string, unknown>) {
            session.activity = true; produced = true;
            if (lateCancellation()) return Promise.resolve(undefined);
            const params = unwrapPackParams(method, raw);
            return requestWhileOwned(session.controller.signal, () => input.onRequest(method, params)).then(answer => requestReply(answer, method));
          },
        };
        // The same app-server launch and observers re-open this thread when /compact finds the idle timer closed it.
        session.reopen = {...launch, ...observers};
        const dispatch = (threadId: string | undefined, seed: string | undefined, forkFromThreadId?: string) => client().runCodexAppServer({
          ...launch, ...observers, ...(forkFromThreadId ? {forkFromThreadId} : {}),
          prompt: seed?.trim() ? `${seed.trim()}\n\nCurrent user request:\n${input.prompt}` : input.prompt,
          ...(input.images?.length ? { images: input.images } : {}),
          ...budgetOptions,
          ...(lifecycleSupported ? {
            signal: session.controller.signal,
            onThreadReady(threadId: string) { session.threadId = threadId; input.onThreadReady?.(threadId); },
            onTurnAccepted(identity: {threadId: string; turnId: string; dispatchState: 'dispatched'}) {
              session.threadId = identity.threadId; session.turnId = identity.turnId; session.activity = true;
              input.onTurnAccepted?.(identity);
            },
          } : {}),
          // #910: the core names why (a thread the app-server cannot find); an older core names nothing, and means the same.
          ...(input.onThreadReset ? { onThreadReset: (previousThreadId: string, reason?: 'missing-thread') => lateCancellation() ? undefined : input.onThreadReset?.(previousThreadId, reason ?? 'missing-thread') } : {}),
          keepAlive: true, threadId,
          ...(serviceTier !== undefined ? {serviceTier} : {}),
          // Codex keeps a turn's collaboration mode for later turns and for sub-agents spawned
          // in them. Leaving Plan must reset it explicitly, or "Execute plan" workers stay in
          // Plan mode and can only describe patches (F53).
          collaborationMode: input.chat.mode === 'plan' ? { mode: 'plan', settings: { model, reasoning_effort: reasoning } }
            : previous?.mode === 'plan' || (!previous && threadId) ? { mode: 'default', settings: { model, reasoning_effort: reasoning } } : undefined,
          onDelta(text: string) { session.activity = true; produced = true; if (!lateCancellation()) input.onDelta(text); },
          onReasoningDelta(text: string) { session.activity = true; produced = true; if (!lateCancellation()) input.onReasoning(text); },
        });
        // #716/#767: a router keeps Claude replay state only for a while and then refuses every request for that thread's
        // session ("replay state expired or is unavailable", HTTP 409), even with the same history sent as text. The turn
        // is accepted and the user message recorded first, but no output comes. Continue in a copy of the thread
        // (`thread/fork`: the full history under a new session). Only when no copy can be made, or the copy is refused
        // too, start one fresh thread seeded with a summary. Each step runs at most once.
        type Attempt = Awaited<ReturnType<typeof dispatch>>;
        const refusedBeforeOutput = (attempt: Attempt) => attempt.status === 'failed' && !produced && !commands.size
          && !session.controller.signal.aborted && !disposed && REPLAY_STATE_EXPIRED.test(attempt.errorMessage ?? '');
        const result=await Promise.race([networkStopped, modelStopped, dispatch(resumeThread, laneSeed).then(async first => {
          if (!resumeThread || !input.onThreadReset || !refusedBeforeOutput(first)) return first;
          input.onThreadReset(resumeThread, 'replay-forked');
          let copy: Attempt | undefined;
          try { copy = await dispatch(undefined, undefined, resumeThread); } catch { copy = undefined; }
          if (lateCancellation()) return copy ?? first;
          if (copy && copy.dispatchState !== 'not-dispatched' && !refusedBeforeOutput(copy)) return copy;
          const seed = input.onThreadReset(resumeThread, 'replay-expired');
          if (lateCancellation()) return copy ?? first;
          session.threadId = undefined; session.turnId = undefined;
          return dispatch(undefined, seed);
        })]);
        if(commands.size&&result.threadId&&!session.controller.signal.aborted&&!disposed){
          try{
            const response=await client().callCodexConversation(session.key,'thread/read',{threadId:result.threadId,includeTurns:false},{transportOwner:session.owner,requireOwner:true,timeoutMs:2500});
            const thread=response.thread as Record<string,unknown>|undefined;
            if(thread?.id===result.threadId&&typeof thread.path==='string'){
              const recovered=await readOwnedCommandOutputs({sessionsRoot:route.sessionsRoot,sessionPath:thread.path,threadId:result.threadId,commands:[...commands].map(([itemId,c])=>({itemId,turnId:c.turnId,output:c.output}))});
              for(const [itemId,output] of recovered){if(lateCancellation())break;const c=commands.get(itemId)!;input.onEvent('item/completed',{...c.params,item:{...c.item,aggregatedOutput:output,outputSource:'provider-session'}});}
            }
          }catch{/* Protocol output remains intact when an owned session is unavailable. */}
        }
        session.threadId = result.threadId ?? session.threadId;
        session.turnId = result.turnId ?? session.turnId;
        if (result.status === 'completed' && result.threadId && result.turnId) session.liveTurns.delete(`${result.threadId}\0${result.turnId}`);
        const terminal = !!result.threadId && !!result.turnId && session.terminalTurns.has(`${result.threadId}\0${result.turnId}`);
        // A resets-in-N-min ETA, when the provider is near capacity, is appended to an
        // admission-rejected reason so the user knows roughly when to retry instead of guessing.
        const resetEta = formatResetEta(currentProviderUsage(route.info.id, route.sessionsRoot, route.info.codex?.modelProvider));
        const recovery: ProviderRecovery | undefined = modelRefused !== undefined && !session.controller.signal.aborted ? modelAccessRecovery(route.info, model0, modelRefused)
          : networkError && !session.controller.signal.aborted ? {kind: 'failed', retryable: true, reason: networkError} : classifyProviderFailure(result, { activity: session.activity, terminal, cancelled: session.controller.signal.aborted, resetEta, provider: route.info, model: model0 });
        if (result.status === 'failed') session.retired = true;
        return { ...result, ...(networkError ? {status: 'failed' as const, errorMessage: networkError, threadId: session.threadId, turnId: session.turnId} : {}), ...(recovery?.modelAccess ? {status: 'failed' as const, errorMessage: recovery.reason} : {}), ...(session.controller.signal.aborted ? { status: 'failed' as const, errorMessage: recovery?.reason } : {}), ...(recovery ? { recovery } : {}) };
      } catch (error) {
        session.retired = true;
        close(session);
        const result: ProviderResult = { status: 'failed', finalMessage: '', errorMessage: error instanceof Error ? error.message : String(error), dispatchState: 'unknown', ...(session.threadId ? { threadId: session.threadId } : {}), ...(session.turnId ? { turnId: session.turnId } : {}) };
        if (networkError && !session.controller.signal.aborted) return {...result, errorMessage: networkError, recovery: {kind: 'failed', retryable: true, reason: networkError}};
        return { ...result, recovery: classifyProviderFailure(result, { activity: session.activity, terminal: false, cancelled: session.controller.signal.aborted, resetEta: formatResetEta(currentProviderUsage(route.info.id, route.sessionsRoot, route.info.codex?.modelProvider)), provider: route.info, model: model0 }) };
      } finally {
        reconnect.dispose();
        session.active = false;
        if (session.retired) session.controller.abort();
        if (session.controller.signal.aborted || disposed) close(session);
        if (session.retired && !session.stop && sessions.get(input.chat.id) === session) sessions.delete(input.chat.id);
        session.finish();
      }
    },
    async fastStatus({providerId, model, cwd}) {
      if (disposed) return undefined;
      const route = instances().find(instance => instance.info.id === providerId && instance.info.available);
      if (!route) return undefined;
      const tier = route.info.models.find(entry => entry.id === model)?.fast;
      const bindingId = route.info.bindingId ?? route.info.id, routeKey = {providerId: route.info.id, bindingId};
      let coverage;
      const query = tier ? client().queryCodexAppServer as CoverageQuery | undefined : undefined;
      if (tier && typeof query === 'function') {
        const node = providerNode();
        coverage = await fastCoverageFor({...routeKey, command: route.command, env: {MUSTER_PROVIDER_NODE: node.node, ...node.env, ...route.env}, cwd}, query);
      }
      return fastReport({model: tier, route: routeKey, coverage, now: Date.now()});
    },
    nativeThread(id) {
      const session = sessions.get(id);
      if (disposed || !core || !session?.threadId || session.retired || session.controller.signal.aborted || session.stop) return undefined;
      return {threadId: session.threadId, providerId: session.providerId, bindingId: session.bindingId};
    },
    async nativeCall(id, method, params, timeoutMs = 15_000) {
      const session = sessions.get(id);
      if (disposed || !core || !session?.threadId || session.retired || session.controller.signal.aborted || session.stop) throw new NativeUnavailableError();
      try { return await core.callCodexConversation(session.key, method, params, {transportOwner: session.owner, requireOwner: true, timeoutMs}); }
      catch (error) {
        if (error instanceof Error && /no live app-server owner/i.test(error.message)) throw new NativeUnavailableError();
        throw error;
      }
    },
    async nativeQuery(method, params, timeoutMs = 15_000) {
      const route = instances().find(entry => !entry.adapter && entry.info.available);
      const query = client().queryCodexAppServer;
      if (disposed || !route || typeof query !== 'function') throw new NativeUnavailableError('No Codex app-server route is available.');
      return query(method, params, {command: route.command, timeoutMs});
    },
    onIdleEvent(listener) { idleListeners.add(listener); return () => { idleListeners.delete(listener); }; },
    hasActiveWork(id) { const session=sessions.get(id); return adapterRuns.has(id) || (!!session && (session.active || !!session.stop || busyWithBackground(session))); },
    async release(id) {
      if(adapterRuns.has(id))throw new Error('Wait for this chat to finish before switching providers.');
      const session=sessions.get(id);if(!session)return;
      if(session.active || session.stop || busyWithBackground(session))throw new Error('Wait for this chat and its background agents before switching providers.');
      session.controller.abort();close(session);sessions.delete(id);
    },
    async steer(id, text, options) {
      const opening = {refused:'The provider is not ready for input yet.', retryable:true};
      // Adapter runs (Claude Code…) that accept mid-turn messages steer through their own channel.
      const adapterRun = adapterRuns.get(id);
      if (adapterRun) {
        // A route can be running before it has opened stdin. Wait for registration only,
        // never retry a write or redirect an old message to a replacement turn.
        const {signal} = adapterRun.controller;
        if (!adapterRun.steer && !signal.aborted && !disposed) {
          await new Promise<void>(resolve => {
            const done = () => {
              clearTimeout(timer);
              signal.removeEventListener('abort', done);
              adapterRun.inputReady?.delete(done);
              resolve();
            };
            const timer = setTimeout(done, 1200);
            (adapterRun.inputReady ??= new Set()).add(done);
            signal.addEventListener('abort', done, {once:true});
          });
        }
        if (disposed || signal.aborted || adapterRuns.get(id) !== adapterRun) return {refused: NO_MID_RUN_STEER};
        if (!adapterRun.steer) return options?.requireConfirmation ? opening : {refused: NO_MID_RUN_STEER};
        if (options?.canSend && !options.canSend()) return false;
        return adapterRun.steer(text);
      }
      const session = sessions.get(id);
      if (!session && options?.requireConfirmation && !disposed) return opening;
      if (disposed || !session || session.stop || session.controller.signal.aborted || !core) return false;
      // The active-turn fallback may try multiple writers and swallow transport errors.
      // A tracked delivery needs an acknowledgment from this exact turn.
      const confirm = options?.requireConfirmation;
      // #839: between Muster's runs the app-server may run a parent turn of its own (a sub-agent reporting back, a native
      // queued or goal turn). The chat shows it as running, and it takes a steer like Muster's own turn.
      const turnId = session.active ? session.turnId : session.idleTurnId;
      if (confirm && !session.active) return opening;
      if (!session.active && !turnId) return false;
      if (confirm && (!session.threadId || !turnId)) return opening;
      // Codex `turn/steer` always names the turn it expects, so a steer never lands in a newer turn.
      let failure: unknown;
      if (session.threadId && turnId) {
        try {
          await core.callCodexConversation(session.key, 'turn/steer', {threadId: session.threadId, expectedTurnId: turnId, input: [{type: 'text', text}]}, {transportOwner: session.owner, requireOwner: true, timeoutMs: 15_000});
          return true;
        } catch (error) {
          const verdict = steerFailure(error);
          if (confirm) {
            if (typeof verdict === 'object') return verdict;
            if (error instanceof Error && /^(?:No live app-server owner for conversation |no active turn to steer\.?$)/i.test(error.message)) return opening;
            if (error instanceof Error && /^expected active turn id /i.test(error.message)) return steerRefusal(error);
            throw error;
          }
          // Possibly accepted already: never resend it, and never let the caller queue it as well.
          if (verdict === 'uncertain') return true;
          if (verdict !== 'retry') return verdict;
          // Mismatch or transport trouble: retry once against the core's own view of the active turn.
          failure = error;
        }
      }
      // Return a refusal so the composer can explain why the draft is still there.
      if (!core.steerActiveCodexTurn) return failure === undefined ? false : steerRefusal(failure);
      try {
        if ((await core.steerActiveCodexTurn(text, session.owner, session.key)) === true) return true;
        return failure === undefined ? false : steerRefusal(failure);
      } catch (error) {
        const verdict = steerFailure(error);
        if (verdict === 'uncertain') return true;
        return verdict === 'retry' ? steerRefusal(error) : verdict;
      }
    },
    async compact(id) {
      const session = sessions.get(id);
      if (disposed || !core || !session?.threadId || session.retired || session.controller.signal.aborted) throw new Error(NO_LIVE_SESSION);
      if (session.active || session.stop) throw new Error('Wait for the current run to finish before compacting.');
      // The idle timer closed this chat's app-server: resume the thread on a fresh one and compact natively there.
      if (session.reopen && typeof core.openCodexConversation === 'function' && core.hasLiveCodexConversation?.(session.key, session.owner) === false) {
        try { await core.openCodexConversation({...session.reopen, threadId: session.threadId, keepAlive: true}); }
        catch { throw new Error(NO_LIVE_SESSION); }
      }
      try { await core.callCodexConversation(session.key, 'thread/compact/start', {threadId: session.threadId}, {transportOwner: session.owner, requireOwner: true, timeoutMs: 30_000}); }
      catch (error) {
        if (error instanceof Error && /no live app-server owner/i.test(error.message)) throw new Error(NO_LIVE_SESSION);
        throw error;
      }
    },
    async stop(id) {
      const owned = adapterRuns.get(id);
      if (owned) { owned.controller.abort(); await owned.completed; return true; }
      const session = sessions.get(id);
      // A turn the app-server started itself (native goal or queue) is interrupted natively; the session stays warm.
      if (session && core && !session.active && !session.stop && session.threadId && session.idleTurnId) {
        try {
          await core.callCodexConversation(session.key, 'turn/interrupt', {threadId: session.threadId, turnId: session.idleTurnId}, {transportOwner: session.owner, requireOwner: true, timeoutMs: STOP_GRACE_MS});
          return true;
        } catch { /* fall through to closing the owned session */ }
      }
      return session ? cancel(id, session) : false;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const owned of adapterRuns.values()) owned.controller.abort();
      for (const [id, session] of sessions) { void cancel(id, session); close(session); }
    },
  };
}

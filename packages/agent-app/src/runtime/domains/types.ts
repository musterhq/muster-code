/** The seam later waves build on: each domain gets this context and returns command handlers. */
import type { DatabaseSync } from 'node:sqlite';
import type { AgentEvent, Chat, ChatStatus, Commands, Folder, Project, ProviderInfo } from '../../shared/protocol.ts';
import type { CoordinatorProposal } from '../../shared/domains/projects-protocol.ts';
import type { AgentStore } from '../store.ts';
import type { NativeThreadBridge } from '../codex-native.ts';

export type ReasoningEffort = 'low' | 'medium' | 'high' | 'xhigh';
/** `data`: small, already-redacted facts about what joined the run, copied onto the run's context-sources notice. */
export interface PromptContribution { label: string; text: string; data?: Record<string, unknown> }
export type PromptContributor = (input: { chat: Chat; folder?: Folder; project?: Project; prompt: string; signal: AbortSignal }) => Promise<PromptContribution | null>;
export interface RunOptions { reasoningEffort?: ReasoningEffort; configOverrides?: Record<string, unknown>; developerInstructions?: string;
  /** Notes for this turn only (a goal's token budget). Sent with the message, so a per-turn change never alters the
   *  developer instructions that key the warm app-server. */
  turnContext?: string;
  /** The domain follows up itself when the run ends after a tool call without a reply (a task run's comment backstop),
   *  so the chat does not also ask the agent to finish. */
  ownsSilentEnd?: boolean }
export type RunOptionsContributor = (chat: Chat) => Promise<RunOptions | null>;
export interface RunStarted { chat: Chat; runId: string; cwd: string }
/** `quit`: Muster is closing under this run (not a Stop); the run's owner records it at the next start. */
export interface RunSettled { chat: Chat; runId: string; status: ChatStatus; quit?: boolean }
/** A raw provider event for a chat's run (token usage, compaction, items). Observers must not throw or block. */
export interface ProviderEventInfo { chat: Chat; method: string; params: Record<string, unknown> }
export interface ChatDefaults { providerId?: string; model?: string; effort?: ReasoningEffort; mode?: Chat['mode']; permissionMode?: Chat['permissionMode'] }
export type ChatDefaultsResolver = (input: { folderId?: string; projectId?: string }) => ChatDefaults | undefined;
/** A domain command that completed without throwing. Observers must not throw or block. */
export interface CommandCompleted { command: string; input: Record<string, unknown>; output: unknown }
/** #654: a chat is about to be deleted (still in the store) or was just archived. */
export interface ChatRemoval { chat: Chat; kind: 'delete' | 'archive' }
/** #147: answers a file or Git command for an `ssh://` folder instead of the local implementation. */
export type RemoteFolderRouter = (command: string, input: Record<string, unknown>, folder: Folder) => Promise<unknown>;
/** #147 phase 2: a chat's run on the SSH host of its folder, prepared before the run starts. */
export interface RemoteAgentRun {
  /** What the provider gets: the host, the folder there and the command that starts the route's CLI there. */
  run: { host: string; root: string; command: string };
  /** The run's Muster tool servers become the relay on the host (per-run token); local-only servers are left out. */
  tools(overrides: Record<string, unknown> | undefined, chatId: string): { overrides: Record<string, unknown>; dropped: string[]; close(): void };
  /** A line for the agent's instructions: where it runs and which of Muster's tools it lacks there. */
  note: string;
  /** How the CLI signs in for this run, for the chat's notice: the host's own login, or the person's key passed by Muster. */
  signIn: string;
  /** A failed run's message in plain words (the CLI's sign-in on the host), or undefined to keep the provider's. */
  failure(message: string): string | undefined;
  /** The connection to the host dropped while the run was going. */
  dropped(): boolean;
  dispose(): void;
}
/** Rejects with a sentence when the route cannot run on the host (an API route, the CLI missing there, the host unreachable). */
export type RemoteAgentResolver = (input: { chat: Chat; folder: Folder; provider: ProviderInfo }) => Promise<RemoteAgentRun>;
/** #44: an approval or question card opened (pending) or was closed (settled) in a chat. Observers must not throw or block. */
export interface AttentionChange { chatId: string; itemId: string; state: 'pending' | 'settled' }
export type RunEnvironmentResolver = (chat: Chat, defaultCwd: string) => Promise<{ cwd: string }>;
/** G13: a per-agent tool policy decision for an approval request. null: no rule applies and the usual flow decides. */
export type ToolPolicyResolver = (chat: Chat, method: string, params: Record<string, unknown>) => { effect: 'allow' | 'ask' | 'deny'; message: string } | null;

/** Handoff 1222: the run now working in a chat was started without a person present (a schedule, a watcher, a webhook or a
 *  connector event). `outsideText` is true when text from outside started it, so risky tool calls always need a person.
 *  `approvalMs` is how long an approval or question it raises may wait before the run is cancelled. */
/** `resumedFrom`: this run re-runs the event of that earlier run, whose approval (restored after a restart) the owner granted (#1294). */
export interface UnattendedRun { automationId: string; automationRunId: string; outsideText: boolean; approvalMs: number; resumedFrom?: string }
export type UnattendedResolver = (chatId: string) => UnattendedRun | null;
/** An approval or question of an unattended run timed out. Observers record why the run was cancelled; they must not throw. */
export interface UnattendedExpired { chatId: string; itemId: string; minutes: number }
/** #1294: the owner approved a card an unattended run raised before Muster restarted. The run itself ended with the old process, so
 *  the automation runs its event again, once. Observers must not throw. */
export interface UnattendedApproved { chatId: string; itemId: string; automationRunId: string }

/** #906: a run that stopped because the person took control of its computer or browser. It waits, like an approval, until
 *  they hand control back (the run carries on in its chat) or the same attention window runs out (the run ends). */
export interface TakeoverPause { chatId: string; itemId: string; expiresAt: string }
/** The service pauses and resumes runs; the computer domain calls it when the lease refuses a call and on Hand back. */
export interface TakeoverControl {
  /** Pauses the chat's run while the person holds a Take control they pressed; null when there is nothing to pause. */
  pause(chatId: string): Promise<TakeoverPause | null>;
  /** Hand back: a paused run carries on. False when the chat had no paused run. */
  resume(chatId: string): boolean;
  paused(chatId: string): TakeoverPause | null;
}
/** A paused run changed: `paused`, carried on after Hand back (`resumed`), or ended because the wait ran out (`expired`, with why). */
export interface TakeoverChange { chatId: string; state: 'paused' | 'resumed' | 'expired'; reason?: string }

/** A worktree made for one automated run: its folder (linked to the project) and how to take it back when nothing ran in it. */
export interface AutomatedWorktree { folderId: string; undo(): Promise<void> }
export type AutomatedWorktreeResolver = (projectId: string, taskId: string) => Promise<AutomatedWorktree | null>;
/** The brief of a server task's history for a run of it in `folder` (#434); null for a task that did not come from a server. */
export type TaskHistoryBriefResolver = (input: { projectId: string; taskId: string; folder: { id: string; path: string } | null }) => Promise<string | null>;

/** What the lead of a project stored on Muster Server is told: `rules` (who can do the work and how to propose it) and `board` (requests, results, tickets). */
export interface CoordinatorBrief { rules: string; board: string }
/** null: the project's tasks are this runtime's own. Rejects when the server's board cannot be read. */
export type CoordinatorBriefResolver = (projectId: string) => Promise<CoordinatorBrief | null>;
/** Records an approved proposal whose tickets the server has already created: its goal and decisions, then the applied mark, once. */
export type ProposalSettler = (input: { projectId: string; key: string; goal?: string; decisions: { title: string; rationale: string; scope: string }[]; changes: number }) => CoordinatorProposal;

/** The add and on hooks return an unsubscribe function; the set hooks replace a single resolver (undefined clears it). */
export interface DomainHooks {
  addPromptContributor(fn: PromptContributor): () => void;
  addRunOptionsContributor(fn: RunOptionsContributor): () => void;
  onRunStarted(fn: (run: RunStarted) => Promise<void> | void): () => void;
  onRunSettled(fn: (run: RunSettled) => Promise<void> | void): () => void;
  /** Awaited (bounded) before the service answers a run's tool request, so a run-start capture finishes before the run can change files. */
  onBeforeChange?(fn: (chatId: string) => Promise<void> | void): () => void;
  onProviderEvent(fn: (event: ProviderEventInfo) => void): () => void;
  setChatDefaults(fn: ChatDefaultsResolver | undefined): void;
  setRunEnvironmentResolver(fn: RunEnvironmentResolver | undefined): void;
  /** #668: the user's own context window for a model (Settings › Models), read by Muster's compaction trigger. */
  setContextWindowResolver?(fn: ((providerId: string, model: string) => number | undefined) | undefined): void;
  /** Replaces the single tool-policy resolver (undefined clears it). Optional so bare test contexts need not provide it. */
  /** Last synchronous check before dispatch. Unlike observers, a failed check must stop the attempt. */
  setProjectSteerGuard?(fn: ((chat:Chat,message:string)=>boolean) | undefined): void;
  setProjectDelivery?(fn: ((chat:Chat,runId:string)=>string|undefined) | undefined): void;
  setToolPolicy?(fn: ToolPolicyResolver | undefined): void;
  /** Replaces the resolver of the git identity a Git-tab commit in a folder carries (an agent's task worktree). */
  setCommitIdentity?(fn: ((folderId: string) => { name: string; email: string } | null) | undefined): void;
  /** Records that a folder is the linked worktree Muster made for a task, the only kind of folder a Git-tab commit may carry an agent identity in. */
  setTaskWorktreeRecorder?(fn: ((projectId: string, taskId: string, folderId: string) => void) | undefined): void;
  noteTaskWorktree?(projectId: string, taskId: string, folderId: string): void;
  /** Replaces the single resolver of the worktree an automated run (the scheduler, a wake) of an imported project's task works in (undefined clears it). It resolves to null for a project that is not imported. */
  setAutomatedWorktree?(fn: AutomatedWorktreeResolver | undefined): void;
  /** The worktree an automated run of this task must use, made (or reused) on demand; null when the task may use its project's own folder. Rejects when the worktree cannot be made: the run must not fall back to the checkout. */
  automatedWorktree?(projectId: string, taskId: string): Promise<AutomatedWorktree | null>;
  /** Replaces the single resolver of an imported task's history brief (undefined clears it). */
  setTaskHistoryBrief?(fn: TaskHistoryBriefResolver | undefined): void;
  /** What a run of an imported task is told about the task's history on the server; null when there is none. Never throws. */
  taskHistoryBrief?(input: Parameters<TaskHistoryBriefResolver>[0]): Promise<string | null>;
  /** Replaces the single resolver of a server-stored project's lead brief (undefined clears it). Set only by Muster Server. */
  setCoordinatorBrief?(fn: CoordinatorBriefResolver | undefined): void;
  coordinatorBrief?: CoordinatorBriefResolver;
  /** The Projects domain offers this; only the hosted server's own code calls it, never a command. */
  setProposalSettler?(fn: ProposalSettler | undefined): void;
  settleProposal?: ProposalSettler;
  /** The identity a commit in this folder carries, or null. Never throws. */
  commitIdentity?(folderId: string): { name: string; email: string } | null;
  /** Observes successful domain commands (e.g. Projects logging memory and environment writes to activity). Optional so bare test contexts need not provide it. */
  onCommand?(fn: (event: CommandCompleted) => void): () => void;
  /** #654: release what a chat owns. On 'delete' a throw keeps the chat (its message is shown); 'archive' never fails the archive. Optional so bare test contexts need not provide it. */
  onChatRemoval?(fn: (event: ChatRemoval) => Promise<void> | void): () => void;
  /** #147: the single handler of file and Git commands for a folder on an SSH host (undefined clears it). */
  setRemoteFolderRouter?(fn: RemoteFolderRouter | undefined): void;
  /** #147 phase 2: prepares a chat's run on its folder's SSH host. */
  setRemoteAgentResolver?(fn: RemoteAgentResolver | undefined): void;
  /** Handoff 1222: the single resolver that says whether a chat's current run is unattended (undefined clears it). */
  setUnattendedResolver?(fn: UnattendedResolver | undefined): void;
  /** #1299: the single resolver of the monthly-budget stop in force for a Project (the Projects domain sets it; undefined clears it). */
  setProjectBudgetStop?(fn: ((projectId: string) => Promise<string | null>) | undefined): void;
  /** #1299: why the Project's budget stop refuses a new run right now, or null. An unreadable spend, or no resolver, never blocks work. */
  projectBudgetStop?(projectId: string): Promise<string | null>;
  /** An automation run a restart cut short: its chat is never continued automatically after the restart (undefined clears it). */
  setRestartHoldResolver?(fn: ((chatId: string) => boolean) | undefined): void;
  /** Handoff 1222: an unattended run's approval or question expired and the run is being cancelled. */
  onUnattendedExpired?(fn: (event: UnattendedExpired) => void): () => void;
  /** #1294: a restored unattended approval was granted; the automation re-runs the event that was waiting on it. */
  onUnattendedApproved?(fn: (event: UnattendedApproved) => void): () => void;
  /** #906: the service's takeover pauses; undefined in bare test contexts and before the service set it. */
  takeover?(): TakeoverControl | undefined;
  setTakeover?(control: TakeoverControl | undefined): void;
  /** #906: a run paused for a takeover, carried on, or ended because the wait ran out. */
  onTakeover?(fn: (event: TakeoverChange) => void): () => void;
  /** #44: approval and question cards opening and closing (a delegating chat mirrors its children's). Optional so bare test contexts need not provide it. */
  onAttention?(fn: (event: AttentionChange) => void): () => void;
  /** #44: replaces the single resolver of extra data a sent message's transcript row carries, by request id (a delegation
   *  report is shown as a notice, not as the user's words). Optional so bare test contexts need not provide it. */
  setSendData?(fn: ((chatId: string, requestId: string) => Record<string, unknown> | undefined) | undefined): void;
  /** #1371: adds a resolver beside the one above (a wait report carries its origin); returns its removal. Optional so bare
   *  test contexts need not provide it. */
  addSendData?(fn: (chatId: string, requestId: string) => Record<string, unknown> | undefined): () => void;
  /** #326: every event the runtime emits (the phone link forwards chat changes). Observers must not throw or block. Optional so bare test contexts need not provide it. */
  onAgentEvent?(fn: (event: AgentEvent) => void): () => void;
}

export interface DomainContext {
  /** Server only, resolved from the signed-in principal, never from command input. */
  memoryAccess?: () => { account: string; engine: 'auto' | 'local' | 'hindsight' | 'off'; projectId?: string; team?: string; valid?(chatId?: string, projectId?: string): Promise<boolean> };
  dataDir: string;
  store: AgentStore;
  db(): DatabaseSync;
  emit(event: AgentEvent): void;
  emitSnapshot(): void;
  folderFor(id: string): Folder;
  invoke<K extends keyof Commands>(command: K, input: Commands[K]['input']): Promise<Commands[K]['output']>;
  hooks: DomainHooks;
  /** Runnable providers (sync, no discovery) and the built-in model new chats fall back to. Absent in bare test contexts. */
  modelCatalog?(): { providers: ProviderInfo[]; builtin: { providerId: string; model: string } };
  /** Settles once the first provider probe has (or a short grace period has passed); instant afterwards. */
  modelCatalogReady?(): Promise<void>;
  /** Settles when every provider check has finished, however long that takes (no grace period). */
  providersSettled?(): Promise<void>;
  /** Codex app-server native thread APIs (goals, queue, projects) behind a capability probe. Absent in bare test contexts. */
  native?: NativeThreadBridge;
  /** #844: whether an MCP app's own tool call may run: the chat's access level, the Project tool rules and, when needed, the
   *  approval card (waits for the answer). Absent in bare test contexts, where only read-only tools run. */
  appToolApproval?(chatId: string, request: { server: string; tool: string; arguments: Record<string, unknown>; readOnly: boolean; app: string }): Promise<{ allowed: true } | { allowed: false; reason: string }>;
}

/** #1266: set on a domain's own chat.create input to fix the new chat's id. A symbol, so no IPC caller can set it. */
export const CHAT_CREATE_ID: unique symbol = Symbol('muster.chatCreateId');
export type DomainHandler = (input: Record<string, unknown>) => unknown;
/** SBX-13: sleep/wake, fanned out by the runtime's power coordinator (see power-events.ts). */
export type DomainPowerEvent = { state: 'suspend'; at: number } | { state: 'resume'; at: number; sleptMs: number; suspendedAt: number | null };
export interface DomainModule { handlers: Record<string, DomainHandler>;
  /** Reads the service itself makes (snapshots); never reachable as protocol commands. */
  internal?: Record<string, DomainHandler>; dispose?(): void | Promise<void>; power?(event: DomainPowerEvent): void | Promise<void> }
export type DomainFactory = (context: DomainContext) => DomainModule;

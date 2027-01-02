/**
 * Paperclip in Muster (#115). One app, one sidebar: Muster's own Projects and, when Settings › Integrations links a
 * Paperclip (this Mac, or a custom URL with a board API token), that server's projects appear beside them, tagged
 * "Paperclip", with their tasks as chats. Everything here is normalised so the UI never branches on where a row came from
 * beyond its `source` tag:
 * - `local`: Muster's own Projects data (project tasks and attempts, members, mailbox, schedulers, the turn ledger).
 * - `paperclip`: the linked server. The runtime talks to it; the token lives in the encrypted secret store and never
 *   reaches the renderer.
 */
import type { CostsReport } from './insight-protocol.ts';
import type { MemoryConnection, MemoryRecord } from './memory-protocol.ts';
import type { DocumentPreview, TimelineItem, WorkbookPreview } from '../protocol.ts';
import type { Interaction, Suggestion } from './agent-tools-protocol.ts';
import type { ExecutionPolicy, RunMeta, SecretProposal, TaskMonitor, TaskStageState, Watchdog } from './project-governance-protocol.ts';
import type { TaskLabel, TaskPrSummary } from './work-protocol.ts';

export type PaperclipMode = 'off' | 'local' | 'custom';
/** Which server is behind a connection: our own packages/server, a Paperclip instance (shown only as "Paperclip-compatible" in connection details), or a Multica server (signs in with a personal access token). */
export type ServerBackendKind = 'paperclip' | 'muster-server' | 'multica';
export type ServerSignInMethod = 'password' | 'browser';
export const PAPERCLIP_LOCAL_URL = 'http://127.0.0.1:3100';
export type WorkspaceSource = 'paperclip' | 'local';

/** The token never reaches the renderer: only whether one is stored. */
export interface PaperclipConfigView {
  mode: PaperclipMode; baseUrl: string; hasToken: boolean; secureStorage: boolean; companyId: string | null;
  /** Which server in Settings › Integrations this is, and its name (#803). Null while no server is in the list. */
  serverId?: string | null; serverName?: string | null;
  /** Detected from the URL; null until it has been. */
  backend?: ServerBackendKind | null;
  /** "Paperclip-compatible" when the backend is a Paperclip instance: the one place that word is allowed to appear (connection details). */
  compatibility?: string | null;
  /** Who a Muster Server token signs in as, from the server's own answer. */
  user?: { username: string; displayName: string; role: string } | null;
  serverVersion?: string | null; connectedAt?: string | null;
  /** Who a browser-approval sign-in signed this Mac in as (null for a pasted token or a password sign-in, or when signed out). */
  signedIn?: { name: string | null; email: string | null } | null;
  /** Why a sign-in ended on its own ("Signed out by Muster Server — sign in again."), until the next sign-in. */
  signInNotice?: string | null;
  /** How updates reach this Mac right now: `socket` (instant), `poll` (every 15 s while a screen that shows them is open), `off`. */
  live?: LiveChannel;
  /** The hosted-server browser session behind instant updates: `active`, `expired` (Reconnect for live updates), or `none`. */
  session?: 'none' | 'active' | 'expired';
  /** A browser sign-in whose session is missing or expired: updates are polling and a quiet Reconnect is offered. */
  reconnect?: boolean;
  /** How people can sign in to this kind of server (empty: API token only). */
  signIn?: ServerSignInMethod[];
}
/** Browser-approval sign-in (#285): the server's own approval page. The key and the challenge secret never reach the renderer. */
export interface PaperclipSignInState {
  phase: 'idle' | 'waiting' | 'signed-in' | 'expired' | 'cancelled' | 'failed';
  baseUrl?: string;
  /** While waiting: the page to open in the system browser (`link.open`). */
  approvalUrl?: string;
  expiresAt?: string;
  message?: string;
  user?: { name: string | null; email: string | null };
}
/** `token`: omitted keeps the stored one, '' removes it. */
/** `serverId`: which server in the list to set (`'new'` adds one, or reuses the one already at that address). Without it: the server that feeds Projects. */
export interface PaperclipConfigInput { mode: PaperclipMode; baseUrl?: string; token?: string; companyId?: string | null; backend?: ServerBackendKind; serverId?: string }
export interface PaperclipTestResult {
  ok: boolean; stage: 'config' | 'network' | 'auth' | 'service' | 'ok'; message: string; latencyMs?: number;
  version?: string; deploymentMode?: string; companies?: WorkspaceCompany[];
  /** A heads-up that does not stop the test: a token that would travel over plain http to another machine. */
  warning?: string;
  /** What the probe found at the URL, and the address it settled on (a server on this Mac may be on either port). */
  backend?: ServerBackendKind; compatibility?: string | null; signIn?: ServerSignInMethod[]; baseUrl?: string;
}

export type WorkspaceStatus = 'backlog' | 'todo' | 'in_progress' | 'in_review' | 'blocked' | 'done' | 'cancelled';
export const WORKSPACE_STATUSES: readonly WorkspaceStatus[] = ['backlog', 'todo', 'in_progress', 'in_review', 'blocked', 'done', 'cancelled'];
export const STATUS_LABEL: Record<WorkspaceStatus, string> = { backlog: 'Backlog', todo: 'Todo', in_progress: 'In Progress', in_review: 'In Review', blocked: 'Blocked', done: 'Done', cancelled: 'Cancelled' };
export type WorkspacePriority = 'critical' | 'high' | 'medium' | 'low';
export const WORKSPACE_PRIORITIES: readonly WorkspacePriority[] = ['critical', 'high', 'medium', 'low'];
export const PRIORITY_NAME: Record<WorkspacePriority, string> = { critical: 'Critical', high: 'High', medium: 'Medium', low: 'Low' };

export interface WorkspaceCompany { id: string; name: string; prefix: string }
/** A person (human member) of the linked org: assignable, taggable. `me` marks the signed-in person. */
export interface WorkspacePerson { id: string; name: string; me?: boolean }
export interface WorkspaceTask {
  id: string; key: string; title: string; status: WorkspaceStatus; priority: WorkspacePriority; source: WorkspaceSource;
  projectId: string | null; parentId: string | null; goalId: string | null;
  assigneeId: string | null; assigneeLabel: string | null;
  createdAt: string; updatedAt: string; startedAt: string | null; completedAt: string | null;
  /** An agent run is working on it right now. */
  live: boolean;
  blockedByIds: string[];
  /** Who opened it (board, an agent, you). */
  origin: string | null;
  /** Hidden from lists (Hide task). Open it by key or from its parent. */
  hidden?: boolean;
  /** Under an active hold (paused or cancelled with its parent). */
  held?: boolean;
  /** Labels: Muster's own (with an id) or Paperclip's (name and colour), and the state of pull requests linked to a Muster task. */
  labels?: { id?: string; name: string; color: string | null }[];
  pr?: TaskPrSummary | null;
  /** An imported task whose issue no longer exists in Paperclip (cancelled here, kept for the record). */
  removedInPaperclip?: boolean;
  /** A ticket on a hosted Muster Server (a worker does it): the desktop-only controls (Delegate, status, labels, goal, services) do not apply to it. */
  hosted?: boolean;
  /** The server's own people fields (ids, never names): who the task is assigned to, who is accountable for it, who opened it. The sidebar,
   *  My work and the Inbox compare these with the signed-in person's id; they never guess from a label. */
  assigneeUserId?: string | null; responsibleUserId?: string | null; createdByUserId?: string | null; createdByAgentId?: string | null;
}
export type AgentState = 'active' | 'idle' | 'running' | 'paused' | 'error' | 'pending' | 'terminated';
export interface WorkspaceAgent {
  avatar?:string;
  id: string; name: string; role: string; title: string | null; model: string | null; adapter: string | null; source: WorkspaceSource;
  status: AgentState; reportsTo: string | null; lastActiveAt: string | null; error: string | null;
  /** What the agent is for, in a sentence or two (Paperclip `capabilities`, a Muster project's goal). */
  capabilities: string | null;
  /** Muster agents pause through their Project's scheduler; Paperclip agents pause one by one. */
  pausable: boolean;
  /** A Muster Roster member: the project it belongs to, its member id, runner and instructions. */
  projectId?: string | null; memberId?: string | null; runner?: { providerId: string; model: string } | null; instructions?: string;
  /** Star and hide (G35): Roster lists put starred agents first and fold hidden ones away. */
  starred?: boolean; hidden?: boolean;
  /** The skills the org gave the agent (names only; no credentials). */
  skills?: string[];
}
export interface WorkspaceProject {
  id: string; name: string; status: string; description: string; source: WorkspaceSource;
  /** Normalised git remote (`github.com/org/repo`) when the project names one. Memory recall keys on it. */
  repo: string | null; cwd: string | null; taskCount: number; openCount: number; paused: boolean;
  /** The Muster memory bank this project's work recalls from (matched by repository), and how many notes it holds. */
  memory: { label: string; count: number } | null;
  /** The target date (`YYYY-MM-DD`) of a Muster project, and whether it is starred or hidden in lists (Wave 2). */
  targetDate?: string | null; starred?: boolean; hidden?: boolean;
  /** The Paperclip org (company) this project belongs to: a linked Paperclip project, or one imported from it. Muster-made projects have none. */
  org?: string | null;
  /** An imported project whose name or goal you changed here: a later import keeps your version. */
  editedHere?: boolean;
}
export type RunState = 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled' | 'timed_out' | 'interrupted';
export interface WorkspaceRun {
  id: string; agentId: string | null; taskId: string | null; status: RunState; trigger: string | null; source: WorkspaceSource;
  createdAt: string; startedAt: string | null; finishedAt: string | null; error: string | null; cancellable: boolean;
  /** Muster runs open their chat. */
  chatId?: string;
}
export type InboxKind = 'review' | 'blocked' | 'approval' | 'question' | 'failed_run' | 'agent_error' | 'mention' | 'mail' | 'budget' | 'checkout' | 'other';
/** `group` is the project it belongs to (the Inbox groups by it); `source` says whether it came from Paperclip or Muster. */
/** `chatIds`: a Muster task's run chats. The Inbox lists and counts the task, not those chats again. */
export interface WorkspaceInboxItem { /** Live local request, distinct from a server approval. */ requestId?:string; id: string; kind: InboxKind; /** The org (company) a server item belongs to, so one Inbox over several orgs can tag each row. */ org?: { id: string; name: string }; /** A Paperclip approval this row stands for: decided from the row. */ approvalId?: string; approvalVerbs?: ApprovalDecision[]; /** A check-out of this Mac that has sat idle for days: the row offers Hand back, Release and Keep (`taskId` is the task). */ checkout?: { days: number }; title: string; why: string; severity: 'critical' | 'high' | 'medium' | 'low'; at: string; taskId: string | null; agentId: string | null; runId: string | null; group?: string; source?: WorkspaceSource; projectId?: string | null; chatIds?: string[]; /** Listed by the server's own attention feed, which already limits it to what the signed-in board user may act on. */ scoped?: boolean }
export interface WorkspaceGoal { id: string; title: string; status: string; level: string | null; parentId?: string | null; ownerAgentId?: string | null }
/** A Paperclip approval waiting on the board (a hire, a CEO strategy, a budget override, a board request). Decided only by you. */
export interface WorkspaceApproval {
  id: string; type: string; status: 'pending' | 'revision_requested'; title: string; detail: string;
  requestedBy: string | null; agentId: string | null; issueIds: string[]; at: string;
  /** The decisions Paperclip offers for it. */
  verbs: ApprovalDecision[];
}
export type ApprovalDecision = 'approve' | 'reject' | 'request_revision';
export type LiveChannel = 'socket' | 'poll' | 'events' | 'off';
/** The linked Paperclip as the snapshot saw it. `stale`: the last read failed; `cached` then says whether its rows are the
 *  last good copy (true) or missing because nothing was read yet (false). */
export interface PaperclipLink { origin: string; /** What the linked server is: a Multica server is named Multica on screen, the others Muster Server. */ kind?: ServerBackendKind | null; company: WorkspaceCompany | null; companies: WorkspaceCompany[]; live: LiveChannel; stale?: string; cached?: boolean; /** Offer "Reconnect for live updates" (a browser sign-in whose session ended), and where to reconnect. */ reconnect?: boolean; baseUrl?: string }
export interface WorkspaceSnapshot {
  paperclip: PaperclipLink | null;
  tasks: WorkspaceTask[]; agents: WorkspaceAgent[]; projects: WorkspaceProject[]; goals: WorkspaceGoal[];
  runs: WorkspaceRun[]; inbox: WorkspaceInboxItem[];
  /** The linked Paperclip's pending approvals, and its labels (for New task). */
  approvals?: WorkspaceApproval[];
  /** The whole linked company's agents, whatever slice of them a page shows: what a company-wide Pause would stop, and what is paused. */
  agentCounts?: { active: number; paused: number; /** What Resume can wake: only what Muster's Pause stopped. */ resumable: { paperclip: number; local: number; projects: Record<string, number> } };
  labels?: { id: string; name: string; color: string | null }[];
  /** The linked org's people (and who is you), for the owner pickers and @-mentions. */
  people?: WorkspacePerson[];
  counts: { liveRuns: number; inbox: number; failedRuns: number; openTasks: number };
  fetchedAt: string;
}
/** `runId`: the agent turn that wrote it, so the thread can show that turn's Receipt under the message. */
export interface WorkspaceComment { /** Only set on the actual local run reply. */ runChatId?:string; id: string; author: { kind: 'agent' | 'user' | 'system'; id: string | null; label: string }; body: string; createdAt: string; runId?: string | null;
  /** What a worker handed in with this message: the values it found, exactly as it reported them, and the files it attached (a ticket kept by a Muster Server). */
  findings?: { source: string; key: string; value: string }[]; files?: HostedFileRef[] }

/** One agent turn in the Ledger. Muster entries are hash-chained (`prevHash` → `hash`); Paperclip runs carry Paperclip's own usage and no chain.
 *  `history` entries are imported history (#190): turns that ran before the Ledger existed, rebuilt from saved chats and
 *  imported Paperclip activity. They are never part of the chain (no seq, no hash), so `verify()` covers live receipts only. */
export type LedgerSource = WorkspaceSource | 'history';
export interface LedgerFile { path: string; status: 'added' | 'modified' | 'deleted'; before: string | null; after: string | null; added: number | null; removed: number | null }
/** One served model's share of a turn (see LedgerEntry.servedModels). */
export interface LedgerServedModel { model: string; tokens: { input: number; cached: number; output: number; reasoning: number; cacheWrite?: number }; requests: number; costUsd: number | null }
export interface LedgerEntry {
  id: string; seq: number | null; source: LedgerSource; chatId: string | null; runId: string; taskId: string | null; projectId: string | null;
  trigger: string; agent: string; provider: string | null; model: string | null;
  /** `cacheWrite`: tokens written to the provider's prompt cache, a subset of `input` (cache reads are `cached`). Absent: none, or not reported. */
  tokens: { input: number; cached: number; output: number; reasoning: number; cacheWrite?: number } | null; costUsd: number | null;
  /** The cost is an estimate: a message's final token count never arrived, or cache writes were billed at the input rate because no cache-write price is known. */
  estimated?: true;
  /** The models that actually served this turn, when the provider named them (a router alias resolves to its real models,
   *  one line each with its own tokens, requests and cost). Absent: the provider did not say, so `model` served it all. */
  servedModels?: LedgerServedModel[];
  tools: { name: string; count: number }[]; approvals: number;
  /** A linked server's run: `unfetched` means the list this receipt came from carries no tool data, so an empty `tools` is "not read yet", never "none recorded". Open the run to read it. Absent: the tools are known (a Muster turn, or a run whose tools were read). */
  toolsState?: 'unfetched';
  /** Shell commands that ran tests (npm test, pytest, go test…). */
  tests: number;
  /** Null when the folder has no review baseline (not a Git repository) or the files could not be read. */
  files: LedgerFile[] | null;
  startedAt: string | null; endedAt: string; durationMs: number | null; outcome: string;
  prevHash: string | null; hash: string | null;
}
/** One run of the linked server read by id (the run page), with where the server shows it. `missing`: the server answered 404 for that id. */
export interface PaperclipRunView {
  run: WorkspaceRun | null; receipt: LedgerEntry | null; missing: boolean;
  /** "Open in server": the server's own page for this run and for its task, when the server has such pages. */
  links: { run: string | null; task: string | null };
}
/** A connected project's costs, read through the server. `report: null`: the server cannot provide them, and `note` says so. */
export interface PaperclipCostsView { report: CostsReport | null; note: string | null }
export interface LedgerView { entries: LedgerEntry[]; chain: { ok: boolean; entries: number; head: string; brokenAt: number | null } }
/** System cards in a task thread, between agent turns. */
export type ThreadCard =
  | { kind: 'delegated'; id: string; at: string; from: string | null; to: string | null; taskId: string; key: string; title: string; brief: string }
  /** `memory`: the Muster notes carried to the next agent with the work. */
  | { kind: 'handoff'; id: string; at: string; from: string | null; to: string | null; summary: string; memory: { text: string; source: string }[] }
  | { kind: 'needs'; id: string; at: string; from: string | null; prompt: string; detail: string | null; status: 'pending' | 'resolved' | 'cancelled' | 'failed'; resolution: string | null;
      /** Answerable here when set: a Paperclip confirmation, accepted or rejected in place. */ interactionId: string | null; acceptLabel: string | null; rejectLabel: string | null;
      /** A Muster run waiting on you: its chat, and the pending question or approval item there, answered in place
       *  (question.respond / approval.respond) so the waiting run continues. */
      chatId?: string | null; pending?: TimelineItem | null;
      /** A Paperclip ask_user_questions interaction: its questions, answered in place through Paperclip's respond endpoint. */
      questions?: PaperclipQuestion[]; submitLabel?: string | null;
      /** The other Paperclip interaction kinds (suggested tasks, a checklist, item verdicts, a connection request): what to list and how it is answered. */
      ask?: PaperclipAsk;
      /** A tool call waiting for approval (or already run): the tool, its risk, a preview and an arguments summary, and the result once it ran. */
      tool?: PaperclipToolAction;
      /** A proposal to give an agent a secret by name (the value is never in the payload). */
      secret?: { label: string; target: string; path: string; why: string; outcome: string | null };
      /** Why Approve is switched off right now (the server is still preparing the workspace). */
      blocker?: string | null;
      /** The agent could not pick the work back up after the answer: one plain sentence. */
      notice?: string | null;
      /** Declining needs a reason. */
      rejectRequiresReason?: boolean; rejectReasonLabel?: string | null }
  /** `approvalId`: set while it is pending in the linked Paperclip, so Approve / Reject / Request revision act on it. */
  | { kind: 'approval'; id: string; at: string; title: string; status: string; approvalId?: string; detail?: string; requestedBy?: string | null; verbs?: ApprovalDecision[] }
  /** A Paperclip task document (a plan is the document with key `plan`): its latest body and revision history. */
  | { kind: 'document'; id: string; at: string; key: string; title: string; format: string; body: string; revision: number; revisions: { number: number; summary: string; at: string; by: string | null }[] }
  /** A pull request, branch or artifact an agent produced for the task. */
  | { kind: 'workproduct'; id: string; at: string; type: string; title: string; status: string; provider: string | null; url: string | null; summary: string }
  /** A review or approval stage of the task's execution policy (C16): who decides, the history, and the controls when it is you. */
  | { kind: 'stage'; id: string; at: string; stage: TaskStageState }
  /** A question or confirmation card an agent raised with its tools (G6); answered in the thread. */
  | { kind: 'ask'; id: string; at: string; interaction: Interaction }
  /** Subtasks an agent proposed but may not create (C7). */
  | { kind: 'suggestion'; id: string; at: string; suggestion: Suggestion }
  /** An agent asking for a secret by name (G23). You enter the value in the card; the agent never sees it. */
  | { kind: 'secret'; id: string; at: string; proposal: SecretProposal; secureStorage: boolean };
/** What a Paperclip interaction other than a plain confirmation or question set asks for. */
export type PaperclipAsk =
  | { kind: 'tasks'; tasks: { key: string; title: string; description: string | null; priority: string | null; parentKey: string | null }[]; reason: string | null; selected: string[] }
  | { kind: 'checkbox'; options: { id: string; label: string; description: string | null }[]; selected: string[]; min: number; max: number | null }
  | { kind: 'verdicts'; items: { id: string; label: string; description: string | null; preview: string | null; href: string | null }[]; verdicts: ('approve' | 'reject' | 'defer')[]; requireReasonOn: ('approve' | 'reject' | 'defer')[]; reasonLabel: string | null; allowBulkApprove: boolean }
  | { kind: 'connection'; service: string; agent: string; phase: string };
export interface PaperclipToolAction { name: string; app: string | null; risk: 'read' | 'write' | 'destructive'; preview: string; args: string; expiresAt: string | null; result: { status: 'approved' | 'executing' | 'executed' | 'failed' | 'expired'; text: string; href: string | null } | null }
/** One verdict for an item of a request_item_verdicts interaction. */
export interface PaperclipVerdict { id: string; verdict: 'approve' | 'reject' | 'defer'; reason?: string }
/** One question of a Paperclip ask_user_questions interaction. `required: false` means it may be left unanswered. */
export interface PaperclipQuestion { id: string; prompt: string; helpText: string | null; multi: boolean; allowOther: boolean; required?: boolean;
  /** Paperclip's free-text option ("Other"): its id goes in `optionIds` with the text. It is not listed in `options`. */
  otherOptionId?: string | null;
  options: { id: string; label: string; description: string | null }[] }
/** The answer for one question: the picked options, plus the Other option's id and text when Other text is given (single-select: just the Other id). */
export function buildPaperclipAnswer(q: Pick<PaperclipQuestion, 'id' | 'multi' | 'otherOptionId'>, picked: readonly string[], otherText: string): PaperclipAnswer {
  const text = otherText.trim();
  if (!text) return { questionId: q.id, optionIds: [...picked] };
  const optionIds = q.otherOptionId ? (q.multi ? [...picked, q.otherOptionId] : [q.otherOptionId]) : q.multi ? [...picked] : [];
  return { questionId: q.id, optionIds, otherText: text };
}
/** An answer for Paperclip's `/interactions/:id/respond`. */
export interface PaperclipAnswer { questionId: string; optionIds: string[]; otherText?: string | null }
/** A Muster task's governance: execution policy and stage, hold, hiding, why its runs started, follow-up check, stopped-subtree finding. */
export interface TaskGovernanceView {
  stage: TaskStageState | null; policy: ExecutionPolicy | null; effectivePolicy: ExecutionPolicy | null;
  hold: { id: string; mode: 'pause' | 'cancel'; rootKey: string; rootTitle: string; reason: string } | null;
  hidden: boolean; runs: RunMeta[]; monitor: TaskMonitor | null; watchdog: Watchdog | null;
  /** Agents that can review (active Roster agents). */
  agents: { memberId: string; name: string }[];
}
export interface WorkspaceTaskDetail {
  task: WorkspaceTask; description: string; comments: WorkspaceComment[]; runs: WorkspaceRun[];
  /** Who the composer addresses; null when nobody can receive a message (a task you own with no agent). */
  addressee: { id: string; label: string } | null;
  /** The composer's reason when it is disabled, or a hint under it. */
  composerNote: string | null;
  subtasks: string[]; blocking: string[];
  /** Per-turn Receipts for this task's runs, newest first. */
  receipts: LedgerEntry[];
  cards: ThreadCard[];
  /** Everyone the composer can @-mention. */
  mentionable: { id: string; name: string; /** 'user': a person (tagged with a user chip); 'agent' (the default). */ kind?: 'agent' | 'user' }[];
  governance?: TaskGovernanceView;
  /** A ticket on a shared server: whether this person may cancel or restart it (the project owner or an administrator). Display only; the server checks again. */
  hostedControl?: { canControl: boolean };
}
export interface WorkspaceMemory {
  /** Which bank the recall reads and why it was chosen. */
  scope: { kind: 'repository' | 'project' | 'personal'; label: string; folderId: string | null };
  repo: string | null; query: string; records: MemoryRecord[]; engine: MemoryConnection; note: string;
}
export type WorkspaceListKind = 'artifacts' | 'audit' | 'routines';
export interface WorkspaceRow {
  id: string; title: string; detail: string; status: string | null; at: string | null; source: WorkspaceSource; projectId?: string | null;
  /** Routines, mapped onto the automation model: next occurrence, last run outcome, overlap and catch-up policy. */
  nextRunAt?: string | null; lastRun?: { status: string; at: string | null } | null; overlap?: 'skip' | 'queue'; catchUp?: 'one' | 'none'; paused?: boolean;
  /** Outputs: the file path, the task it came from and the agent that made it, when known (Wave 2). */
  path?: string; taskId?: string | null; agent?: string | null;
  /** A server output (an issue document, an attachment or a work product): what the app needs to fetch, open, download or link it. Muster's own rows have none. */
  output?: ServerOutputRef;
  /** Files a hosted worker attached to this ticket: what the app lists with an Open or Save action (the bytes come from the server's download route). */
  files?: HostedFileRef[];
}
/** One file a hosted worker handed in with a ticket. `state` is "stored" (can be opened), "too-large" (the worker's file was over the limit and was not kept) or "removed" (a person dropped it). */
export interface HostedFileRef { id: string; name: string; size: number; sha256: string; contentType: string; state: 'stored' | 'too-large' | 'removed'; at: string }
/** One output of a connected server project, as the server lists it (`/companies/:id/artifacts`). */
export interface ServerOutputRef {
  source: 'document' | 'attachment' | 'work_product';
  issueId: string; issueKey: string;
  /** A document's key on its task (the document route is `/issues/:id/documents/:key`). */
  documentKey?: string;
  contentType: string | null;
  /** The server's same-origin attachment content route, when it stores the bytes. */
  contentPath?: string;
  /** A work product's id on the server, to read what the listing leaves out (a workspace file reference). */
  workProductId?: string;
  /** A work product's own path or link (a path in the server's workspace, or a web address). */
  openPath?: string;
  /** The page on the server's web UI (absolute once the backend has read it). */
  href: string;
  /** The server may hold content Muster can download: a document, an attachment, or a work product that is not a web link (it may name a workspace file; if it does not, the download says so). */
  downloadable: boolean;
}
/** What `paperclip.output.fetch` opened: a copy cached under the app's data folder, the same file in the folder bound for Work locally, or a plain link. */
export interface ServerOutputFile {
  kind: 'cached' | 'local' | 'link';
  id: string; name: string;
  /** The file on this Mac (empty for a link). */
  path: string; mime: string; size: number;
  /** `local`: the bound folder and the project-relative path of the file in it. */
  folderPath?: string; relPath?: string;
  /** `link`: the web address to open. */
  url?: string;
}
/** `reason`: why a file of a type Muster can show was not shown (too large, damaged). */
export interface ServerOutputPreview { kind: 'text' | 'image' | 'document' | 'workbook' | 'binary'; name: string; mime: string; size: number; text?: string; dataUrl?: string; truncated?: boolean; document?: DocumentPreview; workbook?: WorkbookPreview; reason?: string }
export interface WorkspaceList { kind: WorkspaceListKind; rows: WorkspaceRow[]; note: string }
/** The sidebar Inbox badge: needs-you and problem items only (mail and reviews never badge). */
/** `chatIds`: run chats already counted in `inbox` through their task, so the sidebar does not count them twice. */
export interface WorkspaceBadge {
  connected: boolean; inbox: number; liveRuns: number; mail: number; chatIds: string[];
  /** The linked company's name, and the org of each project an import made (Muster project id to org): the sidebar groups by these without reading the whole workspace. */
  company?: string | null; orgs?: Record<string, string>;
}
/** What an import made or updated. Re-running updates the same rows (each is recorded as imported from Paperclip <id>). */
export interface PaperclipImportReport {
  company: string; projects: { created: number; updated: number }; tasks: { created: number; updated: number; skipped: number };
  comments: number; agents: number; history: number; needsYou: number; notes: string[];
  /** Imported tasks whose issue was deleted in Paperclip: cancelled here and flagged "Removed in Paperclip". */
  removed: number;
  /** Fields you changed in Muster since the last import: kept, with what Paperclip says now. */
  conflicts: ImportConflict[];
  /** Issues with no project in Paperclip: they have nowhere to go in Muster and are not imported. */
  noProject: number;
  /** Projects and tasks you deleted in Muster: skipped, not made again. Restore one to bring it back on the next import. */
  deleted: DeletedImport[];
  /** How long the import took and how many issues it read. */
  tookMs: number; issues: number;
}
/** A project or task you deleted in Muster that an import leaves out, keyed by its id on the server. */
export interface DeletedImport { kind: 'project' | 'task'; id: string; label: string; key: string | null }
export interface ImportConflict { scope: 'project' | 'task'; label: string; field: string; kept: string; paperclip: string }
/** `start`: Assign & start — the owner's first run starts at once, in a new worktree of the project's folder. */
export interface TaskCreateInput {
  title: string; description: string; projectId: string | null; assigneeId: string | null; priority?: WorkspacePriority; parentId?: string | null; start?: boolean;
  /** Paperclip projects only: labels (ids from the snapshot's `labels`), a goal, and tasks that block this one. */
  labelIds?: string[]; goalId?: string | null; blockedByIds?: string[];
}
export interface TaskStartResult { chatId: string; runId: string; worktree: string; branch: string }

/** The Dashboard (#132): aggregated in SQL over the Ledger (live receipts + imported history) and project tasks and runs,
 *  plus the linked Paperclip's runs when there is one. `spend.usd` is null when nothing was priced (never a fake $0). */
export interface DashboardDay { day: string; succeeded: number; failed: number; other: number }
export interface DashboardData {
  days: string[];
  runs: DashboardDay[];
  tasksByDay: { day: string; counts: Partial<Record<WorkspaceStatus, number>> }[];
  /** `tokens`: input + output tokens this month, priced or not (a token budget works without prices). */
  spend: { usd: number | null; pricedTurns: number; unpricedTurns: number; /** Priced turns whose cost is an estimate (a message's final count never arrived, or cache writes billed at the input rate). Absent: none. */ estimatedTurns?: number; since: string; source: string; tokens: number };
  activity: { id: string; actor: string; summary: string; at: string; projectId: string | null; projectName: string | null; source: WorkspaceSource; refId: string | null }[];
  /** The linked Paperclip's budget policies (company, project, agent) with this month's utilisation, and open incidents. */
  budgets?: { policies: PaperclipBudgetPolicy[]; incidents: number; company: string };
  generatedAt: string;
}
/** A Paperclip budget policy. `status` is Paperclip's own (ok, warning, hard_stop). Amounts are US dollars. */
export interface PaperclipBudgetPolicy { id: string; scope: 'company' | 'project' | 'agent'; scopeId: string; name: string; limitUsd: number; observedUsd: number; percent: number; warnPercent: number; hardStop: boolean; status: string; paused: boolean }

/** Import planning: each Paperclip project with the Muster project it would fill. `suggestion` matches by an earlier
 *  import, the same folder, the same repository remote, or the same name. */
export interface ImportPlanProject {
  id: string; name: string; repo: string | null; localFolder: string | null; taskCount: number;
  /** `new`: becomes its own Paperclip project in Muster. `imported`: an earlier import's project, updated in place.
   *  `detached`: an earlier import filled one of your own projects: that project is left alone and this one is imported separately.
   *  `ask`: an earlier import's project cannot be told from one of yours by its records: you say which (see `owners`). */
  existing: 'new' | 'imported' | 'detached' | 'ask';
  /** For `ask`: what you have added to the older project since (tasks, Roster members, chats): a hint that it is yours. */
  added?: { tasks: number; members: number; chats: number };
}
/** `local`: Paperclip runs on this Mac, so its folders are linked; a remote server's paths are never touched. */
export interface ImportPlan { company: { id: string; name: string } | null; companies: WorkspaceCompany[]; projects: ImportPlanProject[]; local: boolean;
  /** What you deleted here: left out of the import until you restore it. */
  deleted?: DeletedImport[] }
/** Per Paperclip project: 'skip' leaves it out of the import. Imports never write into a project you made in Muster. */
export type ImportTargets = Record<string, 'skip' | 'import'>;

/** The `paperclip.*` command names are the wire names of the one "Muster Server" connection (existing callers and stored data keep working). `paperclip.config.*` and `paperclip.test` configure and
 *  test whichever backend the URL turns out to be (detected, never asked); sign-in is `musterServer.connect`. (`server.*` is reserved by Muster Server's own admin commands.) */
export interface PaperclipCommands {
  'paperclip.config.get': { input: Record<string, never>; output: PaperclipConfigView };
  'paperclip.config.set': { input: PaperclipConfigInput; output: PaperclipConfigView };
  /** Starts the server's browser approval for this URL and returns the page to open. Polls only while waiting. */
  /** `serverId`: the server the approved key belongs to (`'new'`, or omitted: the one at that address, else a new entry in the list). */
  'paperclip.signin.start': { input: { baseUrl: string; serverId?: string }; output: PaperclipSignInState };
  'paperclip.signin.status': { input: Record<string, never>; output: PaperclipSignInState };
  'paperclip.signin.cancel': { input: { approvalUrl?: string }; output: PaperclipSignInState };
  /** Revokes the key the server issued to this Mac and removes it. `message`: anything to tell the person (a revoke the server did not confirm). */
  'paperclip.signin.signout': { input: Record<string, never>; output: { config: PaperclipConfigView; revoked: boolean; message?: string } };
  /** Disconnect: revokes the key a browser approval issued (when it did), forgets every key and session, and turns the connection off. */
  /** `serverId`: disconnect that server; omitted: the one that feeds Projects. */
  'paperclip.disconnect': { input: { serverId?: string }; output: { config: PaperclipConfigView; revoked: boolean; message?: string } };
  /** The app's sign-in window obtained the server's session cookie (the main process calls this; the cookie never reaches the renderer). */
  'paperclip.session.set': { input: { baseUrl: string; cookie: string }; output: { state: 'pending' | 'active' } };
  'paperclip.session.clear': { input: Record<string, never>; output: { ok: true } };
  /** Tries a connection without saving it. Omitted fields fall back to the saved config (and saved token). */
  'paperclip.test': { input: { mode?: PaperclipMode; baseUrl?: string; token?: string }; output: PaperclipTestResult };
  /** Muster's projects, tasks, agents, runs and needs-you items, plus the linked Paperclip's (ETag-revalidated), in one read. */
  'paperclip.snapshot': { input: { refresh?: boolean }; output: WorkspaceSnapshot };
  'paperclip.task': { input: { id: string }; output: WorkspaceTaskDetail };
  'paperclip.comment': { input: { taskId: string; body: string; clientRequestId?: string }; output: WorkspaceComment };
  /** Only the fields you pass are changed. `assigneeId`: an agent id, `user:<id>` for a person (clears the agent), or null to unassign (Paperclip tasks only for priority and assignee). */
  'paperclip.task.update': { input: { taskId: string; status?: WorkspaceStatus; priority?: WorkspacePriority; assigneeId?: string | null }; output: WorkspaceTask };
  'paperclip.task.create': { input: TaskCreateInput; output: WorkspaceTask & { started?: TaskStartResult; startError?: string } };
  /** `projectId`: one project's runs and spend (the Budget tab). */
  'paperclip.dashboard': { input: { utcOffsetMinutes?: number; projectId?: string }; output: DashboardData };
  /** What an import would fill: Paperclip projects and suggested Muster matches. GET only; changes nothing. */
  'paperclip.import.plan': { input: { mode?: PaperclipMode; baseUrl?: string; token?: string; companyId?: string }; output: ImportPlan };
  'paperclip.agent.pause': { input: { id: string }; output: { ok: true } };
  'paperclip.agent.resume': { input: { id: string }; output: { ok: true } };
  /** Pauses every Paperclip agent or every Muster project scheduler. Returns how many changed. */
  /** `projectId` (Muster only): just that project's Roster members. Paperclip's agents belong to the company, so its Pause is always company-wide. */
  'paperclip.pauseAll': { input: { source: WorkspaceSource; projectId?: string }; output: { changed: number } };
  /** Wakes only what Pause paused (company-wide or for that project), never an agent that was paused on purpose or is waiting for approval. */
  'paperclip.resumeAll': { input: { source: WorkspaceSource; projectId?: string }; output: { changed: number } };
  'paperclip.run.cancel': { input: { id: string }; output: { ok: true } };
  /** One run of the linked server by id: for a run the snapshot's recent list no longer holds, and to read its tool use. */
  'paperclip.run': { input: { id: string }; output: PaperclipRunView };
  /** Costs of a connected (server) project, from the server's own run records; the local Ledger knows nothing of it. */
  'paperclip.costs': { input: { projectId: string; days?: number; utcOffsetMinutes?: number }; output: PaperclipCostsView };
  /** Decides a Paperclip approval (approve, reject, request revision) with an optional note. Only ever sent when you press the button. */
  'paperclip.approval.decide': { input: { id: string; decision: ApprovalDecision; note?: string }; output: { ok: true } };
  /** What memory would be recalled for a task: its repository's bank (matched by git remote), else its project's, else personal. Read-only. */
  'paperclip.memory': { input: { taskId: string }; output: WorkspaceMemory };
  'paperclip.list': { input: { kind: WorkspaceListKind }; output: WorkspaceList };
  /** Opens one server output on this Mac: a local file when the project's Work locally folder holds the same path, else the content downloaded from the server (with this connection's own sign-in) into a private per-server cache. `preferServer` always downloads (for Download…). */
  'paperclip.output.fetch': { input: { id: string; projectId?: string; preferServer?: boolean }; output: ServerOutputFile };
  /** Downloads one file a hosted worker attached to a ticket (the server's `/api/outputs/:id`) into the private per-server cache, with this connection's own sign-in, and checks it against the SHA-256 the server stored. */
  'paperclip.file.fetch': { input: { id: string; sha256?: string }; output: ServerOutputFile };
  /** Removes one worker file from its ticket (editors of the project only, checked by the server). The file's bytes are deleted on the server; the record stays and is listed as removed. */
  'paperclip.file.remove': { input: { id: string }; output: { id: string; name: string; state: string } };
  /** Reads a cached output for Muster's viewer (text up to 2 MB, images up to 10 MB). Only files in the output cache can be read. */
  'paperclip.output.preview': { input: { path: string }; output: ServerOutputPreview };
  /** A Muster screen showing workspace data is visible (true) or not (false). Paperclip polling (the socket's fallback) runs only while one is. */
  'paperclip.watch': { input: { visible: boolean }; output: { live: LiveChannel } };
  'paperclip.badge': { input: Record<string, never>; output: WorkspaceBadge };
  /** The Ledger: Muster's hash-chained turn entries (verified on read) and the linked Paperclip's runs. */
  'paperclip.ledger': { input: { limit?: number }; output: LedgerView };
  /** Imports past turns into the Ledger as imported history (once per chat; running it again adds nothing). Also runs on its own, in the background, after startup. */
  'paperclip.ledger.backfill': { input: Record<string, never>; output: { chats: number; turns: number } };
  /** Inbox Dismiss: hides one item until it changes (`at` is the item's time, so a new failure shows again). The chat or task itself is kept. */
  'paperclip.inbox.dismiss': { input: { id: string; at: string }; output: { ok: true } };
  'paperclip.inbox.dismissed': { input: Record<string, never>; output: { items: { id: string; at: string }[] } };
  /** Brings a dismissed item back (the undo of Dismiss). */
  'paperclip.inbox.restore': { input: { id: string }; output: { ok: true } };
  /** Answers a Needs-you card from the thread or the Inbox (Paperclip confirmations: accept, or reject with a reason;
   *  questions: `answers`, sent to Paperclip's respond endpoint). Only ever sent when you answer. */
  'paperclip.interaction.respond': { input: { taskId: string; interactionId: string; accept: boolean; reason?: string; answers?: PaperclipAnswer[];
    /** Suggested tasks you accept (their clientKeys), and the boxes you ticked. */ selectedClientKeys?: string[]; selectedOptionIds?: string[];
    /** One verdict per item (request_item_verdicts). */ verdicts?: PaperclipVerdict[];
    /** A connection request: declined here; connecting is done on the server. */ connection?: boolean }; output: { ok: true } };
  /** An image an agent attached on the connected server (`/api/attachments/<id>/content`), fetched with this connection's own sign-in. Nothing else is fetched. */
  'paperclip.attachment.image': { input: { src: string }; output: { dataUrl: string } };
  /** Brings back a project or task you deleted in Muster: the next import makes it again. Nothing is written to the server. */
  'paperclip.import.restore': { input: { kind: 'project' | 'task'; id: string }; output: { restored: boolean } };
  /** Copies a Paperclip company into Muster's Projects with GET requests only. Idempotent. Nothing starts running. */
  /** `owners`: for a project the plan marked `ask`, whether it is `mine` (left alone) or `made` by the earlier import (updated). An unanswered one is skipped, never guessed. */
  'paperclip.import': { input: { mode?: PaperclipMode; baseUrl?: string; token?: string; companyId?: string; targets?: ImportTargets; owners?: Record<string, 'mine' | 'made'> }; output: PaperclipImportReport };
  /** Starts a Muster task's first run on its Roster agent's runner, in a new worktree of the project's folder (never the checkout itself). */
  'paperclip.task.start': { input: { taskId: string; reviewedRevision?:number }; output: TaskStartResult };
}
/** Coalesced: at most one per second while watched (every 5 s otherwise, for the badge). `taskIds` lets an open thread refetch only when it changed. */
export type PaperclipEvent = { type: 'projectsWorkspaceChanged'; scopes: ('tasks' | 'runs' | 'agents' | 'inbox' | 'config')[]; taskIds: string[] };
export const PAPERCLIP_COMMANDS = {
  'paperclip.config.get': true, 'paperclip.config.set': true, 'paperclip.signin.start': true, 'paperclip.signin.status': true, 'paperclip.signin.cancel': true, 'paperclip.signin.signout': true, 'paperclip.disconnect': true, 'paperclip.session.set': true, 'paperclip.session.clear': true, 'paperclip.test': true, 'paperclip.snapshot': true, 'paperclip.task': true,
  'paperclip.comment': true, 'paperclip.task.update': true, 'paperclip.task.create': true, 'paperclip.agent.pause': true, 'paperclip.agent.resume': true,
  'paperclip.pauseAll': true, 'paperclip.resumeAll': true, 'paperclip.approval.decide': true, 'paperclip.run.cancel': true, 'paperclip.run': true, 'paperclip.costs': true, 'paperclip.memory': true, 'paperclip.list': true, 'paperclip.output.fetch': true, 'paperclip.file.fetch': true, 'paperclip.file.remove': true, 'paperclip.output.preview': true,
  'paperclip.watch': true, 'paperclip.badge': true, 'paperclip.ledger': true, 'paperclip.ledger.backfill': true, 'paperclip.inbox.dismiss': true, 'paperclip.inbox.dismissed': true, 'paperclip.inbox.restore': true, 'paperclip.interaction.respond': true, 'paperclip.attachment.image': true, 'paperclip.import.restore': true, 'paperclip.import': true, 'paperclip.task.start': true, 'paperclip.dashboard': true, 'paperclip.import.plan': true,
} as const satisfies Record<keyof PaperclipCommands, true>;

/** How much of a monthly budget is used: in dollars when the budget and the spend are priced, else in tokens when a
 *  token budget is set (models with no price still count). Null when no budget applies. */
export function budgetUse(budget: { usd: number | null; tokens: number | null }, spend: { usd: number | null; tokens: number }): { unit: 'usd' | 'tokens'; used: number; limit: number; ratio: number } | null {
  if (budget.usd !== null && budget.usd > 0 && spend.usd !== null) return { unit: 'usd', used: spend.usd, limit: budget.usd, ratio: spend.usd / budget.usd };
  if (budget.tokens !== null && budget.tokens > 0) return { unit: 'tokens', used: spend.tokens, limit: budget.tokens, ratio: spend.tokens / budget.tokens };
  return null;
}

export const OPEN_STATUSES: readonly WorkspaceStatus[] = ['backlog', 'todo', 'in_progress', 'in_review', 'blocked'];

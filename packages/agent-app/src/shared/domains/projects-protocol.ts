import type { SavedStageTemplate, StageTemplate } from '../stage-templates.ts';
/** Projects domain contract. Add commands here; the allowlist and service dispatch pick them up. */
import type { ProjectEventsPage } from '../project-events.ts';
import type { BoundedList, ChatPermissionMode, ProjectActivity, ProjectDecision, TaskStatus as LegacyTaskStatus } from '../protocol.ts';
import { PROJECT_TEAM_COMMANDS, type ProjectTeamCommands } from './project-team-protocol.ts';
import { PROJECT_GOVERNANCE_COMMANDS, type ProjectGovernanceCommands, type RunReason, type BudgetChoice } from './project-governance-protocol.ts';
import { AGENT_TOOLS_COMMANDS, type AgentToolsCommands } from './agent-tools-protocol.ts';
export * from './project-team-protocol.ts';
export * from './project-governance-protocol.ts';

/** A Project with its admin state. `folderIds` lists the primary folder first; archived Projects refuse task dispatch. */
export interface ProjectDetails { id: string; name: string; goal: string; folderIds: string[]; primaryFolderId: string | null; archived: boolean; archivedAt: string | null }
export interface ProjectImpactItem { id: string; title: string; status: string }
/** What archiving or deleting a Project touches. Lists are capped at 50; totals are exact. */
export interface ProjectImpact {
  projectId: string;
  chats: { total: number; running: number; items: ProjectImpactItem[] };
  tasks: { total: number; running: number; open: number; items: ProjectImpactItem[] };
}

/** Full task lifecycle. The legacy `status` field keeps the five-state view older callers understand; `state` is the truth. */
/** `backlog`: parked, not ready to start; the scheduler never picks it up until it moves to todo. */
export type TaskState = 'backlog' | 'todo' | 'running' | 'needs-input' | 'blocked' | 'review' | 'implemented' | 'verified' | 'failed' | 'cancelled';
export const TASK_STATES: readonly TaskState[] = ['backlog', 'todo', 'running', 'needs-input', 'blocked', 'review', 'implemented', 'verified', 'failed', 'cancelled'];
export const LEGACY_STATUS: Record<TaskState, LegacyTaskStatus> = { backlog: 'todo', todo: 'todo', running: 'running', 'needs-input': 'running', blocked: 'blocked', review: 'implemented', implemented: 'implemented', verified: 'verified', failed: 'blocked', cancelled: 'blocked' };
export interface TaskOwner { kind: 'user' | 'agent'; id: string }
/** 0 urgent, 1 high, 2 normal, 3 low. */
export type TaskPriority = 0 | 1 | 2 | 3;
export const PRIORITY_LABEL: Record<TaskPriority, string> = { 0: 'Urgent', 1: 'High', 2: 'Normal', 3: 'Low' };
export type AttemptStatus = 'running' | 'completed' | 'failed' | 'interrupted' | 'cancelled';
export interface TaskAttempt { id: string; chatId: string; runId: string | null; trigger: 'user' | 'scheduler' | 'coordinator'; startedAt: string; endedAt: string | null; status: AttemptStatus; contextVersion: number | null; error?: string }
export type VerificationKind = 'tests' | 'review' | 'manual';
export interface TaskVerification { kind: VerificationKind; command?: string; commitSha?: string; folderId?: string; reviewer?: string; notes: string; verifiedAt: string }
/** One request split into tickets. `stage` is the name the lead gave the step; `role` is `challenge` for the independent challenge that waits for every other part. */
export interface TaskRequest { id: string; title: string; by: string; position: number; total: number; role: 'part' | 'challenge'; stage?: string }
export interface ProjectTaskRecord {
  id: string; projectId: string; title: string; status: LegacyTaskStatus; state: TaskState; dependencies: string[]; acceptance: string; evidence: string[];
  /** Set on the tickets a lead made by splitting one request (project.tasks.fanOut): the request, who split it and where this ticket sits in the split. */
  request?: TaskRequest;
  runChatId?: string; runRequestId?: string; runError?: string; revision: number; createdAt: string; updatedAt: string;
  owner: TaskOwner; priority: TaskPriority; artifacts: string[]; attempts: TaskAttempt[]; verification: TaskVerification | null;
  /** Most access a run of this task may get; the dispatch clamps it to the Project's permission mode. Null inherits the Project's. */
  permissionMode: ChatPermissionMode | null;
  /** Per-run wall-clock budget in minutes; null inherits the Project scheduler's. */
  budgetMinutes: number | null;
  /** The dependency whose reopening re-blocked this task; cleared when it is verified again. */
  blockedBy: string | null;
  /** The task this one is a subtask of (same project), or null. */
  parentId?: string | null;
  /** Stable per-project number: the N in a key like OSS-3. Never reused after a delete. */
  seq?: number | null;
}
/** A task as the Project screen shows it: the record plus facts derived at read time. */
export interface ProjectTaskView extends ProjectTaskRecord { /** Findings another ticket contradicts; the ticket cannot be approved until a person decides which value stands. */ conflicts?: { source: string; key: string; values: { value: string; taskIds: string[] }[] }[]; ready: boolean; verificationStale: boolean; waitingChatId: string | null; waitingRequest?:{id:string;kind:'approval'|'question'} }
export interface SchedulerSettings { autoDispatch: boolean; paused: boolean; concurrency: number; budgetMinutes: number; permissionMode: ChatPermissionMode; updatedAt: string | null }
export interface ProjectInstructions { version: number; text: string; updatedAt: string | null }
export interface ContextSummary { version: number; goalVersion: number; instructionsVersion: number; decisions: number; headSha: string | null; label: string; sources?: ProjectSourceRef[] }

/** PRJ-16: Project knowledge sources, versioned apart from memory. Docs carry text; URLs and files are referenced, never fetched or pasted wholesale. */
export type ProjectSourceKind = 'doc' | 'url' | 'file';
export interface ProjectSourceVersion { version: number; ref: string; digest: string; note: string; createdAt: string }
export interface ProjectSource { id: string; projectId: string; kind: ProjectSourceKind; title: string; ref: string; text: string; version: number; enabled: boolean; createdAt: string; updatedAt: string; history: ProjectSourceVersion[] }
/** How a run context names a source: enough to find it, with the version the run saw. */
export interface ProjectSourceRef { id: string; kind: ProjectSourceKind; title: string; ref: string; version: number }

/** PRJ-18: a bounded handoff packet. Large artifacts and sources are referenced by path/URL, not pasted. */
export interface HandoffMemoryRef { id: string; kind: string; text: string; scope: string; observedAt?: string; source: 'local' | 'hindsight' }
export interface HandoffAck { chatId: string; version: number; acknowledgedAt: string; via: 'run-start' | 'explicit' }
export interface HandoffPacket {
  id: string; projectId: string; taskId: string | null; version: number; taskRevision: number | null; createdAt: string;
  task: { title: string; acceptance: string; state: TaskState } | null;
  goalVersion: number; instructionsVersion: number; headSha: string | null;
  decisions: { id: string; title: string }[];
  artifacts: string[]; sources: ProjectSourceRef[]; memory: HandoffMemoryRef[];
  /** The packet as an agent receives it. */
  text: string;
  acks: HandoffAck[];
  /** True once a newer packet exists for the same task, or the task changed after this packet was built. */
  stale: boolean;
}
export type CoordinatorOp =
  | { op: 'create'; ref?: string; title: string; acceptance?: string; dependsOn?: string[]; owner?: 'user' | 'agent'; priority?: TaskPriority;
      /** Server-stored projects only: who does it (a worker or a person, by name), the stage it belongs to, and whether it is the independent check of the tickets listed before it. */
      assignee?: string; stage?: string; review?: boolean }
  | { op: 'update'; id: string; title?: string; acceptance?: string; dependsOn?: string[]; owner?: 'user' | 'agent'; priority?: TaskPriority; assignee?: string }
  | { op: 'status'; id: string; state: 'todo' | 'blocked' | 'review' | 'implemented' | 'cancelled'; reason?: string }
  | { op: 'decision'; title: string; rationale?: string; scope?: string; relatedTaskIds?: string[] }
  /** The project's mission: replaces its shared goal when you apply it (the setup interview ends with one). */
  | { op: 'goal'; text: string };
export interface CoordinatorProposal { key: string; itemId: string; createdAt: string; ops: CoordinatorOp[]; /** What the person asked just before it, shortened. */ request?: string; state: 'pending' | 'applied' | 'dismissed' | 'invalid'; error?: string }
export interface CoordinatorState { chatId: string | null; proposals: CoordinatorProposal[] }
/** Where a hosted project's work runs (set by its owner): office computers only, office computers first with the cloud as failover, or cloud computers only. */
export type ProjectRoute = 'local-only' | 'hybrid' | 'cloud-only';
/** Hosted (PostgreSQL) projects only: the worker slots, who holds them and what waits, read from the same tables the lease protocol writes. */
export interface HostedCapacity {
  /** The most leases the project runs at once: its own cap, or the live workers' slots if fewer. */
  limit: number; projectLimit: number; workerSlots: number; inUse: number;
  /** Workers that may still work on the project (not revoked, not expired); a paused one is listed and holds no slots. */
  workers: { id: string; serviceUserId: string; name: string; paused: boolean; maxActive: number; lastSeen: string | null; /** An office computer (`local`) or a cloud computer. */ location?: 'local' | 'cloud' }[];
  /** Where the project's work runs. Slots count only the workers the route lets claim. */
  route?: ProjectRoute;
  /** Leases that have not run out. `accepted` is false until the worker accepts the claim. */
  running: { taskId: string; title: string; worker: string | null; accepted: boolean; expiresAt: string }[];
  /** Accepted tickets whose lease ran out: the worker is lost and a person must send the ticket back. */
  lost: { taskId: string; title: string; worker: string | null; expiredAt: string }[];
  /** Ready tickets owned by a worker that nothing holds yet, and why they wait. `local-machine`: the project is local-only and no office computer is online. `cloud-machine`: the project is cloud-only and has no active cloud computer. */
  waiting: number; waitingFor: 'paused' | 'budget' | 'local-machine' | 'cloud-machine' | 'no-worker' | 'capacity' | 'worker' | null;
  /** Nothing new is claimed: the project is archived, paused by its owner (`runPaused`) or past its monthly budget. */
  paused: boolean; runPaused: boolean;
  /** The monthly budget (set in the project's settings) against what workers reported since the first of the month, UTC. */
  budget: { limitUsd: number | null; usedUsd: number; reached: boolean; since: string };
  /** What the spend bought: tickets a person approved, and what each cost. `wastedUsd` is spend on runs that were sent back or lost. */
  outcome: { accepted: number; costPerAcceptedUsd: number | null; loadedCostPerAcceptedUsd: number | null; wastedUsd: number; pendingUsd: number; sentBackTickets: number; crashedTickets: number };
  /** Everything workers reported spending on the project's tickets. `synthetic` is true when any of it came from a test worker: no bill exists for that part. */
  cost: { usd: number; synthetic: boolean };
  /** This project's measured runs, for estimates: each ticket's latest finished run (newest 50 tickets), its median run time and cost. */
  history?: { tickets: number; medianRunMs: number | null; medianRunUsd: number | null };
  /** What the signed-in person may do here. Only decides which buttons appear: the server checks every command again. */
  you?: { canControl: boolean; canEdit: boolean };
}
export interface RunControlResult { state: 'running' | 'paused'; changed: boolean; cancelled: number; inFlight: number; restarted: number; /** Set when one ticket was named. */ taskId?: string; /** `project.tasks.route`: the route now set. */ route?: ProjectRoute }
export interface ProjectWorkState {
  tasks: BoundedList<ProjectTaskView>; decisions: BoundedList<ProjectDecision>; activity: BoundedList<ProjectActivity>;
  scheduler: SchedulerSettings; instructions: ProjectInstructions; context: ContextSummary; coordinator: CoordinatorState;
  /** Tasks the scheduler holds a dispatch lease for right now. */
  dispatching: string[];
  /** Present when the project's tickets are stored in PostgreSQL. */
  capacity?: HostedCapacity;
  /** PRJ-07: the change-feed sequence this read reflects; replay project.events after it. */
  eventSeq?: number;
}
export interface TaskEdit { title?: string; acceptance?: string; priority?: TaskPriority; owner?: TaskOwner; artifacts?: string[]; dependencies?: string[]; permissionMode?: ChatPermissionMode | null; budgetMinutes?: number | null; parentId?: string | null }

/** Dashboard aggregates across active projects (SQL in the task store). Days are the caller's local calendar days. */
export interface ProjectStats {
  states: Partial<Record<TaskState, number>>;
  byDay: { day: string; state: TaskState; count: number }[];
  runsByDay: { day: string; status: AttemptStatus; count: number }[];
  activity: (ProjectActivity & { projectName: string })[];
}

export interface BriefScope {projectId:string; chatId:string; requestId:string}
export type BriefDelivery='reviewed'|'next'|'live'|'earlier'|'delegated'|'sent'|'included'|'missed'|'uncertain';
export interface BriefChecks {include:string[];exclude:string[]}
export interface TeamBrief {
  checks?:BriefChecks;
  version:number; text:string;
  targets:{taskId:string;revision:number;reviewable:boolean;name:string;status:BriefDelivery;live:boolean;summary:boolean;verification?:'matched'|'mismatch'|'unconfirmed';verificationNote?:string}[];
}
export interface ProjectsCommands extends ProjectTeamCommands, ProjectGovernanceCommands, AgentToolsCommands {
  'project.list': { input: undefined; output: ProjectDetails[] };
  /** Rename, change the goal, replace the folder set or set the primary folder. Removing a folder with a running chat is refused. */
  'project.update': { input: { id: string; name?: string; goal?: string; folderIds?: string[]; primaryFolderId?: string | null }; output: ProjectDetails };
  'project.linkFolder': { input: { id: string; folderId: string; primary?: boolean }; output: ProjectDetails };
  'project.unlinkFolder': { input: { id: string; folderId: string }; output: ProjectDetails };
  /** Read-only preview shown before archive or delete. */
  'project.preview': { input: { id: string }; output: ProjectImpact };
  'project.archive': { input: { id: string }; output: ProjectDetails };
  'project.restore': { input: { id: string }; output: ProjectDetails };
  /** Refused while any Project chat or task is running. Chats keep their data and leave the Project. */
  'project.delete': { input: { id: string }; output: { deleted: true; detachedChats: number } };
  /** Everything the Project screen shows in one read: tasks with derived readiness, stale verification and waiting chats. */
  'project.work': { input: { projectId: string; activityLimit?: number }; output: ProjectWorkState };
  /** The first thing ever recorded for a project (immutable); an import uses it, with creation times, to tell a project it made from one of yours. */
  'project.origin.get': { input: { projectId: string }; output: { firstActivity: { kind: string; at: string } | null } };
  /** One task by id. */
  'project.tasks.get': { input: { projectId: string; id: string }; output: ProjectTaskView };
  /** `actor: 'import'`: the change is recorded as made by an import, so it never shows up as a comment in the task's thread. */
  'project.team.lead': {input:{projectId:string;chatId:string};output:{group:boolean;lead?:{id:string;name:string;avatar?:string};reason?:string}};
  'project.team.lead.set': {input:{projectId:string;memberId:string|null};output:{ok:true}};
  'project.team.brief': {input:BriefScope & ({action:'read'}|{action:'revise';version:number;changeId:string;text:string;checks?:BriefChecks}|{action:'retry';version:number}|{action:'keep';version:number;taskId:string;taskRevision:number});output:TeamBrief};
  /** `memberIds` names the agents. An empty list is refused unless `toLead: true`, which hands the message to the project lead (#1225). */
  'project.team.message': { input:{projectId:string;chatId:string;requestId:string;memberIds:string[];text:string;allowEdits?:boolean;toLead?:boolean;/** F05 c: how to run several agents when their estimate does not fit the budget (project.budget.check). */budget?:BudgetChoice};output:{tasks:string[]} };
  'project.team.launch': { input: {projectId:string; requestId:string; title:string; leadId:string; assignments:{memberId:string; title:string}[]; budget?:BudgetChoice}; output: {parent:string; children:string[]} };
  'project.tasks.add': { input: { projectId: string; title: string; acceptance: string; dependencies: string[]; owner?: TaskOwner; priority?: TaskPriority; permissionMode?: ChatPermissionMode | null; budgetMinutes?: number | null; parentId?: string | null; actor?: 'import' }; output: ProjectTaskView };
  /** Tickets stored on the server only. Pause stops new claims; cancel stops every open ticket (or the one named by `taskId`), fencing a worker's lease; restart brings the cancelled ones (or the one named) back. Owner only. */
  'project.tasks.pause': { input: { projectId: string; requestId: string }; output: RunControlResult };
  'project.tasks.resume': { input: { projectId: string; requestId: string }; output: RunControlResult };
  'project.tasks.cancel': { input: { projectId: string; requestId: string; /** One ticket only; the project keeps running. */ taskId?: string }; output: RunControlResult };
  'project.tasks.restart': { input: { projectId: string; requestId: string; /** One ticket only; the project keeps running. */ taskId?: string }; output: RunControlResult };
  /** Where the project's work runs: office computers only, office first with the cloud when none is online, or cloud computers only. Owner only. */
  'project.tasks.route': { input: { projectId: string; requestId: string; route: ProjectRoute }; output: RunControlResult };
  /** Tickets stored on the server only: a lead splits one request into tickets (parts that wait for earlier parts, then an optional independent challenge that waits for all of them). */
  /** Server only: reusable stage templates, the caller's private ones and the team's. Save over one with its id and updatedAt; a clashing name is a 409. */
  'project.templates.list': { input: Record<string, never>; output: { templates: SavedStageTemplate[] } };
  'project.templates.save': { input: { template: StageTemplate; id?: string; updatedAt?: string }; output: { template: SavedStageTemplate } };
  'project.templates.delete': { input: { id: string; updatedAt: string }; output: { ok: true } };
  'project.tasks.fanOut': { input: { projectId: string; requestId: string; title: string; acceptance?: string; parts: { title: string; acceptance?: string; owner?: TaskOwner; after?: number[]; stage?: string }[]; review?: { title: string; acceptance?: string; owner?: TaskOwner; stage?: string } }; output: { tickets: ProjectTaskView[]; replayed: boolean } };
  /** Dashboard aggregates over the last `days` days (default 14), bucketed by the caller's UTC offset. Read-only. */
  /** `projectId`: one project's tasks, runs and activity (its Dashboard tab); omitted, every project. */
  'project.stats': { input: { days?: number; utcOffsetMinutes?: number; activityLimit?: number; projectId?: string }; output: ProjectStats };
  'project.tasks.edit': { input: { projectId: string; id: string; revision: number; patch: TaskEdit; actor?: 'import' }; output: ProjectTaskView };
  /** Refused while the task runs or while another task depends on it. */
  'project.tasks.delete': { input: { projectId: string; id: string; revision: number }; output: { deleted: true } };
  /** Manual transitions. Running and needs-input come only from real runs; verified only through project.tasks.verify. */
  'project.tasks.setState': { input: { projectId: string; id: string; revision: number; state: TaskState; reason?: string; actor?: 'import' }; output: ProjectTaskView };
  /** Structured verification. Requires implemented or review; records the folder HEAD so a later commit marks it stale. */
  'project.tasks.verify': { input: { projectId: string; id: string; revision: number; kind: VerificationKind; notes: string; command?: string; reviewer?: string; actor?: 'import' }; output: ProjectTaskView };
  /** Starts one agent run for a task at the clamped permission mode and records the attempt. */
  'project.tasks.dispatch': { input: { projectId: string; id: string; revision: number; folderId?: string; /** Why the run starts (Assign & start passes 'assignment'). Default: started by you. */ reason?: RunReason }; output: { chatId: string; runId: string } };
  'project.decisions.add': { input: { projectId: string; title: string; rationale: string; scope: string; relatedTaskIds: string[] }; output: ProjectDecision };
  'project.decisions.edit': { input: { projectId: string; id: string; title?: string; rationale?: string; scope?: string; relatedTaskIds?: string[] }; output: ProjectDecision };
  'project.decisions.replace': { input: { projectId: string; id: string; replacementId: string }; output: ProjectDecision };
  /** Versioned Project rules. `baseVersion` must match the stored version. */
  'project.instructions.set': { input: { projectId: string; text: string; baseVersion: number }; output: ProjectInstructions };
  'project.scheduler.set': { input: { projectId: string; autoDispatch?: boolean; paused?: boolean; concurrency?: number; budgetMinutes?: number; permissionMode?: ChatPermissionMode; acknowledgeFullAccess?: boolean }; output: SchedulerSettings };
  /** Creates (or returns) the pinned coordinator chat for a Project. */
  'project.coordinator.start': { input: { projectId: string }; output: { chatId: string } };
  'project.coordinator.apply': { input: { projectId: string; key: string }; output: CoordinatorProposal };
  'project.coordinator.dismiss': { input: { projectId: string; key: string }; output: CoordinatorProposal };
  'project.sources.list': { input: { projectId: string }; output: { sources: ProjectSource[] } };
  /** Adds a source, or saves a new version of one. `baseVersion` must match when updating. Running Project chats get a notice. */
  'project.sources.save': { input: { projectId: string; id?: string; kind: ProjectSourceKind; title: string; ref: string; text?: string; note?: string; enabled?: boolean; baseVersion?: number }; output: ProjectSource };
  'project.sources.remove': { input: { projectId: string; id: string }; output: { removed: true } };
  /** Builds (or returns the unchanged) handoff packet for a task, or for the Project when no task is given. */
  'project.handoff.build': { input: { projectId: string; taskId?: string }; output: HandoffPacket };
  'project.handoff.latest': { input: { projectId: string; taskId?: string }; output: { packet: HandoffPacket | null } };
  /** A recipient confirms which packet version it works from. Refused for a stale packet so old context cannot overwrite newer task state. */
  'project.handoff.ack': { input: { projectId: string; packetId: string; chatId: string; version: number }; output: HandoffAck };
  /** PRJ-07: missed-event replay. Events after `after` in order; `reset` means reload project.work instead. */
  'project.events': { input: { projectId: string; after: number; limit?: number }; output: ProjectEventsPage };
}
export type ProjectsEvent = never;
export const PROJECTS_COMMANDS = { ...PROJECT_TEAM_COMMANDS, ...PROJECT_GOVERNANCE_COMMANDS, ...AGENT_TOOLS_COMMANDS, 'project.list': true, 'project.update': true, 'project.linkFolder': true, 'project.unlinkFolder': true, 'project.preview': true, 'project.archive': true, 'project.restore': true, 'project.delete': true,
  'project.work': true, 'project.tasks.get': true, 'project.origin.get': true, 'project.team.lead':true,'project.team.lead.set':true,'project.team.brief':true, 'project.team.message': true, 'project.team.launch': true, 'project.tasks.add': true, 'project.stats': true, 'project.tasks.edit': true, 'project.tasks.delete': true, 'project.tasks.setState': true, 'project.tasks.verify': true, 'project.tasks.dispatch': true, 'project.tasks.pause': true, 'project.tasks.resume': true, 'project.tasks.cancel': true, 'project.tasks.restart': true, 'project.tasks.route': true, 'project.tasks.fanOut': true, 'project.templates.list': true, 'project.templates.save': true, 'project.templates.delete': true,
  'project.decisions.add': true, 'project.decisions.edit': true, 'project.decisions.replace': true, 'project.instructions.set': true, 'project.scheduler.set': true,
  'project.coordinator.start': true, 'project.coordinator.apply': true, 'project.coordinator.dismiss': true,
  'project.sources.list': true, 'project.sources.save': true, 'project.sources.remove': true, 'project.handoff.build': true, 'project.handoff.latest': true, 'project.handoff.ack': true, 'project.events': true } as const satisfies Record<keyof ProjectsCommands, true>;

/** Answered only by Muster Server for a project it stores (packages/server/src/store/hosted-tasks.ts); the desktop runtime has no handler for these. */
export const HOSTED_ONLY_COMMANDS: readonly (keyof ProjectsCommands)[] = ['project.tasks.pause', 'project.tasks.resume', 'project.tasks.cancel', 'project.tasks.restart', 'project.tasks.route', 'project.tasks.fanOut', 'project.templates.list', 'project.templates.save', 'project.templates.delete'];

const RANK: Record<ChatPermissionMode, number> = { 'read-only': 0, workspace: 1, auto: 2, full: 3 };
/** The dispatch never exceeds the Project's permission mode. */
export function clampPermission(task: ChatPermissionMode | null, project: ChatPermissionMode): ChatPermissionMode { return task && RANK[task] < RANK[project] ? task : project; }

/** A task is ready when it can start now and every dependency is verified. */
export function isReady(task: Pick<ProjectTaskRecord, 'state' | 'dependencies'>, byId: ReadonlyMap<string, Pick<ProjectTaskRecord, 'state'>>): boolean {
  return (task.state === 'todo' || task.state === 'failed') && task.dependencies.every(id => byId.get(id)?.state === 'verified');
}

/** Tasks laid out by depth (longest dependency chain) for the graph view. Rows keep priority then creation order. */
export interface GraphNode { id: string; col: number; row: number }
export interface GraphEdge { from: string; to: string }
export function layoutTaskGraph(tasks: readonly Pick<ProjectTaskRecord, 'id' | 'dependencies' | 'priority' | 'createdAt'>[]): { nodes: GraphNode[]; edges: GraphEdge[]; cols: number; rows: number } {
  const byId = new Map(tasks.map(t => [t.id, t])), depth = new Map<string, number>(), visiting = new Set<string>();
  const walk = (id: string): number => {
    const known = depth.get(id); if (known !== undefined) return known;
    if (visiting.has(id)) return 0;
    visiting.add(id);
    const d = byId.get(id)!.dependencies.filter(dep => byId.has(dep)).reduce((m, dep) => Math.max(m, walk(dep) + 1), 0);
    visiting.delete(id); depth.set(id, d); return d;
  };
  for (const t of tasks) walk(t.id);
  const cols: string[][] = [];
  for (const t of [...tasks].sort((a, b) => a.priority - b.priority || a.createdAt.localeCompare(b.createdAt))) (cols[depth.get(t.id)!] ??= []).push(t.id);
  const nodes = cols.flatMap((ids, col) => (ids ?? []).map((id, row) => ({ id, col, row })));
  const edges = tasks.flatMap(t => t.dependencies.filter(dep => byId.has(dep)).map(dep => ({ from: dep, to: t.id })));
  return { nodes, edges, cols: cols.length, rows: Math.max(0, ...cols.map(c => c?.length ?? 0)) };
}

/** Extracts every fenced ```muster-tasks block from coordinator text. Each block is a JSON array of ops (or one op). */
const COORDINATOR_BLOCK = /```muster-tasks[^\n]*\n([\s\S]*?)```/g;
/** Which plan block of a message starts at `start`: the number in its proposal's key (`<item id>:<number>`). */
export const coordinatorBlockIndex = (text: string, start: number): number => [...text.matchAll(COORDINATOR_BLOCK)].filter(m => m.index < start).length;
export function parseCoordinatorBlocks(text: string): { ops: CoordinatorOp[]; error?: string }[] {
  const out: { ops: CoordinatorOp[]; error?: string }[] = [];
  for (const match of text.matchAll(COORDINATOR_BLOCK)) {
    try { const raw: unknown = JSON.parse(match[1]!); const list = Array.isArray(raw) ? raw : [raw]; if (!list.length || list.length > 50) throw new Error('A block holds 1–50 operations.'); out.push({ ops: list.map(validateOp) }); }
    catch (err) { out.push({ ops: [], error: err instanceof Error ? err.message : 'Unreadable block.' }); }
  }
  return out;
}
const str = (v: unknown, field: string, max: number, optional = false): string | undefined => { if (v === undefined && optional) return undefined; if (typeof v !== 'string' || v.length > max || (!optional && !v.trim())) throw new Error(`Invalid ${field}.`); return v; };
const strs = (v: unknown, field: string): string[] | undefined => { if (v === undefined) return undefined; if (!Array.isArray(v) || v.length > 50 || v.some(x => typeof x !== 'string' || x.length > 128)) throw new Error(`Invalid ${field}.`); return v as string[]; };
const prio = (v: unknown): TaskPriority | undefined => { if (v === undefined) return undefined; if (v !== 0 && v !== 1 && v !== 2 && v !== 3) throw new Error('Priority must be 0–3.'); return v; };
const ownerKind = (v: unknown): 'user' | 'agent' | undefined => { if (v === undefined) return undefined; if (v !== 'user' && v !== 'agent') throw new Error('Owner must be "user" or "agent".'); return v; };
const compact = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
/** An optional short label; an empty one counts as not given. */
const name = (v: unknown, field: string, max: number): string | undefined => str(v, field, max, true)?.trim() || undefined;
function validateOp(raw: unknown): CoordinatorOp {
  if (!raw || typeof raw !== 'object') throw new Error('Each operation must be an object.');
  const o = raw as Record<string, unknown>;
  if (o.op === 'create') return compact<CoordinatorOp>({ op: 'create', ref: str(o.ref, 'ref', 64, true), title: str(o.title, 'title', 500)!.trim(), acceptance: str(o.acceptance, 'acceptance', 4000, true), dependsOn: strs(o.dependsOn, 'dependsOn'), owner: ownerKind(o.owner), priority: prio(o.priority), assignee: name(o.assignee, 'assignee', 128), stage: name(o.stage, 'stage', 60), review: o.review === true ? true : undefined });
  if (o.op === 'update') return compact<CoordinatorOp>({ op: 'update', id: str(o.id, 'task id', 128)!, title: str(o.title, 'title', 500, true), acceptance: str(o.acceptance, 'acceptance', 4000, true), dependsOn: strs(o.dependsOn, 'dependsOn'), owner: ownerKind(o.owner), priority: prio(o.priority), assignee: name(o.assignee, 'assignee', 128) });
  if (o.op === 'status') { const state = o.state; if (state !== 'todo' && state !== 'blocked' && state !== 'review' && state !== 'implemented' && state !== 'cancelled') throw new Error('Coordinator status must be todo, blocked, review, implemented or cancelled.'); return compact<CoordinatorOp>({ op: 'status', id: str(o.id, 'task id', 128)!, state, reason: str(o.reason, 'reason', 2000, true) }); }
  if (o.op === 'goal') return { op: 'goal', text: str(o.text, 'goal', 4000)!.trim() };
  if (o.op === 'decision') return compact<CoordinatorOp>({ op: 'decision', title: str(o.title, 'decision title', 500)!.trim(), rationale: str(o.rationale, 'rationale', 8000, true), scope: str(o.scope, 'scope', 500, true), relatedTaskIds: strs(o.relatedTaskIds, 'relatedTaskIds') });
  throw new Error(`Unknown operation ${JSON.stringify(o.op)}.`);
}

import { LocalWorkspace, workerAgentId, type Invoke, type LocalPart } from '../../agent-app/src/runtime/workspace-local.ts';
import type { DashboardData, HostedFileRef, LedgerEntry, LedgerView, WorkspaceBadge, WorkspaceComment, WorkspaceInboxItem, WorkspaceList, WorkspaceRow, WorkspaceSnapshot, WorkspaceTaskDetail } from '../../agent-app/src/shared/domains/paperclip-protocol.ts';
import type { ProjectWorkState } from '../../agent-app/src/shared/domains/projects-protocol.ts';
import type { TaskUsage, UsageReport, UsageRow, UsageTotals } from '../../agent-app/src/shared/model-catalog.ts';
import { CHANGES_MARKER } from '../../agent-app/src/shared/run-result.ts';
import type { Principal } from './auth/accounts.ts';
import type { RuntimeHost } from './runtime-host.ts';
import type { HostedTasks } from './store/hosted-tasks.ts';
import type { HostedFile } from './store/hosted-outputs.ts';
import type { HostedReceipt } from './store/hosted-receipts.ts';
import type { HandIn } from './store/hosted-review.ts';
import { currentFindings } from './store/task-conflicts.ts';

// The workspace the web app draws (sidebar tasks, Tasks, Roster, Inbox, Ledger, Outputs, Budget) is built by the embedded desktop runtime from its own
// database. A project whose tickets live in PostgreSQL has none there, so those views read zero. These functions add what the server holds
// (tickets, workers, usage reports, history) to the runtime's answer, in the same shapes, over only the projects the person may see.

export interface HostedWorkspace {
  store: HostedTasks; runtime: RuntimeHost;
  /** The hosted `project.work` for one project: the runtime's own parts plus the PostgreSQL tickets, worker slots and receipts. */
  work: (projectId: string) => Promise<ProjectWorkState>;
  /** Projects the person may read; null means every project. */
  visible: ReadonlySet<string> | null;
  /** The person looking: tickets owned by anyone else carry that person's name instead of "You". */
  viewer?: string;
}

type Listed = { id: string; name: string; archived?: boolean };
/** The hosted projects the person may see, by id, in the runtime's own order. */
export async function hostedProjects(d: HostedWorkspace): Promise<Listed[]> {
  const all = ((await d.runtime.invoke('project.list', undefined as never)) as Listed[]).filter(p => !p.archived && (!d.visible || d.visible.has(p.id)));
  const owned = await d.store.ownedAmong(all.map(p => p.id));
  return all.filter(p => owned.has(p.id));
}

/** The desktop's own workspace builder, fed by the hosted project reads, over these projects. */
async function hostedLocal(d: HostedWorkspace, projects: readonly Listed[]) {
  const ids = new Set(projects.map(p => p.id));
  const details = ((await d.runtime.invoke('project.list', undefined as never)) as Listed[]).filter(p => ids.has(p.id));
  const names = new Map<string, string>();
  const invoke = (async (command: string, input: { projectId?: string }) => {
    if (command === 'project.list') return details;
    if (command === 'project.work') {
      const work = await d.work(input.projectId as string);
      const people = [...new Set(work.tasks.items.filter(t => t.owner.kind === 'user' && t.owner.id !== d.viewer).map(t => t.owner.id))].filter(id => !names.has(id));
      for (const [id, name] of await d.store.names(people)) names.set(id, name);
      return work;
    }
    if (command === 'project.members.list') return d.runtime.invoke(command, input as never);
    // A ticket's review is already the Inbox row of the ticket itself.
    if (command === 'project.gov.summary') return { items: [], hidden: [], held: [] };
    if (command === 'mailbox.list') return { messages: [], unacked: 0 };
    throw new Error(`Unexpected command ${command}.`);
  }) as unknown as Invoke;
  return new LocalWorkspace(invoke, () => ({ repo: null, cwd: null }), undefined, id => id === d.viewer ? undefined : names.get(id), true);
}

/** The workspace rows of the hosted projects, built by the same code that builds the desktop's. */
export async function hostedPart(d: HostedWorkspace, projects: readonly Listed[]): Promise<LocalPart> {
  return (await hostedLocal(d, projects)).snapshot();
}

const fileRef = ({ id, name, size, sha256, contentType, state, at }: HostedFile): HostedFileRef => ({ id, name, size, sha256, contentType, state, at });
/** The worker's own bookkeeping line; the attempt's outcome already says it. */
const NOISE = 'The command exited normally.';

/** One hand-in as a turn of the ticket's thread: who, the values it found as they were reported, the rest of its text, and its files. */
function handInTurn(h: HandIn, files: readonly HostedFile[], viewer: string | undefined): WorkspaceComment {
  const findings = currentFindings(h.entries, CHANGES_MARKER), text = h.entries.filter(e => e !== NOISE && !currentFindings([e], CHANGES_MARKER).length);
  const author: WorkspaceComment['author'] = h.carried ? { kind: 'agent', id: null, label: 'Before the move to this server' }
    : h.worker ? { kind: 'agent', id: workerAgentId(h.worker.id), label: h.worker.name }
    : { kind: 'user', id: h.actor, label: h.actor === viewer ? 'You' : h.person ?? 'Someone' };
  return { id: `handin:${h.revision}`, author, body: text.join('\n\n'), createdAt: h.at, runId: h.leaseId, ...(findings.length ? { findings } : {}), ...(files.length ? { files: files.map(fileRef) } : {}) };
}

/**
 * One hosted ticket in the shape of the ticket page (header, description, thread, runs), built by the code that builds the desktop's, plus what only the
 * server holds: what each attempt handed in with its files and reported cost, and the review as this person may act on it.
 * Throws "no longer exists" for an id that is not among these projects.
 */
export async function hostedTaskDetail(d: HostedWorkspace, projects: readonly Listed[], taskId: string, principal: Principal): Promise<WorkspaceTaskDetail> {
  const base = await (await hostedLocal(d, projects)).detail(taskId), { id, projectId } = base.task;
  if (!projectId) return base;
  const page = await d.store.page(projectId, principal, id);
  const [receipts, byTask] = [await d.store.receipts([projectId], 200, id), await d.store.files.filesOf([projectId], [id])];
  const files = byTask.get(id) ?? [], attempts = new Set(page.handIns.map(h => h.leaseId));
  const turns = page.handIns.map(h => handInTurn(h, h.leaseId ? files.filter(f => f.leaseId === h.leaseId) : [], d.viewer));
  // A file from an attempt that never finished is still the ticket's: it is shown, and said to belong to no result.
  for (const leaseId of new Set(files.map(f => f.leaseId).filter(l => !attempts.has(l)))) {
    const left = files.filter(f => f.leaseId === leaseId);
    turns.push({ id: `files:${leaseId}`, author: { kind: 'agent', id: null, label: receipts.find(r => r.leaseId === leaseId)?.worker ?? 'Worker' }, runId: leaseId, files: left.map(fileRef),
      body: page.older ? 'Attached by an earlier attempt.' : 'Attached by an attempt that has not handed anything in.', createdAt: left.map(f => f.at).sort().at(-1)! });
  }
  if (page.older) turns.push({ id: 'older', author: { kind: 'system', id: null, label: 'Muster' }, body: 'Older hand-ins are not shown here; they are in the ticket\u2019s history.', createdAt: page.handIns[0]!.at });
  return { ...base, comments: [...base.comments, ...turns].sort((a, b) => a.createdAt.localeCompare(b.createdAt)), receipts: receipts.map(entry),
    cards: [...base.cards, ...(page.stage ? [{ kind: 'stage' as const, id: `stage:${id}:${page.stage.reviewedRevision}`, at: page.stage.updatedAt, stage: page.stage }] : [])] };
}

const RANK = { critical: -1, high: 0, medium: 1, low: 2 } as const;
const URGENT = new Set(['question', 'approval', 'blocked', 'failed_run', 'agent_error', 'budget', 'mention', 'checkout']);

export function hostedSnapshot(base: WorkspaceSnapshot, part: LocalPart, projectIds: ReadonlySet<string>): WorkspaceSnapshot {
  const theirs = new Map(part.projects.map(p => [p.id, p]));
  const projects = base.projects.map(p => { const mine = theirs.get(p.id); return mine ? { ...p, taskCount: mine.taskCount, openCount: mine.openCount, paused: mine.paused } : p; });
  // The runtime knows nothing of a hosted ticket; its own rows for these projects (members, mail) stay and the hosted ones replace what they overlap.
  const tasks = [...base.tasks.filter(t => !t.projectId || !projectIds.has(t.projectId)), ...part.tasks];
  const fresh = new Map(part.agents.map(a => [a.id, a]));
  const agents = [...base.agents.map(a => fresh.get(a.id) ?? a), ...part.agents.filter(a => !base.agents.some(b => b.id === a.id))];
  const runs = [...base.runs, ...part.runs].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const inbox = [...base.inbox.filter(i => !i.projectId || !projectIds.has(i.projectId) || !i.id.startsWith('task:')), ...part.inbox.filter(i => i.id.startsWith('task:'))]
    .sort((a, b) => RANK[a.severity] - RANK[b.severity] || b.at.localeCompare(a.at));
  return { ...base, projects, tasks, agents, runs, inbox,
    counts: { liveRuns: runs.filter(r => r.status === 'running').length, inbox: inbox.filter(i => i.kind !== 'mail').length, failedRuns: runs.filter(r => r.status === 'failed').length, openTasks: tasks.filter(t => t.status !== 'done' && t.status !== 'cancelled').length } };
}

/** The sidebar badge counts what is urgent; a hosted project adds its own urgent rows and its running work. */
export function hostedBadge(base: WorkspaceBadge, part: LocalPart): WorkspaceBadge {
  const urgent = part.inbox.filter((i: WorkspaceInboxItem) => i.id.startsWith('task:') && URGENT.has(i.kind)).length;
  return { ...base, inbox: base.inbox + urgent, liveRuns: base.liveRuns + part.runs.filter(r => r.status === 'running').length };
}

const entry = (r: HostedReceipt): LedgerEntry => ({
  id: `hosted:${r.leaseId}:${r.requestId}`, seq: null, source: 'local', chatId: null, runId: r.leaseId, taskId: r.taskId, projectId: r.projectId, trigger: 'worker', agent: r.worker ?? 'Worker',
  provider: r.provider, model: r.model, tokens: { input: r.inputTokens, cached: 0, output: r.outputTokens, reasoning: 0 }, costUsd: r.costUsd, tools: [], approvals: 0, tests: 0, files: null,
  startedAt: new Date(Date.parse(r.at) - r.durationMs).toISOString(), endedAt: r.at, durationMs: r.durationMs, outcome: r.outcome, prevHash: r.prevHash, hash: r.hash,
});

/** A hosted receipt carries its link in the server's receipt chain (not the desktop's chain, whose verdict is left as the runtime gave it; `server.audit.verify` checks the receipt chain). */
export function hostedLedger(base: LedgerView, receipts: readonly HostedReceipt[], limit: number): LedgerView {
  return { ...base, entries: [...base.entries, ...receipts.map(entry)].sort((a, b) => b.endedAt.localeCompare(a.endedAt)).slice(0, limit) };
}

const none = (): UsageTotals => ({ inputTokens: 0, cachedInputTokens: 0, cacheWriteTokens: 0, outputTokens: 0, reasoningOutputTokens: 0, requests: 0 });
const add = (a: UsageTotals, b: UsageTotals): UsageTotals => ({ inputTokens: a.inputTokens + b.inputTokens, cachedInputTokens: a.cachedInputTokens + b.cachedInputTokens, cacheWriteTokens: a.cacheWriteTokens + b.cacheWriteTokens, outputTokens: a.outputTokens + b.outputTokens, reasoningOutputTokens: a.reasoningOutputTokens + b.reasoningOutputTokens, requests: a.requests + b.requests });
const totalsOf = (r: HostedReceipt): UsageTotals => ({ ...none(), inputTokens: r.inputTokens, outputTokens: r.outputTokens, requests: 1 });

/** What the project spent, runtime and workers together: by provider and model, and by ticket. */
export function hostedUsage(base: UsageReport, receipts: readonly HostedReceipt[]): UsageReport {
  if (!receipts.length) return base;
  const rows = new Map<string, UsageRow>(base.rows.map(r => [`${r.providerId}\u0000${r.model}`, r]));
  const tasks = new Map<string, TaskUsage>((base.tasks ?? []).map(t => [t.taskId, t]));
  let totals = base.totals, cost = base.costUsd, updatedAt = base.updatedAt;
  for (const r of receipts) {
    const t = totalsOf(r), key = `${r.provider}\u0000${r.model}`, row = rows.get(key);
    rows.set(key, row ? { ...row, totals: add(row.totals, t), costUsd: (row.costUsd ?? 0) + r.costUsd } : { providerId: r.provider, model: r.model, totals: t, pricing: null, costUsd: r.costUsd });
    const task = tasks.get(r.taskId);
    tasks.set(r.taskId, task ? { ...task, totals: add(task.totals, t), costUsd: (task.costUsd ?? 0) + r.costUsd } : { taskId: r.taskId, title: r.title, totals: t, costUsd: r.costUsd, unpricedTokens: 0 });
    totals = add(totals, t); cost = (cost ?? 0) + r.costUsd;
    if (!updatedAt || r.at > updatedAt) updatedAt = r.at;
  }
  // Sums of micro-dollar amounts carry binary noise (0.1150000…02); the report shows what was reported.
  const clean = (v: number | null) => v === null ? null : Math.round(v * 1e6) / 1e6;
  return { ...base, rows: [...rows.values()].map(r => ({ ...r, costUsd: clean(r.costUsd) })), totals, costUsd: clean(cost), tasks: [...tasks.values()].map(t => ({ ...t, costUsd: clean(t.costUsd) })), updatedAt };
}

/** Outputs and activity of the hosted projects, as the same rows the Outputs and Activity pages already list. */
export async function hostedList(d: HostedWorkspace, base: WorkspaceList, projects: readonly Listed[]): Promise<WorkspaceList> {
  const names = new Map(projects.map(p => [p.id, p.name])), ids = projects.map(p => p.id);
  if (base.kind === 'artifacts') {
    const listed = await d.store.outputs(ids, 200);
    const files = await d.store.files.filesOf(ids, listed.map(o => o.taskId));
    const rows: WorkspaceRow[] = listed.map(o => ({ id: `output:${o.taskId}`, title: o.title, detail: `${names.get(o.projectId) ?? 'Project'} · ${o.note}`.slice(0, 400),
      status: o.state === 'verified' ? 'verified' : 'review', at: o.at, source: 'local' as const, projectId: o.projectId, taskId: o.taskId, agent: o.worker,
      ...(files.get(o.taskId)?.length ? { files: files.get(o.taskId)!.map(fileRef) } : {}) }));
    return { ...base, rows: [...rows, ...base.rows] };
  }
  const rows: WorkspaceRow[] = (await d.store.activity(ids, 100)).map(a => ({ id: a.id, title: a.summary, detail: names.get(a.projectId) ?? 'Project', status: null, at: a.at, source: 'local' as const, projectId: a.projectId, taskId: a.taskId }));
  return { ...base, rows: [...rows, ...base.rows].sort((a, b) => (b.at ?? '').localeCompare(a.at ?? '')) };
}

/** The Budget page's spend for the month: what the runtime observed plus what workers reported since the same moment. */
export function hostedSpend(base: DashboardData, receipts: readonly HostedReceipt[]): DashboardData {
  const since = Date.parse(base.spend.since), mine = receipts.filter(r => !Number.isFinite(since) || Date.parse(r.at) >= since);
  if (!mine.length) return base;
  const usd = Math.round(((base.spend.usd ?? 0) + mine.reduce((sum, r) => sum + r.costUsd, 0)) * 1e6) / 1e6;
  return { ...base, spend: { ...base.spend, usd, pricedTurns: base.spend.pricedTurns + mine.length, tokens: base.spend.tokens + mine.reduce((sum, r) => sum + r.inputTokens + r.outputTokens, 0) } };
}

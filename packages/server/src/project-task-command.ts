import { PolicyError } from './policy.ts';
import { randomUUID } from 'node:crypto';
import type { RuntimeHost } from './runtime-host.ts';
import type { HostedTasks } from './store/hosted-tasks.ts';
import type { Principal } from './auth/accounts.ts';
import { mergeStats, type HostedSink } from './store/hosted-read.ts';
import { HOSTED_PACKET, type HandoffContext } from './store/hosted-handoff.ts';
import { coordinatorCommand } from './hosted-coordinator.ts';
import { stillHidden } from './store/inbox-dismissals.ts';
import { hostedBadge, hostedLedger, hostedList, hostedPart, hostedProjects, hostedSnapshot, hostedSpend, hostedTaskDetail, hostedUsage, type HostedWorkspace } from './hosted-workspace.ts';
import type { DashboardData, LedgerView, WorkspaceBadge, WorkspaceList, WorkspaceSnapshot } from '../../agent-app/src/shared/domains/paperclip-protocol.ts';
import type { UsageReport } from '../../agent-app/src/shared/model-catalog.ts';
import type { ProjectActivity } from '../../agent-app/src/shared/protocol.ts';
import type { ProjectStats, ProjectWorkState } from '../../agent-app/src/shared/domains/projects-protocol.ts';

/** What the dispatcher knows that this module does not: who hears about a decision or a change, and which projects the person may see. */
export interface TaskCommandContext { sink?: HostedSink; /** Projects the person may read; null or absent means every project (an owner or administrator). */ visible?: ReadonlySet<string> | null }

// The dashboard counts a hosted project's tickets next to the desktop runtime's own, over only the projects the person may see.
async function dashboard(store: HostedTasks | undefined, runtime: RuntimeHost, input: Record<string, unknown>, raw: unknown, visible: ReadonlySet<string> | null) {
  const days = Math.max(1, Math.min(90, Math.floor(Number(input.days ?? 14)) || 14)), utcOffsetMinutes = Math.max(-840, Math.min(840, Math.round(Number(input.utcOffsetMinutes ?? 0)) || 0));
  const activityLimit = Math.max(1, Math.min(50, Number(input.activityLimit ?? 12) || 12));
  const projects = (await runtime.snapshot(true)).projects as { id: string; name?: string }[];
  const names = new Map(projects.map(p => [p.id, p.name ?? 'Project']));
  const named = (s: Awaited<ReturnType<NonNullable<typeof store>['stats']>>): ProjectStats => ({ ...s, activity: s.activity.map(a => ({ ...a, projectName: names.get(a.projectId) ?? 'Project' })) as (ProjectActivity & { projectName: string })[] });
  const parts: ProjectStats[] = [];
  const scoped = typeof input.projectId === 'string' ? input.projectId : undefined;
  if (scoped) {
    parts.push(await runtime.invoke('project.stats', raw) as ProjectStats);
    if (store && await store.owns(scoped)) parts.push(named(await store.stats({ projectIds: [scoped], days, utcOffsetMinutes, activityLimit })));
  } else if (!visible) {
    parts.push(await runtime.invoke('project.stats', raw) as ProjectStats);
    if (store) parts.push(named(await store.stats({ projectIds: null, days, utcOffsetMinutes, activityLimit })));
  } else {
    // The runtime can only add up every project or one: a person's dashboard is the sum of the ones they were granted.
    const ids = projects.map(p => p.id).filter(id => visible.has(id));
    for (const id of ids) parts.push(await runtime.invoke('project.stats', { ...input, projectId: id }) as ProjectStats);
    if (store) parts.push(named(await store.stats({ projectIds: [...await store.ownedAmong(ids)], days, utcOffsetMinutes, activityLimit })));
  }
  return mergeStats(parts, activityLimit);
}

const hostedWorkspaceOf = (store: HostedTasks, runtime: RuntimeHost, principal: Principal, ctx: TaskCommandContext): HostedWorkspace => ({ store, runtime, visible: ctx.visible ?? null, viewer: principal.user.id,
  work: projectId => projectTaskCommand(store, runtime, principal, 'project.work', { projectId, activityLimit: 200 }, ctx) as Promise<ProjectWorkState> });

const emptyView = (name: string, input: Record<string, unknown>) => name === 'paperclip.badge'
  ? { connected: false, inbox: 0, liveRuns: 0, mail: 0, chatIds: [], company: null, orgs: {} } as WorkspaceBadge
  : { kind: input.kind, rows: [], note: '' } as WorkspaceList;

const WORKSPACE_VIEW = /^(paperclip\.(snapshot|badge|ledger|list|dashboard)|models\.usage\.project)$/;
/** The workspace views the web app draws, with the hosted projects' tickets, workers and receipts added to what the runtime knows. */
async function workspaceView(store: HostedTasks, runtime: RuntimeHost, principal: Principal, name: string, raw: unknown, ctx: TaskCommandContext) {
  const input = (raw ?? {}) as Record<string, unknown>;
  // The runtime's badge and Outputs and Activity lists are not narrowed per person, so a person who cannot see everything starts from nothing and gets the hosted projects they may read.
  const base = ctx.visible && (name === 'paperclip.badge' || name === 'paperclip.list') ? emptyView(name, input) : await runtime.invoke(name, raw as never);
  const d = hostedWorkspaceOf(store, runtime, principal, ctx);
  if (name === 'models.usage.project') {
    if (typeof input.projectId !== 'string' || !await store.owns(input.projectId)) return base;
    return hostedUsage(base as UsageReport, await store.receipts([input.projectId], 5000));
  }
  if (name === 'paperclip.list' && input.kind !== 'artifacts' && input.kind !== 'audit') return base;
  const projects = await hostedProjects(d);
  if (!projects.length) return base;
  const ids = projects.map(p => p.id);
  if (name === 'paperclip.dashboard') {
    // One project's page counts only that project; the all-projects page counts every hosted project the person may see.
    const scoped = typeof input.projectId === 'string' ? ids.filter(id => id === input.projectId) : ids;
    return scoped.length ? hostedSpend(base as DashboardData, await store.receipts(scoped, 5000)) : base;
  }
  if (name === 'paperclip.ledger') return hostedLedger(base as LedgerView, await store.receipts(ids, 1000), typeof input.limit === 'number' ? Math.min(Math.max(input.limit, 1), 1000) : 200);
  if (name === 'paperclip.list') return hostedList(d, base as WorkspaceList, projects);
  const part = await hostedPart(d, projects);
  // What this person dismissed stays hidden until the ticket changes; other people's Inboxes are not affected.
  const hidden = new Map((await store.dismissedInbox(principal.user.id)).map(r => [r.id, r.at]));
  if (hidden.size) part.inbox = part.inbox.filter(row => !(row.id.startsWith('task:') && stillHidden(row, hidden)));
  return name === 'paperclip.badge' ? hostedBadge(base as WorkspaceBadge, part) : hostedSnapshot(base as WorkspaceSnapshot, part, new Set(ids));
}

const ACTIVITY_ID = /^[a-zA-Z0-9_-]{1,128}$/;
/** The runtime keeps its own activity for the project (settings, members, decisions); the hosted store keeps the ticket history. One newest-first list. */
async function mergedActivity(store: HostedTasks, runtime: RuntimeHost, principal: Principal, projectId: string, input: Record<string, unknown>, raw: unknown, sink?: HostedSink) {
  const hosted = await store.run(projectId, principal, 'project.activity.query', input, sink) as { items: ProjectActivity[]; truncated: boolean; actors: string[] };
  // A hosted row id ('task:12') is not a runtime id. Plain string order puts every runtime id (hex) below it, so the runtime is asked for
  // everything at that time, which is exactly what its own rows below a hosted id are.
  let forRuntime = raw;
  if (typeof input.before === 'string') {
    const cut = input.before.lastIndexOf('|');
    if (cut > 0 && !ACTIVITY_ID.test(input.before.slice(cut + 1))) forRuntime = { ...input, before: `${input.before.slice(0, cut)}|zzzz` };
  }
  const own = await runtime.invoke('project.activity.query', forRuntime as never) as { items: ProjectActivity[]; truncated: boolean; actors: string[] };
  const limit = input.limit === undefined ? 50 : Number(input.limit);
  const all = [...hosted.items, ...own.items].sort((a, b) => a.createdAt === b.createdAt ? (a.id < b.id ? 1 : -1) : a.createdAt < b.createdAt ? 1 : -1);
  const items = all.slice(0, limit), truncated = all.length > limit || hosted.truncated || own.truncated, last = items[items.length - 1];
  return { items, truncated, nextCursor: truncated && last ? `${last.createdAt}|${last.id}` : null, actors: [...new Set([...hosted.actors, ...own.actors])].sort() };
}

/** What a hosted packet quotes from the desktop runtime (its goal and rules versions, sources, active decisions). Best effort: a runtime that cannot answer gives a packet without it. */
async function handoffContext(runtime: RuntimeHost, projectId: string): Promise<HandoffContext> {
  try {
    const work = await runtime.invoke('project.work', { projectId, activityLimit: 1 } as never) as Partial<ProjectWorkState>;
    return { goalVersion: work.context?.goalVersion, instructionsVersion: work.context?.instructionsVersion, headSha: work.context?.headSha, sources: work.context?.sources ?? [],
      decisions: (work.decisions?.items ?? []).filter(d => d.status === 'active').map(d => ({ id: d.id, title: d.title })) };
  } catch { return {}; }
}

// Called only after the RPC role, project and team policy checks. Never opt an
// existing project in: the runtime still owns synchronous execution and imports.
export async function projectTaskCommand(store: HostedTasks | undefined, runtime: RuntimeHost, principal: Principal, name: string, raw: unknown, ctx: TaskCommandContext = {}) {
  const input = (raw ?? {}) as Record<string, unknown>;
  const sink = ctx.sink;
  if (store && WORKSPACE_VIEW.test(name)) return workspaceView(store, runtime, principal, name, raw, ctx);
  if (store && name === 'paperclip.inbox.dismissed') {
    const own = await runtime.invoke(name, raw as never) as { items: { id: string; at: string }[] };
    return { ...own, items: [...own.items, ...await store.dismissedInbox(principal.user.id)] };
  }
  if (name === 'project.stats' && (ctx.visible || store)) {
    const scoped = typeof input.projectId === 'string' ? input.projectId : undefined;
    if (!scoped || (store && await store.owns(scoped))) {
      if (scoped && !(await runtime.snapshot(true)).projects.some(p => p.id === scoped)) throw new PolicyError('Project not found.',404,'not-found');
      return dashboard(store, runtime, input, raw, ctx.visible ?? null);
    }
  }
  // Never forward a lease operation to the desktop dispatcher, even for a stale project ID.
  if (name === 'project.tasks.dispatch' && input.action !== undefined &&
      (!store || typeof input.projectId !== 'string' || !await store.owns(input.projectId)))
    throw new PolicyError('Unsupported lease operation.',409,'unsupported');
  if (name === 'project.create' && input.taskStorage === 'postgres') {
    if (!store) throw new PolicyError('PostgreSQL is not configured.',409,'unsupported');
    const id = randomUUID();
    const { taskStorage: _, ...options } = input;
    await store.reserve(id, principal.user.id);
    const project = await runtime.createReservedProject(id, options);
    if (project.id !== id) throw new PolicyError('Project reservation mismatch.',503,'task-storage');
    await store.enroll(id);
    return project;
  }
  // The ticket page asks for a ticket by id alone. A PostgreSQL ticket is in none of the desktop's tables, so the server answers for the projects it holds
  // (only those the person may read); any other id is still the desktop's.
  if (store && name === 'paperclip.task' && typeof input.projectId !== 'string' && typeof input.id === 'string') {
    const d = hostedWorkspaceOf(store, runtime, principal, ctx), projects = await hostedProjects(d);
    if (projects.length) try { return await hostedTaskDetail(d, projects, input.id, principal); } catch (error) { if (!/no longer exists/.test(error instanceof Error ? error.message : '')) throw error; }
  }
  // The desktop's review commands read the desktop runtime's own database. For a hosted ticket they are answered from the hosted history.
  if (store && /^(project\.gov\.(task|summary)|paperclip\.task|project\.tasks\.decide)$/.test(name)) {
    if (typeof input.projectId !== 'string' || !await store.owns(input.projectId)) return runtime.invoke(name, raw);
    if (!(await runtime.snapshot(true)).projects.some(p => p.id === input.projectId))
      throw new PolicyError('Project not found.',404,'not-found');
    return store.review(input.projectId,principal,name,input,sink);
  }
  // Lifecycle commands: the desktop runtime owns the project row, the hosted store owns its tickets and its workers.
  if (store && /^project\.(preview|delete|archive|restore)$/.test(name)) {
    const id = input.id;
    if (typeof id === 'string' && await store.owns(id)) {
      // Deleting would drop the project while its tickets, history and worker scope stay behind in PostgreSQL.
      if (name === 'project.delete') throw new PolicyError('Deleting a project whose tickets are stored in PostgreSQL is not supported yet. Archive it instead.',409,'unsupported');
      if (name === 'project.preview') {
        const base = await runtime.invoke(name, raw) as { tasks: unknown };
        return { ...base, tasks: await store.impact(id, principal) };
      }
      const result = await runtime.invoke(name, raw);
      await store.setPaused(id, name === 'project.archive');
      return result;
    }
    return runtime.invoke(name, raw);
  }
  // Changing the budget takes effect for the very next claim, not at the next time the project is read.
  if (store && name === 'project.team.settings.set' && typeof input.projectId === 'string' && await store.owns(input.projectId)) {
    const saved = await runtime.invoke(name, raw as never) as { monthlyBudgetUsd?: number | null } | undefined;
    await store.setBudget(input.projectId, saved?.monthlyBudgetUsd ?? null);
    return saved;
  }
  if (!store || !/^(project\.(tasks\.|activity\.|work$|stats$|preview$|events$|export$|handoff\.|coordinator\.|team\.launch$)|org\.import\.apply$)/.test(name))
    return runtime.invoke(name, raw);
  const projectId = name === 'project.preview' ? input.id : input.projectId;
  if (typeof projectId !== 'string' || !await store.owns(projectId)) return runtime.invoke(name, raw);
  if (!(await runtime.snapshot(true)).projects.some(p => p.id === projectId))
    throw new PolicyError('Project not found.',404,'not-found');
  if (name.startsWith('project.coordinator.')) return coordinatorCommand(store, runtime, principal, name, projectId, input, sink);
  if (name === 'project.activity.query') return mergedActivity(store, runtime, principal, projectId, input, raw, sink);
  // A packet for a ticket is built from the hosted ticket. A project-level packet, and a packet the desktop runtime built, stay the runtime's.
  if (name === 'project.handoff.build' || name === 'project.handoff.latest') {
    if (input.taskId === undefined) return runtime.invoke(name, raw as never);
    return store.run(projectId,principal,name,input,sink,name === 'project.handoff.build' ? await handoffContext(runtime, projectId) : {});
  }
  if (name === 'project.handoff.ack' && !HOSTED_PACKET.test(String(input.packetId))) return runtime.invoke(name, raw as never);
  // The monthly budget lives in the project's settings (the runtime's table); the claim query reads the copy in PostgreSQL, refreshed whenever the project is read.
  if (name === 'project.work') {
    // A settings read that fails never fails the project read: the limit already stored stays in force.
    try {
      const settings = await runtime.invoke('project.team.settings', { projectId } as never) as { monthlyBudgetUsd?: number | null } | undefined;
      if (settings && settings.monthlyBudgetUsd !== undefined) await store.setBudget(projectId, settings.monthlyBudgetUsd);
    } catch { /* keep the stored limit */ }
  }
  const result = await store.run(projectId,principal,name,input,sink);
  if (name === 'project.export') {
    // The project row, folders, chats and decisions are the runtime's; the tickets and their history are PostgreSQL's.
    const base = await runtime.invoke(name, raw) as { tasks: { items: unknown[]; truncated: boolean }; activity: { items: ProjectActivity[]; truncated: boolean } };
    if (base.tasks.items.length || base.tasks.truncated) throw new PolicyError('Conflicting runtime tasks.', 409, 'conflict');
    const { tasks, activity } = result as { tasks: typeof base.tasks; activity: typeof base.activity };
    const items = [...activity.items, ...base.activity.items].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return { ...base, tasks, activity: { items: items.slice(0, 200), truncated: items.length > 200 || activity.truncated || base.activity.truncated } };
  }
  if (name !== 'project.work') return result;
  const base = await runtime.invoke(name, raw) as ProjectWorkState;
  if (base.tasks.items.length || base.tasks.truncated) throw new PolicyError('Conflicting runtime tasks.',409,'conflict');
  // The runtime event cursor does not cover SQL revisions.
  const { eventSeq: _, ...work } = base;
  const { tasks, activity, dispatching, capacity } = result as Pick<ProjectWorkState,'tasks'|'activity'|'dispatching'|'capacity'>;
  const items = [...activity.items,...base.activity.items].sort((a,b) => b.createdAt.localeCompare(a.createdAt));
  const limit = Number(input.activityLimit ?? 100);
  return { ...work, tasks, dispatching, capacity, activity: { items:items.slice(0,limit), truncated:items.length > limit || activity.truncated || base.activity.truncated } };
}

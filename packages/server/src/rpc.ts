/**
 * POST /rpc dispatcher. `server.*` commands are the server's own (accounts, admin console, connectors, cost, audit); every other command
 * goes to the agent runtime after the role allowlist (policy.ts) and per-project checks (access.ts), and its result is narrowed to what
 * the caller may see. Turn-starting commands record who started the turn, which is how cost per person is attributed.
 */
import { MAX_KEEP } from './store/pg-backup-admin.ts';
import { randomUUID } from 'node:crypto';
import type { Snapshot } from '../../agent-app/src/shared/protocol.ts';
import { accessView, authorizeResource, canAccess, canSeeChat, canSeeProject, canWriteProject, filterOutput, indirectLookup, personalizeInput, plainId, PERSONAL_IDS, type AccessView } from './access.ts';
import type { Accounts, Principal } from './auth/accounts.ts';
import { AuthError, isPerson, publicUser, RANK } from './auth/accounts.ts';
import type { AuditLog } from './audit.ts';
import { costReport, ownCostReport } from './cost.ts';
import { buildReadiness } from './readiness.ts';
import { CONNECTOR_TYPES } from './connectors/catalog.ts';
import type { ConnectorRegistry } from './connectors/registry.ts';
import type { RemoteAgents } from './agents/remote.ts';
import { rejectIdentity, type HostedMcp } from './mcp-hosted/broker.ts';
import { parseMatch } from './connectors/router.ts';
import { runActor } from './mcp-hosted/wire.ts';
import { checkMemoryCommand, memoryEngine, memoryAccess, memoryPreferences, memoryTarget, privateAccount, workspaceMemory } from './memory-policy.ts';
import { readWorkbookBytes } from '../../agent-app/src/runtime/workbook-preview.ts';
import { cleanOrgName } from './config.ts';
import { extensionOf } from './output-rules.ts';
import { projectTaskCommand } from './project-task-command.ts';
import { HOSTED_ITEM } from './store/inbox-dismissals.ts';
import { authorizeCommand, parseTeamPolicyInput, PolicyError, readTeamPolicy, ROLE_RANK, TEAM_POLICY_KEY, type CommandClass } from './policy.ts';
import type { RuntimeHost } from './runtime-host.ts';
import { PolicyInputError } from './tool-policy.ts';
import { PROJECT_ROLES, type OrgRole, type ProjectRole, type ServerStore, type UserRecord } from './store/types.ts';

export interface RpcContext {
  store: ServerStore; accounts: Accounts; audit: AuditLog; runtime: RuntimeHost | null; registry: ConnectorRegistry; removal?: import('./removal.ts').RemovalCascade; agents: RemoteAgents; notifications?: { invalidate(): void }; toolPolicy?: import('./tool-policy.ts').ToolPolicy; hostedMcp?: HostedMcp; eventsTickets?: import('./net/events-ticket.ts').EventsTickets; outputLinks?: import('./net/output-link.ts').OutputLinks; pgBackups?: import('./store/pg-backup-admin.ts').PgBackups;
  runtimeDir: string; version: string; startedAt: number; inviteUrl(token: string): string;
  /** Bumped whenever access or chat ownership changes, so cached per-client views refresh. */
  bumpAccess(): void;
  /** Sends an event to every connected client that may see it (the server filters it per person); used for changes the runtime does not know about. */
  publish?(event: import('../../agent-app/src/shared/protocol.ts').AgentEvent): void;
  /** The current access version: a request that outlives a change to it is checked again before its answer is released. */
  accessVersion?(): number;
  /** The organisation name apps show for this server, and the owner's way to change it (written to server.json). */
  orgName(): string | null;
  setOrgName(name: string | null): Promise<void>;
  status(): Promise<Record<string, unknown>>;
}

/** Commands that start an agent turn: the caller is recorded as the turn's actor. */
export const TURN_COMMANDS = new Set(['chat.send', 'chat.retry', 'chat.editResend', 'chat.queue.add', 'chat.queue.resume', 'chat.steer', 'chat.queue.steer',
  'project.tasks.start', 'project.tasks.dispatch', 'automations.runNow', 'paperclip.task.start', 'ci.repair.start', 'project.coordinator.start',
  // Wave 3: each of these starts a read-only agent turn on the caller's behalf.
  'insight.reflect.run', 'insight.setup.testDrive', 'insight.setup.interview', 'studio.skill.test']);

const str = (v: unknown, name: string): string => { if (typeof v !== 'string' || !v || v.length > 500) throw new PolicyError(`Missing or invalid "${name}".`, 400, 'bad-input'); return v; };
const need = (user: UserRecord, role: OrgRole, what: string) => { if (ROLE_RANK[user.role] < ROLE_RANK[role]) throw new PolicyError(`Only ${role === 'admin' ? 'owners and admins' : `${role}s and above`} can ${what}.`, 403, 'forbidden'); };

export async function viewFor(ctx: RpcContext, user: UserRecord): Promise<AccessView> {
  const [projects, owners, policy] = await Promise.all([
    ctx.store.projectAccessFor(user.id), ctx.store.chatOwners(user.id), readTeamPolicy(ctx.store),
  ]);
  return accessView(user, projects, owners, policy);
}

/** The person as the database knows them now, so a role change or revocation applies to the very next call, not the next sign-in. */
async function currentUser(ctx: RpcContext, user: UserRecord): Promise<UserRecord> {
  const fresh = await ctx.store.userById(user.id);
  if (!fresh || fresh.status !== 'active') throw new PolicyError('Your access to this Muster Server was revoked.', 401, 'auth');
  return fresh;
}

/**
 * Dismissing or restoring the Inbox row of a hosted ticket is the signed-in person's own list (inbox-dismissals.ts), allowed to anyone who can read
 * the project; other Inbox rows keep going to the runtime, whose list is shared and so stays an administrator's.
 */
async function hostedInboxCommand(ctx: RpcContext, user: Principal['user'], command: unknown, input: unknown): Promise<unknown | undefined> {
  const tasks = ctx.store.hostedTasks;
  if (!tasks) return undefined;
  // A member has no server-wide list (it is the shared runtime's); what they dismissed is theirs alone. Administrators get the runtime's list plus their own.
  if (command === 'paperclip.inbox.dismissed') return (await viewFor(ctx, user)).all ? undefined : { items: await tasks.dismissedInbox(user.id) };
  if (command !== 'paperclip.inbox.dismiss' && command !== 'paperclip.inbox.restore') return undefined;
  const i = (input && typeof input === 'object' ? input : {}) as { id?: unknown; at?: unknown };
  const match = typeof i.id === 'string' ? HOSTED_ITEM.exec(i.id) : null;
  if (!match) return undefined;
  const project = await tasks.ticketProject(match[1]!);
  if (!project) return undefined;
  const view = await viewFor(ctx, user);
  if (!view.all && !view.projects.has(project)) throw new PolicyError('Project not found.', 404, 'not-found');
  if (command === 'paperclip.inbox.restore') await tasks.restoreInbox(user.id, i.id as string);
  else {
    if (typeof i.at !== 'string' || !i.at || i.at.length > 64) throw new PolicyError('at must be the time shown on the Inbox row.', 400, 'bad-input');
    await tasks.dismissInbox(user.id, i.id as string, i.at);
  }
  return { ok: true };
}

/** Reusable stage templates (13-1460): a person's own and the team's, on the server's database; viewers read, members save their own private ones, only administrators publish or change team ones; every change is audited. */
async function stageTemplateCommand(ctx: RpcContext, user: Principal['user'], command: unknown, input: unknown): Promise<unknown | undefined> {
  const tasks = ctx.store.hostedTasks;
  if (!tasks || typeof command !== 'string' || !command.startsWith('project.templates.')) return undefined;
  authorizeCommand(command, user.role);
  const me = { id: user.id, name: user.displayName || user.username, admin: user.role === 'owner' || user.role === 'admin', canWrite: ROLE_RANK[user.role] >= ROLE_RANK.member };
  const i = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  if (command === 'project.templates.list') return { templates: await tasks.listTemplates(me) };
  if (command === 'project.templates.save') {
    const template = await tasks.saveTemplate(me, i);
    await ctx.audit.append({ actor: `user:${user.id}`, action: i.id === undefined ? 'project.template.created' : 'project.template.changed', target: `template:${template.id}`, detail: { scope: template.scope, name: template.name, stages: template.stages.length } });
    return { template };
  }
  if (command === 'project.templates.delete') {
    const done = await tasks.deleteTemplate(me, i);
    await ctx.audit.append({ actor: `user:${user.id}`, action: 'project.template.deleted', target: `template:${String(i.id)}`, detail: {} });
    return done;
  }
  return undefined;
}

export async function dispatch(ctx: RpcContext, principal: Principal, command: unknown, input: unknown): Promise<unknown> {
  if (typeof command === 'string' && command.startsWith('project.remote.')) throw new PolicyError('These commands are only reachable through the remote agent API.', 403, 'forbidden');
  if ((principal.session && principal.session.userId !== principal.user.id) || (principal.token && principal.token.userId !== principal.user.id))
    throw new PolicyError('Account mismatch.', 403, 'forbidden');
  const user = await currentUser(ctx, principal.user);
  principal = { ...principal, user };
  if (typeof command === 'string' && command.startsWith('server.')) return serverCommand(ctx, principal, command, (input && typeof input === 'object' ? input : {}) as Record<string, unknown>);
  const templates = await stageTemplateCommand(ctx, user, command, input);
  if (templates !== undefined) return templates;
  const mine = await hostedInboxCommand(ctx, user, command, input);
  if (mine !== undefined) return mine;
  const cls = authorizeCommand(command, user.role);
  const name = command as string;
  // A folder path would be read on the server's disk: only a zip (or a catalog team) may be imported over the network.
  if (name.startsWith('org.import.') && (input as { source?: { kind?: string } } | undefined)?.source?.kind === 'folder') throw new PolicyError('Upload the package as a zip: the server does not read folders on behalf of a client.', 400, 'bad-input');
  if (!ctx.runtime?.running) throw new PolicyError('The agent runtime is not running on this server.', 503, 'runtime-down');
  const view = await viewFor(ctx, user);
  let snapshot: Snapshot = view.all ? ctx.runtime.cachedSnapshot() : await ctx.runtime.snapshot(true);
  // Administrators use the cached snapshot (no extra runtime round trip); a chat created a moment ago may not be in it yet, so a refusal is retried once on fresh state.
  try { authorizeResource(view, name, cls, input, snapshot, Boolean(ctx.store.hostedTasks)); } catch (error) {
    if (!view.all) throw error;
    snapshot = await ctx.runtime.snapshot(true);
    authorizeResource(view, name, cls, input, snapshot, Boolean(ctx.store.hostedTasks));
  }
  await authorizeWorkspaceWrite(ctx, view, name, input);
  await authorizeStoredObject(ctx, view, snapshot, name, cls, input);
  authorizeArtifactHandle(view, snapshot, name, input);
  const startVersion = ctx.accessVersion?.();
  // From here the runtime sees the person's own spelling of an id they chose, and only the baselines of the chat they named.
  input = personalizeInput(user.id, name, input);
  if (name === 'review.baselines' && !view.all) input = { chatId: (input as { chatId: string }).chatId };
  const startedAt = new Date().toISOString();
  // The author of a document revision is who is signed in, never a name the client sends (`by` is for the runtime's own agents).
  if (name === 'work.docs.save' && input && typeof input === 'object') input = { ...(input as Record<string, unknown>), by: user.displayName || user.username };
  if (name === 'project.tasks.verify' && input && typeof input === 'object') input = { ...(input as Record<string, unknown>), reviewer: user.displayName || user.username };
  const prefs = await memoryPreferences(ctx.store, user.id);
  const target = memoryTarget(view, snapshot, name, input);
  const workspace = target.projectId ? await workspaceMemory(ctx.store, target.projectId, prefs.effective) : { effective: prefs.effective };
  checkMemoryCommand(name, workspace.effective);
  const tenant = await ctx.store.memoryTenant();
  const scope = { account: privateAccount(tenant, target.projectId, user.id), engine: workspace.effective, projectId: target.projectId,
    team: target.projectId ? privateAccount(tenant, target.projectId, '') : undefined,
    valid: async (chatId?: string, projectId?: string) => {
      const fresh = await ctx.store.userById(user.id);
      if (!fresh || fresh.status !== 'active' || fresh.role !== user.role || projectId !== target.projectId) return false;
      const now = await viewFor(ctx, fresh);
      if (projectId && !now.all && now.projects.get(projectId) !== view.projects.get(projectId)) return false;
      if (projectId && !now.all && !now.projects.has(projectId)) return false;
      if (chatId) {
        const chat = ctx.runtime!.cachedSnapshot().chats.find(c => c.id === chatId);
        if (!chat || chat.projectId !== projectId || !canSeeChat(now, chat) || (target.chatId && target.chatId !== chatId)) return false;
        const actor = await ctx.store.latestTurnUser(chatId);
        if (actor && actor !== user.id) return false;
      }
      const next = await memoryPreferences(ctx.store, user.id);
      const engine = projectId ? (await workspaceMemory(ctx.store, projectId, next.effective)).effective : next.effective;
      return engine !== 'off' && engine === workspace.effective;
    } };
  // A grant or session can change during the asynchronous lookups above.
  if (name === 'project.team.brief') await stillAuthorized(ctx, principal, user, view, startVersion, name, cls, input, snapshot);
  // The signed-in person travels with the async chain that may start a run, so the run knows who it is for without a race (mcp-hosted/wire.ts).
  const output = await runActor.run({ userId: user.id }, () => memoryAccess.run(scope, () =>
    projectTaskCommand(ctx.store.hostedTasks, ctx.runtime!, principal, name, input, {
      visible: view.all ? null : new Set(view.projects.keys()),
      sink: {
        // Who accepted or sent back which ticket goes into the tamper-evident chain: ids and the decision, never the reviewer's note.
        decision: async d => { await ctx.audit.append({ actor: d.actor, action: 'project.task.decision', target: `task:${d.taskId}`, detail: { projectId: d.projectId, revision: d.revision, decision: d.decision } }); },
        // Who paused, resumed, cancelled, restarted or re-routed a project's work: ids, counts and the route, never ticket text.
        control: async c => { await ctx.audit.append({ actor: c.actor, action: `project.work.${c.action}`, target: `project:${c.projectId}`, detail: c.action === 'route' ? { route: c.route } : { cancelled: c.cancelled, inFlight: c.inFlight, restarted: c.restarted, ...(c.taskId ? { taskId: c.taskId } : {}) } }); },
        // Who turned a proposal of the project conversation into tickets: the proposal's id and counts, never its text.
        proposal: async p => { await ctx.audit.append({ actor: p.actor, action: 'project.proposal.applied', target: `project:${p.projectId}`, detail: { proposal: p.key, created: p.created, changed: p.changed, decisions: p.decisions, goal: p.goal } }); },
        changed: c => { try { ctx.publish?.({ type: 'projectChanged', projectId: c.projectId, taskId: c.taskId }); } catch { /* a push that fails never fails a saved change */ } },
      } })));
  // The runtime may have taken a while: the person who asked must still be who they were, with access to what they asked for. Checked before this
  // command's own bookkeeping changes anyone's access, and acted on after it, so what the command did is still recorded.
  let current = view, denial: unknown;
  try { current = await stillAuthorized(ctx, principal, user, view, startVersion, name, cls, input, snapshot); } catch (error) { denial = error; }
  if (name === 'project.delete' && (output as {deleted?:boolean})?.deleted === true) {
    await ctx.hostedMcp?.forgetWorkspace((input as {id:string}).id);
    // The people on a workspace go with it: one restored or created again under the same id starts with nobody (13-1232E).
    await dropWorkspaceAccess(ctx, user, (input as { id: string }).id);
  }
  if (name === 'artifacts.authorize') rememberHandle(user.id, input, output);
  await afterCommand(ctx, user, name, input, output, startedAt);
  if (denial) throw denial;
  const filtered = unpersonalize(user.id, name, filterOutput(current, name, output, snapshot));
  if (name === 'project.members.list' && filtered && typeof filtered === 'object') {
    const projectId = (input as { projectId: string }).projectId;
    return { ...filtered, viewerGrant: { userId: user.id, canDecide: canWriteProject(current, projectId) } };
  }
  return filtered;
}

/** What a person's own file links (`artifacts.authorize`) were issued for. The runtime's handle is a bearer secret; the server also holds it to the person and chat it was issued for. */
const HANDLE_TTL_MS = 30 * 60_000, MAX_HANDLES = 5000;
const handles = new Map<string, { userId: string; chatId: string; at: number }>();
function rememberHandle(userId: string, input: unknown, output: unknown): void {
  const handle = (output as { handle?: unknown } | null)?.handle, chatId = (input as { chatId?: unknown } | null)?.chatId;
  if (typeof handle !== 'string' || typeof chatId !== 'string') return;
  const now = Date.now();
  if (handles.size >= MAX_HANDLES) for (const [key, grant] of handles) if (now - grant.at > HANDLE_TTL_MS || handles.size >= MAX_HANDLES) handles.delete(key);
  handles.set(handle, { userId, chatId, at: now });
}
/** A file link is read by the person it was issued to, while they can still see its chat. Anything else, including a link the server never issued, is refused. */
function authorizeArtifactHandle(view: AccessView, snapshot: Snapshot, command: string, input: unknown): void {
  if (command !== 'artifacts.read' || view.all) return;
  const handle = (input as { handle?: unknown } | undefined)?.handle;
  const grant = typeof handle === 'string' ? handles.get(handle) : undefined;
  if (!grant || grant.userId !== view.userId || Date.now() - grant.at > HANDLE_TTL_MS || !canSeeChat(view, snapshot.chats.find(c => c.id === grant.chatId)))
    throw new PolicyError('You do not have read access to this item.', 403, 'forbidden');
}

/** Removes every grant on a deleted workspace. */
async function dropWorkspaceAccess(ctx: RpcContext, actor: UserRecord, projectId: string): Promise<void> {
  const grants = await ctx.store.projectAccessList(projectId);
  for (const grant of grants) await ctx.store.removeProjectAccess(projectId, grant.userId);
  if (grants.length) {
    await ctx.audit.append({ actor: `user:${actor.id}`, action: 'access.project.cleared', target: `project:${projectId}`, detail: { people: grants.length } });
    ctx.bumpAccess();
  }
}

/**
 * Checked again after the runtime answers: a person revoked, signed out, downgraded or removed from the project while the request ran gets
 * no answer, however long it took. Returns the view the answer is narrowed with (the fresh one when access changed meanwhile).
 */
async function stillAuthorized(ctx: RpcContext, principal: Principal, before: UserRecord, view: AccessView, startVersion: number | undefined, name: string, cls: CommandClass, input: unknown, snapshot: Snapshot): Promise<AccessView> {
  const now = await currentUser(ctx, before);
  if (principal.session) { const row = await ctx.store.sessionByHash(principal.session.idHash); if (!row || row.revokedAt) throw new PolicyError('You were signed out.', 401, 'auth'); }
  if (principal.token) { const row = await ctx.store.tokenByHash(principal.token.tokenHash); if (!row || row.revokedAt) throw new PolicyError('This API token was revoked.', 401, 'auth'); }
  // Grant changes from another server need not bump this process's access version.
  if (name === 'project.team.brief') snapshot = await ctx.runtime!.snapshot(true);
  else if (now.role === before.role && (startVersion === undefined || startVersion === ctx.accessVersion?.())) return view;
  const fresh = await viewFor(ctx, now);
  try { authorizeCommand(name, now.role); authorizeResource(fresh, name, cls, input, snapshot, Boolean(ctx.store.hostedTasks)); }
  catch { throw new PolicyError('Your access changed while this request was running.', 403, 'forbidden'); }
  return fresh;
}

/** A person's own id comes back as they spelled it. */
function unpersonalize(userId: string, command: string, output: unknown): unknown {
  if (!(command in PERSONAL_IDS) || !output || typeof output !== 'object' || Array.isArray(output)) return output;
  const id = plainId(userId, (output as { id?: unknown }).id);
  return id === null ? output : { ...output, id };
}

/** Commands that name a stored object (canvas, comparison, prompt stash, mailbox message, CI repair, workspace run) by its id alone: the owner is looked up and must be accessible. */
async function authorizeStoredObject(ctx: RpcContext, view: AccessView, snapshot: Snapshot, command: string, cls: CommandClass, input: unknown): Promise<void> {
  if (view.all) return;
  const refuse = () => { throw new PolicyError(`You do not have ${cls === 'read' ? 'read' : 'write'} access to this item.`, 403, 'forbidden'); };
  if (command === 'paperclip.run') {
    try {
      const snap = await ctx.runtime!.invoke('paperclip.snapshot', {}) as { runs: Array<{ id: string; taskId: string | null }>; tasks: Array<{ id: string; projectId: string | null }> };
      const run = snap.runs.find(r => r.id === (input as { id?: unknown } | undefined)?.id);
      if (!canSeeProject(view, snap.tasks.find(t => t.id === run?.taskId)?.projectId)) refuse();
    } catch (error) { if (error instanceof PolicyError) throw error; refuse(); }
    return;
  }
  const lookup = indirectLookup(command, input);
  if (!lookup) return;
  if (!lookup.id) refuse();
  try {
    const found = lookup.items(await ctx.runtime!.invoke(lookup.fetch.command as never, lookup.fetch.input as never))
      .find(item => item && typeof item === 'object' && (item as Record<string, unknown>)[lookup.key ?? 'id'] === lookup.id) as Record<string, unknown> | undefined;
    if (!found || !canAccess(view, snapshot, lookup.owner(found), cls !== 'read')) refuse();
  } catch (error) { if (error instanceof PolicyError) throw error; refuse(); }
}

/** Commands that act on a workspace task or run by id (the desktop's Muster Server connection): the person needs write access to the task's project. */
const TASK_WRITES: Record<string, string> = { 'paperclip.comment': 'taskId', 'paperclip.task.update': 'taskId', 'paperclip.task.start': 'taskId', 'paperclip.interaction.respond': 'taskId' };
async function authorizeWorkspaceWrite(ctx: RpcContext, view: AccessView, command: string, input: unknown): Promise<void> {
  if (view.all || (command !== 'paperclip.run.cancel' && !(command in TASK_WRITES))) return;
  const i = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const refuse = () => { throw new PolicyError('You do not have write access to this task.', 403, 'forbidden'); };
  let projectId: string | null | undefined;
  try {
    if (command === 'paperclip.run.cancel') {
      const snap = await ctx.runtime!.invoke('paperclip.snapshot', {}) as { runs: Array<{ id: string; taskId: string | null }>; tasks: Array<{ id: string; projectId: string | null }> };
      const run = snap.runs.find(r => r.id === i[ 'id' ]);
      projectId = snap.tasks.find(t => t.id === run?.taskId)?.projectId;
    } else projectId = ((await ctx.runtime!.invoke('paperclip.task', { id: String(i[TASK_WRITES[command]!] ?? '') })) as { task: { projectId: string | null } }).task.projectId;
  } catch { refuse(); }
  if (!canWriteProject(view, projectId)) refuse();
}

async function afterCommand(ctx: RpcContext, user: UserRecord, command: string, input: unknown, output: unknown, at: string) {
  const i = (input ?? {}) as Record<string, unknown>, o = (output ?? {}) as Record<string, unknown>;
  if (command === 'chat.create' || command === 'chat.fork' || command === 'artifacts.sideChat.create') {
    const id = typeof o.id === 'string' ? o.id : typeof o.chatId === 'string' ? o.chatId : null;
    if (id) { await ctx.store.setChatOwner(id, user.id, at); ctx.bumpAccess(); }
  }
  // An automation runs by itself, so the server remembers who made it: removing that person pauses it (RemovalCascade).
  const automationId = command === 'automations.create' ? o.id : command === 'automations.assistant.enable' ? o.automationId : null;
  if (typeof automationId === 'string') await ctx.store.setAutomationOwner(automationId, user.id, at);
  if ((command === 'project.create' && typeof o.id === 'string') || (command === 'org.import.apply' && !i.projectId && typeof o.projectId === 'string')) {
    await grant(ctx, user, user, (o.id ?? o.projectId) as string, 'owner');
  }
  // Publication and withdrawal of workspace memory are on the record. The entry names the note and the project, never what the note says.
  if (command === 'memory.share' || command === 'memory.unshare') {
    const noteId = command === 'memory.share' ? (o.local as { id?: unknown } | undefined)?.id : i.id;
    if (typeof i.projectId === 'string' && typeof noteId === 'string' && (command === 'memory.unshare' ? o.withdrawn === true : true))
      await ctx.audit.append({ actor: `user:${user.id}`, action: command === 'memory.share' ? 'memory.published' : 'memory.withdrawn', target: `project:${i.projectId}`, detail: { noteId } });
  }
  if (TURN_COMMANDS.has(command)) {
    const chatId = typeof o.chatId === 'string' ? o.chatId : typeof i.chatId === 'string' ? i.chatId : typeof i.id === 'string' && command.startsWith('chat.') ? i.id : null;
    if (chatId) {
      await ctx.store.addTurnActor({ chatId, userId: user.id, source: 'web', requestId: typeof i.requestId === 'string' ? i.requestId : null, at });
      await ctx.audit.append({ actor: `user:${user.id}`, action: 'turn.started', target: `chat:${chatId}`, detail: { command, runId: typeof o.runId === 'string' ? o.runId : null } });
    }
  }
}

/** Grants project access and mirrors the person into the project's Roster (project_members), so the desktop Roster shows them. */
export async function grant(ctx: RpcContext, actor: UserRecord, target: UserRecord, projectId: string, role: ProjectRole): Promise<void> {
  if (!(PROJECT_ROLES as readonly string[]).includes(role)) throw new PolicyError('Project role must be owner, editor or viewer.', 400, 'bad-input');
  const existing = (await ctx.store.projectAccessFor(target.id)).find(a => a.projectId === projectId);
  if (target.role === 'viewer' && role !== 'viewer') throw new PolicyError('A viewer needs viewer access.', 403, 'forbidden');
  if (actor.role === 'member' && actor.id !== target.id && !(existing?.role === 'editor' && role === 'viewer'))
    throw new PolicyError('Project leads can only narrow existing editor access.', 403, 'forbidden');
  let memberId = existing?.memberId ?? null;
  if (ctx.runtime?.running) {
    try {
      if (memberId) await ctx.runtime.invoke('project.members.update', { projectId, id: memberId, role });
      else memberId = ((await ctx.runtime.invoke('project.members.add', { projectId, name: `${target.displayName} (@${target.username})`, kind: 'person', role })) as { id: string }).id;
    } catch (error) {
      // The Roster mirror is best effort (e.g. the project's last-owner rule); server access is authoritative.
      console.error(`[muster-server] roster mirror for ${target.username} on ${projectId} failed: ${(error as Error).message}`);
    }
  }
  await ctx.store.setProjectAccess({ projectId, userId: target.id, role, memberId, grantedBy: actor.id, createdAt: new Date().toISOString() });
  await ctx.hostedMcp?.reconcile(target.id).catch(() => undefined);
  await ctx.audit.append({ actor: `user:${actor.id}`, action: 'access.project.granted', target: `user:${target.id}`, detail: { projectId, role } });
  ctx.bumpAccess();
}
export async function ungrant(ctx: RpcContext, actor: UserRecord, target: UserRecord, projectId: string): Promise<void> {
  const removed = await ctx.store.removeProjectAccess(projectId, target.id);
  if (!removed) throw new PolicyError('That person has no access to this project.', 404, 'not-found');
  if (removed.memberId && ctx.runtime?.running) await ctx.runtime.invoke('project.members.revoke', { projectId, id: removed.memberId }).catch(() => undefined);
  await ctx.hostedMcp?.reconcile(target.id).catch(() => undefined);
  const cascade = await ctx.removal?.removedFromProject(target.id, projectId);
  await ctx.audit.append({ actor: `user:${actor.id}`, action: 'access.project.revoked', target: `user:${target.id}`, detail: { projectId, ...cascade } });
  ctx.bumpAccess();
}

/** The project roles `actor` may give `member` now. Mirrors grant(): administrators any (viewers only viewer), leads only editor -> viewer. */
function projectRolesFor(actor: UserRecord, target: UserRecord | undefined, member: { role: ProjectRole; userId: string }, canManage: boolean): ProjectRole[] {
  if (!canManage || actor.role === 'viewer') return [];
  if (RANK[actor.role] >= RANK.admin) return target?.role === 'viewer' ? ['viewer'] : [...PROJECT_ROLES];
  return member.userId !== actor.id && member.role === 'editor' ? ['viewer'] : [];
}

/** The projects this user owns on the server (admins: every project). */
async function ownedProjects(ctx: RpcContext, user: UserRecord): Promise<Set<string>> {
  if (user.role === 'viewer') return new Set();
  if (RANK[user.role] >= RANK.admin) return new Set((await projectNames(ctx)).keys());
  return new Set((await ctx.store.projectAccessFor(user.id)).filter(a => a.role === 'owner').map(a => a.projectId));
}
async function projectNames(ctx: RpcContext): Promise<Map<string, string>> {
  if (!ctx.runtime?.running) return new Map();
  return new Map((await ctx.runtime.snapshot()).projects.map(p => [p.id, p.name]));
}

async function serverCommand(ctx: RpcContext, principal: Principal, command: string, i: Record<string, unknown>): Promise<unknown> {
  const user = principal.user;
  const settings = async () => {
    const prefs = await memoryPreferences(ctx.store, user.id);
    const view = await viewFor(ctx,user);
    const projects = ctx.runtime?.running ? (await ctx.runtime.snapshot()).projects : [];
    const workspaces = await Promise.all(projects.filter(p => view.all || view.projects.has(p.id)).map(async p => ({
      projectId:p.id, name:p.name, canManage: !prefs.locked && (view.all || view.projects.get(p.id) === 'owner'),
      ...await workspaceMemory(ctx.store,p.id,prefs.effective)
    })));
    return {...prefs, workspaces};
  };
  const wrap = async <T>(fn: () => Promise<T>): Promise<T> => {
    try { return await fn(); } catch (error) {
      if (error instanceof AuthError) throw new PolicyError(error.message, error.status, 'auth');
      if (error instanceof PolicyError) throw error;
      throw new PolicyError((error as Error).message, 400, 'bad-input');
    }
  };
  return wrap(async () => {
    switch (command) {
      case 'server.memory.get': return settings();
      case 'server.memory.workspace': {
        const projectId = str(i.projectId,'projectId');
        const current = await settings();
        if (current.locked) throw new PolicyError('Organisation memory is locked.',403,'forbidden');
        if (!current.workspaces.some(w => w.projectId === projectId && w.canManage))
          throw new PolicyError('Only a workspace owner or administrator can change this setting.',403,'forbidden');
        if (i.engine !== null && i.engine !== 'local' && i.engine !== 'off')
          throw new PolicyError('Workspaces can only restrict memory.',400,'bad-input');
        await ctx.store.setMeta(`memory.workspace:${projectId}`,i.engine ?? '');
        await ctx.audit.append({actor:`user:${user.id}`,action:'memory.workspace.changed',target:`project:${projectId}`,detail:{engine:i.engine}});
        return settings();
      }
      case 'server.memory.policy': {
        need(user, 'admin', 'set the organisation memory policy');
        const engine = memoryEngine(i.engine);
        if (typeof i.locked !== 'boolean') throw new PolicyError('Choose whether to lock this policy.', 400, 'bad-input');
        const detail = { engine, locked: i.locked };
        await ctx.store.setMeta('memory.policy', JSON.stringify(detail));
        await ctx.audit.append({ actor: `user:${user.id}`, action: 'memory.policy.changed', target: 'server', detail });
        return settings();
      }
      case 'server.memory.account': {
        const current = await memoryPreferences(ctx.store,user.id);
        if (current.locked && i.engine !== 'off' && !(current.account === 'off' && i.engine === null))
          throw new PolicyError('The organisation memory policy is locked.', 403, 'forbidden');
        const engine = i.engine === null ? null : memoryEngine(i.engine);
        await ctx.store.setMeta(`memory.account:${user.id}`, engine ?? '');
        await ctx.audit.append({ actor: `user:${user.id}`, action: 'memory.account.changed', detail: { engine } });
        return settings();
      }
      case 'server.teamPolicy.get': return { ...(await readTeamPolicy(ctx.store)), canManage: ROLE_RANK[user.role] >= ROLE_RANK.admin };
      case 'server.teamPolicy.set': {
        need(user, 'admin', 'change team policy');
        const policy = parseTeamPolicyInput(i);
        await ctx.store.setMeta(TEAM_POLICY_KEY, JSON.stringify(policy));
        ctx.bumpAccess();
        await ctx.audit.append({ actor: `user:${user.id}`, action: 'team.policy.changed', target: 'server', detail: { ...policy } });
        return { ...policy, canManage: true };
      }
      case 'server.policy.get': case 'server.policy.set': {
        need(user, 'admin', command === 'server.policy.get' ? 'read the tool policy' : 'change the tool policy');
        const policy = ctx.toolPolicy; if (!policy) throw new PolicyError('The tool policy is not available on this server.', 400, 'bad-input');
        if (command === 'server.policy.get') return policy.get();
        try { return await policy.set(user, { ...(i.mode !== undefined ? { mode: i.mode } : {}), ...(i.rules !== undefined ? { rules: i.rules } : {}) }); }
        catch (error) { if (error instanceof PolicyInputError) throw new PolicyError(error.message, 400, 'bad-input'); throw error; }
      }
      case 'server.policy.replay': {
        // Replay before rollout: read-only, but it reads every recorded tool decision, so only an administrator at a browser session may run it.
        need(user, 'admin', 'replay the tool policy');
        if (principal.via !== 'session') throw new PolicyError('Only a signed-in person can replay the tool policy.', 403, 'forbidden');
        const policy = ctx.toolPolicy; if (!policy) throw new PolicyError('The tool policy is not available on this server.', 400, 'bad-input');
        try { return await policy.replay({ ...(i.rules !== undefined ? { rules: i.rules } : {}), ...(i.mode !== undefined ? { mode: i.mode } : {}) }); }
        catch (error) { if (error instanceof PolicyInputError) throw new PolicyError(error.message, 400, 'bad-input'); throw error; }
      }
      case 'server.me': return { user: publicUser(user), server: { version: ctx.version, name: ctx.orgName() }, via: principal.via, person: isPerson(principal) };
      case 'server.assistants.list': {
        if (!ctx.runtime?.running) return { assistants: [] };
        const view = await viewFor(ctx, user), snapshot = ctx.runtime.cachedSnapshot();
        return { assistants: snapshot.chats.filter(chat => chat.assistant === true && !chat.archived && canSeeChat(view, chat)).map(chat => ({ id: chat.id, title: chat.title, status: chat.status, updatedAt: chat.updatedAt, ...(chat.assistantAvatar ? {assistantAvatar: chat.assistantAvatar} : {}), ...(chat.providerId ? {providerId: chat.providerId} : {}), ...(chat.model ? {model: chat.model} : {}) })) };
      }
      case 'server.org.set': { need(user, 'owner', 'rename the organisation'); const name = cleanOrgName(i.name); await ctx.setOrgName(name); await ctx.audit.append({ actor: `user:${user.id}`, action: 'org.renamed', target: 'server', detail: { name } }); return { name }; }
      case 'server.password.change': await ctx.accounts.changePassword(user, str(i.current, 'current'), str(i.next, 'next')); return { ok: true };
      case 'server.events.ticket': {
        // Over a person's own session or token only: a worker credential cannot open the live stream.
        if (principal.via !== 'session' && principal.via !== 'token') throw new PolicyError('Only a signed-in person can open the live stream.', 403, 'forbidden');
        const made = ctx.eventsTickets?.mint(principal);
        if (!made) throw new PolicyError('Too many unused tickets. Try again in a few seconds.', 429, 'rate-limited');
        return made;
      }
      case 'server.status': need(user, 'admin', 'see server status'); return ctx.status();
      case 'server.readiness': {
        need(user, 'admin', 'run the readiness check');
        const status = await ctx.status() as { store: 'sqlite' | 'postgres'; tls: boolean; host: string; publicUrl?: string | null; runtime: string };
        const [users, audit, policy, connectors, workers] = await Promise.all([ctx.store.listUsers(), ctx.audit.verify(), ctx.toolPolicy?.get() ?? null, ctx.registry.list(), ctx.store.hostedWorkers?.list(user.id) ?? null]);
        const backups = ctx.runtime?.running ? await (ctx.runtime.invoke('backups.status', {}) as Promise<{ settings: { enabled: boolean; intervalHours: number }; lastAt: string | null; lastError: string | null; running: boolean }>).catch(() => null) : null;
        const pg = ctx.pgBackups ? await ctx.pgBackups.status() : null, newest = pg?.backups.find(b => b.verified);
        return buildReadiness({ store: status.store, pgBackups: pg ? { count: pg.backups.length, newestVerifiedAt: newest?.createdAt ?? null, lastError: pg.lastError, pendingRestore: pg.pendingRestore?.name ?? null,
          keyFilesMissing: pg.keys.saveSeparately.filter(k => !k.present).map(k => k.name), keep: pg.keep, schedule: { enabled: pg.schedule.enabled, intervalHours: pg.schedule.intervalHours, lastRunAt: pg.lastRunAt } } : null, runtimeRunning: status.runtime === 'running', tls: status.tls, host: status.host, publicUrl: status.publicUrl, activeOwners: users.filter(u => u.role === 'owner' && u.status === 'active').length,
          audit, policy: policy ? { status: policy.status, mode: policy.mode, rules: policy.rules.length, reason: policy.reason } : null,
          connectors: connectors.map(c => ({ name: c.name, enabled: c.enabled, state: c.health?.state ?? 'unknown', lastError: c.health?.lastError ?? null })),
          workers: workers ? workers.map(w => ({ name: w.name, status: w.status, revokedAt: w.revokedAt, expiresAt: w.expiresAt, lastSeen: w.lastSeen, sandbox: w.sandbox })) : null,
          backups: backups ? { enabled: backups.settings.enabled, intervalHours: backups.settings.intervalHours, lastAt: backups.lastAt, lastError: backups.lastError, running: backups.running } : null, now: Date.now() });
      }
      // PostgreSQL backups for administrators: list, take one now, set how many to keep, and prepare a restore. Preparing checks a backup and marks it pending;
      // the restore itself is a stopped-server, empty-database command, so no call here can overwrite live data.
      case 'server.backup.pg.status': case 'server.backup.pg.run': case 'server.backup.pg.settings': case 'server.backup.pg.restore.prepare': case 'server.backup.pg.restore.cancel': {
        need(user, 'admin', 'manage database backups');
        if (principal.via !== 'session' && principal.via !== 'token') throw new PolicyError('Only a signed-in person can manage backups.', 403, 'forbidden');
        const backups = ctx.pgBackups;
        if (!backups) throw new PolicyError('PostgreSQL backups need a PostgreSQL server.', 409, 'unsupported');
        const actor = `user:${user.id}`;
        // Every removal is written to the audit log first; if that write fails the backup is kept.
        const hooks = { beforePrune: async (e: { name: string; sha256: string; createdAt: string; bytes: number }, why: string) => { await ctx.audit.append({ actor, action: 'backup.pg.prune', target: 'server', detail: { name: e.name, sha256: e.sha256, createdAt: e.createdAt, bytes: e.bytes, reason: why } }); } };
        if (command === 'server.backup.pg.status') return backups.status();
        if (command === 'server.backup.pg.settings') {
          // `keep` and `schedule` may be sent together or alone; a request with neither is refused as before.
          let pruned: unknown[] = [];
          if (i.schedule !== undefined) {
            const sch = i.schedule && typeof i.schedule === 'object' ? i.schedule as Record<string, unknown> : {};
            if (i.keep !== undefined && !(typeof i.keep === 'number' && Number.isInteger(i.keep) && i.keep >= 1 && i.keep <= MAX_KEEP)) throw new PolicyError(`Keep must be a whole number from 1 to ${MAX_KEEP}.`, 400, 'bad-request');
            const schedule = await backups.setSchedule(sch);
            await ctx.audit.append({ actor, action: 'backup.pg.settings', target: 'server', detail: { schedule: { enabled: schedule.enabled, intervalHours: schedule.intervalHours, atHour: schedule.atHour } } });
            if (i.keep !== undefined) pruned = (await backups.setKeep(i.keep as number, hooks)).pruned;
            if (i.keep !== undefined) await ctx.audit.append({ actor, action: 'backup.pg.settings', target: 'server', detail: { keep: i.keep, pruned: pruned.length } });
            return { keep: (await backups.status()).keep, pruned, schedule, status: await backups.status() };
          }
          const keep = typeof i.keep === 'number' ? i.keep : Number.NaN;
          const result = await backups.setKeep(keep, hooks);
          await ctx.audit.append({ actor, action: 'backup.pg.settings', target: 'server', detail: { keep: result.keep, pruned: result.pruned.length } });
          return { ...result, status: await backups.status() };
        }
        if (command === 'server.backup.pg.restore.prepare') {
          const name = str(i.name, 'name');
          try {
            const pending = await backups.prepareRestore(name, user.id);
            await ctx.audit.append({ actor, action: 'backup.pg.restore.prepare', target: 'server', detail: { name: pending.name, sha256: pending.sha256 } });
            return { pending, status: await backups.status() };
          } catch (e) {
            if (e instanceof PolicyError && (e.code === 'unverified' || e.code === 'wrong-key')) await ctx.audit.append({ actor, action: 'backup.pg.restore.refused', target: 'server', detail: { name, reason: e.code } });
            throw e;
          }
        }
        if (command === 'server.backup.pg.restore.cancel') {
          const was = await backups.cancelRestore();
          if (was) await ctx.audit.append({ actor, action: 'backup.pg.restore.cancel', target: 'server', detail: { name: was.name } });
          return { status: await backups.status() };
        }
        try {
          const made = await backups.run(hooks);
          await ctx.audit.append({ actor, action: 'backup.pg.run', target: 'server', detail: { name: made.name, bytes: made.bytes, sha256: made.sha256, pruned: made.pruned.map(p => p.name) } });
          return { ...made, status: await backups.status() };
        } catch (e) {
          if (e instanceof PolicyError && e.code === 'backup-failed') await ctx.audit.append({ actor, action: 'backup.pg.failed', target: 'server', detail: { error: e.message } });
          throw e;
        }
      }
      case 'server.users.list': {
        need(user, 'admin', 'list people');
        const [users, sessions, access, names] = [await ctx.store.listUsers(), await ctx.store.listSessions(new Date().toISOString()), await ctx.store.projectAccessList(), await projectNames(ctx)];
        return users.map(u => ({ ...publicUser(u), activeSessions: sessions.filter(s => s.userId === u.id).length,
          projects: access.filter(a => a.userId === u.id).map(a => ({ projectId: a.projectId, name: names.get(a.projectId) ?? a.projectId, role: a.role })) }));
      }
      case 'server.users.role': need(user, 'admin', 'change roles'); return publicUser(await ctx.accounts.setRole(user, str(i.userId, 'userId'), str(i.role, 'role')));
      case 'server.users.revoke': need(user, 'admin', 'revoke access'); return ctx.accounts.revokeUser(user, str(i.userId, 'userId'));
      case 'server.users.restore': need(user, 'admin', 'restore access'); return publicUser(await ctx.accounts.restoreUser(user, str(i.userId, 'userId')));
      case 'server.projects.mine': {
        // The projects you are on, who else is on them, and (if you own one, or are an admin) its pending invites.
        const admin = RANK[user.role] >= RANK.admin, names = await projectNames(ctx), access = await ctx.store.projectAccessList(), users = new Map((await ctx.store.listUsers()).map(u => [u.id, u]));
        const mine = new Map(access.filter(a => a.userId === user.id).map(a => [a.projectId, a.role])), now = new Date().toISOString(), invites = await ctx.store.listInvites();
        return [...names].filter(([id]) => admin || mine.has(id)).map(([id, name]) => {
          const role = admin ? 'owner' : user.role === 'viewer' ? 'viewer' : mine.get(id)!, canManage = admin || role === 'owner';
          return { id, name, role, canManage, permissions: { invite: admin, widen: admin, narrow: canManage, removeOwners: admin },
            members: access.filter(a => a.projectId === id).map(a => ({ userId: a.userId, username: users.get(a.userId)?.username ?? '?', displayName: users.get(a.userId)?.displayName ?? '?', role: a.role, status: users.get(a.userId)?.status ?? 'active',
              // Exactly what this person may set for that member: leads can only lower an editor to viewer, never themselves or an owner.
              allowedRoles: projectRolesFor(user, users.get(a.userId), a, canManage), canRemove: canManage && (admin || (a.role !== 'owner' && a.userId !== user.id)) })),
            invites: canManage ? invites.filter(inv => inv.projectId === id && !inv.usedAt && !inv.revokedAt && inv.expiresAt > now).map(({ tokenHash: _t, ...inv }) => ({ ...inv, status: 'pending' })) : [] };
        });
      }
      case 'server.invites.list': {
        const owned = await ownedProjects(ctx, user), admin = RANK[user.role] >= RANK.admin;
        if (!admin && !owned.size) need(user, 'admin', 'see invites');
        const now = new Date().toISOString(), names = await projectNames(ctx);
        return (await ctx.store.listInvites()).filter(inv => admin || (inv.projectId && owned.has(inv.projectId))).map(({ tokenHash: _t, ...inv }) => ({ ...inv, projectName: inv.projectId ? names.get(inv.projectId) ?? inv.projectId : null,
          status: inv.revokedAt ? 'revoked' : inv.usedAt ? 'used' : inv.expiresAt <= now ? 'expired' : 'pending' }));
      }
      case 'server.invites.create': {
        need(user, 'admin', 'invite new people');
        if (i.role === 'viewer' && i.projectRole && i.projectRole !== 'viewer') throw new PolicyError('A viewer needs viewer access.', 400, 'bad-input');
        const projectId = typeof i.projectId === 'string' && i.projectId ? i.projectId : undefined;
        if (projectId && !(await projectNames(ctx)).has(projectId)) throw new PolicyError(`No project "${projectId}".`, 404, 'not-found');
        const { invite, token } = await ctx.accounts.createInvite(user, { role: typeof i.role === 'string' ? i.role : undefined, expires: typeof i.expires === 'string' ? i.expires : undefined, note: typeof i.note === 'string' ? i.note : undefined,
          ...(projectId ? { projectId, projectRole: i.role === 'viewer' ? 'viewer' : typeof i.projectRole === 'string' ? i.projectRole : undefined } : {}) });
        const { tokenHash: _t, ...rest } = invite;
        return { invite: rest, url: ctx.inviteUrl(token) };
      }
      case 'server.invites.revoke': await ctx.accounts.revokeInvite(user, str(i.id, 'id'), await ownedProjects(ctx, user)); return { ok: true };
      case 'server.agents.invite': {
        need(user, 'admin', 'invite remote agents');
        const projectId = str(i.projectId, 'projectId');
        const { invite, token } = await ctx.agents.createInvite(user, { projectId, name: str(i.name, 'name'), title: typeof i.title === 'string' ? i.title : undefined, expires: typeof i.expires === 'string' ? i.expires : undefined, note: typeof i.note === 'string' ? i.note : undefined });
        const { tokenHash: _t, ...rest } = invite;
        return { invite: rest, token, joinUrl: ctx.inviteUrl(token).replace('/invite/', '/agent-invite/'), command: `muster-server agent join ${ctx.inviteUrl('').replace(/\/invite\/$/, '')} --invite ${token}` };
      }
      case 'server.agents.list': {
        const admin = RANK[user.role] >= RANK.admin, owned = await ownedProjects(ctx, user);
        if (!admin && !owned.size) need(user, 'admin', 'see remote agents');
        const all = await ctx.agents.list(), names = await projectNames(ctx), keep = (p: string) => admin || owned.has(p);
        return { invites: all.invites.filter(x => keep(x.projectId)).map(x => ({ ...x, projectName: names.get(x.projectId) ?? x.projectId })), agents: all.agents.filter(x => keep(x.projectId)).map(x => ({ ...x, projectName: names.get(x.projectId) ?? x.projectId })) };
      }
      case 'server.agents.revoke': {
        const id = str(i.id, 'id'), all = await ctx.agents.list(), hit = all.invites.find(x => x.id === id) ?? all.agents.find(x => x.id === id || x.prefix === id);
        if (!hit) throw new PolicyError('No pending invite or active agent with that id.', 404, 'not-found');
        if (RANK[user.role] < RANK.admin && !(await ownedProjects(ctx, user)).has(hit.projectId)) throw new PolicyError('Only admins or the project owner can revoke an agent.', 403, 'forbidden');
        await ctx.agents.revoke(user, id); ctx.bumpAccess(); return { ok: true };
      }
      case 'server.sessions.list': {
        const all = RANK[user.role] >= RANK.admin && i.all !== false;
        const users = new Map((await ctx.store.listUsers()).map(u => [u.id, u]));
        return (await ctx.store.listSessions(new Date().toISOString())).filter(s => all || s.userId === user.id).map(s => ({ id: s.idHash, userId: s.userId,
          username: users.get(s.userId)?.username ?? '?', createdAt: s.createdAt, lastSeenAt: s.lastSeenAt, expiresAt: s.expiresAt, ip: s.ip, userAgent: s.userAgent,
          current: principal.session?.idHash === s.idHash }));
      }
      case 'server.sessions.revoke': await ctx.accounts.revokeSessionById(user, str(i.id, 'id')); return { ok: true };
      case 'server.tokens.list': {
        const all = RANK[user.role] >= RANK.admin && i.all === true;
        return (await ctx.store.listTokens(all ? undefined : user.id)).map(({ tokenHash: _t, ...t }) => t);
      }
      case 'server.tokens.create': {
        if (i.userId !== undefined && i.userId !== user.id) throw new PolicyError('Tokens can only be created for your own account.', 403, 'forbidden');
        const r = await ctx.accounts.createToken(user, { name: typeof i.name === 'string' ? i.name : undefined, ttl: typeof i.ttl === 'string' ? i.ttl : undefined });
        const { tokenHash: _t, ...rec } = r.record;
        return { token: r.token, record: rec };
      }
      case 'server.tokens.revoke': await ctx.accounts.revokeToken(user, str(i.id, 'id')); return { ok: true };
      // Dropping a file a worker attached to a ticket: the project's editors and administrators (the check is the ticket's own write rule).
      case 'server.output.remove': {
        const tasks = ctx.store.hostedTasks;
        if (!tasks) throw new PolicyError('Outputs need PostgreSQL task storage.', 409, 'unsupported');
        const file = await tasks.files.remove(principal, str(i.id, 'id'));
        await ctx.audit.append({ actor: `user:${user.id}`, action: 'output.removed', target: `output:${file.id}`, detail: { projectId: file.projectId, taskId: file.taskId, name: file.name, sha256: file.sha256 } });
        return file;
      }
      // The rows of a spreadsheet a worker attached, for the web app's viewer. The same read rule as downloading it, and audited the same way.
      case 'server.output.workbook': {
        if (principal.via !== 'session' && principal.via !== 'token') throw new PolicyError('Only a signed-in person can open a file.', 403, 'forbidden');
        const tasks = ctx.store.hostedTasks;
        if (!tasks) throw new PolicyError('Outputs need PostgreSQL task storage.', 409, 'unsupported');
        const { file, content } = await tasks.files.read(principal, str(i.id, 'id'));
        if (extensionOf(file.name) !== 'xlsx') throw new PolicyError('This file is not a spreadsheet.', 415, 'unsupported-type');
        await ctx.audit.append({ actor: `user:${user.id}`, action: 'output.previewed', target: `output:${file.id}`, detail: { projectId: file.projectId, taskId: file.taskId, name: file.name, sha256: file.sha256 } });
        return readWorkbookBytes(content).catch(error => { throw new PolicyError(error instanceof Error ? error.message : 'This spreadsheet could not be read.', 422, 'unreadable'); });
      }
      // A single-use link (60 seconds) so a phone's system browser can download one file it may read. The ticket's own read rule is checked first.
      case 'server.output.link': {
        if (principal.via !== 'session' && principal.via !== 'token') throw new PolicyError('Only a signed-in person can download a file.', 403, 'forbidden');
        const tasks = ctx.store.hostedTasks;
        if (!tasks) throw new PolicyError('Outputs need PostgreSQL task storage.', 409, 'unsupported');
        const id = str(i.id, 'id'), file = await tasks.files.peek(principal, id);
        const made = ctx.outputLinks?.mint(principal, file.id);
        if (!made) throw new PolicyError('Too many unused links. Try again in a few seconds.', 429, 'rate-limited');
        return { path: `/api/outputs/${file.id}?link=${made.link}`, expiresInSeconds: made.expiresInSeconds, name: file.name, size: file.size, sha256: file.sha256 };
      }
      // Hosted execution workers (PostgreSQL tasks): admin only, and only over a person's own session or token, never a worker credential.
      case 'server.workers.create': case 'server.workers.list': case 'server.workers.revoke': case 'server.workers.pause': case 'server.workers.resume': {
        need(user, 'admin', 'manage workers');
        const workers = ctx.store.hostedWorkers;
        if (!workers) throw new PolicyError('Workers need PostgreSQL task storage.', 409, 'unsupported');
        if (command === 'server.workers.list') return workers.list(user.id, { limit: i.limit, after: i.after });
        if (command === 'server.workers.create') {
          const made = await workers.create(user.id, { name: i.name, projectIds: i.projectIds, ttl: i.ttl, maxActive: i.maxActive, synthetic: i.synthetic, location: i.location });
          try {
            const service = await ctx.accounts.findUser(made.worker.serviceUserId);
            for (const projectId of made.worker.projectIds) await grant(ctx, user, service, projectId, 'editor');
          } catch (error) {
            await workers.revoke(user.id, made.worker.id).catch(() => undefined);
            throw error;
          }
          await ctx.audit.append({ actor: `user:${user.id}`, action: 'worker.created', target: `worker:${made.worker.id}`, detail: { name: made.worker.name, projects: made.worker.projectIds, expiresAt: made.worker.expiresAt, location: made.worker.location } });
          return made;
        }
        const id = str(i.id, 'id');
        const worker = command === 'server.workers.revoke' ? await workers.revoke(user.id, id) : await workers.setStatus(user.id, id, command === 'server.workers.pause' ? 'paused' : 'active');
        await ctx.audit.append({ actor: `user:${user.id}`, action: `worker.${({ revoke: 'revoked', pause: 'paused', resume: 'resumed' } as Record<string, string>)[command.slice('server.workers.'.length)]}`, target: `worker:${id}` });
        return worker;
      }
      // Always-on agents (a worker is a persistent computer): what it is doing, why it last woke, when it wakes next, what it costs; and the rules that wake it.
      case 'server.agents.status': case 'server.agents.configure': case 'server.agents.wake': case 'server.agents.stop': {
        const always = ctx.store.alwaysOn;
        if (!always) throw new PolicyError('Always-on agents need PostgreSQL task storage.', 409, 'unsupported');
        if (principal.via === 'worker') throw new PolicyError('A worker credential cannot manage agents.', 403, 'forbidden');
        const projectId = str(i.projectId, 'projectId');
        const isAdmin = RANK[user.role] >= RANK.admin;
        const grants = isAdmin ? [] : await ctx.store.projectAccessFor(user.id);
        if (command === 'server.agents.status') {
          if (!isAdmin && !grants.some(a => a.projectId === projectId)) throw new PolicyError('No project access.', 403, 'forbidden');
          return { agents: await always.status(projectId) };
        }
        const workerId = str(i.workerId, 'workerId');
        if (command === 'server.agents.wake') {
          if (!(await always.status(projectId, workerId)).length) throw new PolicyError('No such agent in this project.', 404, 'not-found');
          const r = await always.wake({ workerId, source: 'person', reason: `Asked by ${user.displayName || user.username}`, dedupeKey: `person:${str(i.requestId, 'requestId')}`, requester: user.id, title: str(i.title, 'title'), text: typeof i.text === 'string' ? i.text : '' });
          await ctx.audit.append({ actor: `user:${user.id}`, action: `agent.wake.${r.duplicate ? 'duplicate' : r.status}`, target: `worker:${workerId}`, detail: { via: 'person', taskId: r.taskId } });
          return r;
        }
        // Setting the rules is an owner's job: an administrator, or the owner of every project the computer works in (it is one machine with one budget).
        if (!isAdmin) {
          const scope = await always.workerProjects(workerId);
          if (!scope.length || !scope.every(p => grants.some(a => a.projectId === p && a.role === 'owner'))) throw new PolicyError('Only admins, or the owner of every project this computer works in, can change when it wakes.', 403, 'forbidden');
        }
        if (command === 'server.agents.stop') { await always.clear(workerId); await ctx.audit.append({ actor: `user:${user.id}`, action: 'agent.always-on.stopped', target: `worker:${workerId}` }); return { agents: await always.status(projectId, workerId) }; }
        const view = await always.configure(user.id, workerId, { projectId, schedule: i.schedule, quiet: i.quiet, dailyCostCapUsd: i.dailyCostCapUsd, dailyWakeCap: i.dailyWakeCap, connectorIds: i.connectorIds });
        await ctx.audit.append({ actor: `user:${user.id}`, action: 'agent.always-on.configured', target: `worker:${workerId}`, detail: { projectId, schedule: view.schedule?.everySeconds ?? null, quiet: view.quiet, dailyCapMicro: view.cost.dailyCapMicro, dailyWakeCap: view.cost.dailyWakeCap, connectors: view.connectorIds } });
        return { agents: [view] };
      }
      case 'server.access.list': {
        need(user, 'admin', 'see project access');
        const names = await projectNames(ctx);
        return { projects: [...names].map(([id, name]) => ({ id, name })), access: await ctx.store.projectAccessList(typeof i.projectId === 'string' ? i.projectId : undefined) };
      }
      case 'server.access.set': {
        need(user, 'member', 'change project access');
        const projectId = str(i.projectId, 'projectId');
        const isProjectOwner = (await ctx.store.projectAccessFor(user.id)).some(a => a.projectId === projectId && a.role === 'owner');
        if (RANK[user.role] < RANK.admin && !isProjectOwner) throw new PolicyError('Only admins or the project owner can share a project.', 403, 'forbidden');
        if (!(await projectNames(ctx)).has(projectId)) throw new PolicyError(`No project "${projectId}".`, 404, 'not-found');
        const target = await ctx.accounts.findUser(str(i.userId, 'userId'));
        if (user.role === 'member' && target.id === user.id) throw new PolicyError('You cannot change your own grant.', 403, 'forbidden');
        await grant(ctx, user, target, projectId, str(i.role, 'role') as ProjectRole);
        return { ok: true };
      }
      case 'server.access.remove': {
        need(user, 'member', 'remove project access');
        const projectId = str(i.projectId, 'projectId');
        const isProjectOwner = (await ctx.store.projectAccessFor(user.id)).some(a => a.projectId === projectId && a.role === 'owner');
        if (RANK[user.role] < RANK.admin && !isProjectOwner) throw new PolicyError('Only admins or the project owner can change project access.', 403, 'forbidden');
        const target = await ctx.accounts.findUser(str(i.userId, 'userId'));
        if (user.role === 'member' && (await ctx.store.projectAccessFor(target.id)).some(a => a.projectId === projectId && a.role === 'owner'))
          throw new PolicyError('Only administrators can remove project owners.', 403, 'forbidden');
        await ungrant(ctx, user, target, projectId);
        return { ok: true };
      }
      case 'server.cost': {
        const mine = i.mine === true || RANK[user.role] < RANK.admin;
        const report = await costReport({ runtimeDir: ctx.runtimeDir, store: ctx.store, since: typeof i.since === 'string' ? i.since : null, by: !mine && (i.by === 'project' || i.by === 'model') ? i.by : 'user',
          projectNames: await projectNames(ctx), connectorNames: new Map((await ctx.store.listConnectors()).map(c => [c.id, c.name])) });
        return mine ? ownCostReport(report, user.id) : report;
      }
      case 'server.cost.outcomes': {
        need(user, 'admin', 'read the cost per accepted outcome');
        const tasks = ctx.store.hostedTasks;
        if (!tasks) throw new PolicyError('Cost per accepted outcome needs PostgreSQL task storage.', 400, 'bad-input');
        if (i.by !== undefined && i.by !== 'project' && i.by !== 'person') throw new PolicyError('by must be project or person.', 400, 'bad-input');
        if (i.since !== undefined && i.since !== null && (typeof i.since !== 'string' || !/^\d{4}-\d{2}-\d{2}/.test(i.since) || Number.isNaN(Date.parse(i.since)))) throw new PolicyError('since must be an ISO date.', 400, 'bad-input');
        const by = i.by === 'person' ? 'person' : 'project';
        const report = await tasks.costOutcomes({ by, since: typeof i.since === 'string' ? new Date(i.since).toISOString() : null });
        const names = by === 'project' ? await projectNames(ctx) : new Map((await ctx.store.listUsers()).map(u => [u.id, `${u.displayName} (@${u.username})`]));
        for (const line of report.lines) line.label = names.get(line.key) ?? line.key;
        return report;
      }
      case 'server.audit.list': need(user, 'admin', 'read the audit log'); return ctx.store.listAudit(typeof i.limit === 'number' ? i.limit : 200);
      case 'server.audit.verify': {
        need(user, 'admin', 'verify the audit log');
        const audit = await ctx.audit.verify();
        const receipts = ctx.store.hostedTasks ? await ctx.store.hostedTasks.verifyReceipts() : null;
        return { ...audit, ok: audit.ok && (receipts?.ok ?? true), audit: { ok: audit.ok }, receipts };
      }
      case 'server.mcp.status': { const m = ctx.hostedMcp; return { enabled: m ? await m.isEnabled() : false, canManage: RANK[user.role] >= RANK.admin }; }
      case 'server.mcp.connections': case 'server.mcp.connect': case 'server.mcp.disconnect': case 'server.mcp.tools': case 'server.mcp.call':
      case 'server.mcp.enable': case 'server.mcp.define': case 'server.mcp.remove': case 'server.mcp.definitions': {
        const mcp = ctx.hostedMcp; if (!mcp) throw new PolicyError('Hosted MCP is not available on this server.', 400, 'bad-input');
        rejectIdentity(i);
        const at = () => ({ workspace: str(i.workspace, 'workspace'), connection: str(i.connection, 'connection'), ...(typeof i.account === 'string' ? { account: i.account } : {}) });
        switch (command) {
          case 'server.mcp.connections': return mcp.listConnections(user, str(i.workspace, 'workspace'));
          case 'server.mcp.connect':
            if (principal.via !== 'session' || !principal.session) throw new PolicyError('Sign in from a browser session to connect a service.', 403, 'forbidden');
            return mcp.beginConnect(user, at(), principal.session.idHash);
          case 'server.mcp.disconnect': await mcp.disconnect(user, at()); return { ok: true };
          case 'server.mcp.tools': return mcp.tools(user, at());
          case 'server.mcp.call': return mcp.call(user, { ...at(), tool: str(i.tool, 'tool'), ...(i.arguments && typeof i.arguments === 'object' ? { arguments: i.arguments as Record<string, unknown> } : {}) });
          case 'server.mcp.enable': await mcp.setEnabled(user, i.enabled === true); return { enabled: i.enabled === true };
          case 'server.mcp.define': return mcp.defineConnection(user, { id: str(i.id, 'id'), name: str(i.name, 'name'), url: str(i.url, 'url'), ...(typeof i.issuer === 'string' && i.issuer ? { issuer: i.issuer } : {}), workspaces: Array.isArray(i.workspaces) ? i.workspaces.map(String) : [] });
          case 'server.mcp.remove': await mcp.removeConnection(user, str(i.id, 'id')); return { ok: true };
          default: return mcp.definitions(user);
        }
      }
      case 'server.connectors.types': return Object.values(CONNECTOR_TYPES).map(t => ({ type: t.type, label: t.label, status: t.status, modes: t.modes, secrets: Object.fromEntries(t.modes.map(m => [m, t.secrets(m)])), configKeys: t.configKeys, note: t.note ?? null }));
      case 'server.connectors.list': need(user, 'admin', 'see connectors'); return ctx.registry.list();
      case 'server.connectors.add': need(user, 'member', 'add connectors');
        return ctx.registry.add(user, { type: str(i.type, 'type'), name: str(i.name, 'name'), mode: typeof i.mode === 'string' ? i.mode : undefined, scope: i.scope as never,
          projectId: typeof i.projectId === 'string' ? i.projectId : null, config: (i.config ?? {}) as Record<string, unknown>, secrets: (i.secrets ?? {}) as Record<string, string> });
      case 'server.connectors.config': { const r = await ctx.registry.setConfig(user, str(i.id, 'id'), (i.config ?? {}) as Record<string, unknown>); ctx.notifications?.invalidate(); return r; }
      case 'server.connectors.notifyTest': { need(user, 'admin', 'send a test notification'); await ctx.registry.notify(str(i.id, 'id'), typeof i.text === 'string' && i.text ? i.text.slice(0, 500) : 'Muster test notification: this channel will receive what needs you and status updates for the notify project.'); return { ok: true }; }
      case 'server.connectors.remove': await ctx.registry.remove(user, str(i.id, 'id')); return { ok: true };
      case 'server.connectors.enable': return ctx.registry.setEnabled(user, str(i.id, 'id'), i.enabled !== false);
      case 'server.connectors.test': need(user, 'admin', 'test connectors'); return ctx.registry.test(str(i.id, 'id'));
      case 'server.connectors.route': return ctx.registry.addRule(user, str(i.id, 'id'), { match: typeof i.match === 'string' ? parseMatch(i.match) : (i.match ?? {}) as never,
        action: { projectId: str(i.projectId, 'projectId'), agentId: typeof i.agentId === 'string' ? i.agentId : null, mode: i.mode === 'task' ? 'task' : 'reply' }, priority: typeof i.priority === 'number' ? i.priority : undefined });
      case 'server.connectors.unroute': await ctx.registry.removeRule(user, str(i.ruleId, 'ruleId')); return { ok: true };
      case 'server.connectors.link': await ctx.registry.link(user, str(i.id, 'id'), str(i.externalId, 'externalId'), str(i.userId, 'userId')); return { ok: true };
      case 'server.connectors.events': need(user, 'admin', 'see connector events'); return ctx.store.connectorEvents(typeof i.id === 'string' ? (await ctx.registry.find(i.id)).id : null, typeof i.limit === 'number' ? i.limit : 100);
      default: throw new PolicyError(`Unknown command "${command}".`, 400, 'unknown-command');
    }
  });
}

export const newRequestId = () => randomUUID();

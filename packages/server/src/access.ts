/**
 * Per-project access on a shared server. Owners and admins see everything. Members and viewers see:
 *  - projects they were granted (project_access: owner | editor | viewer, mirrored into the project's Roster as a person), and
 *  - chats in those projects, plus chats they started outside any project;
 *  - folders linked to a visible project or used by one of their visible chats.
 * Writing needs an org role of member or higher AND (project owner/editor, or being the chat's owner).
 */
import { createHash } from 'node:crypto';
import type { AgentEvent, Snapshot } from '../../agent-app/src/shared/protocol.ts';
import type { WorkspaceSnapshot, WorkspaceTaskDetail } from '../../agent-app/src/shared/domains/paperclip-protocol.ts';
import type { ProjectRole, UserRecord } from './store/types.ts';
import { checkTeamCommand, PolicyError, ROLE_RANK, type CommandClass, type TeamPolicy } from './policy.ts';

export interface AccessView {
  /** Who this view is for: ids a person picks themselves (a search request, a live preview) are kept apart per person with it. */
  userId: string;
  policy: TeamPolicy;
  all: boolean;
  /** projectId -> effective project role */
  projects: Map<string, ProjectRole>;
  /** chats this user owns (started) */
  ownedChats: Set<string>;
  canWrite: boolean;
}

export function accessView(user: UserRecord, grants: ReadonlyArray<{ projectId: string; role: ProjectRole }>, owners: Map<string, string>, policy = { personalAgents: false, showModelControls: false }): AccessView {
  const all = ROLE_RANK[user.role] >= ROLE_RANK.admin;
  const projects = new Map<string, ProjectRole>();
  for (const g of grants) projects.set(g.projectId, user.role === 'viewer' ? 'viewer' : g.role);
  const ownedChats = new Set<string>();
  for (const [chatId, userId] of owners) if (userId === user.id) ownedChats.add(chatId);
  return { userId: user.id, all, projects, ownedChats, policy, canWrite: ROLE_RANK[user.role] >= ROLE_RANK.member };
}

/**
 * Ids a person chooses themselves and the runtime keeps in one shared table (a content search to cancel, an office preview to watch) are
 * made person-specific on the way in and plain again on the way out, so nobody can cancel, read or take over another person's by naming the
 * same id. The prefix is a hash of the person's id: short enough for the runtime's own id limits.
 */
export const PERSONAL_IDS: Readonly<Record<string, string>> = {
  'files.searchContent': 'requestId', 'files.searchContent.cancel': 'requestId', 'office.live.watch': 'id', 'office.live.unwatch': 'id', 'office.live.pages': 'id',
};
export const personalPrefix = (userId: string): string => `${createHash('sha256').update(userId).digest('hex').slice(0, 12)}~`;
export function personalizeInput(userId: string, command: string, input: unknown): unknown {
  const key = PERSONAL_IDS[command];
  if (!key || !input || typeof input !== 'object') return input;
  const id = (input as Record<string, unknown>)[key];
  return typeof id === 'string' && id ? { ...(input as Record<string, unknown>), [key]: personalPrefix(userId) + id } : input;
}
/** Takes the person's prefix off an id in a result, or returns null when the id is someone else's. */
export function plainId(userId: string, id: unknown): string | null {
  const prefix = personalPrefix(userId);
  return typeof id === 'string' && id.startsWith(prefix) ? id.slice(prefix.length) : null;
}

type ChatLike = { id: string; projectId?: string; folderId?: string; assistant?: boolean };
export function canSeeProject(v: AccessView, projectId: string | null | undefined): boolean { return v.all || (!!projectId && v.projects.has(projectId)); }
export function canWriteProject(v: AccessView, projectId: string | null | undefined): boolean {
  if (v.all) return true;
  const role = projectId ? v.projects.get(projectId) : undefined;
  return v.canWrite && (role === 'owner' || role === 'editor');
}
export function canSeeChat(v: AccessView, chat: ChatLike | undefined): boolean {
  if (!chat) return v.all;
  if (chat.assistant) return v.policy.personalAgents && v.ownedChats.has(chat.id);
  return v.all || (chat.projectId ? canSeeProject(v, chat.projectId) : v.ownedChats.has(chat.id));
}
export function canWriteChat(v: AccessView, chat: ChatLike | undefined): boolean {
  if (!chat) return v.all;
  if (chat.assistant) return v.canWrite && canSeeChat(v, chat);
  return v.all || canWriteProject(v, chat.projectId) || (v.canWrite && !chat.projectId && v.ownedChats.has(chat.id));
}
export function visibleFolderIds(v: AccessView, snapshot: Snapshot): Set<string> | null {
  if (v.all) return null;
  const ids = new Set<string>();
  for (const p of snapshot.projects) if (canSeeProject(v, p.id)) for (const f of p.folderIds) ids.add(f);
  for (const c of snapshot.chats) if (canSeeChat(v, c) && c.folderId) ids.add(c.folderId);
  return ids;
}
export function writableFolderIds(v: AccessView, snapshot: Snapshot): Set<string> | null {
  if (v.all) return null;
  const ids = new Set<string>();
  for (const p of snapshot.projects) if (canWriteProject(v, p.id)) for (const f of p.folderIds) ids.add(f);
  for (const c of snapshot.chats) if (c.folderId && canWriteChat(v, c)) ids.add(c.folderId);
  return ids;
}

/** The snapshot this user may see. `activeChatId` is per browser, never another user's selection. */
export function filterSnapshot(v: AccessView, snapshot: Snapshot): Snapshot {
  if (v.all && !snapshot.chats.some(c => c.assistant)) return { ...snapshot, activeChatId: undefined };
  const chats = snapshot.chats.filter(c => canSeeChat(v, c));
  const chatIds = new Set(chats.map(c => c.id));
  const folders = visibleFolderIds(v, snapshot);
  return {
    ...snapshot, activeChatId: undefined, chats,
    projects: snapshot.projects.filter(p => canSeeProject(v, p.id)),
    folders: folders ? snapshot.folders.filter(f => folders.has(f.id)) : snapshot.folders,
    ...(snapshot.attention ? { attention: { ...snapshot.attention, chats: snapshot.attention.chats.filter(a => chatIds.has(a.chatId)),
      totalRequests: snapshot.attention.chats.filter(a => chatIds.has(a.chatId)).reduce((n, a) => n + a.requests.length, 0) } } : {}),
  };
}

/** Events this user may receive. Anything carrying a chat or project they cannot see is dropped. */
export function filterEvent(v: AccessView, event: AgentEvent, snapshot: Snapshot): AgentEvent | null {
  if (event.type === 'chatSelected') return null; // a desktop-window concern; never steer another user's browser
  if (event.type === 'snapshot') return { type: 'snapshot', snapshot: filterSnapshot(v, event.snapshot) };
  const e = event as unknown as Record<string, unknown>;
  if (event.type === 'settingsChanged' && !v.all && !v.policy.showModelControls && e.values && typeof e.values === 'object')
    return { ...event, values: { ...(e.values as object), 'general.defaultModel': null } } as unknown as AgentEvent;
  if (typeof e.chatId === 'string' && !canSeeChat(v, snapshot.chats.find(c => c.id === e.chatId))) return null;
  // A live office preview belongs to the person who opened it, whatever their role, and carries the id they chose.
  if (event.type === 'officeLiveChanged') { const id = plainId(v.userId, e.id); return id === null ? null : { ...event, id } as unknown as AgentEvent; }
  if (v.all) return event;
  if (ADMIN_EVENTS.has(event.type) || (event.type === 'modelPolicyChanged' && !v.policy.showModelControls) || (event.type === 'envsChanged' && e.scope === 'ssh')) return null;
  // Events that carry an object instead of an id name what it belongs to inside it.
  const see = (owner: Ownership) => canAccess(v, snapshot, owner, false);
  if (event.type === 'canvasChanged') { const c = (e.canvas ?? {}) as Record<string, unknown>; return see({ chatId: str(c.chatId), folderId: str(c.folderId) }) ? event : null; }
  if (event.type === 'comparison') { const c = (e.comparison ?? {}) as Record<string, unknown>; return see({ chatId: str(c.sourceChatId), folderId: str(c.folderId) }) ? event : null; }
  if (event.type === 'sideChatsChanged') { const o = OWNED_LISTS['artifacts.sideChat.list']!; return { ...event, sideChats: (Array.isArray(e.sideChats) ? e.sideChats : []).filter(s => see(o.owner(s as Record<string, unknown>))) } as unknown as AgentEvent; }
  if (event.type === 'mailboxChanged') {
    const chatIds = (Array.isArray(e.chatIds) ? e.chatIds : []).filter(id => typeof id === 'string' && see({ chatId: id })), projectIds = (Array.isArray(e.projectIds) ? e.projectIds : []).filter(id => typeof id === 'string' && see({ projectId: id }));
    return chatIds.length || projectIds.length ? { ...event, chatIds, projectIds } as unknown as AgentEvent : null;
  }
  if (typeof e.projectId === 'string' && !canSeeProject(v, e.projectId)) return null;
  if (typeof e.folderId === 'string') { const f = visibleFolderIds(v, snapshot)!; if (!f.has(e.folderId)) return null; }
  return event;
}

/** Events about the server's own connections, tools, accounts and usage. Only owners and administrators receive them. */
const ADMIN_EVENTS = new Set(['remoteChanged', 'musterServerChanged', 'checkoutChanged', 'handBackCountdown', 'handBackCountdownEnded', 'providerUsage', 'providerCliChanged', 'providersChanged',
  'backupsChanged', 'officeRuntimeChanged', 'terminalAccessChanged', 'setupProgress', 'mobileChanged', 'importProgress',
  // The host's own simulators, emulators and phones.
  'deviceSetup', 'deviceList', 'deviceSessions']);
const PROJECT_ID_COMMANDS = /^project\.(update|linkFolder|unlinkFolder|preview|archive|restore|delete|instructions\.set|scheduler\.set)$/;
const CHAT_ID_COMMANDS = /^(chat\.|goals\.|subagents\.)/;
/** Starting and stopping a project's work, and where it runs: the project's owner, or an administrator of the server (who may not hold a grant on every project). */
const RUN_CONTROL = new Set(['project.tasks.pause', 'project.tasks.resume', 'project.tasks.cancel', 'project.tasks.restart', 'project.tasks.route']);
const OWNER_ONLY_PROJECT = new Set(['project.delete', 'project.archive', 'project.restore', 'project.members.add', 'project.members.update', 'project.members.revoke',
  'project.members.restore', 'project.members.decide', 'project.team.settings.set', 'project.update', 'project.linkFolder', 'project.unlinkFolder',
  // Governance: run policy, agent permissions and tool rules, instruction bundles, execution policies and the secret vault.
  'project.gov.settings.set', 'project.agent.gov.set', 'project.agent.files.save', 'project.agent.files.remove', 'project.agent.revisions.restore', 'project.tasks.policy.set',
  'project.secrets.list', 'project.secrets.audit', 'project.secrets.save', 'project.secrets.rollback', 'project.secrets.remove', 'project.secrets.grant', 'project.secrets.decide',
  // Work layer: a project's status and target date.
  'work.project.meta.set',
  // Wave 3: a reflection changes an agent's instructions; the setup interview starts the coordinator.
  'insight.reflect.run', 'insight.reflect.accept', 'insight.reflect.dismiss', 'insight.reflect.settings.set', 'insight.setup.interview', 'insight.setup.testDrive',
  // Applying a coordinator proposal can change the shared mission (its goal operation), which project.update reserves for owners.
  'project.coordinator.apply',
  // Wave 4: importing into a project, starting what an import paused, and asking an agent to change a proposal.
  'org.import.apply', 'org.activate', 'project.approvals.requestRevision']);
const AUTOMATION_BY_ID = /^automations\.(update|delete|pause|resume|runNow|runs|list)$/;
/** Commands whose result is server-wide and not filterable per project: admins only for everyone else. */
const ADMIN_READS = /^(work\.(overlay|inbox\.state)|search\.workspace|insight\.(costs|profile|reflect\.inbox)|automations\.gate\.list|paperclip\.(dashboard|list|badge|memory|config\.get|inbox\.dismissed|import\.plan|watch)|settings\.(export|diagnostics|storage|storage\.preview)|providers\.(diagnose|accounts\.list|identity|usage|secret\.status|cli\.status)|mcp\.(servers\.(list|tools|logs)|hooks\.list)|ssh\.hosts\.list|setup\.(status|progress)|settings\.terminalShells|extensions\.(sources\.list|installed|catalog|review|enablement\.list|skills\.read)|import\.|org\.import\.preview|backups\.status|memory\.(export|archives|bank\.preview|import\.preview))/;

/**
 * Throws unless the user may run `command` on the resources named in `input`. `snapshot` is the runtime's current (unfiltered) state.
 */
/** Reads that are server-wide for the desktop runtime but that a PostgreSQL deployment answers per person: the badge, the Outputs and Activity lists, and one project's dashboard. */
const hostedMemberRead = (command: string, i: Record<string, unknown>, hosted: boolean) =>
  command === 'paperclip.dashboard' ? typeof i.projectId === 'string' && i.projectId !== '' : hosted && (command === 'paperclip.badge' || (command === 'paperclip.list' && (i.kind === 'artifacts' || i.kind === 'audit')));

export function authorizeResource(v: AccessView, command: string, cls: CommandClass, input: unknown, snapshot: Snapshot, hosted = false): void {
  let i = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  // Project banks use virtual folder ids. Authorize the underlying project instead of a disk folder.
  if (/^(memory|hindsight)\./.test(command) && typeof i.folderId === 'string' && i.folderId.startsWith('project:')) {
    const projectId = i.folderId.slice(8);
    if (!projectId || (i.projectId !== undefined && i.projectId !== projectId)) throw new PolicyError('Invalid workspace.',403,'forbidden');
    i = {...i,projectId,folderId:undefined};
  }
  // A memory command over several scopes (memory.counts): each project bank must be the one named, '' is Personal.
  if (/^(memory|hindsight)\./.test(command) && Array.isArray(i.folderIds)) {
    const ids = i.folderIds as unknown[], projects = [...new Set(ids.filter((f): f is string => typeof f === 'string' && f.startsWith('project:')).map(f => f.slice(8)))];
    if (projects.some(p => !p) || projects.length > 1 || (projects[0] && i.projectId !== undefined && i.projectId !== projects[0])) throw new PolicyError('Invalid workspace.',403,'forbidden');
    i = {...i,...(projects[0] ? {projectId:projects[0]} : {}),folderIds:ids.filter(f => typeof f !== 'string' || (f !== '' && !f.startsWith('project:')))};
  }
  const write = cls !== 'read';
  const deny = (what: string) => { throw new PolicyError(`You do not have ${write ? 'write' : 'read'} access to this ${what}.`, 403, 'forbidden'); };
  checkTeamCommand(v.policy, v.all, command, i);
  const checkChat = (id: unknown, writing = write) => {
    if (typeof id !== 'string') return;
    const chat = snapshot.chats.find(c => c.id === id);
    if (!chat || (writing ? !canWriteChat(v, chat) : !canSeeChat(v, chat))) deny('chat');
  };
  if (command === 'project.team.brief') {
    // The embedded runtime owns conversation assignments on both backends. Only it may
    // resolve a request to runs. A caller cannot nominate a worker or another chat.
    const chat = snapshot.chats.find(c => c.id === i.chatId);
    if (typeof i.projectId !== 'string' || !canWriteProject(v, i.projectId) ||
        !chat || chat.assistant || chat.archived || chat.projectId !== i.projectId ||
        typeof i.requestId !== 'string' || !i.requestId) deny('team request');
    const fields = ['projectId', 'chatId', 'requestId', 'action'];
    if (i.action === 'revise') fields.push('version', 'changeId', 'text', 'checks');
    else if (i.action === 'retry') fields.push('version');
    else if (i.action === 'keep') fields.push('version', 'taskId', 'taskRevision');
    else if (i.action !== 'read') deny('team request');
    if (Object.keys(i).some(key => !fields.includes(key))) deny('team request');
  }
  checkChat(i.chatId);
  // Any other field named like a chat id (parentChatId, sourceChatId, winnerChatId) is a chat reference too, whatever the command calls it.
  for (const [key, value] of Object.entries(i)) if (key !== 'chatId' && /ChatId$/.test(key)) checkChat(value);
  if (command === 'artifacts.sideChat.create' && i.binding && typeof i.binding === 'object') {
    const folder = (i.binding as { folderId?: unknown }).folderId;
    if (typeof folder === 'string') i = { ...i, folderId: folder };
  }
  if (CHAT_ID_COMMANDS.test(command) && command !== 'chat.create') checkChat(i.id);
  if (command === 'chat.create') checkChat(i.inheritFrom, false);
  // #1331: the old local links name one chat each; importing them writes every one of those chats.
  if (command === 'chat.links.migrate' && Array.isArray(i.entries)) for (const entry of i.entries) { const id = (entry as { chatId?: unknown } | null)?.chatId; if (typeof id !== 'string') deny('chat'); checkChat(id, true); }
  if (command === 'chat.reorderPins' && Array.isArray(i.chatIds)) {
    const allowed = new Set(snapshot.chats.filter(c => canWriteChat(v, c)).map(c => c.id));
    if (i.chatIds.some(id => !allowed.has(id))) deny('chat');
  }
  if ((command.startsWith('approval.') || command.startsWith('question.') || command.startsWith('secret.')) && typeof i.id === 'string') {
    const id = snapshot.attention?.chats.find(a => a.requests.some(r => r.itemId === i.id))?.chatId;
    if (!id) deny('request');
    checkChat(id);
  }
  if (command === 'mailbox.send' && i.to && typeof i.to === 'object') {
    // The recipient is a chat, agent or project: writing to it needs the same access as writing there yourself.
    const to = i.to as { kind?: unknown; id?: unknown; chatId?: unknown; projectId?: unknown };
    if (to.kind === 'chat') checkChat(to.id, true);
    checkChat(to.chatId, true);
    const project = typeof to.projectId === 'string' ? to.projectId : to.kind === 'project' && typeof to.id === 'string' ? to.id : undefined;
    if (project && !canWriteProject(v, project)) deny('project');
  }
  if (command.startsWith('automations.')) checkChat((i.target as {chatId?: string} | undefined)?.chatId, true);
  // A live office preview names the chat or folder it shows inside `source`: that is a read of that chat or folder.
  if (command === 'office.live.watch') {
    const source = (i.source && typeof i.source === 'object' ? i.source : {}) as { kind?: unknown; chatId?: unknown; folderId?: unknown };
    if (source.kind === 'render') { if (typeof source.chatId !== 'string') deny('chat'); checkChat(source.chatId, false); }
    else if (source.kind === 'file') { if (typeof source.folderId !== 'string') deny('folder'); i = { ...i, folderId: source.folderId }; }
    else if (!v.all) deny('preview');
  }
  // Review baselines are found by chat. A run id alone is how the server resolves a run to its chat; it is not a way for a person to list runs.
  if (command === 'review.baselines' && !v.all && typeof i.chatId !== 'string') deny('chat');
  if (v.all) return;
  // Roster writes bypass the hosted grant check. Only the server may mirror a lead's reduction.
  if (/^project\.(members\.(add|update|restore|decide)|agent\.(gov\.set|revisions\.restore)|secrets\.grant|team\.lead\.set)$/.test(command))
    deny('project permissions');
  if (ADMIN_READS.test(command) && !hostedMemberRead(command, i, hosted)) throw new PolicyError('Only owners and admins can see server-wide data.', 403, 'forbidden');

  // A workspace goal belongs to every project: only owners and admins edit it.
  if ((command === 'work.goals.save' && i.level === 'workspace') || (command === 'work.goals.remove' && i.workspace === true)) throw new PolicyError('Only owners and admins can edit workspace goals.', 403, 'forbidden');
  // Star and hide fold things away for everyone on a server, so they need the same write access as the thing they mark: a project by its id,
  // an agent by the project it belongs to.
  if (command === 'work.star.set') {
    const project = i.kind === 'project' ? (typeof i.id === 'string' ? i.id : undefined) : typeof i.projectId === 'string' ? i.projectId : undefined;
    if (!project || !canWriteProject(v, project)) throw new PolicyError('You do not have write access to the project this belongs to.', 403, 'forbidden');
  }
  // Automations act on a project, folder or chat named inside their target and schedule, so each of those is a write on its own. Managing
  // one by id would need its stored target resolved, which only the runtime knows: that, and listing them, is for owners and admins.
  if (command.startsWith('automations.')) {
    if (AUTOMATION_BY_ID.test(command)) throw new PolicyError('Only owners and admins can manage, run or list automations on a server.', 403, 'forbidden');
    const target = (i.target && typeof i.target === 'object' ? i.target : {}) as Record<string, unknown>, schedule = (i.schedule && typeof i.schedule === 'object' ? i.schedule : {}) as Record<string, unknown>;
    const asStr = (x: unknown) => typeof x === 'string' ? x : undefined;
    const projects = [asStr(target.projectId)].filter((x): x is string => Boolean(x)), folders = [asStr(target.folderId), asStr(schedule.folderId)].filter((x): x is string => Boolean(x)), chats = [asStr(target.chatId)].filter((x): x is string => Boolean(x));
    for (const p of projects) if (!canWriteProject(v, p)) throw new PolicyError('You do not have write access to the project this automation acts in.', 403, 'forbidden');
    if (folders.length) { const allowed = writableFolderIds(v, snapshot)!; if (folders.some(f => !allowed.has(f))) throw new PolicyError('You do not have write access to the folder this automation acts in.', 403, 'forbidden'); }
    for (const id of chats) { const chat = snapshot.chats.find(c => c.id === id); if (!chat || !canWriteChat(v, chat)) throw new PolicyError('You do not have write access to the chat this automation continues.', 403, 'forbidden'); }
  }
  let projectId = typeof i.projectId === 'string' ? i.projectId : undefined;
  if (PROJECT_ID_COMMANDS.test(command) && typeof i.id === 'string') {
    if (projectId && projectId !== i.id) deny('project');
    projectId = i.id;
  }
  if (projectId !== undefined) {
    if (OWNER_ONLY_PROJECT.has(command) && v.projects.get(projectId) !== 'owner') deny('project (needs project owner)');
    if (RUN_CONTROL.has(command) && !v.all && v.projects.get(projectId) !== 'owner') deny('project (needs project owner)');
    if (write ? !canWriteProject(v, projectId) : !canSeeProject(v, projectId)) deny('project');
  }
  if (command === 'chat.update' && typeof i.projectId === 'string' && !canWriteProject(v, i.projectId)) deny('destination project');
  const folderIds = [i.folderId, ...(Array.isArray(i.folderIds) ? i.folderIds : [])].filter((f): f is string => typeof f === 'string');
  if (folderIds.length) {
    const allowed = write ? writableFolderIds(v, snapshot)! : visibleFolderIds(v, snapshot)!;
    if (command === 'project.create') { if (folderIds.some(f => !allowed.has(f))) deny('folder'); }
    else if (folderIds.some(f => !allowed.has(f))) deny('folder');
  }
  // Anything left that names no resource is per-user data (personal chats, search) or runtime-wide reads the output filter narrows.
}


/** What a stored object belongs to. Every key that is present must be accessible; an object that names none belongs to nobody a non-admin can see. */
export interface Ownership { chatId?: string | null; folderId?: string | null; projectId?: string | null }
export function canAccess(v: AccessView, snapshot: Snapshot, owner: Ownership, writing: boolean): boolean {
  if (v.all) return true;
  const chatId = owner.chatId || undefined, folderId = owner.folderId || undefined, projectId = owner.projectId || undefined;
  if (!chatId && !folderId && !projectId) return false;
  if (chatId) { const c = snapshot.chats.find(x => x.id === chatId); if (!c || !(writing ? canWriteChat(v, c) : canSeeChat(v, c))) return false; }
  if (folderId && !(writing ? writableFolderIds(v, snapshot)! : visibleFolderIds(v, snapshot)!).has(folderId)) return false;
  if (projectId && !(writing ? canWriteProject(v, projectId) : canSeeProject(v, projectId))) return false;
  return true;
}

/**
 * Commands that name a stored object by its own id and nothing else. The runtime alone knows who the object belongs to, so the server lists
 * (or gets) it first and checks that owner; an object it cannot find or attribute is refused.
 */
export interface IndirectLookup { id: string; key?: string; fetch: { command: string; input: unknown }; items(output: unknown): unknown[]; owner(item: Record<string, unknown>): Ownership }
const asList = (key?: string) => (output: unknown): unknown[] => { const o = key && output && typeof output === 'object' ? (output as Record<string, unknown>)[key] : output; return Array.isArray(o) ? o : o && typeof o === 'object' && !key ? [o] : []; };
const str = (x: unknown) => (typeof x === 'string' ? x : null);
/** A message belongs to its project and to any chat at either end. */
const mailOwner = (m: Record<string, unknown>): Ownership => {
  const chatOf = (a: unknown) => { const x = (a && typeof a === 'object' ? a : {}) as { kind?: unknown; id?: unknown; chatId?: unknown }; return str(x.chatId) ?? (x.kind === 'chat' ? str(x.id) : null); };
  return { projectId: str(m.projectId), chatId: chatOf(m.recipient) ?? chatOf(m.sender) };
};
export function indirectLookup(command: string, input: unknown): IndirectLookup | null {
  const i = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const id = (key: string) => (typeof i[key] === 'string' ? (i[key] as string) : '');
  if (/^artifacts\.canvas\.(get|update|versions|version|restore|delete)$/.test(command))
    return { id: id('id'), fetch: { command: 'artifacts.canvas.list', input: {} }, items: asList('canvases'), owner: c => ({ chatId: str(c.chatId), folderId: str(c.folderId) }) };
  if (/^compare\.(get|fileDiff|pick)$/.test(command))
    return { id: id('id'), fetch: { command: 'compare.list', input: undefined }, items: asList(), owner: c => ({ chatId: str(c.sourceChatId), folderId: str(c.folderId) }) };
  if (/^stashes\.(rename|delete|restore)$/.test(command))
    return { id: id('id'), fetch: { command: 'stashes.list', input: undefined }, items: asList('stashes'), owner: c => ({ chatId: str(c.chatId) }) };
  if (command === 'mailbox.get') return { id: id('id'), fetch: { command: 'mailbox.get', input: { id: id('id') } }, items: asList(), owner: mailOwner };
  if (command === 'mailbox.reply' || command === 'mailbox.ack') return { id: id('messageId'), fetch: { command: 'mailbox.get', input: { id: id('messageId') } }, items: asList(), owner: mailOwner };
  // A review run belongs to the chat it ran for and the folder it changed. The runtime resolves a run id to that baseline.
  if (command === 'review.keep' || command === 'review.marks')
    return { id: id('runId'), key: 'runId', fetch: { command: 'review.baselines', input: { runId: id('runId') } }, items: asList(), owner: b => ({ chatId: str(b.chatId), folderId: str(b.folderId) }) };
  if (/^review\.(changes|fileDiff|undoHunk|undoFile)$/.test(command) && i.baseline && typeof i.baseline === 'object' && typeof (i.baseline as { runId?: unknown }).runId === 'string') {
    const runId = (i.baseline as { runId: string }).runId;
    return { id: runId, key: 'runId', fetch: { command: 'review.baselines', input: { runId } }, items: asList(), owner: b => ({ chatId: str(b.chatId), folderId: str(b.folderId) }) };
  }
  if (command === 'ci.repair.stop') return { id: id('id'), fetch: { command: 'ci.repair.list', input: {} }, items: asList(), owner: r => ({ folderId: str(r.folderId), chatId: str(r.chatId) }) };
  return null;
}
/** Lists whose items each belong to something: a person sees only the items they could open by id. */
const OWNED_LISTS: Record<string, { items(output: unknown): unknown[]; rebuild(output: unknown, items: unknown[]): unknown; owner(item: Record<string, unknown>): Ownership }> = {
  'artifacts.canvas.list': { items: asList('canvases'), rebuild: (o, items) => ({ ...(o as object), canvases: items }), owner: c => ({ chatId: str(c.chatId), folderId: str(c.folderId) }) },
  'compare.list': { items: asList(), rebuild: (_o, items) => items, owner: c => ({ chatId: str(c.sourceChatId), folderId: str(c.folderId) }) },
  'stashes.list': { items: asList('stashes'), rebuild: (o, items) => ({ ...(o as object), stashes: items }), owner: c => ({ chatId: str(c.chatId) }) },
  'goals.list': { items: asList(), rebuild: (_o, items) => items, owner: g => ({ chatId: str(g.chatId) }) },
  'artifacts.sideChat.list': { items: asList('sideChats'), rebuild: (o, items) => ({ ...(o as object), sideChats: items }), owner: s => ({ chatId: str(s.parentChatId), folderId: str((s.binding as { folderId?: unknown } | undefined)?.folderId) }) },
  'ci.repair.list': { items: asList(), rebuild: (_o, items) => items, owner: r => ({ folderId: str(r.folderId), chatId: str(r.chatId) }) },
  'mailbox.list': { items: asList('messages'), owner: mailOwner,
    rebuild: (o, items) => ({ ...(o as object), messages: items, pending: (items as Array<{ state?: string }>).filter(m => m.state === 'pending').length,
      unacked: (items as Array<{ state?: string }>).filter(m => m.state === 'pending' || m.state === 'delivered').length }) },
};

const hidePaths = (entry: unknown) => { const { path: _p, readme: _r, readError: _e, ...rest } = entry as Record<string, unknown>; return { ...rest, path: '', readme: null, readError: null }; };

/** Narrows results that list chats or projects. */
export function filterOutput(v: AccessView, command: string, output: unknown, snapshot: Snapshot): unknown {
  if (command === 'app.snapshot') return filterSnapshot(v, output as Snapshot);
  // chat.links.byTarget names the chats linking to a pull request or issue: only the ones this person can see.
  if ((command === 'chat.search' || command === 'chat.editOwners' || command === 'chat.links.byTarget') && Array.isArray(output)) {
    const visible = new Set(snapshot.chats.filter(c => canSeeChat(v, c)).map(c => c.id));
    return output.filter(r => visible.has(r.chatId));
  }
  if (v.all) return output;
  const owned = OWNED_LISTS[command];
  if (owned && output !== undefined && output !== null) {
    const kept = owned.items(output).filter(item => item && typeof item === 'object' && canAccess(v, snapshot, owned.owner(item as Record<string, unknown>), false));
    return owned.rebuild(output, kept);
  }
  // Installed skills and plugins are listed so people can pick them; where they live on the server's disk stays with admins.
  if ((command === 'plugins.list' || command === 'plugins.inventory') && Array.isArray(output)) return output.map(hidePaths);
  if (command === 'extensions.inventory' && output && typeof output === 'object') {
    const inv = output as { skills?: unknown[]; plugins?: unknown[] };
    return { skills: (inv.skills ?? []).map(hidePaths), plugins: (inv.plugins ?? []).map(hidePaths) };
  }
  if (command === 'settings.get' && output && typeof output === 'object' && !v.policy.showModelControls) {
    const out = output as { values?: Record<string, unknown> };
    return { ...out, values: { ...out.values, 'general.defaultModel': null } };
  }
  if (command === 'providers.list' && Array.isArray(output))
    return output.map(({id, name, available, models}) => ({id, name, available, models, identityMasked: ''}));
  if (command === 'project.list' && Array.isArray(output)) return output.filter(p => canSeeProject(v, (p as { id: string }).id));
  // Skill Studio test runs carry the reply of a read-only run in one project's folder: a member sees only the runs of projects they can see.
  if (command === 'studio.skill.inputs.list' && output && typeof output === 'object') {
    const list = output as { runs?: Array<{ projectId: string }> };
    return { ...list, runs: (list.runs ?? []).filter(r => canSeeProject(v, r.projectId)) };
  }
  // The desktop app's Muster Server connection reads these: a member sees the projects they were granted, with their tasks, agents, runs and Inbox items.
  if (command === 'paperclip.snapshot' && output && typeof output === 'object') return filterWorkspace(v, output as WorkspaceSnapshot);
  if (command === 'paperclip.task' && output && typeof output === 'object') {
    if (!canSeeProject(v, (output as WorkspaceTaskDetail).task.projectId)) throw new PolicyError('You do not have read access to this task.', 403, 'forbidden');
    return output;
  }
  if (command === 'paperclip.ledger' && output && typeof output === 'object') {
    const view = output as { entries: Array<{ chatId: string | null; projectId: string | null }> };
    return { ...view, entries: view.entries.filter(e => (e.projectId && canSeeProject(v, e.projectId)) || (e.chatId && canSeeChat(v, snapshot.chats.find(c => c.id === e.chatId)))) };
  }
  return output;
}

/** The workspace a member may see: the projects they were granted and what belongs to them. Server-wide parts (Pause all counts, mail) are dropped. */
export function filterWorkspace(v: AccessView, snapshot: WorkspaceSnapshot): WorkspaceSnapshot {
  if (v.all) return snapshot;
  const projects = snapshot.projects.filter(p => canSeeProject(v, p.id));
  const tasks = snapshot.tasks.filter(t => canSeeProject(v, t.projectId));
  const taskIds = new Set(tasks.map(t => t.id));
  const agents = snapshot.agents.filter(a => canSeeProject(v, a.projectId));
  const runs = snapshot.runs.filter(r => r.taskId !== null && taskIds.has(r.taskId));
  const inbox = snapshot.inbox.filter(i => canSeeProject(v, i.projectId));
  const { agentCounts: _counts, approvals: _approvals, ...rest } = snapshot;
  return { ...rest, projects, tasks, agents, runs, inbox, counts: { liveRuns: runs.filter(r => r.status === 'running').length, inbox: inbox.filter(i => i.kind !== 'mail').length, failedRuns: runs.filter(r => r.status === 'failed').length, openTasks: tasks.filter(t => t.status !== 'done' && t.status !== 'cancelled').length } };
}

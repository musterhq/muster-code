import {homedir} from 'node:os';
import {ticketReviewToken} from '../governance/review-token.ts';
import {loadProjectOverview} from './project-overview.ts';
import {builtinValues,renderTemplate,resolveVariables} from '../../shared/automation-templates.ts';
import {DEFAULT_AGENT_ID,keyPrefixOf} from '../../shared/domains/project-team-protocol.ts';
/**
 * What a phone may do (#326): the method allowlist, its access checks, and the mapping from the runtime's own types to the
 * slim wire types. The desktop decides everything here; nothing the phone's UI hides is trusted.
 */
import type {ApprovalData, Chat, PendingQuestion, ProviderInfo, Snapshot, TimelineItem} from '../../shared/protocol.ts';
import {device} from '../../shared/device-noun.ts';
import {ACTING_METHODS, MAX_SEND_ATTACHMENTS, TERMINAL_INPUT_MAX, TERMINAL_OPEN_BYTES, MOBILE_METHODS, MOBILE_PROTOCOL_VERSION, MobileError, type MobileAccess, type MobileBrief, type MobileBriefChecks, type MobileApproval, type MobileChange, type MobileChat, type MobileReviewState, type MobileChatStatus, type MobileItem, type MobileMethod, type MobileMethods, type MobileNeed, type MobilePlace, type MobileProvider, type MobileQuestion, type MobilePullReview} from '../../shared/mobile/protocol.ts';
import type {DomainContext} from '../domains/types.ts';
import {redactSecrets} from '../secret-redaction.ts';
import type {PhoneUploads} from './uploads.ts';
import type {ReviewBaselineInfo, ReviewChange, ReviewMark} from '../../shared/domains/review-protocol.ts';
import {phoneTerminalHost} from '../../shared/mobile/terminal-host.ts';
import {buildDiff, diffPage, hunkInfo, type BuiltDiff} from './diff.ts';
import {gitBranches, gitCommit, gitStatus, gitSwitch, listFolder, prCreate, prDraft, readPage, type WorkspaceContext} from './workspace.ts';

const MAX_ITEM_TEXT = 64 * 1024;
const OPEN_ITEMS = 200;
/** Rows the mapper remembers before it starts over (a few open chats' worth). */
const MAX_MAPPED_ROWS = 2000;
const MAX_MESSAGE = 100_000;
const ID = /^[A-Za-z0-9_.:-]{1,128}$/;

export const readOnlyMessage = (): string => `This phone is read only. To let it send, steer and answer, choose Can act for it in Settings › Integrations › Phone on ${device().your}.`;

const STATUSES: ReadonlySet<string> = new Set(['idle', 'running', 'stopping', 'completed', 'failed', 'interrupted']);
export function mobileChats(snapshot: Snapshot, scrub: PathScrub = pathScrubber(snapshot.folders, homedir())): MobileChat[] {
  const needs = new Map((snapshot.attention?.chats ?? []).map(entry => [entry.chatId, entry.requests.length]));
  const folders = new Map(snapshot.folders.map(folder => [folder.id, folder.name]));
  const projects = new Map(snapshot.projects.map(project => [project.id, project.name]));
  return snapshot.chats.filter(chat => !chat.archived).map(chat => {
    const needsYou = needs.get(chat.id) ?? 0;
    const status: MobileChatStatus = needsYou ? 'waiting' : STATUSES.has(chat.status) ? chat.status as MobileChatStatus : 'idle';
    return {id: chat.id,...(chat.assistant?{assistant:true as const,...(chat.assistantAvatar?{assistantAvatar:chat.assistantAvatar}: {})}:{}), title: /[\\/]/.test(chat.title) ? scrub(chat.title) : chat.title, status, updatedAt: chat.updatedAt, needsYou,
      ...(chat.providerId?{providerId:chat.providerId}:{}), ...(chat.model?{model:chat.model}:{}),
      ...(chat.projectId && projects.has(chat.projectId) ? {projectId: chat.projectId} : {}), ...(chat.folderId && folders.has(chat.folderId) ? {folderId: chat.folderId} : {}),
      place: (chat.projectId && projects.get(chat.projectId)) || (chat.folderId && folders.get(chat.folderId)) || null};
  }).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

/** A text over the phone's cap keeps its first MAX_ITEM_TEXT characters and this note. It stays the same as the text grows, so
 *  a reply streaming past the cap costs nothing more and never resends the whole item. */
export const truncatedNote = (): string => `\n\n[The rest of this message is too long for the phone. Read it in Muster on ${device().your}.]`;
const cap = (text: string) => text.length > MAX_ITEM_TEXT ? `${text.slice(0, MAX_ITEM_TEXT)}${truncatedNote()}` : text;
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Takes absolute paths out of text for the phone (DESIGN §8.2): a path inside one of the computer's folders becomes relative
 *  to it, the folder itself its name, and anything else under a home directory starts with ~. Paths that name no person
 *  (/etc/hosts) stay. */
export type PathScrub = ((text: string) => string) & {
  /** How far before a cut a path that crosses it can start: the longest literal path plus its lookahead. */
  reach?: number;
};
export function pathScrubber(folders: ReadonlyArray<{path: string; name: string}>, home: string): PathScrub {
  const roots = folders.filter(folder => folder.path && folder.path.length > 1).map(folder => ({path: folder.path.replace(/[\\/]+$/, ''), name: folder.name || baseName(folder.path)}))
    .sort((a, b) => b.path.length - a.path.length);
  const end = '(?=$|[\\s\'"`),;:!?\\]>]|\\.(?:$|\\s))';
  const rules: Array<[RegExp, string]> = roots.flatMap(root => [
    [new RegExp(`${escape(root.path)}[\\\\/]`, 'g'), ''] as [RegExp, string],
    [new RegExp(`${escape(root.path)}${end}`, 'g'), root.name] as [RegExp, string],
  ]);
  const homes = [home.replace(/[\\/]+$/, '')].filter(entry => entry.length > 1);
  for (const entry of homes) rules.push([new RegExp(`${escape(entry)}(?=[\\\\/]|${end.slice(3)}`, 'g'), '~']);
  // Other people's home directories, and this one written another way.
  rules.push([/(?:\/Users|\/home)\/[^\s/\\'"`]+(?=\/|\s|$)/g, '~'], [/[A-Za-z]:\\Users\\[^\s\\'"`]+(?=\\|\s|$)/g, '~']);
  const scrub: PathScrub = text => {
    if (!text || (!text.includes('/') && !text.includes('\\'))) return text;
    let out = text;
    for (const [pattern, to] of rules) out = out.replace(pattern, to);
    return out;
  };
  scrub.reach = Math.max(home.length, ...roots.map(root => root.path.length)) + 4;
  return scrub;
}

/** A place to cut `text` (at or after `from`) such that scrubbing the two parts apart gives what scrubbing it whole does:
 *  no slash within `reach` before the cut (no literal path can cross it, lookahead included), and none since the last
 *  whitespace before it (a home path, which stops at whitespace, can't either). Returns `from` when there is none yet. */
function safeCut(text: string, from: number, reach: number): number {
  const cut = text.length - reach - 2;
  if (cut <= from) return from;
  const slash = Math.max(text.lastIndexOf('/', cut - 1), text.lastIndexOf('\\', cut - 1));
  if (slash < 0) return cut;
  const space = text.slice(0, cut).search(/\s\S*$/);
  return slash < Math.min(cut - reach, space) ? cut : from;
}

/**
 * Maps the runtime's rows to the phone's, once per row version (#326 phase 4). A row whose text and status did not change
 * gives the same object; a reply that grew scrubs only its new end (the part before a safe cut is kept scrubbed), so a
 * streaming reply costs about its own length in total, not its length per token, whoever is watching it.
 */
export class MobileItemMapper {
  private readonly rows = new Map<string, {text: string; status: string | undefined; cut: number; head: string; out: MobileItem}>();
  constructor(private readonly scrub: () => PathScrub) {}
  map(item: TimelineItem): MobileItem {
    const scrub = this.scrub(), before = this.rows.get(item.id), text = item.text ?? '';
    if (before && before.text === text && before.status === item.status && item.kind !== 'approval' && item.kind !== 'question') return before.out;
    let cut = 0, head = '';
    if (before && text.length >= before.cut && text.startsWith(before.text.slice(0, before.cut))) { cut = before.cut; head = before.head; }
    const next = safeCut(text, cut, scrub.reach ?? 256);
    if (next > cut) { head += scrub(text.slice(cut, next)); cut = next; }
    if (this.rows.size >= MAX_MAPPED_ROWS) this.rows.clear();
    const out = mobileItem({...item, text: head + scrub(text.slice(cut))});
    if(out.agentName)out.agentName=scrub(out.agentName);
    this.rows.set(item.id, {text, status: item.status, cut, head, out});
    return out;
  }
  /** Forget a chat's rows (nobody watches it) or every row (the folders changed, so scrubbing changes). */
  forget(ids?: Iterable<string>): void { if (!ids) { this.rows.clear(); return; } for (const id of ids) this.rows.delete(id); }
}
const baseName = (path: string) => path.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || path;
/** The phone gets names, never full paths (DESIGN §8.2): the folder's name, and files relative to it (else their base name). */
function phonePath(path: string, cwd: string | undefined): string {
  const absolute = /^(?:[A-Za-z]:)?[\\/]/.test(path) || path.startsWith('~');
  if (!absolute) return path;
  const root = cwd?.replace(/[\\/]+$/, '');
  if (root && (path.startsWith(`${root}/`) || path.startsWith(`${root}\\`))) return path.slice(root.length + 1);
  return baseName(path);
}
function approvalOf(data: Record<string, unknown> | undefined): MobileApproval | undefined {
  const d = data as Partial<ApprovalData> | undefined;
  if (!d || (d.kind !== 'command' && d.kind !== 'fileChange' && d.kind !== 'mcp')) return undefined;
  const out: MobileApproval = {kind: d.kind};
  if (d.command) out.command = cap(String(d.command));
  if (d.cwd) out.cwd = baseName(String(d.cwd));
  if (d.reason) out.reason = String(d.reason).slice(0, 2000);
  if (Array.isArray(d.diff)) out.files = d.diff.map(entry => phonePath(String(entry.path), d.cwd ? String(d.cwd) : undefined)).slice(0, 100);
  if (d.server) out.server = String(d.server);
  if (d.tool) out.tool = String(d.tool);
  return out;
}
function questionsOf(data: Record<string, unknown> | undefined): MobileQuestion[] | undefined {
  const list = (data as {questions?: PendingQuestion[]} | undefined)?.questions;
  if (!Array.isArray(list)) return undefined;
  return list.map(q => ({id: String(q.id), header: String(q.header ?? ''), question: String(q.question ?? ''), allowCustomAnswer: Boolean(q.allowCustomAnswer), multiSelect: Boolean(q.multiSelect),
    options: (q.options ?? []).map(option => ({label: String(option.label), ...(option.description ? {description: String(option.description)} : {})})), ...(q.isSecret ? {secret: true} : {})}));
}
/** `scrub` takes absolute paths out of the row's text; the approval's command stays exactly as it will run. */
export function mobileItem(item: TimelineItem, scrub: PathScrub = text => text): MobileItem {
  const out: MobileItem = {id: item.id, kind: item.kind, text: cap(scrub(item.text ?? '')), createdAt: item.createdAt};
  if (item.status) out.status = item.status;
  if(typeof item.data?.groupRequestId==='string'&&/^[a-zA-Z0-9_-]{1,128}$/.test(item.data.groupRequestId)){
    out.groupRequestId=item.data.groupRequestId;
    if(item.kind==='notice'&&typeof item.data.briefVersion==='number'){
      out.briefVersion=item.data.briefVersion;
      out.text=redactSecrets(out.text);
    }
    for(const k of ['taskId','parentTaskId'] as const){
      const v=item.data[k];if(typeof v==='string'&&/^[a-zA-Z0-9_-]{1,128}$/.test(v))out[k]=v;
    }
    const stage=item.data.groupStage;
    if(stage==='answer'||stage==='delegate'||stage==='blocked'||stage==='summary'||stage==='working'||stage==='review')out.groupStage=stage;
    if(typeof item.data.groupProblem==='string')out.groupProblem=redactSecrets(scrub(item.data.groupProblem)).slice(0,240);
  }
  if((item.kind==='assistant'||item.kind==='notice') && typeof item.data?.agentName==='string' && typeof item.data?.groupRequestId==='string')
    out.agentName=redactSecrets(scrub(item.data.agentName)).slice(0,120);
  if(out.agentName&&typeof item.data?.agentMemberId==='string'&&/^[a-zA-Z0-9_-]{1,128}$/.test(item.data.agentMemberId))out.agentMemberId=item.data.agentMemberId;
  if (item.kind === 'approval') { const approval = approvalOf(item.data); if (approval) out.approval = approval; }
  if (item.kind === 'question') { const questions = questionsOf(item.data); if (questions) out.questions = questions; }
  return out;
}
function summary(item: MobileItem): string {
  const a = item.approval;
  if (a) return (a.command ?? (a.tool ? `${a.server ? `${a.server} › ` : ''}${a.tool}` : a.files?.length ? `Change ${a.files.join(', ')}` : item.text)).slice(0, 300);
  return (item.questions?.[0]?.question || item.text).slice(0, 300);
}

/** The runtime calls a phone session may make, after its access was checked. */
export interface BridgeContext {
  invoke: DomainContext['invoke'];
  snapshot(): Promise<Snapshot>;
  access(): MobileAccess;
  /** False once the session closed or the phone was revoked. */
  alive(): boolean;
  desktopName: string;
  deviceId: string;
  /** Streams this chat's item events to the session (null stops). With `deltas`, changes wait until `streamFrom` says what
   *  the phone has, then go out as numbered deltas (phase 3). */
  watching?(): string | null;
  watch(chatId: string | null, deltas?: boolean): void;
  /** The items the phone got from chat.open: deltas are computed against them from now on. Returns their stream number. */
  streamFrom?(chatId: string, items: MobileItem[]): number;
  /** This phone's uploads and the files it staged (phase 2). */
  uploads?: PhoneUploads;
  /** The desktop's current direct addresses on its network (phase 2). */
  lan?(): string[];
  /** Takes absolute paths out of row text (phase 3). */
  scrub?: PathScrub;
  /** Maps rows once per version (phase 4); chat.open uses it so the stream starts from the same objects. */
  map?(item: TimelineItem): MobileItem;
  /** Test seam: awaited after upload.finish checked the file and before it is staged. */
  beforeStage?(): Promise<void>;
  /** Test seam: awaited after changes.keep or changes.undo read what they need and before the access check and the write. */
  beforeReview?(): Promise<void>;
  /** Streams this terminal's new output to the session (null stops) (phase 6). */
  watchTerminal?(terminalId: string | null): void;
  /** Test seam: awaited by phase 6 writes (commit, switch, pull request) after their reads and before the access check. */
  beforeWrite?(): Promise<void>;
}

// ---------------------------------------------------------------------------
// Diff review (phase 5): the chat's latest turn, as the desktop's changed-files card shows it, through the review domain.

const STATUS: Record<string, MobileChange['status']> = {added: 'added', untracked: 'added', copied: 'added', deleted: 'deleted', renamed: 'renamed'};
const HASH = /^[0-9a-f]{40,64}$/;
/** A turn of the chat with a snapshot: the latest by default, or the one named (it must be this chat's). */
async function turnOf(invoke: DomainContext['invoke'], chat: Chat, runId?: string): Promise<ReviewBaselineInfo | null> {
  const turns = await invoke('review.baselines', {chatId: chat.id});
  if (runId) {
    const named = turns.find(turn => turn.runId === runId);
    if (!named || !named.treeSha || !named.folderId) throw new MobileError('not-found', 'That turn is not one of this chat’s.');
    return named;
  }
  for (let index = turns.length - 1; index >= 0; index--) {
    const turn = turns[index]!;
    if (!chat.folderId || !turn.folderId || turn.folderId === chat.folderId) return turn.treeSha && turn.folderId ? turn : null;
  }
  return null;
}
const keptOf = (marks: readonly ReviewMark[], path: string) => new Set(marks.filter(mark => mark.path === path && mark.state === 'kept').map(mark => mark.hunkId));
function mobileChanges(files: ReviewChange[], marks: readonly ReviewMark[]): MobileChange[] {
  const out = files.map((file): MobileChange => {
    const kept = keptOf(marks, file.path).has('*');
    return {path: file.path, ...(file.previousPath ? {previousPath: file.previousPath} : {}), status: STATUS[file.status] ?? 'modified', adds: file.adds, dels: file.dels,
      ...(file.binary ? {binary: true} : {}), state: kept ? 'kept' : 'review', afterHash: file.afterHash};
  });
  // A file undone as a whole is back to its text before the turn, so Git no longer lists it: the marks still do.
  const listed = new Set(files.map(file => file.path));
  for (const mark of marks) if (mark.hunkId === '*' && mark.state === 'undone' && !listed.has(mark.path)) { listed.add(mark.path); out.push({path: mark.path, status: 'modified', adds: 0, dels: 0, state: 'undone', afterHash: ''}); }
  return out;
}
/** Built diffs of the last few files read, by file version: paging through one file builds it once. */
const built = new Map<string, BuiltDiff | null>();
function builtDiff(key: string, make: () => BuiltDiff | null): BuiltDiff | null {
  if (built.has(key)) { const value = built.get(key)!; built.delete(key); built.set(key, value); return value; }
  const value = make();
  built.set(key, value);
  if (built.size > 6) built.delete(built.keys().next().value!);
  return value;
}

async function assistantNeeds(invoke:DomainContext['invoke'],snapshot:Snapshot,scrub:PathScrub=text=>text):Promise<MobileNeed[]>{
  const assistants=new Map(snapshot.chats.filter(chat=>chat.assistant&&!chat.archived).map(chat=>[chat.id,chat]));
  if(!assistants.size)return [];
  const {items}=await invoke('automations.gate.list',{});
  if(!items.length)return [];
  const routines=new Map((await invoke('automations.list',undefined)).map(r=>[r.id,r]));
  const result:MobileNeed[]=[];
  for(const item of items){
    const routine=routines.get(item.automationId);
    if(!routine||routine.target.kind!=='chat'||routine.paused||routine.permissionMode==='full')continue;
    const chat=assistants.get(routine.target.chatId);
    if(!chat)continue;
    const {values,missing}=resolveVariables(routine.ext.variables,item.variables,builtinValues(routine.name,new Date(item.createdAt),routine.timezone));
    const prompt=renderTemplate(routine.prompt,values);
    if(missing.length||prompt.length>4000)continue;
    result.push({kind:'routine',itemId:item.id,chatId:chat.id,chatTitle:scrub(chat.title),summary:scrub(routine.name),
      routine:{prompt:scrub(redactSecrets(prompt)),access:routine.permissionMode},createdAt:item.createdAt});
  }
  return result;
}

export async function needsList(invoke: DomainContext['invoke'], snapshot: Snapshot, scrub?: PathScrub): Promise<MobileNeed[]> {
  const out: MobileNeed[] = [];
  for (const entry of snapshot.attention?.chats ?? []) {
    let items: TimelineItem[] = [];
    try { items = (await invoke('chat.timeline', {id: entry.chatId})).items; } catch { continue; }
    for (const request of entry.requests) {
      const found = items.find(item => item.id === request.itemId);
      if (!found || found.status !== 'pending' || found.kind !== request.kind || (found.kind !== 'approval' && found.kind !== 'question')) continue;
      const item = mobileItem(found, scrub);
      out.push({chatId: entry.chatId, chatTitle: entry.chatTitle, itemId: item.id, kind: found.kind, summary: summary(item), createdAt: request.createdAt,
        ...(item.approval ? {approval: item.approval} : {}), ...(item.questions ? {questions: item.questions} : {})});
    }
  }
  out.push(...await assistantNeeds(invoke,snapshot,scrub).catch(()=>[]));
  return out;
}

/** The desktop's ready providers and the models it offers in the picker, without accounts, endpoints or keys. */
export function mobileProviders(list: ProviderInfo[]): MobileProvider[] {
  return list.filter(entry => entry.available && entry.models.length).map(entry => ({id: entry.id, name: entry.name,
    models: entry.models.filter(model => !model.hiddenByDefault).map(model => ({id: model.id, name: model.name || model.id, images: model.images !== false}))}))
    .filter(entry => entry.models.length);
}
export function mobilePlaces(snapshot: Snapshot): MobilePlace[] {
  return [...snapshot.projects.filter(project => !project.archived).map(project => ({kind: 'project' as const, id: project.id, name: project.name})),
    ...snapshot.folders.filter(folder => !folder.missing).map(folder => ({kind: 'folder' as const, id: folder.id, name: folder.name || baseName(folder.path)}))];
}

const text = (value: unknown, name: string, max = MAX_MESSAGE): string => {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw new MobileError('bad-request', `Missing or invalid ${name}.`);
  return value;
};
const id = (value: unknown, name = 'id'): string => { if (typeof value !== 'string' || !ID.test(value)) throw new MobileError('bad-request', `Missing or invalid ${name}.`); return value; };

const uploadsOf = (ctx: BridgeContext): PhoneUploads => { if (!ctx.uploads) throw new MobileError('refused', 'Files can’t be sent from this phone yet.'); return ctx.uploads; };

/** Runs one phone request. Throws MobileError for anything the phone should see. */
export async function handle(ctx: BridgeContext, method: unknown, rawParams: unknown): Promise<unknown> {
  if (typeof method !== 'string' || !(MOBILE_METHODS as readonly string[]).includes(method)) throw new MobileError('bad-request', 'Unknown request.');
  const m = method as MobileMethod;
  const p = (rawParams && typeof rawParams === 'object' ? rawParams : {}) as Record<string, unknown>;
  if (ACTING_METHODS.has(m) && ctx.access() !== 'act') throw new MobileError('read-only', readOnlyMessage());
  const chatOf = async (chatId: string): Promise<Chat> => {
    const chat = (await ctx.snapshot()).chats.find(entry => entry.id === chatId && !entry.archived);
    if (!chat) throw new MobileError('not-found', 'That chat is not on this computer any more.');
    return chat;
  };
  /** Right before a runtime command runs: the session must still be open and allowed to act (it may have changed while
   *  this request awaited a read). */
  const recheck = () => {
    if (!ctx.alive()) throw new MobileError('closed', 'This phone’s session has ended.');
    if (ACTING_METHODS.has(m) && ctx.access() !== 'act') throw new MobileError('read-only', readOnlyMessage());
  };
  /** Files, Git and pull requests (phase 6) work in the chat's folder. */
  const workspace = async (): Promise<WorkspaceContext> => ({invoke: ctx.invoke, snapshot: ctx.snapshot, chat: await chatOf(id(p.chatId, 'chatId')), recheck,
    ...(ctx.beforeWrite ? {beforeWrite: ctx.beforeWrite} : {}), ...(ctx.scrub ? {scrub: ctx.scrub} : {})});
  /** The desktop's terminal sessions, and one of this chat's terminals (phase 6). */
  const terminalsOf = () => { const host = phoneTerminalHost(); if (!host) throw new MobileError('refused', `Terminals aren’t available from ${device().your} right now.`); return host; };
  const terminalOf = async () => {
    const chat = await chatOf(id(p.chatId, 'chatId')), host = terminalsOf(), terminalId = id(p.id, 'terminal id');
    const entry = (await host.list(chat.id)).find(item => item.id === terminalId);
    if (!entry) throw new MobileError('not-found', 'That terminal is not one of this chat’s.');
    return {host, entry};
  };
  try {
    switch (m) {
      case 'ping': return {} satisfies MobileMethods['ping']['result'];
      case 'hello': return {desktopName: ctx.desktopName, deviceId: ctx.deviceId, access: ctx.access(), protocol: MOBILE_PROTOCOL_VERSION, lan: ctx.lan?.() ?? []} satisfies MobileMethods['hello']['result'];
      case 'projects.list': {
        const snapshot = await ctx.snapshot();
        recheck();
        return {projects: snapshot.projects.filter(project => !project.archived).map(project => ({
          id: project.id, name: redactSecrets(ctx.scrub?.(project.name) ?? project.name).slice(0, 200),
        }))} satisfies MobileMethods['projects.list']['result'];
      }
      case 'folders.list': {
        const snapshot=await ctx.snapshot();
        recheck();
        return {folders:snapshot.folders.filter(folder=>!folder.missing).map(folder=>({id:folder.id,name:redactSecrets(ctx.scrub?.(folder.name||baseName(folder.path))??(folder.name||baseName(folder.path))).slice(0,200)}))} satisfies MobileMethods['folders.list']['result'];
      }
      case 'projects.overview': {
        const overview=await loadProjectOverview(ctx,id(p.projectId,'projectId'));
        recheck();
        if(!overview)throw new MobileError('not-found','This project is unavailable.');
        return overview;
      }
      case 'projects.decide': {
        const projectId=id(p.projectId,'projectId'),taskId=id(p.taskId,'taskId');
        if(typeof p.token!=='string'||!/^[a-f0-9]{64}$/.test(p.token)||
           (p.decision!=='approve'&&p.decision!=='request_changes')||typeof p.note!=='string'||
           p.note.length>4000||(p.decision==='request_changes'&&!p.note.trim()))
          throw new MobileError('bad-request','Check the review and include a note for requested changes.');
        if(!(await ctx.snapshot()).projects.some(project=>project.id===projectId&&!project.archived))
          throw new MobileError('not-found','This project is no longer available.');
        recheck();
        await ctx.invoke('project.tasks.decide',{projectId,id:taskId,decision:p.decision,note:p.note.trim(),expectedReview:p.token})
          .catch(()=>{throw new MobileError('refused','This decision could not be confirmed. Reload the ticket and check its current review.');});
        return {ok:true} satisfies MobileMethods['projects.decide']['result'];
      }
      case 'projects.evidence':
      case 'projects.diff': {
        const projectId=id(p.projectId,'projectId'),taskId=id(p.taskId,'taskId');
        const visible=async()=>{
          const snapshot=await ctx.snapshot();
          recheck();
          if(!snapshot.projects.some(project=>project.id===projectId&&!project.archived))
            throw new MobileError('not-found','This project is no longer available.');
          return new Set(snapshot.chats.filter(chat=>chat.projectId===projectId&&!chat.archived).map(chat=>chat.id));
        };
        await visible();
        const task=await ctx.invoke('project.tasks.get',{projectId,id:taskId})
          .catch(()=>{throw new MobileError('not-found','Ticket unavailable.');});
        if(task.projectId!==projectId||task.id!==taskId)throw new MobileError('not-found','Ticket unavailable.');
        const detail=await ctx.invoke('paperclip.task',{id:taskId});
        if(detail.task.source!=='local'||detail.task.projectId!==projectId||detail.task.id!==taskId)
          throw new MobileError('not-found','Ticket unavailable.');
        const chats=await visible();
        const allowed=detail.receipts.filter(r=>r.projectId===projectId&&r.chatId&&chats.has(r.chatId)&&
          task.attempts.some(a=>a.chatId===r.chatId&&a.runId===r.runId));
        const safePath=(path:string)=>path.length<=4096&&!/^(?:\/|[A-Za-z]:)|[\\\0\r\n]/.test(path)&&
          !path.split('/').some(part=>!part||part==='..'||part==='.')&&redactSecrets(ctx.scrub?.(path)??path)===path;
        if(m==='projects.evidence'){
          const runs=allowed.map(r=>({runId:r.runId,chatId:r.chatId!,endedAt:r.endedAt,tests:r.tests,
            files:r.files?.filter(file=>safePath(file.path)).map(file=>({path:file.path,status:file.status,adds:file.added,dels:file.removed}))??null}));
          const governance=task.state==='review'?await ctx.invoke('project.gov.task',{projectId,taskId}):undefined;
          recheck();
          const stage=governance?.stage,token=ticketReviewToken(task,stage,governance?.effectivePolicy);
          const clean=(value:string)=>redactSecrets(ctx.scrub?.(value)??value).slice(0,500);
          const last=stage?.history.at(-1);
          const review=stage&&token?{token,stage:stage.stage+1,stages:stage.stages,kind:stage.kind,
            ...(stage.feedback?{feedback:clean(stage.feedback)}:{}),
            ...(last?{lastDecision:clean(last.by+' · '+(last.decision==='approved'?'Approved':'Changes requested')+(last.note?' · '+last.note:''))}:{})
          }:undefined;
          return {key:redactSecrets(detail.task.key).slice(0,80),runs,...(review?{review}:{})} satisfies MobileMethods['projects.evidence']['result'];
        }
        const chatId=id(p.chatId,'chatId'),runId=id(p.runId,'runId'),path=text(p.path,'path',4096);
        const from=p.from===undefined?0:typeof p.from==='number'&&Number.isSafeInteger(p.from)&&p.from>=0?p.from:-1;
        if(from<0||!safePath(path))throw new MobileError('bad-request','Invalid recorded file request.');
        const file=allowed.find(r=>r.chatId===chatId&&r.runId===runId)?.files?.find(f=>f.path===path);
        if(!file)throw new MobileError('not-found','No recorded change for this ticket.');
        const versions=await ctx.invoke('review.recordedFile',{projectId,chatId,runId,path})
          .catch(()=>{throw new MobileError('not-found','This recorded file cannot be displayed. Open the original run on your computer.');});
        const diff=builtDiff(JSON.stringify([projectId,taskId,chatId,runId,path,file.before,file.after]),()=>buildDiff(path,versions.before,versions.after));
        const base={path,runId,status:file.status,adds:file.added??0,dels:file.removed??0,afterHash:''};
        const page=diff?await diffPage(diff,from):null;
        if(!(await visible()).has(chatId))throw new MobileError('not-found','The run is no longer available.');
        if(!diff||!page)return {...base,tooLarge:true,palette:[],hunks:[],lines:[],from:0,total:0,next:null} satisfies MobileMethods['projects.diff']['result'];
        return {...base,...page,from:Math.min(from,diff.lines.length),total:diff.lines.length,hunks:hunkInfo(diff,new Set())} satisfies MobileMethods['projects.diff']['result'];
      }
      case 'projects.tasks': {
        const projectId = id(p.projectId, 'projectId');
        const currentProject = async () => {
          const snapshot = await ctx.snapshot();
          recheck();
          if (!snapshot.projects.some(project => project.id === projectId && !project.archived)) {
            throw new MobileError('not-found', 'This project is no longer available on the computer.');
          }
          return snapshot;
        };
        await currentProject();
        // Read the same local task states as the desktop. Never forward a work packet, roster or raw error.
        const [work, team] = await Promise.all([
          ctx.invoke('project.work', {projectId, activityLimit:1}),
          ctx.invoke('project.members.list', {projectId}),
        ]).catch(() => { throw new MobileError('failed', 'Could not read project tasks on the computer.'); });
        const snapshot = await currentProject();
        const chats = new Set(snapshot.chats.filter(chat => chat.projectId === projectId && !chat.archived).map(chat => chat.id));
        const owners = new Map(team.members.map(member => [member.id, member]));
        const prefix=team.settings?.keyPrefix??keyPrefixOf(snapshot.projects.find(project=>project.id===projectId)!.name);
        const verified = new Set(work.tasks.items.filter(task => task.state === 'verified' && !task.verificationStale).map(task => task.id));
        const display = (text:string) => redactSecrets(ctx.scrub?.(text) ?? text).slice(0, 240);
        const tasks = work.tasks.items.filter(task => task.projectId === projectId).map(task => {
          const latest = task.attempts[0];
          return {
            id: task.id, title: display(task.title), state: task.verificationStale ? 'review' as const : task.state,
            ...(task.seq?{key:prefix+'-'+task.seq}:{}),...(task.parentId?{parentId:task.parentId}:{}),
            ...(owners.get(task.owner.id)?.avatar?{avatar:owners.get(task.owner.id)!.avatar}:{}),
            owner: display(owners.get(task.owner.id)?.name ?? (task.owner.kind === 'agent' ? 'Agent' : 'User')),
            blockedBy: task.dependencies.filter(dep => !verified.has(dep)).length,
            run: latest ? {status: latest.status, trigger: latest.trigger, startedAt: latest.startedAt,
              chatId: chats.has(latest.chatId) ? latest.chatId : null} : null,
          };
        });
        return {tasks, truncated:work.tasks.truncated, checkedAt:new Date().toISOString()} satisfies MobileMethods['projects.tasks']['result'];
      }
      case 'chats.list': return {chats: mobileChats(await ctx.snapshot())} satisfies MobileMethods['chats.list']['result'];
      case 'chat.open': {
        const chatId = id(p.id), deltas = p.deltas === true && Boolean(ctx.streamFrom);
        await chatOf(chatId);
        // Watching starts before the read, so a change made while it runs is kept and sent after it, never lost.
        ctx.watch(chatId, deltas);
        const timeline = await ctx.invoke('chat.timeline', {id: chatId});
        const items = timeline.items.slice(-OPEN_ITEMS).map(item => ctx.map ? ctx.map(item) : mobileItem(item, ctx.scrub));
        const seq = deltas ? ctx.streamFrom!(chatId, items) : undefined;
        const chat = mobileChats(await ctx.snapshot()).find(entry => entry.id === chatId)!;
        return {chat, items, revision: timeline.revision, ...(seq === undefined ? {} : {seq})} satisfies MobileMethods['chat.open']['result'];
      }
      case 'chat.close': ctx.watch(null); return {};
      case 'chat.brief':
      case 'chat.updateBrief': {
        // Resolve both the project and request from this authenticated session's open conversation.
        const chatId=ctx.watching?.(),rootId=id(p.rootId,'message');
        const unavailable=()=>new MobileError('refused','Open this team request again on your phone.');
        if(!chatId)throw unavailable();
        const {items}=await ctx.invoke('chat.timeline',{id:chatId});
        const root=items.find(row=>row.id===rootId&&row.kind==='user'&&Array.isArray(row.data?.groupTasks));
        const requestId=root?.data?.groupRequestId;
        if(typeof requestId!=='string'||!ID.test(requestId))throw unavailable();
        const snapshot=await ctx.snapshot();
        const chat=snapshot.chats.find(row=>row.id===chatId&&!row.archived);
        const project=snapshot.projects.find(row=>row.id===chat?.projectId&&!row.archived);
        if(!project||!chat?.folderId||chat.folderId!==(project.primaryFolderId??project.folderIds[0]))throw unavailable();
        const scope={projectId:project.id,chatId,requestId};
        const checkSession=()=>{recheck();if(ctx.watching?.()!==chatId)throw unavailable();};
        const revision=(value:unknown)=>{
          if(typeof value!=='number'||!Number.isSafeInteger(value)||value<0)throw new MobileError('bad-request','Invalid revision.');
          return value;
        };
        const action=()=>{
          if(m==='chat.brief')return {action:'read'} as const;
          const version=revision(p.version);
          if(p.action==='retry')return {action:'retry',version} as const;
          if(p.action==='keep')return {action:'keep',version,taskId:id(p.taskId),taskRevision:revision(p.taskRevision)} as const;
          if(p.action!=='revise')throw new MobileError('bad-request','Invalid brief action.');
          const checks=p.checks as Partial<MobileBriefChecks> | undefined;
          const list=(value:unknown)=>{
            if(!Array.isArray(value)||value.length>6||value.some(v=>typeof v!=='string'||v.length>120))throw new MobileError('bad-request','Invalid answer checks.');
            return value as string[];
          };
          return {action:'revise',version,changeId:id(p.changeId),text:text(p.text,'instructions',2000),
            ...(checks===undefined?{}:{checks:{include:list(checks?.include),exclude:list(checks?.exclude)}})} as const;
        };
        checkSession();
        const brief:MobileBrief=await ctx.invoke('project.team.brief',{...scope,...action()})
          .catch(()=>{throw new MobileError('refused','Check this request and your project access on the computer.');});
        checkSession();
        const display=(v:string)=>redactSecrets(ctx.scrub?.(v)??v);
        const body=display(brief.text);
        const checks=brief.checks&&{include:brief.checks.include.map(display),exclude:brief.checks.exclude.map(display)};
        const redacted=body!==brief.text||JSON.stringify(checks)!==JSON.stringify(brief.checks);
        return {version:brief.version,text:body,checks,redacted,
          targets:brief.targets.map(({taskId,revision,name,status,live,reviewable,summary,verification,verificationNote})=>({
            taskId,revision,name:display(name).slice(0,120),status,live,reviewable,summary,verification,
            ...(verificationNote?{verificationNote:display(verificationNote).slice(0,500)}:{})
          }))} satisfies MobileBrief;
      }
      case 'chat.agents':
      case 'chat.agentProfile':
      case 'chat.agentPrompt':
      case 'chat.group': {
        const chatId=id(p.id),snapshot=await ctx.snapshot();
        const chat=snapshot.chats.find(c=>c.id===chatId&&!c.archived);
        const project=snapshot.projects.find(entry=>entry.id===chat?.projectId&&!entry.archived);
        if(!chat||!project||!chat.folderId||chat.folderId!==(project.primaryFolderId??project.folderIds[0]))
          throw new MobileError('refused','Open a conversation in the primary project folder.');
        const projectId=project.id;
        const display=(value:string)=>redactSecrets(ctx.scrub?.(value)??value).slice(0,120);
        if(m==='chat.agentProfile'||m==='chat.agentPrompt'){
          const name=m==='chat.agentProfile'?text(p.name,'agent name',120):'';
          const memberId=m==='chat.agentPrompt'||p.memberId!==undefined?id(p.memberId,'memberId'):'';
          const {members}=await ctx.invoke('project.members.list',{projectId});
          const found=members.filter(entry=>entry.kind==='agent'&&(memberId?entry.id===memberId:entry.name===name)&&!entry.revokedAt);
          const member=found.length===1?found[0]:undefined;
          if(!member)throw new MobileError('refused','That agent is not part of the selected Project.');
          const raw=member.instructions??'';
          const instructionsForPhone=redactSecrets(ctx.scrub?.(raw)??raw);
          const readOnly=raw!==instructionsForPhone||raw.length>4000;
          if(m==='chat.agentProfile'){
            recheck();
            return {id:member.id,name:display(member.name),...(member.avatar?{avatar:member.avatar}:{}),instructions:instructionsForPhone.slice(0,4000),...(readOnly?{readOnly:true as const}:{}),...(member.runner?.model?{model:display(member.runner.model)}:{}),...(member.role?{role:member.role}: {})} satisfies MobileMethods['chat.agentProfile']['result'];
          }
          if(readOnly)throw new MobileError('refused','Edit these instructions on the computer.');
          const instructions=text(p.instructions,'instructions',4000); recheck();
          await ctx.invoke('project.members.update',{projectId,id:member.id,instructions});
          return {ok:true} satisfies MobileMethods['chat.agentPrompt']['result'];
        }
        if(m==='chat.agents'){
          const {members}=await ctx.invoke('project.members.list',{projectId});
          recheck();
          const agents=members.filter(member=>member.projectId===projectId&&member.kind==='agent'&&member.id!==DEFAULT_AGENT_ID&&!member.revokedAt&&!member.pendingAt&&!member.pausedAt)
            .map(member=>({id:member.id,name:display(member.name),...(member.avatar?{avatar:member.avatar}:{}),...(member.title?{title:display(member.title)}:{})}));
          // #1225: no group/lead here. Phones up to 0.3.26 turned plain messages into lead tasks when they saw a lead; without one
          // they send plain messages as normal chat.
          return {agents} satisfies MobileMethods['chat.agents']['result'];
        }
        if(!Array.isArray(p.memberIds)||p.memberIds.length>8||p.attachmentIds!==undefined)
          throw new MobileError('bad-request','Select up to eight agents and send text only.');
        if(!p.memberIds.length)throw new MobileError('refused','Update Muster on this phone, or pick an agent with @. Plain messages go to this chat.');
        const memberIds=p.memberIds.map(value=>id(value,'agent'));
        if(new Set(memberIds).size!==memberIds.length||memberIds.includes(DEFAULT_AGENT_ID))throw new MobileError('bad-request','Choose distinct project agents.');
        const message=text(p.text,'message',3000),requestId=id(p.requestId,'requestId');
        recheck();
        const result=await ctx.invoke('project.team.message',{projectId,chatId,memberIds,text:message,requestId})
          .catch(()=>{throw new MobileError('refused','Check the project roster and chat status on your computer before retrying.');});
        return {count:result.tasks.length} satisfies MobileMethods['chat.group']['result'];
      }
      case 'chat.send': {
        const chatId = id(p.id); await chatOf(chatId);
        const message = text(p.text, 'message'), requestId = id(p.requestId, 'requestId');
        const attachmentIds = p.attachmentIds === undefined ? [] : Array.isArray(p.attachmentIds) && p.attachmentIds.length <= MAX_SEND_ATTACHMENTS ? p.attachmentIds.map(value => id(value, 'attachment id')) : null;
        // Only files this phone uploaded to this chat: never one staged on the desktop or by another phone.
        if (!attachmentIds || (attachmentIds.length && !ctx.uploads?.owns(chatId, attachmentIds))) throw new MobileError('bad-request', 'That file was not sent from this phone. Attach it again.');
        recheck();
        const result = await ctx.invoke('chat.send', {id: chatId, text: message, requestId, ...(attachmentIds.length ? {attachmentIds} : {})});
        ctx.uploads?.sent(attachmentIds);
        return {runId: result.runId} satisfies MobileMethods['chat.send']['result'];
      }
      case 'chat.steer': {
        const chatId = id(p.id); await chatOf(chatId);
        const message = text(p.text, 'message'), requestId = id(p.requestId, 'requestId');
        recheck();
        const result = await ctx.invoke('chat.steer', {id: chatId, text: message, requestId});
        return {steered: result.steered, ...(result.reason ? {reason: result.reason} : {})} satisfies MobileMethods['chat.steer']['result'];
      }
      case 'routine.respond': {
        const gate=id(p.id);
        if(typeof p.approve!=='boolean')throw new MobileError('bad-request','Choose a decision.');
        const pending=await assistantNeeds(ctx.invoke,await ctx.snapshot(),ctx.scrub);
        if(!pending.some(entry=>entry.itemId===gate))throw new MobileError('refused','This routine is no longer waiting for you.');
        recheck();
        await ctx.invoke('automations.gate.decide',{id:gate,approve:p.approve});
        return {ok:true};
      }
      case 'approval.respond': {
        const itemId = id(p.itemId, 'itemId');
        if (p.decision !== 'accept' && p.decision !== 'decline') throw new MobileError('refused', `Approving for the whole session can only be done on ${device().your}. From the phone, approve or decline this one request.`);
        recheck();
        await ctx.invoke('approval.respond', {id: itemId, approved: p.decision === 'accept', decision: p.decision});
        return {};
      }
      case 'question.respond': {
        const itemId = id(p.itemId, 'itemId');
        const answers = p.answers && typeof p.answers === 'object' ? p.answers as Record<string, unknown> : null;
        if (!answers || !Object.keys(answers).length) throw new MobileError('bad-request', 'Missing answers.');
        const shaped: Record<string, {answers: string[]}> = {};
        for (const [question, values] of Object.entries(answers)) {
          if (!Array.isArray(values) || values.length > 20 || !values.every(value => typeof value === 'string' && value.length <= 10_000)) throw new MobileError('bad-request', 'Invalid answers.');
          shaped[id(question, 'question id')] = {answers: values as string[]};
        }
        recheck();
        await ctx.invoke('question.respond', {id: itemId, answers: shaped});
        return {};
      }
      case 'chat.options': {
        const [snapshot, providers] = [await ctx.snapshot(), await ctx.invoke('providers.list', {})];
        return {places: mobilePlaces(snapshot), providers: mobileProviders(providers)} satisfies MobileMethods['chat.options']['result'];
      }
      case 'assistant.create':
      case 'chat.create': {
        const assistantName=m==='assistant.create'?text(p.name,'assistant name',48).trim():undefined;
        if(assistantName&&(p.folderId||p.projectId))throw new MobileError('bad-request','An assistant is independent of a project or folder.');
        const folderId = p.folderId === undefined ? undefined : id(p.folderId, 'folderId'), projectId = p.projectId === undefined ? undefined : id(p.projectId, 'projectId');
        if (folderId && projectId) throw new MobileError('bad-request', 'Choose a folder or a Project, not both.');
        const providerId = id(p.providerId, 'providerId'), model = text(p.model, 'model', 256);
        const snapshot = await ctx.snapshot();
        if (folderId && !snapshot.folders.some(folder => folder.id === folderId && !folder.missing)) throw new MobileError('not-found', 'That folder is not on this computer any more.');
        if (projectId && !snapshot.projects.some(project => project.id === projectId && !project.archived)) throw new MobileError('not-found', 'That Project is not on this computer any more.');
        const offered = mobileProviders(await ctx.invoke('providers.list', {})).find(entry => entry.id === providerId);
        if (!offered || !offered.models.some(entry => entry.id === model)) throw new MobileError('bad-request', 'That model is not available on this computer.');
        recheck();
        const created = await ctx.invoke('chat.create', {...(assistantName?{assistantName}:{}),...(folderId ? {folderId} : {}), ...(projectId ? {projectId} : {})});
        try { await ctx.invoke('chat.selectProvider', {id: created.id, providerId, model}); }
        catch (error) { await ctx.invoke('chat.delete', {id: created.id, force: true}).catch(() => undefined); throw error; }
        const chat = mobileChats(await ctx.snapshot()).find(entry => entry.id === created.id);
        if (!chat) throw new MobileError('failed', 'The chat was not created.');
        return {chat} satisfies MobileMethods['chat.create']['result'];
      }
      case 'chat.selectProvider': {
        const chatId=id(p.id,'chatId');
        const chat=await chatOf(chatId), providerId=id(p.providerId,'providerId'), model=text(p.model,'model',256);
        const offered=mobileProviders(await ctx.invoke('providers.list',{})).find(entry=>entry.id===providerId);
        if(!offered||!offered.models.some(entry=>entry.id===model))throw new MobileError('bad-request','That provider or model is no longer available on this computer.');
        recheck();
        await ctx.invoke('chat.selectProvider',{id:chat.id,providerId,model});
        const updated=mobileChats(await ctx.snapshot()).find(entry=>entry.id===chat.id);
        if(!updated)throw new MobileError('not-found','That chat is no longer available on this computer.');
        return {chat:updated} satisfies MobileMethods['chat.selectProvider']['result'];
      }
      case 'upload.start': {
        const uploads = uploadsOf(ctx), chatId = id(p.chatId, 'chatId'); await chatOf(chatId);
        return uploads.start({chatId, name: p.name, mime: p.mime, size: p.size, sha256: p.sha256}) satisfies MobileMethods['upload.start']['result'];
      }
      case 'upload.chunk': return uploadsOf(ctx).chunk(p.uploadId, p.offset, p.data) satisfies MobileMethods['upload.chunk']['result'];
      case 'upload.cancel': uploadsOf(ctx).cancel(p.uploadId); return {};
      case 'upload.discard': {
        const uploads = uploadsOf(ctx), chatId = id(p.chatId, 'chatId'), attachmentId = id(p.attachmentId, 'attachment id');
        if (!uploads.owns(chatId, [attachmentId])) throw new MobileError('bad-request', 'That file was not sent from this phone.');
        recheck();
        await ctx.invoke('attachments.discard', {chatId, id: attachmentId});
        uploads.sent([attachmentId]);
        return {};
      }
      case 'upload.finish': {
        const uploads = uploadsOf(ctx), file = uploads.finish(p.uploadId);
        await chatOf(file.chatId);
        recheck();
        await ctx.beforeStage?.();
        recheck();
        const ref = await ctx.invoke('attachments.stage', file);
        // Revoked (or made read-only) while staging: the file goes, so a phone that lost access leaves nothing behind.
        try { recheck(); } catch (error) { await ctx.invoke('attachments.discard', {chatId: file.chatId, id: ref.id}).catch(() => undefined); throw error; }
        uploads.own(ref.id, file.chatId);
        return {attachment: {id: ref.id, name: ref.name, mime: ref.mime, size: ref.size, kind: ref.kind}} satisfies MobileMethods['upload.finish']['result'];
      }
      case 'changes.list': {
        const chat = await chatOf(id(p.chatId, 'chatId'));
        const turn = await turnOf(ctx.invoke, chat);
        if (!turn) return {runId: null, files: [], truncated: false} satisfies MobileMethods['changes.list']['result'];
        const [changes, marks] = await Promise.all([ctx.invoke('review.changes', {folderId: turn.folderId!, baseline: {runId: turn.runId}}), ctx.invoke('review.marks', {runId: turn.runId})]);
        return {runId: turn.runId, files: mobileChanges(changes.files, marks), truncated: changes.truncated} satisfies MobileMethods['changes.list']['result'];
      }
      case 'changes.diff': {
        const chat = await chatOf(id(p.chatId, 'chatId')), path = text(p.path, 'path', 4096);
        const from = p.from === undefined ? 0 : typeof p.from === 'number' && Number.isInteger(p.from) && p.from >= 0 ? p.from : -1;
        if (from < 0) throw new MobileError('bad-request', 'Missing or invalid from.');
        const turn = await turnOf(ctx.invoke, chat);
        if (!turn) throw new MobileError('not-found', 'This chat has no changes to review.');
        const baseline = {runId: turn.runId};
        const changes = await ctx.invoke('review.changes', {folderId: turn.folderId!, baseline});
        const change = changes.files.find(file => file.path === path);
        if (!change) throw new MobileError('not-found', 'That file is not one of this turn’s changes.');
        const [diff, marks] = await Promise.all([ctx.invoke('review.fileDiff', {folderId: turn.folderId!, path, baseline}), ctx.invoke('review.marks', {runId: turn.runId})]);
        const base = {runId: turn.runId, path, status: STATUS[change.status] ?? 'modified', afterHash: diff.afterHash, adds: change.adds, dels: change.dels};
        const empty = {palette: [], hunks: [], lines: [], from: 0, total: 0, next: null};
        if (diff.binary || diff.image) return {...base, ...empty, binary: true} satisfies MobileMethods['changes.diff']['result'];
        const lines = diff.truncated ? null : builtDiff(`${turn.runId}:${path}:${diff.beforeHash}:${diff.afterHash}`, () => buildDiff(path, diff.before, diff.after));
        if (!lines) return {...base, ...empty, tooLarge: true} satisfies MobileMethods['changes.diff']['result'];
        const page = await diffPage(lines, from);
        return {...base, palette: page.palette, hunks: hunkInfo(lines, keptOf(marks, path)), lines: page.lines, from: Math.min(from, lines.lines.length), total: lines.lines.length, next: page.next} satisfies MobileMethods['changes.diff']['result'];
      }
      case 'changes.keep': {
        const chat = await chatOf(id(p.chatId, 'chatId')), path = text(p.path, 'path', 4096);
        const hunkIds = Array.isArray(p.hunkIds) && p.hunkIds.length && p.hunkIds.length <= 500 ? p.hunkIds.map(value => value === '*' ? '*' : id(value, 'hunk id')) : null;
        if (!hunkIds) throw new MobileError('bad-request', 'Choose between 1 and 500 changes.');
        const turn = await turnOf(ctx.invoke, chat, id(p.runId, 'runId'));
        const changes = await ctx.invoke('review.changes', {folderId: turn!.folderId!, baseline: {runId: turn!.runId}});
        if (!changes.files.some(file => file.path === path)) throw new MobileError('not-found', 'That file is not one of this turn’s changes.');
        // Keeping the last hunk still to review keeps the whole file, as the desktop's file view does.
        let all = hunkIds.includes('*');
        if (!all) {
          const diff = await ctx.invoke('review.fileDiff', {folderId: turn!.folderId!, path, baseline: {runId: turn!.runId}});
          const lines = diff.binary || diff.truncated ? null : buildDiff(path, diff.before, diff.after);
          const kept = keptOf(await ctx.invoke('review.marks', {runId: turn!.runId}), path);
          all = Boolean(lines && lines.hunks.every(hunk => kept.has(hunk.id) || hunkIds.includes(hunk.id)));
        }
        await ctx.beforeReview?.();
        recheck();
        const marks = await ctx.invoke('review.keep', {runId: turn!.runId, path, hunkIds: all && !hunkIds.includes('*') ? [...hunkIds, '*'] : hunkIds});
        const state: MobileReviewState = keptOf(marks, path).has('*') ? 'kept' : 'review';
        return {state} satisfies MobileMethods['changes.keep']['result'];
      }
      case 'changes.undo': {
        const chat = await chatOf(id(p.chatId, 'chatId')), path = text(p.path, 'path', 4096);
        if (typeof p.afterHash !== 'string' || !HASH.test(p.afterHash)) throw new MobileError('bad-request', 'Read the file again and retry.');
        const hunkId = p.hunkId === undefined ? undefined : id(p.hunkId, 'hunk id');
        const turn = await turnOf(ctx.invoke, chat, id(p.runId, 'runId'));
        const baseline = {runId: turn!.runId}, folderId = turn!.folderId!;
        const changes = await ctx.invoke('review.changes', {folderId, baseline});
        if (!changes.files.some(file => file.path === path)) throw new MobileError('not-found', 'That file is not one of this turn’s changes.');
        await ctx.beforeReview?.();
        recheck();
        const result = hunkId
          ? await ctx.invoke('review.undoHunk', {folderId, path, baseline, hunkId, expectedAfterHash: p.afterHash})
          : await ctx.invoke('review.undoFile', {folderId, path, baseline, expectedAfterHash: p.afterHash});
        return {stale: result.stale} satisfies MobileMethods['changes.undo']['result'];
      }
      case 'chat.stop': {
        const chatId = id(p.id); await chatOf(chatId);
        recheck();
        await ctx.invoke('chat.stop', {id: chatId});
        return {} satisfies MobileMethods['chat.stop']['result'];
      }
      case 'files.list': return listFolder(await workspace(), p.path) satisfies Promise<MobileMethods['files.list']['result']>;
      case 'files.read': return readPage(await workspace(), p.path, p.from, p.query) satisfies Promise<MobileMethods['files.read']['result']>;
      case 'git.status': return gitStatus(await workspace()) satisfies Promise<MobileMethods['git.status']['result']>;
      case 'git.commit': return gitCommit(await workspace(), p) satisfies Promise<MobileMethods['git.commit']['result']>;
      case 'git.branches': return gitBranches(await workspace()) satisfies Promise<MobileMethods['git.branches']['result']>;
      case 'git.switch': return gitSwitch(await workspace(), p) satisfies Promise<MobileMethods['git.switch']['result']>;
      case 'pr.draft': return prDraft(await workspace()) satisfies Promise<MobileMethods['pr.draft']['result']>;
      case 'pr.review': {
        const chat=await chatOf(id(p.chatId,'chatId')),snapshot=await ctx.snapshot(),folder=chat.folderId?snapshot.folders.find(entry=>entry.id===chat.folderId&&!entry.missing):undefined;
        if(!folder)throw new MobileError('not-found','This chat has no folder on this computer.');
        if(typeof p.repo!=='string'||!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(p.repo))throw new MobileError('bad-request','Choose a repository.');
        if(typeof p.number!=='number'||!Number.isInteger(p.number)||p.number<1||p.number>1_000_000_000)throw new MobileError('bad-request','Choose a pull request number.');
        const repo=await ctx.invoke('github.repo',{folderId:folder.id});
        if(repo.forge&&repo.forge!=='github'||repo.nameWithOwner.toLowerCase()!==p.repo.toLowerCase())throw new MobileError('refused','That repository is not this chat’s folder.');
        const [pr,checks,files]=await Promise.all([ctx.invoke('github.pr.get',{folderId:folder.id,number:p.number,refresh:true}),ctx.invoke('github.pr.checks',{folderId:folder.id,number:p.number,refresh:true}).catch(()=>null),ctx.invoke('github.pr.files',{folderId:folder.id,number:p.number,refresh:true}).catch(()=>null)]);
        const textValue=(value:unknown,limit:number)=>typeof value==='string'?redactSecrets(value).slice(0,limit):'';
        const out:MobilePullReview={number:p.number,title:textValue(pr.title,512),body:textValue(pr.body,MAX_MESSAGE),state:pr.state,draft:Boolean(pr.draft),author:textValue(pr.author,200),headRef:textValue(pr.headRef,256),baseRef:textValue(pr.baseRef,256),additions:Number.isInteger(pr.additions)?pr.additions:0,deletions:Number.isInteger(pr.deletions)?pr.deletions:0,changedFiles:Number.isInteger(pr.changedFiles)?pr.changedFiles:0,checks:checks?checks.items.slice(0,100).map(item=>({name:textValue(item.name,200),status:textValue(item.status,40),conclusion:item.conclusion===null?null:textValue(item.conclusion,80)})):null,files:files?files.items.slice(0,500).map(item=>({path:textValue(item.path,4096),additions:Number.isInteger(item.additions)?item.additions:0,deletions:Number.isInteger(item.deletions)?item.deletions:0})):null,truncated:Boolean(files?.truncated)||(files?.items.length??0)>500};
        return out satisfies MobilePullReview;
      }
      case 'pr.create': return prCreate(await workspace(), p) satisfies Promise<MobileMethods['pr.create']['result']>;
      case 'terminal.list': {
        const chat = await chatOf(id(p.chatId, 'chatId'));
        return {terminals: (await terminalsOf().list(chat.id)).slice(0, 20).map(entry => ({id: entry.id, title: entry.title.slice(0, 80), running: entry.status === 'running'}))} satisfies MobileMethods['terminal.list']['result'];
      }
      case 'terminal.open': {
        const {host, entry} = await terminalOf();
        // Watching starts before the read, so output printed while it runs is not lost (it may show twice).
        ctx.watchTerminal?.(entry.id);
        const {data} = await host.snapshot(entry.id);
        return {text: (ctx.scrub ?? (value => value))(data.slice(-TERMINAL_OPEN_BYTES)), running: entry.status === 'running'} satisfies MobileMethods['terminal.open']['result'];
      }
      case 'terminal.close': ctx.watchTerminal?.(null); return {};
      case 'terminal.input': {
        if (typeof p.data !== 'string' || !p.data || p.data.length > TERMINAL_INPUT_MAX) throw new MobileError('bad-request', 'Missing or invalid input.');
        const {host, entry} = await terminalOf();
        await ctx.beforeWrite?.();
        recheck();
        await host.input(entry.id, p.data);
        return {} satisfies MobileMethods['terminal.input']['result'];
      }
      case 'needs.list': return {needs: await needsList(ctx.invoke, await ctx.snapshot(), ctx.scrub)} satisfies MobileMethods['needs.list']['result'];
    }
  } catch (error) {
    if (error instanceof MobileError) throw error;
    throw new MobileError('failed', (error as Error)?.message?.slice(0, 500) || 'That did not work.');
  }
}

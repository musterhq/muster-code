/**
 * Delegation domain (#44): an agent starts a child chat on any provider and model the user has set up, and controls it.
 *
 * - Tools: the `muster_delegation` MCP server (delegate_task, message_task, wait_task, read_task, interrupt_task,
 *   list_tasks), offered to agent chats with more than read-only access. The chat id in each call is the caller,
 *   bound to its run by the host's per-chat token (governance/tool-host.ts), so one chat cannot act as another.
 * - A child is a real Muster chat. `delegated_tasks` links it to its parent, so the link survives a restart. Only the
 *   parent or one of its ancestors may control a child. Depth and per-parent concurrency are bounded, and a child's access
 *   is the parent's effective access, never more. Its model must be one a configured provider offers: no new credentials.
 * - Ids (#1266): a child's id is derived from its parent and the request (client_request_id, or else the parent's
 *   current turn and the request's content), so a retried delegate_task returns the same child instead of a second one.
 * - Queue (#1266): past the per-parent working limit, or while the machine is under memory or CPU pressure, a new child
 *   is created and waits; it starts in order as slots free. Only past DELEGATION_MAX_CHILDREN is a request refused.
 * - Waking: when a child's turn completes or fails and its parent is not blocked on it (delegate_task wait or wait_task),
 *   the report goes to the parent. Reports that arrive together are one wake message (#1266): steered into the parent's
 *   running turn when the provider takes it, otherwise queued (an idle parent starts a turn at once) and joined by later
 *   reports while it waits. A wake is marked delivered when the parent turn that carried it settles. Reading the result
 *   first (read_task, wait_task) withdraws it from a wake that is still queued.
 * - Restart (#1266): a sweep finishes delegations a restart cut short (a child created but not sent its task, a report
 *   counted but never sent) and resumes each parent once with one wake, at most DELEGATION_RECOVERY_MAX times per window.
 * - Approvals and questions a child opens are copied onto its parent and every ancestor (`data.delegated` names the
 *   child's card); answering any copy answers the child's card, and closing the child's card closes every copy.
 */
import { createHash, randomUUID } from 'node:crypto';
import { join, relative, isAbsolute } from 'node:path';
import type { Chat, ChatStatus, Folder, ProviderInfo, TimelineItem } from '../../shared/protocol.ts';
import type { Commands } from '../../shared/protocol.ts';
import {
  DELEGATION_DEFAULT_WAIT_MS, DELEGATION_MAX_ACTIVE, DELEGATION_MAX_ACTIVE_LIMIT, DELEGATION_MAX_CHILDREN, DELEGATION_MAX_DEPTH, DELEGATION_MAX_WAIT_MS, DELEGATION_MCP,
  DELEGATION_RECOVERY_MAX, DELEGATION_RECOVERY_WINDOW_MS, DELEGATION_WAKE_BUDGET,
  type DelegatedAttention, type DelegatedFromNotice, type DelegationReportData, type DelegatedTask, type DelegatedTaskNotice,
} from '../../shared/domains/delegation-protocol.ts';
import { ToolHost, toolText, type ToolSpec } from '../governance/tool-host.ts';
import type { McpToolResult } from '../sandbox-registry.ts';
import { effectiveAccess } from './automations.ts';
import { sharedResourceScheduler } from '../resource-scheduler.ts';
import { CHAT_CREATE_ID, type DomainContext, type DomainModule } from './types.ts';

export { DELEGATION_MCP };
/** The provider's own wait for one tool call: the longest wait plus a margin, so a bounded wait answers before it. */
export const DELEGATION_TOOL_TIMEOUT_MS = DELEGATION_MAX_WAIT_MS + 60_000;
const ID = /^[a-zA-Z0-9_-]{1,128}$/;
const MAX_PROMPT = 32_768, MAX_REPLY = 6_000;
/** Kept terse: every schema rides in each agent turn. */
export const DELEGATION_TOOL_SPECS: readonly ToolSpec[] = [
  { name: 'delegate_task', description: 'Start a child chat (any configured provider/model; default yours) on a task in your folder. Returns its id; it may wait in a queue first. wait=true blocks until it finishes and returns its reply. Otherwise Muster sends you its result when it finishes: do not poll.',
    inputSchema: { type: 'object', properties: { prompt: { type: 'string' }, provider: { type: 'string' }, model: { type: 'string' }, folder: { type: 'string', description: 'Folder name, path or id you can access' }, title: { type: 'string' }, wait: { type: 'boolean' }, timeout_seconds: { type: 'number' }, client_request_id: { type: 'string', description: 'Reuse on a retry to get the same child' } }, required: ['prompt'] } },
  { name: 'message_task', description: 'Send a child more work; steers it if it is working.', inputSchema: { type: 'object', properties: { id: { type: 'string' }, text: { type: 'string' } }, required: ['id', 'text'] } },
  { name: 'wait_task', description: 'Wait for a child to finish (bounded) and return its reply.', inputSchema: { type: 'object', properties: { id: { type: 'string' }, timeout_seconds: { type: 'number' } }, required: ['id'] } },
  { name: 'read_task', description: 'A child\'s status, last replies and changed files.', inputSchema: { type: 'object', properties: { id: { type: 'string' }, last: { type: 'number', description: 'Replies to return (1-5)' } }, required: ['id'] } },
  { name: 'interrupt_task', description: 'Stop a child (and the chats it started).', inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] } },
  { name: 'list_tasks', description: 'The child chats you started, with their status.', inputSchema: { type: 'object', properties: {} } },
  { name: 'watch_pull_request', description: 'Watch a pull request of your folder until its checks pass or fail, or it is merged or closed. Muster sends you the result: end your turn instead of polling.', inputSchema: { type: 'object', properties: { number: { type: 'number' }, folder: { type: 'string' } }, required: ['number'] } },
];

/** `state`: 'starting' (reserved, chat not ready), 'queued' (ready, waiting for a slot), 'sent' (has its task), 'cancelled' (stopped before it started). */
type RowState = 'starting' | 'queued' | 'sent' | 'cancelled';
interface Row { child_chat_id: string; parent_chat_id: string; root_chat_id: string; depth: number; title: string; provider_id: string | null; model: string; created_at: string; settles: number; reported: number; last_status: string | null; finished_at: string | null; report_queue_id: string | null;
  state: RowState; request_key: string | null; prompt: string | null; folder_id: string | null }
/** One wake message to a parent (#1266): `state` 'queued' (in the parent's queue, or already sent as a turn), 'steered' (joined a running turn), 'delivered'. */
interface Wake { parent_chat_id: string; generation: number; request_id: string; queue_id: string | null; child_ids: string; state: 'queued' | 'steered' | 'delivered'; run_id: string | null; created_at: string; delivered_at: string | null }
const BUSY: ReadonlySet<ChatStatus> = new Set<ChatStatus>(['running', 'stopping', 'waiting', 'queued', 'reconnecting']);
const clip = (text: string, max: number) => text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;
const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();
const str = (value: unknown, max: number): string | undefined => typeof value === 'string' && value.trim() && value.length <= max && !value.includes('\0') ? value.trim() : undefined;

export interface DelegationDeps { /** false: no MCP host (bare tests that call runTool directly). */ toolHost?: false }
/** Test seams (#1266): the machine's pressure, the working limit and the upper bound, and a crash at a named point. */
interface DelegationSeams { pressure?: () => { level: 'ok' | 'high'; reason?: string }; maxActive?: number; maxChildren?: number; fault?: (point: 'before-send' | 'before-report') => void }
let seams: DelegationSeams = {};
export function setDelegationSeamsForTests(value?: DelegationSeams): void { seams = value ?? {}; }
const maxActive = () => {
  const wanted = seams.maxActive ?? Number(process.env.MUSTER_DELEGATION_MAX_ACTIVE);
  return Number.isInteger(wanted) && wanted >= 1 ? Math.min(wanted, DELEGATION_MAX_ACTIVE_LIMIT) : DELEGATION_MAX_ACTIVE;
};
const maxChildren = () => seams.maxChildren ?? DELEGATION_MAX_CHILDREN;
const pressure = () => seams.pressure?.() ?? sharedResourceScheduler().pressure();
const sha = (text: string) => createHash('sha256').update(text).digest('hex');
/** The child's chat id: the same parent and request always name the same child. */
export const delegatedChildId = (parentId: string, requestKey: string) => `dlg-${sha(`${parentId}\n${requestKey}`).slice(0, 32)}`;

/** Counts one resume of `chatId` after a restart and says whether it may run: at most DELEGATION_RECOVERY_MAX per window
 *  against crash loops. Counted before the attempt, so an attempt that takes Muster down still counts. The background
 *  waits domain (#1280) resumes through the same count. */
export function claimResume(db: ReturnType<DomainContext['db']>, chatId: string, who: string): boolean {
  db.exec('CREATE TABLE IF NOT EXISTS delegation_recovery (parent_chat_id TEXT PRIMARY KEY, attempts INTEGER NOT NULL, window_started_at TEXT NOT NULL)');
  const now = Date.now(), prior = db.prepare('SELECT * FROM delegation_recovery WHERE parent_chat_id = ?').get(chatId) as { attempts: number; window_started_at: string } | undefined;
  const fresh = !prior || now - Date.parse(prior.window_started_at) > DELEGATION_RECOVERY_WINDOW_MS;
  const attempts = fresh ? 0 : prior.attempts;
  if (attempts >= DELEGATION_RECOVERY_MAX) { console.warn(`[${who}] not resuming ${chatId}: resumed ${attempts} times in ${DELEGATION_RECOVERY_WINDOW_MS / 60_000} minutes`); return false; }
  db.prepare('INSERT INTO delegation_recovery (parent_chat_id, attempts, window_started_at) VALUES (?, ?, ?) ON CONFLICT(parent_chat_id) DO UPDATE SET attempts = excluded.attempts, window_started_at = excluded.window_started_at')
    .run(chatId, attempts + 1, fresh ? new Date(now).toISOString() : prior!.window_started_at);
  return true;
}
/** A resumed turn completed: the crash-loop count starts again. */
export const resumeCompleted = (db: ReturnType<DomainContext['db']>, chatId: string) => { try { db.prepare('DELETE FROM delegation_recovery WHERE parent_chat_id = ?').run(chatId); } catch { /* no table yet */ } };

export function createDelegation(ctx: DomainContext, deps: DelegationDeps = {}) {
  const db = ctx.db();
  let disposed = false;
  db.exec(`CREATE TABLE IF NOT EXISTS delegated_tasks (
    child_chat_id TEXT PRIMARY KEY, parent_chat_id TEXT NOT NULL, root_chat_id TEXT NOT NULL, depth INTEGER NOT NULL,
    title TEXT NOT NULL, provider_id TEXT, model TEXT NOT NULL, created_at TEXT NOT NULL,
    settles INTEGER NOT NULL DEFAULT 0, reported INTEGER NOT NULL DEFAULT 0, last_status TEXT, finished_at TEXT, report_queue_id TEXT);
  CREATE INDEX IF NOT EXISTS delegated_tasks_parent ON delegated_tasks(parent_chat_id, created_at);
  CREATE TABLE IF NOT EXISTS delegated_attention (source_item_id TEXT NOT NULL, mirror_item_id TEXT NOT NULL PRIMARY KEY, chat_id TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS delegated_attention_source ON delegated_attention(source_item_id);
  CREATE TABLE IF NOT EXISTS delegation_wakes (parent_chat_id TEXT NOT NULL, generation INTEGER NOT NULL, request_id TEXT NOT NULL UNIQUE,
    queue_id TEXT, child_ids TEXT NOT NULL, state TEXT NOT NULL, run_id TEXT, created_at TEXT NOT NULL, delivered_at TEXT, PRIMARY KEY (parent_chat_id, generation));
  CREATE TABLE IF NOT EXISTS delegation_recovery (parent_chat_id TEXT PRIMARY KEY, attempts INTEGER NOT NULL, window_started_at TEXT NOT NULL);`);
  // #1266: rows written before the queue and stable ids existed had their task sent already.
  const columns = new Set((db.prepare('PRAGMA table_info(delegated_tasks)').all() as { name: string }[]).map(column => column.name));
  for (const [name, type] of [['state', "TEXT NOT NULL DEFAULT 'sent'"], ['request_key', 'TEXT'], ['prompt', 'TEXT'], ['folder_id', 'TEXT']] as const)
    if (!columns.has(name)) db.exec(`ALTER TABLE delegated_tasks ADD COLUMN ${name} ${type}`);
  db.exec("CREATE INDEX IF NOT EXISTS delegated_tasks_waiting ON delegated_tasks(state, created_at) WHERE state IN ('starting', 'queued')");

  const row = (childId: string) => db.prepare('SELECT * FROM delegated_tasks WHERE child_chat_id = ?').get(childId) as Row | undefined;
  const childrenOf = (parentId: string) => db.prepare('SELECT * FROM delegated_tasks WHERE parent_chat_id = ? ORDER BY created_at, rowid').all(parentId) as unknown as Row[];
  /** The chats above `chatId`, nearest first (bounded by the depth limit). */
  function ancestors(chatId: string): string[] {
    const out: string[] = [];
    for (let at = row(chatId); at && out.length <= DELEGATION_MAX_DEPTH; at = row(at.parent_chat_id)) out.push(at.parent_chat_id);
    return out;
  }
  const depthOf = (chatId: string) => row(chatId)?.depth ?? 0;
  /** Every chat below `chatId`, breadth first. */
  function descendants(chatId: string): Row[] {
    const out: Row[] = [];
    for (let level = childrenOf(chatId), guard = 0; level.length && guard <= DELEGATION_MAX_DEPTH; guard++) { out.push(...level); level = level.flatMap(entry => childrenOf(entry.child_chat_id)); }
    return out;
  }
  const busy = (chat: Chat | undefined) => !!chat && (BUSY.has(chat.status) || ctx.store.queue(chat.id).length > 0);
  const waiting = (r: Row) => r.state === 'starting' || r.state === 'queued';
  /** Working, or created and waiting for a slot. */
  const working = (r: Row) => waiting(r) || busy(ctx.store.chat(r.child_chat_id));
  const setState = (childId: string, state: RowState) => db.prepare('UPDATE delegated_tasks SET state = ? WHERE child_chat_id = ?').run(state, childId);
  /** The run a chat's newest sent message started (the receipt's run id); while it is running, that is its current turn. */
  const latestRun = (chatId: string) => (db.prepare('SELECT run_id FROM receipts WHERE chat_id = ? ORDER BY rowid DESC LIMIT 1').get(chatId) as { run_id: string } | undefined)?.run_id;
  const receiptRun = (requestId: string) => (db.prepare('SELECT run_id FROM receipts WHERE request_id = ?').get(requestId) as { run_id: string } | undefined)?.run_id;
  const sentRuns = (chatId: string) => Number((db.prepare('SELECT COUNT(*) AS n FROM receipts WHERE chat_id = ?').get(chatId) as { n: number }).n) || 0;
  const offered = (chat: Chat) => !chat.archived && chat.mode === 'agent' && effectiveAccess(chat) !== 'read-only';
  const label = (chat: Chat | undefined) => clip(oneLine(chat?.title || 'Untitled chat'), 80);
  const providers = (): ProviderInfo[] => (ctx.modelCatalog?.().providers ?? []).filter(provider => provider.available);
  const modelName = (providerId: string | undefined, model: string) => providers().find(p => p.id === providerId)?.models.find(m => m.id === model)?.name ?? model;

  /** Rows the domain appends are published from the replica's last revision (the service publishes its own). */
  function append(chatId: string, kind: TimelineItem['kind'], text: string, status: string, data: Record<string, unknown>): TimelineItem {
    const before = ctx.store.timelineRevision(chatId);
    const item = ctx.store.appendItem(chatId, kind, text, status, data);
    publish(chatId, before);
    return item;
  }
  function publish(chatId: string, before: number) {
    const patch = ctx.store.timelineChanges(chatId, before);
    if (patch.revision > before) ctx.emit({ type: 'timelinePatch', chatId, patch: { ...patch, after: before } });
  }
  const notice = (r: Row, state: DelegatedTaskNotice['state'], text: string) =>
    ctx.store.chat(r.parent_chat_id) && append(r.parent_chat_id, 'notice', text, 'completed', { kind: 'delegated-task', childChatId: r.child_chat_id, title: r.title, model: modelName(r.provider_id ?? undefined, r.model), ...(r.provider_id ? { providerId: r.provider_id } : {}), state } satisfies DelegatedTaskNotice);

  // ---- reading a child ---------------------------------------------------------------------------------------------
  const replies = (childId: string, last: number) => (db.prepare("SELECT text FROM timeline WHERE chat_id = ? AND kind = 'assistant' AND length(trim(text)) > 0 ORDER BY seq DESC LIMIT ?").all(childId, last) as { text: string }[]).map(r => r.text).reverse();
  function changedFiles(child: Chat): string[] {
    const root = child.folderId ? ctx.store.folder(child.folderId)?.path : undefined, out = new Set<string>();
    for (const item of ctx.store.editItems(child.id)) {
      if (item.kind !== 'tool' || !Array.isArray(item.data?.changes)) continue;
      for (const change of item.data.changes as unknown[]) {
        const path = change && typeof change === 'object' ? (change as { path?: unknown }).path : undefined;
        if (typeof path !== 'string' || !path) continue;
        const shown = root && isAbsolute(path) && !relative(root, path).startsWith('..') ? relative(root, path) : path;
        out.add(shown);
      }
    }
    return [...out].sort().slice(0, 50);
  }
  const statusWord = (chat: Chat) => chat.status === 'completed' ? 'finished' : chat.status === 'interrupted' ? 'stopped' : chat.status === 'idle' ? 'not started' : chat.status;
  function describe(r: Row, chat: Chat | undefined): string {
    if (r.state === 'cancelled') return `${r.child_chat_id} "${r.title}": stopped before it started`;
    if (!chat && r.state === 'starting') return `${r.child_chat_id} "${r.title}": queued`;
    if (!chat) return `${r.child_chat_id} "${r.title}": deleted`;
    if (waiting(r)) return `${chat.id} "${label(chat)}" on ${modelName(chat.providerId, chat.model)}: queued`;
    return `${chat.id} "${label(chat)}" on ${modelName(chat.providerId, chat.model)}: ${statusWord(chat)}${chat.error && chat.status === 'failed' ? ` (${clip(oneLine(chat.error), 200)})` : ''}`;
  }
  function report(r: Row, chat: Chat, last = 1): string {
    const said = replies(chat.id, last), files = changedFiles(chat);
    return [describe(r, chat), said.length ? `${last > 1 ? 'Last replies' : 'Final reply'}:\n${said.map(text => clip(text, MAX_REPLY)).join('\n---\n')}` : 'No reply yet.',
      files.length ? `Changed files: ${files.join(', ')}` : ''].filter(Boolean).join('\n');
  }

  // ---- waiting and waking ------------------------------------------------------------------------------------------
  interface Waiter { caller: string; done(settled: boolean): void }
  const waiters = new Map<string, Set<Waiter>>();
  /** Resolves true when the child settles, false on timeout. An idle child answers at once; a queued one is waited for. */
  function waitFor(childId: string, caller: string, ms: number): Promise<boolean> {
    const r = row(childId);
    if (!(r ? working(r) : busy(ctx.store.chat(childId)))) return Promise.resolve(true);
    return new Promise(resolve => {
      const set = waiters.get(childId) ?? new Set<Waiter>(); waiters.set(childId, set);
      const timer = setTimeout(() => finish(false), ms);
      const waiter: Waiter = { caller, done: settled => finish(settled) };
      function finish(settled: boolean) { clearTimeout(timer); set.delete(waiter); if (!set.size && waiters.get(childId) === set) waiters.delete(childId); resolve(settled); }
      set.add(waiter);
    });
  }
  const release = (childId: string) => { for (const waiter of [...(waiters.get(childId) ?? [])]) waiter.done(true); };

  const wakes = (parentId: string, state?: Wake['state']) => (state
    ? db.prepare('SELECT * FROM delegation_wakes WHERE parent_chat_id = ? AND state = ? ORDER BY generation').all(parentId, state)
    : db.prepare('SELECT * FROM delegation_wakes WHERE parent_chat_id = ? ORDER BY generation').all(parentId)) as unknown as Wake[];
  const wakeIds = (wake: Wake): string[] => { try { const ids = JSON.parse(wake.child_ids); return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : []; } catch { return []; } };
  /** A new wake row, written before its message is offered so the message's transcript row can be marked while it is sent. */
  function newWake(parentId: string, childIds: string[], state: Wake['state']): Wake {
    const generation = Number((db.prepare('SELECT COALESCE(MAX(generation), 0) + 1 AS n FROM delegation_wakes WHERE parent_chat_id = ?').get(parentId) as { n: number }).n);
    const requestId = `dlgwake-${sha(parentId).slice(0, 24)}-${generation}`;
    db.prepare('INSERT INTO delegation_wakes (parent_chat_id, generation, request_id, child_ids, state, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(parentId, generation, requestId, JSON.stringify(childIds), state, new Date().toISOString());
    return db.prepare('SELECT * FROM delegation_wakes WHERE request_id = ?').get(requestId) as unknown as Wake;
  }
  const dropWake = (wake: Wake) => db.prepare('DELETE FROM delegation_wakes WHERE request_id = ?').run(wake.request_id);
  const markReported = (childIds: string[], queueId: string | null) => {
    for (const id of childIds) db.prepare('UPDATE delegated_tasks SET reported = settles, report_queue_id = ? WHERE child_chat_id = ?').run(queueId, id);
  };
  /** One message for every report in `rows`: each inlined while the shared budget lasts, the rest named by id. */
  function wakeText(rows: Row[]): string {
    const failed = rows.filter(r => r.last_status === 'failed').length, word = !failed ? 'finished' : failed === rows.length ? 'failed' : 'finished or failed';
    const head = rows.length === 1 ? `Muster: a chat you delegated ${word}. This is its report, not a message from the user.` : `Muster: ${rows.length} chats you delegated ${word}. These are their reports, not a message from the user.`;
    const tail = rows.length === 1 ? `Use read_task or message_task with id ${rows[0]!.child_chat_id} to follow up.` : 'Use read_task or message_task with an id above to follow up.';
    let budget = DELEGATION_WAKE_BUDGET - head.length - tail.length - 16;
    const parts = rows.map(r => {
      const chat = ctx.store.chat(r.child_chat_id);
      if (!chat) return describe(r, chat);
      const full = report(r, chat), short = `${describe(r, chat)}\nIts report is long: use read_task with id ${r.child_chat_id} to read it.`;
      if (full.length <= budget) { budget -= full.length; return full; }
      budget -= short.length; return short;
    });
    return clip([head, parts.join('\n\n'), tail].join('\n'), DELEGATION_WAKE_BUDGET);
  }
  /** Deliveries to one parent run one at a time, so reports that arrive together join one wake. */
  const lanes = new Map<string, Promise<void>>();
  function inLane(parentId: string, work: () => Promise<void>): Promise<void> {
    const next = (lanes.get(parentId) ?? Promise.resolve()).then(work);
    const tail = next.catch(() => undefined);
    lanes.set(parentId, tail); void tail.then(() => { if (lanes.get(parentId) === tail) lanes.delete(parentId); });
    return next;
  }
  /** Sends the pending reports of `childIds` to their parent as one wake: steered into its running turn when the provider
   *  takes it, else joined to the wake still waiting in its queue, else a new queued wake. `force`: re-offer even if counted. */
  function deliver(parentId: string, childIds: string[], force = false): Promise<void> {
    return inLane(parentId, async () => {
      const parent = ctx.store.chat(parentId);
      if (!parent || parent.archived || disposed) return;
      const rows = childIds.map(row).filter((r): r is Row => !!r && r.parent_chat_id === parentId && (force || r.settles > r.reported) && (r.last_status === 'completed' || r.last_status === 'failed'));
      if (!rows.length) return;
      seams.fault?.('before-report');
      const ids = rows.map(r => r.child_chat_id);
      if (parent.status === 'running') {
        const wake = newWake(parentId, ids, 'steered');
        const result = await ctx.invoke('chat.steer', { id: parentId, text: wakeText(rows), requestId: wake.request_id }).catch(() => ({ steered: false }));
        if (result.steered) { db.prepare('UPDATE delegation_wakes SET run_id = ? WHERE request_id = ?').run(latestRun(parentId) ?? null, wake.request_id); markReported(ids, null); return; }
        dropWake(wake);
      }
      const open = wakes(parentId, 'queued').filter(wake => wake.queue_id && ctx.store.queued(parentId, wake.queue_id)).at(-1);
      if (open && busy(ctx.store.chat(parentId))) {
        const joined = [...new Set([...wakeIds(open), ...ids])], text = wakeText(joined.map(row).filter((r): r is Row => !!r));
        const updated = await ctx.invoke('chat.queue.update', { id: parentId, queueId: open.queue_id!, text }).then(() => true, () => false);
        if (updated && ctx.store.queued(parentId, open.queue_id!)?.text === text) {
          db.prepare('UPDATE delegation_wakes SET child_ids = ? WHERE request_id = ?').run(JSON.stringify(joined), open.request_id);
          markReported(ids, open.queue_id); return;
        }
      }
      const wake = newWake(parentId, ids, 'queued');
      try {
        const queued = await ctx.invoke('chat.queue.add', { id: parentId, text: wakeText(rows), requestId: wake.request_id });
        db.prepare('UPDATE delegation_wakes SET queue_id = ? WHERE request_id = ?').run(queued.id, wake.request_id);
        markReported(ids, queued.id);
      } catch { dropWake(wake); /* the parent cannot take messages; list_tasks and read_task still show the result */ }
    });
  }
  /** A parent's turn settled: the wakes it carried are delivered. */
  function parentSettled(parentId: string, runId: string, status: ChatStatus) {
    let delivered = false;
    for (const wake of [...wakes(parentId, 'queued'), ...wakes(parentId, 'steered')]) {
      const carriedBy = wake.state === 'steered' ? wake.run_id : receiptRun(wake.request_id);
      if (carriedBy !== runId) continue;
      db.prepare("UPDATE delegation_wakes SET state = 'delivered', delivered_at = ? WHERE request_id = ?").run(new Date().toISOString(), wake.request_id);
      delivered = true;
    }
    if (delivered && status === 'completed') resumeCompleted(db, parentId);
  }
  /** The parent read this child's latest result itself: no report needs to wake it, and it leaves a wake still queued. */
  async function consumed(r: Row): Promise<void> {
    const fresh = row(r.child_chat_id); if (!fresh) return;
    db.prepare('UPDATE delegated_tasks SET reported = settles, report_queue_id = NULL WHERE child_chat_id = ?').run(r.child_chat_id);
    await inLane(fresh.parent_chat_id, async () => {
      for (const wake of wakes(fresh.parent_chat_id, 'queued')) {
        const ids = wakeIds(wake); if (!ids.includes(fresh.child_chat_id) || !wake.queue_id || !ctx.store.queued(fresh.parent_chat_id, wake.queue_id)) continue;
        const rest = ids.filter(id => id !== fresh.child_chat_id);
        if (!rest.length) { await ctx.invoke('chat.queue.remove', { id: fresh.parent_chat_id, queueId: wake.queue_id }).catch(() => undefined); dropWake(wake); continue; }
        const text = wakeText(rest.map(row).filter((x): x is Row => !!x));
        if (await ctx.invoke('chat.queue.update', { id: fresh.parent_chat_id, queueId: wake.queue_id, text }).then(() => true, () => false))
          db.prepare('UPDATE delegation_wakes SET child_ids = ? WHERE request_id = ?').run(JSON.stringify(rest), wake.request_id);
      }
      // A legacy per-child report (queued before #1266) is withdrawn as before.
      if (fresh.report_queue_id && !wakes(fresh.parent_chat_id).some(wake => wake.queue_id === fresh.report_queue_id) && ctx.store.queued(fresh.parent_chat_id, fresh.report_queue_id))
        await ctx.invoke('chat.queue.remove', { id: fresh.parent_chat_id, queueId: fresh.report_queue_id }).catch(() => undefined);
    });
  }
  async function settled(chat: Chat, status: ChatStatus, runId: string): Promise<void> {
    parentSettled(chat.id, runId, status);
    const r = row(chat.id); if (!r) return;
    const at = new Date().toISOString();
    db.prepare('UPDATE delegated_tasks SET settles = settles + 1, last_status = ?, finished_at = ? WHERE child_chat_id = ?').run(status, at, chat.id);
    finishedNotice(r, status);
    const lineage = new Set(ancestors(chat.id)), blocked = [...(waiters.get(chat.id) ?? [])].filter(waiter => lineage.has(waiter.caller));
    release(chat.id);
    void drain().catch(() => undefined);
    if (blocked.length) { await consumed(r); return; }
    // A stop is the parent's or the user's own act; only a finished or failed turn reports back.
    if (status !== 'completed' && status !== 'failed') { db.prepare('UPDATE delegated_tasks SET reported = settles WHERE child_chat_id = ?').run(chat.id); return; }
    await deliver(r.parent_chat_id, [chat.id]).catch(() => undefined);
  }
  function finishedNotice(r: Row, status: string) {
    const state: DelegatedTaskNotice['state'] = status === 'completed' ? 'finished' : status === 'interrupted' ? 'stopped' : 'failed';
    notice(r, state, state === 'finished' ? `${r.title} finished` : state === 'stopped' ? `${r.title} was stopped` : `${r.title} failed`);
  }

  // ---- the queue (#1266) -------------------------------------------------------------------------------------------
  const activeOf = (parentId: string) => childrenOf(parentId).filter(r => r.state === 'sent' && busy(ctx.store.chat(r.child_chat_id))).length;
  /** Another delegated child is working. The waiting child's own ancestors do not count: one may be waiting on it, so
   *  holding it for them could never make progress. */
  const otherChildRunning = (r: Row) => {
    const lineage = new Set([r.child_chat_id, ...ancestors(r.child_chat_id)]);
    return (db.prepare("SELECT child_chat_id FROM delegated_tasks WHERE state = 'sent'").all() as { child_chat_id: string }[]).some(x => !lineage.has(x.child_chat_id) && busy(ctx.store.chat(x.child_chat_id)));
  };
  /** Why `r` cannot start now: its parent's working limit, or machine pressure (something always makes progress). */
  function blockedBy(r: Row): { reason: string; machine: boolean } | undefined {
    const active = activeOf(r.parent_chat_id), limit = maxActive();
    if (active >= limit) return { reason: `${active} chats you started are working (at most ${limit} at once)`, machine: false };
    const load = pressure();
    if (load.level === 'high' && otherChildRunning(r)) return { reason: load.reason ?? 'The computer is busy', machine: true };
    return undefined;
  }
  /** Gives a ready child its task. The request id is the child's, so a repeat after a restart is the same message. */
  async function start(r: Row): Promise<void> {
    seams.fault?.('before-send');
    const prompt = r.prompt ?? '';
    await ctx.invoke('chat.send', { id: r.child_chat_id, text: prompt, requestId: `delegate-${r.child_chat_id}` });
    setState(r.child_chat_id, 'sent');
    const chat = ctx.store.chat(r.child_chat_id);
    notice(row(r.child_chat_id)!, 'started', `Started ${r.title} on ${modelName(chat?.providerId ?? r.provider_id ?? undefined, chat?.model ?? r.model)}`);
  }
  let draining: Promise<void> = Promise.resolve(), poll: ReturnType<typeof setInterval> | undefined;
  /** Starts queued children in order while slots and the machine allow. A failure to start `target` is rethrown. */
  function drain(target?: string): Promise<void> {
    const pass = draining.then(async () => {
      let failure: unknown, held = false;
      for (const r of db.prepare("SELECT * FROM delegated_tasks WHERE state = 'queued' ORDER BY created_at, rowid").all() as unknown as Row[]) {
        if (disposed) return;
        const parent = ctx.store.chat(r.parent_chat_id), chat = ctx.store.chat(r.child_chat_id);
        if (!parent || parent.archived || !chat || chat.archived) { setState(r.child_chat_id, 'cancelled'); release(r.child_chat_id); continue; }
        const blocked = blockedBy(r);
        if (blocked) { if (blocked.machine) { held = true; break; } continue; }
        try { await start(r); } catch (error) { if (r.child_chat_id === target) failure = error; }
      }
      const left = Number((db.prepare("SELECT COUNT(*) AS n FROM delegated_tasks WHERE state = 'queued'").get() as { n: number }).n);
      if (held && left && !poll && !disposed) { poll = setInterval(() => void drain().catch(() => undefined), 2000); poll.unref?.(); }
      else if ((!held || !left) && poll) { clearInterval(poll); poll = undefined; }
      if (failure) throw failure;
    });
    draining = pass.catch(() => undefined);
    return pass;
  }
  const position = (r: Row) => (db.prepare("SELECT child_chat_id FROM delegated_tasks WHERE state = 'queued' ORDER BY created_at, rowid").all() as { child_chat_id: string }[]).findIndex(x => x.child_chat_id === r.child_chat_id) + 1;

  // ---- approvals and questions ------------------------------------------------------------------------------------
  function attention(chatId: string, itemId: string, state: 'pending' | 'settled') {
    const item = ctx.store.item(itemId);
    if (!item || (item.kind !== 'approval' && item.kind !== 'question')) return;
    if (state === 'pending') {
      if (item.data?.delegated) return;
      const r = row(chatId); if (!r) return;
      const delegated: DelegatedAttention = { chatId, itemId, title: r.title };
      for (const ancestor of ancestors(chatId)) {
        if (!ctx.store.chat(ancestor)) continue;
        // #1316: a card raised again after a restart keeps the copy it already has in each ancestor.
        if (db.prepare('SELECT 1 FROM delegated_attention WHERE source_item_id = ? AND chat_id = ?').get(itemId, ancestor)) continue;
        const copy = append(ancestor, item.kind, item.text, 'pending', { ...item.data, delegated });
        db.prepare('INSERT OR IGNORE INTO delegated_attention (source_item_id, mirror_item_id, chat_id) VALUES (?, ?, ?)').run(itemId, copy.id, ancestor);
      }
      return;
    }
    for (const copy of db.prepare('SELECT mirror_item_id, chat_id FROM delegated_attention WHERE source_item_id = ?').all(itemId) as { mirror_item_id: string; chat_id: string }[]) {
      const mirror = ctx.store.item(copy.mirror_item_id); if (!mirror) continue;
      const before = ctx.store.timelineRevision(copy.chat_id);
      ctx.store.updateItem(mirror.id, mirror.text, item.status, { ...item.data, delegated: mirror.data?.delegated });
      publish(copy.chat_id, before);
    }
  }

  // ---- starting a child --------------------------------------------------------------------------------------------
  function accessibleFolders(parent: Chat): Folder[] {
    const ids = new Set<string>([...(parent.folderId ? [parent.folderId] : []), ...(parent.projectId ? ctx.store.project(parent.projectId)?.folderIds ?? [] : [])]);
    return [...ids].flatMap(id => { const folder = ctx.store.folder(id); return folder ? [folder] : []; });
  }
  function resolveFolder(parent: Chat, wanted: unknown): string | undefined {
    if (wanted === undefined || wanted === null || wanted === '') return parent.folderId;
    const name = str(wanted, 4096); if (!name) throw new Error('folder must be a folder name, path or id.');
    const list = accessibleFolders(parent), lower = name.toLowerCase();
    const hit = list.find(f => f.id === name || f.path === name) ?? list.find(f => f.name.toLowerCase() === lower);
    if (!hit) throw new Error(list.length ? `You can only delegate into a folder this chat can use: ${list.map(f => `"${f.name}"`).join(', ')}.` : 'This chat has no folder, so a child can only work without one.');
    return hit.id;
  }
  function resolveRoute(parent: Chat, providerArg: unknown, modelArg: unknown): { providerId: string; model: string } {
    const providerName = str(providerArg, 256), modelArg_ = str(modelArg, 256);
    if (!providerName && !modelArg_) {
      if (!parent.providerId) throw new Error('This chat has no model to hand on. Name a provider and model you have set up.');
      return { providerId: parent.providerId, model: parent.model };
    }
    const ready = providers(), lower = (value: string) => value.toLowerCase();
    const candidates = providerName ? ready.filter(p => lower(p.id) === lower(providerName) || lower(p.name) === lower(providerName)) : ready;
    const offer = () => ready.slice(0, 12).map(p => `${p.name} (${p.id}): ${p.models.slice(0, 8).map(m => m.id).join(', ') || 'any model'}`).join('; ');
    if (providerName && !candidates.length) throw new Error(`"${providerName}" is not a provider you have set up. Set up: ${offer() || 'none'}.`);
    if (!modelArg_) {
      const only = candidates[0]!;
      const model = only.id === parent.providerId ? parent.model : only.models[0]?.id;
      if (!model) throw new Error(`Name a model for ${only.name}.`);
      return { providerId: only.id, model };
    }
    for (const p of candidates) {
      const hit = p.models.find(m => m.id === modelArg_ || lower(m.name) === lower(modelArg_));
      if (hit) return { providerId: p.id, model: hit.id };
    }
    const open = candidates.find(p => p.models.length === 0);
    if (open) return { providerId: open.id, model: modelArg_ };
    throw new Error(`"${modelArg_}" is not a model you have set up${providerName ? ` on ${providerName}` : ''}. Set up: ${offer() || 'none'}.`);
  }
  /** The request's key: the agent's client_request_id, or its current turn and the request's content (a retry of a lost
   *  answer in the same turn). Undefined when neither is known: the child gets a fresh id. */
  function requestKey(parent: Chat, args: Record<string, unknown>, parts: unknown[]): string | undefined {
    const given = str(args.client_request_id, 128);
    if (given) return `request:${given}`;
    const run = parent.status === 'running' ? latestRun(parent.id) : undefined;
    return run ? `turn:${run}:${sha(JSON.stringify(parts))}` : undefined;
  }
  /** Creates (or finishes creating) the child's chat for a reserved row. Every step is safe to repeat after a restart. */
  async function prepare(r: Row): Promise<Row> {
    const parent = ctx.store.chat(r.parent_chat_id);
    if (!parent) throw new Error('The chat that started it no longer exists.');
    const folderId = r.folder_id ?? undefined;
    const inProject = parent.projectId && folderId && ctx.store.project(parent.projectId)?.folderIds.includes(folderId) ? parent.projectId : !folderId ? parent.projectId : undefined;
    let child = ctx.store.chat(r.child_chat_id);
    if (!child) child = await ctx.invoke('chat.create', { ...(folderId ? { folderId } : {}), ...(inProject ? { projectId: inProject } : {}), inheritFrom: parent.id, [CHAT_CREATE_ID]: r.child_chat_id } as Commands['chat.create']['input']);
    if (child.title !== r.title || child.mode !== 'agent') await ctx.invoke('chat.update', { id: child.id, title: r.title, mode: 'agent' });
    if (r.provider_id && (child.providerId !== r.provider_id || child.model !== r.model)) await ctx.invoke('chat.selectProvider', { id: child.id, providerId: r.provider_id, model: r.model });
    // Never more access than the parent: exactly its effective access.
    const access = effectiveAccess(parent);
    if (effectiveAccess(ctx.store.chat(child.id)!) !== access) await ctx.invoke('chat.setPermissionMode', { id: child.id, permissionMode: access, ...(access === 'full' ? { acknowledgeFullAccess: true } : {}) });
    child = ctx.store.chat(child.id)!;
    if (!ctx.store.noticesOfKind(child.id, 'delegated-from').length)
      append(child.id, 'notice', `Started by ${label(parent)}`, 'completed', { kind: 'delegated-from', parentChatId: parent.id, parentTitle: label(parent) } satisfies DelegatedFromNotice);
    db.prepare("UPDATE delegated_tasks SET state = 'queued', provider_id = ?, model = ? WHERE child_chat_id = ? AND state = 'starting'").run(child.providerId ?? null, child.model, child.id);
    return row(child.id)!;
  }
  /** What delegate_task answers for a child that is queued, started, or (with wait) finished. */
  async function answer(parent: Chat, r: Row, args: Record<string, unknown>, repeat: boolean): Promise<McpToolResult> {
    const fresh = row(r.child_chat_id) ?? r, chat = ctx.store.chat(fresh.child_chat_id);
    if (fresh.state === 'cancelled') return toolText(`${describe(fresh, chat)}. Start a new one if it is still needed.`, true);
    if (!chat) return toolText(`${fresh.child_chat_id} was deleted.`, true);
    const again = repeat ? ' This request started it already; it was not started again.' : '';
    if (waiting(fresh)) {
      const blocked = blockedBy(fresh);
      return toolText(`Queued ${fresh.child_chat_id} "${label(chat)}" on ${modelName(chat.providerId, chat.model)}: ${blocked ? `${blocked.reason}, so it waits` : 'it starts next'} (${position(fresh)} in line).${again} Muster starts it when a slot frees and sends you its result when it finishes: do not poll. Use read_task or wait_task with id ${fresh.child_chat_id}.`);
    }
    if (args.wait !== true) return toolText(`Started ${describe(fresh, chat)}.${again} Muster sends you its result when it finishes: do not poll. Use wait_task / read_task with id ${fresh.child_chat_id} only when you need it now.`);
    return waitResult(parent.id, fresh, args.timeout_seconds);
  }
  async function delegate(parent: Chat, args: Record<string, unknown>): Promise<McpToolResult> {
    const prompt = str(args.prompt, MAX_PROMPT);
    if (!prompt) return toolText('Give the child a prompt (at most 32,768 characters).', true);
    const depth = depthOf(parent.id) + 1;
    if (depth > DELEGATION_MAX_DEPTH) return toolText(`Delegation goes at most ${DELEGATION_MAX_DEPTH} chats deep, and this chat is already ${depth - 1} deep. Do this part yourself.`, true);
    if (args.client_request_id !== undefined && !(typeof args.client_request_id === 'string' && ID.test(args.client_request_id))) return toolText('client_request_id must be 1-128 letters, digits, "-" or "_".', true);
    let folderId: string | undefined, route: { providerId: string; model: string };
    try { folderId = resolveFolder(parent, args.folder); route = resolveRoute(parent, args.provider, args.model); }
    catch (error) { return toolText(error instanceof Error ? error.message : String(error), true); }
    const title = clip(oneLine(str(args.title, 200) ?? prompt.split('\n').find(line => line.trim()) ?? 'Delegated task'), 60);
    const key = requestKey(parent, args, [prompt, title, route.providerId, route.model, folderId ?? null]);
    const childId = delegatedChildId(parent.id, key ?? `once:${randomUUID()}`);
    const existing = row(childId);
    if (existing) return answer(parent, existing, args, true);
    const live = childrenOf(parent.id).filter(working).length;
    if (live >= maxChildren()) return toolText(`${live} chats you started are working or waiting to start (at most ${maxChildren()}). Wait for results, or interrupt one.`, true);
    const root = row(parent.id)?.root_chat_id ?? parent.id;
    const reserved = db.prepare("INSERT OR IGNORE INTO delegated_tasks (child_chat_id, parent_chat_id, root_chat_id, depth, title, provider_id, model, created_at, state, request_key, prompt, folder_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'starting', ?, ?, ?)")
      .run(childId, parent.id, root, depth, title, route.providerId, route.model, new Date().toISOString(), key ?? null, prompt, folderId ?? null);
    // The same request, arriving twice at once: the first reserved the child.
    if (!Number(reserved.changes)) return answer(parent, row(childId)!, args, true);
    let r: Row;
    try { r = await prepare(row(childId)!); }
    catch (error) {
      db.prepare('DELETE FROM delegated_tasks WHERE child_chat_id = ?').run(childId);
      if (ctx.store.chat(childId)) await ctx.invoke('chat.delete', { id: childId, force: true }).catch(() => undefined);
      return toolText(`Could not start the child: ${error instanceof Error ? error.message : String(error)}`, true);
    }
    try { await drain(childId); }
    catch (error) { return toolText(`Started chat ${childId} but could not send it the task: ${error instanceof Error ? error.message : String(error)}. Muster tries again when it next starts; or use message_task.`, true); }
    return answer(parent, r, args, false);
  }
  const waitMs = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.min(value * 1000, DELEGATION_MAX_WAIT_MS) : DELEGATION_DEFAULT_WAIT_MS;
  async function waitResult(caller: string, r: Row, timeout: unknown): Promise<McpToolResult> {
    const ms = waitMs(timeout), done = await waitFor(r.child_chat_id, caller, ms), chat = ctx.store.chat(r.child_chat_id);
    if (!chat) return toolText(`${r.child_chat_id} was deleted.`, true);
    if (!done) return toolText(`${describe(r, chat)} after waiting ${Math.round(ms / 1000)} s. Muster sends you its result when it finishes; or wait again.`);
    await consumed(r);
    return toolText(report(row(r.child_chat_id) ?? r, chat));
  }

  // ---- the tools ---------------------------------------------------------------------------------------------------
  /** The child row `caller` may control: its own child or a descendant of one. */
  function controlled(caller: string, value: unknown): Row {
    const id = typeof value === 'string' ? value.trim() : '';
    const r = ID.test(id) ? row(id) : undefined;
    if (!r || !ancestors(id).includes(caller)) throw new Error(`${id || 'That id'} is not a chat you started. list_tasks shows yours.`);
    return r;
  }
  async function runTool(chatId: string, tool: string, args: Record<string, unknown>): Promise<McpToolResult> {
    const caller = ctx.store.chat(chatId);
    if (!caller) return toolText('This chat no longer exists.', true);
    try {
      switch (tool) {
        case 'delegate_task':
          if (!offered(caller)) return toolText('Delegation needs an agent chat with more than read-only access.', true);
          return await delegate(caller, args);
        case 'list_tasks': {
          const mine = descendants(chatId);
          return toolText(mine.length ? mine.map(r => `${'  '.repeat(r.depth - depthOf(chatId) - 1)}${describe(r, ctx.store.chat(r.child_chat_id))}`).join('\n') : 'You have not started any chats.');
        }
        case 'read_task': {
          const r = controlled(chatId, args.id), chat = ctx.store.chat(r.child_chat_id);
          if (!chat) return toolText(`${r.child_chat_id} was deleted.`, true);
          const last = Math.min(Math.max(Math.floor(Number(args.last) || 1), 1), 5);
          if (!working(r)) await consumed(r);
          return toolText(report(r, chat, last));
        }
        case 'wait_task': return await waitResult(chatId, controlled(chatId, args.id), args.timeout_seconds);
        case 'message_task': {
          const r = controlled(chatId, args.id), chat = ctx.store.chat(r.child_chat_id), text = str(args.text, MAX_PROMPT);
          if (!chat) return toolText(`${r.child_chat_id} was deleted.`, true);
          if (!text) return toolText('Write the message first.', true);
          if (chat.archived) return toolText(`${label(chat)} is archived.`, true);
          if (waiting(r)) return toolText(`${label(chat)} is queued and has not started. Muster gives it its task when a slot frees; message it after that.`, true);
          const requestId = `delegate-msg-${randomUUID()}`;
          if (chat.status === 'running' || chat.status === 'stopping') {
            const steered = await ctx.invoke('chat.steer', { id: chat.id, text, requestId }).catch(() => ({ steered: false }));
            if (steered.steered) return toolText(`Steered ${label(chat)}: it reads this in its current turn.`);
            await ctx.invoke('chat.queue.add', { id: chat.id, text, requestId });
            return toolText(`Queued for ${label(chat)}: it reads this after its current turn.`);
          }
          if (busy(chat)) { await ctx.invoke('chat.queue.add', { id: chat.id, text, requestId }); return toolText(`Queued for ${label(chat)}.`); }
          await ctx.invoke('chat.send', { id: chat.id, text, requestId });
          return toolText(`Sent to ${label(chat)}; it is working on it. Muster sends you its result when it finishes.`);
        }
        case 'interrupt_task': {
          const r = controlled(chatId, args.id);
          const stopped = await stopTree([r, ...descendants(r.child_chat_id)]);
          return toolText(stopped ? `Stopped ${stopped} chat${stopped === 1 ? '' : 's'} (${r.title}${stopped > 1 ? ' and the chats it started' : ''}).` : `${r.title} was not working.`);
        }
        case 'watch_pull_request': {
          // #1280: a pull request's checks join the chat's wait list.
          const entry = await ctx.invoke('waits.watchPullRequest', { chatId, number: Number(args.number), ...(typeof args.folder === 'string' && args.folder ? { folderId: args.folder } : {}) });
          return toolText(`Watching ${entry.name} (${entry.task}). Muster sends you the result when its checks pass or fail, or it is merged or closed: end your turn instead of polling.`);
        }
        default: return toolText(`Unknown delegation tool ${tool}.`, true);
      }
    } catch (error) { return toolText(error instanceof Error ? error.message : String(error), true); }
  }
  async function stopTree(rows: Row[]): Promise<number> {
    let stopped = 0;
    // Deepest first (#1280): stopping a chat also stops what it waits on, so a parent stopped first would already have
    // stopped its children and they would not be counted.
    for (const r of [...rows].reverse()) {
      // A child still waiting for a slot never starts.
      if (waiting(r)) { setState(r.child_chat_id, 'cancelled'); release(r.child_chat_id); notice(r, 'stopped', `${r.title} was stopped`); stopped++; continue; }
      const chat = ctx.store.chat(r.child_chat_id);
      if (!chat || !(chat.status === 'running' || chat.status === 'stopping' || chat.status === 'waiting' || chat.status === 'reconnecting')) continue;
      await ctx.invoke('chat.stop', { id: chat.id }).then(() => { stopped++; }, () => undefined);
    }
    return stopped;
  }

  let host: ToolHost | undefined;
  const toolHost = () => host ??= new ToolHost({ dir: join(ctx.dataDir, 'agent-tools', 'delegation'), name: DELEGATION_MCP, title: 'Muster delegation', specs: DELEGATION_TOOL_SPECS, execPath: process.execPath, run: runTool, timeoutMs: DELEGATION_TOOL_TIMEOUT_MS });
  const offOptions = ctx.hooks.addRunOptionsContributor(async chat => {
    if (deps.toolHost === false || !offered(chat)) return null;
    const tools = toolHost(), launcher = await tools.start();
    return { configOverrides: { [`mcp_servers.${DELEGATION_MCP}.command`]: launcher, [`mcp_servers.${DELEGATION_MCP}.env.MUSTER_CHAT_ID`]: chat.id, [`mcp_servers.${DELEGATION_MCP}.env.MUSTER_CHAT_TOKEN`]: tools.chatToken(chat.id), [`mcp_servers.${DELEGATION_MCP}.tool_timeout_sec`]: Math.ceil(DELEGATION_TOOL_TIMEOUT_MS / 1000) } };
  });
  const offSettled = ctx.hooks.onRunSettled(run => settled(run.chat, run.status, run.runId));
  const offAttention = ctx.hooks.onAttention?.(event => attention(event.chatId, event.itemId, event.state));
  // The report a child's finish queued for its parent is shown as a notice in the parent, not as the user's words.
  ctx.hooks.setSendData?.((chatId, requestId) => {
    const wake = db.prepare('SELECT * FROM delegation_wakes WHERE request_id = ? AND parent_chat_id = ?').get(requestId, chatId) as unknown as Wake | undefined;
    if (wake) {
      const rows = wakeIds(wake).map(row).filter((r): r is Row => !!r), first = rows[0];
      if (!first) return undefined;
      const stateOf = (r: Row) => r.last_status === 'completed' ? 'finished' as const : 'failed' as const;
      const firstLine = oneLine(replies(first.child_chat_id, 1)[0]?.split('\n').find(line => line.trim()) ?? '');
      const others = rows.slice(1).map(r => `${r.title} ${stateOf(r)}`).join(', ');
      const summary = clip([firstLine, others ? `also ${others}` : ''].filter(Boolean).join(' · '), 160);
      return { kind: 'delegation-report', childChatId: first.child_chat_id, title: first.title, state: stateOf(first), ...(summary ? { summary } : {}),
        ...(rows.length > 1 ? { children: rows.map(r => ({ childChatId: r.child_chat_id, title: r.title, state: stateOf(r) })) } : {}) } satisfies DelegationReportData;
    }
    const match = /^delegation-([a-zA-Z0-9_-]+)-(\d+)$/.exec(requestId), r = match ? row(match[1]!) : undefined;
    if (!r || r.parent_chat_id !== chatId) return undefined;
    const summary = clip(oneLine(replies(r.child_chat_id, 1)[0]?.split('\n').find(line => line.trim()) ?? ''), 160);
    return { kind: 'delegation-report', childChatId: r.child_chat_id, title: r.title, state: r.last_status === 'completed' ? 'finished' : 'failed', ...(summary ? { summary } : {}) } satisfies DelegationReportData;
  });

  const toTask = (r: Row): DelegatedTask => {
    const chat = ctx.store.chat(r.child_chat_id);
    return { id: r.child_chat_id, parentChatId: r.parent_chat_id, rootChatId: r.root_chat_id, depth: r.depth, title: chat ? label(chat) : r.title, ...(chat?.providerId ?? r.provider_id ? { providerId: chat?.providerId ?? r.provider_id! } : {}), model: chat?.model ?? r.model, status: chat?.status ?? 'idle', createdAt: r.created_at, ...(r.finished_at ? { finishedAt: r.finished_at } : {}) };
  };
  // ---- restart repair (#1266) --------------------------------------------------------------------------------------
  /** Finishes what a restart cut short, then resumes each parent once with one wake (capped per window against crash loops). */
  async function sweep(): Promise<void> {
    // Children reserved but not ready, and ready children waiting for their task.
    for (const r of db.prepare("SELECT * FROM delegated_tasks WHERE state = 'starting' ORDER BY created_at, rowid").all() as unknown as Row[]) {
      if (disposed) return;
      await prepare(r).catch(() => undefined);
    }
    // A wake whose turn was cut short reached the parent's transcript; one dropped before it was sent is offered again.
    const reoffer = new Map<string, Set<string>>();
    for (const wake of db.prepare("SELECT * FROM delegation_wakes WHERE state IN ('queued', 'steered')").all() as unknown as Wake[]) {
      const sent = wake.state === 'steered' || !!receiptRun(wake.request_id);
      if (!sent && wake.queue_id && ctx.store.queued(wake.parent_chat_id, wake.queue_id)) continue;
      const parent = ctx.store.chat(wake.parent_chat_id);
      if (sent && parent?.status === 'running') continue;
      db.prepare("UPDATE delegation_wakes SET state = 'delivered', delivered_at = ? WHERE request_id = ?").run(new Date().toISOString(), wake.request_id);
      if (!sent) { const set = reoffer.get(wake.parent_chat_id) ?? new Set<string>(); for (const id of wakeIds(wake)) set.add(id); reoffer.set(wake.parent_chat_id, set); }
    }
    // A child whose turn ended while its settle was not recorded, and settled children whose report was never sent.
    for (const r of db.prepare("SELECT * FROM delegated_tasks WHERE state = 'sent'").all() as unknown as Row[]) {
      const chat = ctx.store.chat(r.child_chat_id);
      if (chat && (chat.status === 'completed' || chat.status === 'failed') && sentRuns(chat.id) > r.settles) {
        db.prepare('UPDATE delegated_tasks SET settles = ?, last_status = ?, finished_at = ? WHERE child_chat_id = ?').run(sentRuns(chat.id), chat.status, new Date().toISOString(), chat.id);
        finishedNotice(r, chat.status);
      }
      const fresh = row(r.child_chat_id)!;
      if (fresh.settles > fresh.reported && (fresh.last_status === 'completed' || fresh.last_status === 'failed')) {
        const set = reoffer.get(fresh.parent_chat_id) ?? new Set<string>(); set.add(fresh.child_chat_id); reoffer.set(fresh.parent_chat_id, set);
      }
    }
    for (const [parentId, ids] of reoffer) {
      if (disposed) return;
      const parent = ctx.store.chat(parentId);
      if (!parent || parent.archived) continue;
      if (!claimResume(db, parentId, 'delegation')) continue;
      await deliver(parentId, [...ids], true).catch(error => console.warn(`[delegation] resuming ${parentId} failed: ${error instanceof Error ? error.message : String(error)}`));
    }
    await drain().catch(() => undefined);
  }
  queueMicrotask(() => { if (!disposed) void sweep().catch(error => console.warn(`[delegation] restart repair failed: ${error instanceof Error ? error.message : String(error)}`)); });

  const chatIdOf = (input: Record<string, unknown>) => { const id = input.chatId; if (typeof id !== 'string' || !ID.test(id)) throw new Error('Invalid chat id.'); return id; };
  const module: DomainModule = {
    handlers: {
      'delegation.children': input => childrenOf(chatIdOf(input)).filter(r => ctx.store.chat(r.child_chat_id)).map(toTask),
      'delegation.stopChildren': async input => ({ stopped: await stopTree(descendants(chatIdOf(input))) }),
      'delegation.stopChild': async input => { const r = controlled(chatIdOf(input), input.childId); return { stopped: await stopTree([r, ...descendants(r.child_chat_id)]) }; },
    },
    dispose() {
      disposed = true; if (poll) { clearInterval(poll); poll = undefined; }
      offOptions(); offSettled(); offAttention?.(); ctx.hooks.setSendData?.(undefined); host?.dispose(); host = undefined;
      for (const set of waiters.values()) for (const waiter of [...set]) waiter.done(false);
      waiters.clear();
    },
  };
  return { module, runTool, toolHost };
}

/** Delegation domain. Handlers are keyed by the command names in shared/domains/delegation-protocol.ts. */
export function createDelegationDomain(context: DomainContext): DomainModule {
  return createDelegation(context).module;
}

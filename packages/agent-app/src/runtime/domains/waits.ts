/**
 * Background waits (#1280): what a chat waits on after its turn ends.
 *
 * - The wait list of a chat: its sub-agents (chats it started with delegate_task, from `delegated_tasks`, and a
 *   provider's own sub-agents still running in its transcript), the background commands and monitors its agent started
 *   (main registers them from the background tool), and the pull requests it watches.
 * - Commands, monitors and pull request watches are rows in `chat_waits`, so after a restart the chat still knows what it
 *   waited on. A command or monitor cannot outlive Muster (the process supervisor marks it lost), so the startup repair
 *   ends it as failed; a pull request watch resumes reading.
 * - `waits.list` reads a chat's list and `waitsChanged` events carry each change; the chat's working row shows them
 *   (#1371). The engine draws nothing itself.
 * - Waking: an entry that finishes or fails, and a sub-agent that asks a question or waits for an approval, leaves a
 *   report. Reports that arrive close together are one wake message, delivered like a delegation's (#1266): steered into
 *   the chat's running turn when the provider takes it, otherwise joined to the wake still waiting in its queue, otherwise
 *   queued. The queue's own rules apply, so a wake waits while the queue is paused after a turn that did not finish. A
 *   wake's transcript row carries `origin: 'muster-report'` (#1371): it reads as Muster's note and never names the chat. An
 *   approval is never the agent's to give: the wake says only the user can. A stopped entry never wakes the chat. A
 *   chat's sub-agents' results reach it through the delegation domain; command exits keep #472's rules (main decides).
 * - Working: a chat with a non-empty list is working (its snapshot carries `waits`), never idle or done. A command,
 *   monitor or watch that fails reaches the Inbox through the snapshot's attention summary until the chat is opened; a
 *   sub-agent's failure and questions are its own chat's, already there.
 * - Stop: stopping the chat stops every entry (its sub-agents and the chats they started, its commands, monitors and
 *   watches) and drops reports not yet sent; stopping one entry leaves the chat waiting on the rest. Main stops a
 *   command's process on `waitStop`.
 * - Restart: reports never sent are offered again once, through the delegation domain's resume count (capped against
 *   crash loops).
 */
import { createHash } from 'node:crypto';
import type { Chat, ChatStatus, Folder } from '../../shared/protocol.ts';
import {
  MUSTER_REPORT_ORIGIN, WAIT_BATCH_MS, WAIT_MAX_PR_WATCHES, WAIT_PR_POLL_MS, WAIT_WAKE_BUDGET,
  type ChatWaits, type WaitChecks, type WaitEntry, type WaitKind, type WaitPullRequest, type WaitState, type WaitsCommands,
} from '../../shared/domains/waits-protocol.ts';
import { getPullRequest, listChecks } from '../github.ts';
import { claimResume, resumeCompleted } from './delegation.ts';
import type { DomainContext, DomainModule } from './types.ts';

interface Row { id: string; chat_id: string; kind: WaitKind; source_id: string; name: string; task: string; state: WaitState; started_at: string; ended_at: string | null; folder_id: string | null; detail: string | null; result: string | null }
/** Something that wakes the chat: an entry that ended ('end:<entry id>') or a sub-agent's card ('ask:<item id>'). */
interface Report { key: string; chat_id: string; text: string; created_at: string; reported: number }
/** One wake message to a chat: 'queued' (in its queue, or sent as a turn), 'steered' (joined a running turn), 'delivered'. */
interface Wake { chat_id: string; generation: number; request_id: string; queue_id: string | null; keys: string; state: 'queued' | 'steered' | 'delivered'; run_id: string | null }
interface DelegatedRow { child_chat_id: string; parent_chat_id: string; title: string; prompt: string | null; state: string; created_at: string }
/** What a pull request read returns (a stand-in in tests). */
export type PullRequestRead = Omit<WaitPullRequest, 'checks'> & { checks: WaitChecks };
/** Test seams: the pull request read, its polling interval, and how long reports are held to join one wake. */
interface WaitSeams { pullRequest?: (folderPath: string, number: number) => Promise<PullRequestRead>; pollMs?: number; batchMs?: number }
let seams: WaitSeams = {};
export function setWaitSeamsForTests(value?: WaitSeams): void { seams = value ?? {}; }

const BUSY: ReadonlySet<ChatStatus> = new Set<ChatStatus>(['running', 'stopping', 'waiting', 'queued', 'reconnecting']);
const ID = /^[a-zA-Z0-9_-]{1,128}$/;
/** A process id (`process:…`) or another source's own id. */
const SOURCE = /^[a-zA-Z0-9_:.-]{1,160}$/;
const ACTIVE: ReadonlySet<WaitState> = new Set<WaitState>(['waiting', 'question']);
const sha = (text: string) => createHash('sha256').update(text).digest('hex');
const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();
const clip = (text: string, max: number) => text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;
const firstLine = (text: string) => clip(oneLine(text.split('\n').find(line => line.trim()) ?? ''), 200);
/** How a process's end reads in the wait list: a clean exit finished; a stop is the user's or the agent's own act. */
export const waitState = (session: { status: string; exitCode: number | null }): 'finished' | 'failed' | 'stopped' =>
  session.status === 'stopped' ? 'stopped' : session.status === 'exited' && session.exitCode === 0 ? 'finished' : 'failed';
export const waitId = (chatId: string, kind: WaitKind, sourceId: string) => `w-${sha(`${chatId}\n${kind}\n${sourceId}`).slice(0, 24)}`;
const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const parsed = (value: unknown): unknown => { if (typeof value !== 'string') return value; try { return JSON.parse(value); } catch { return undefined; } };
const text = (value: unknown): string | undefined => typeof value === 'string' && value.trim() ? value : undefined;

/** The real read: the pull request and a summary of its checks, from the folder's GitHub remote. */
async function readPullRequest(folderPath: string, number: number): Promise<PullRequestRead> {
  const pr = await getPullRequest(folderPath, number, true);
  let checks: WaitChecks = 'none';
  if (pr.state === 'open') {
    const { summary } = await listChecks(folderPath, number, true);
    checks = summary.failed ? 'failing' : summary.pending ? 'pending' : summary.passed || summary.skipped ? 'passing' : 'none';
  }
  return { number: pr.number, title: pr.title, url: pr.url, state: pr.state, additions: pr.additions, deletions: pr.deletions, checks };
}

export function createWaits(ctx: DomainContext) {
  const db = ctx.db();
  let disposed = false;
  db.exec(`CREATE TABLE IF NOT EXISTS chat_waits (id TEXT PRIMARY KEY, chat_id TEXT NOT NULL, kind TEXT NOT NULL, source_id TEXT NOT NULL,
    name TEXT NOT NULL, task TEXT NOT NULL, state TEXT NOT NULL, started_at TEXT NOT NULL, ended_at TEXT, folder_id TEXT, detail TEXT, result TEXT);
  CREATE INDEX IF NOT EXISTS chat_waits_chat ON chat_waits(chat_id, started_at);
  CREATE INDEX IF NOT EXISTS chat_waits_active ON chat_waits(state) WHERE state IN ('waiting', 'question');
  CREATE TABLE IF NOT EXISTS wait_reports (key TEXT NOT NULL, chat_id TEXT NOT NULL, text TEXT NOT NULL, created_at TEXT NOT NULL, reported INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (chat_id, key));
  CREATE TABLE IF NOT EXISTS wait_wakes (chat_id TEXT NOT NULL, generation INTEGER NOT NULL, request_id TEXT NOT NULL UNIQUE, queue_id TEXT, keys TEXT NOT NULL,
    state TEXT NOT NULL, run_id TEXT, created_at TEXT NOT NULL, delivered_at TEXT, PRIMARY KEY (chat_id, generation));`);
  const hasDelegation = () => !!db.prepare("SELECT 1 AS hit FROM sqlite_master WHERE type = 'table' AND name = 'delegated_tasks'").get();

  const rowById = (id: string) => db.prepare('SELECT * FROM chat_waits WHERE id = ?').get(id) as Row | undefined;
  const busy = (chat: Chat | undefined) => !!chat && (BUSY.has(chat.status) || ctx.store.queue(chat.id).length > 0);
  const pullRequestOf = (r: Row): WaitPullRequest | undefined => { const detail = parsed(r.detail); return isRecord(detail) && isRecord(detail.pullRequest) ? detail.pullRequest as unknown as WaitPullRequest : undefined; };
  const toEntry = (r: Row): WaitEntry => {
    const pr = r.kind === 'pr-watch' ? pullRequestOf(r) : undefined;
    return { id: r.id, chatId: r.chat_id, kind: r.kind, name: r.name, task: r.task, state: r.state, startedAt: r.started_at, ...(r.ended_at ? { endedAt: r.ended_at } : {}), ...(pr ? { pullRequest: pr } : {}) };
  };

  // ---- sub-agents ----------------------------------------------------------------------------------------------------
  /** A chat this chat started is waited on while it waits for a slot or works; it asks while a card of its waits for the user. */
  function delegated(chatId: string): WaitEntry[] {
    if (!hasDelegation()) return [];
    const out: WaitEntry[] = [];
    for (const r of db.prepare('SELECT child_chat_id, parent_chat_id, title, prompt, state, created_at FROM delegated_tasks WHERE parent_chat_id = ? ORDER BY created_at, rowid').all(chatId) as unknown as DelegatedRow[]) {
      const child = ctx.store.chat(r.child_chat_id);
      const queued = r.state === 'starting' || r.state === 'queued';
      if (r.state === 'cancelled' || (!queued && !busy(child)) || child?.archived) continue;
      const asking = !!child && (child.status === 'waiting' || ctx.store.hasPendingDecision(child.id));
      out.push({ id: waitId(chatId, 'sub-agent', r.child_chat_id), chatId, kind: 'sub-agent', name: r.title, task: firstLine(r.prompt ?? r.title), state: asking ? 'question' : 'waiting', startedAt: r.created_at, childChatId: r.child_chat_id });
    }
    return out;
  }
  /** The provider thread of each of a chat's own sub-agents listed, by entry id (its per-sub-agent Stop needs it). */
  const localThreads = new Map<string, string>();
  const localThread = (entry: WaitEntry) => localThreads.get(entry.id);
  /** A provider's own sub-agents that its spawn reports in the chat's transcript still show running. */
  function local(chatId: string): WaitEntry[] {
    const chat = ctx.store.chat(chatId);
    if (!chat || !BUSY.has(chat.status)) return [];
    const out = new Map<string, WaitEntry>();
    for (const item of db.prepare("SELECT data, created_at FROM timeline WHERE chat_id = ? AND kind = 'tool' AND instr(data, 'collabAgentToolCall') > 0 ORDER BY seq").all(chatId) as { data: string; created_at: string }[]) {
      const data = parsed(item.data);
      if (!isRecord(data) || data.type !== 'collabAgentToolCall') continue;
      const states = parsed(data.agentsStates);
      if (!isRecord(states)) continue;
      const agents = parsed(data.receiverAgents), records: Record<string, unknown>[] = Array.isArray(agents) ? agents.filter(isRecord) : isRecord(agents) ? Object.entries(agents).map(([key, value]) => isRecord(value) ? { _key: key, ...value } : { _key: key }) : [];
      for (const [threadId, value] of Object.entries(states)) {
        const status = isRecord(value) ? text(value.status) ?? text(value.state) : text(value);
        if (status !== 'running' && status !== 'inProgress' && status !== 'pendingInit') { out.delete(threadId); continue; }
        const record = records.find(r => r.threadId === threadId || r.id === threadId || r._key === threadId);
        const name = text(record?.name) ?? text(record?.agentNickname) ?? text(data.agentNickname) ?? `Sub-agent ${threadId.slice(-6)}`;
        const task = text(record?.prompt) ?? text(data.prompt) ?? name;
        const id = waitId(chatId, 'sub-agent', `local:${threadId}`);
        if (localThreads.size > 1024) localThreads.clear();
        localThreads.set(id, threadId);
        out.set(threadId, { id, chatId, kind: 'sub-agent', name: clip(oneLine(name), 80), task: firstLine(task), state: 'waiting', startedAt: item.created_at });
      }
    }
    return [...out.values()];
  }

  /** What the chat waits on now, oldest first. */
  function list(chatId: string): WaitEntry[] {
    const own = (db.prepare("SELECT * FROM chat_waits WHERE chat_id = ? AND state IN ('waiting', 'question') ORDER BY started_at, rowid").all(chatId) as unknown as Row[]).map(toEntry);
    return [...delegated(chatId), ...local(chatId), ...own].sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  }

  /** Every chat with a non-empty list, with its counts by kind (the snapshot's `waits`). */
  function summary(): Record<string, ChatWaits> {
    const out: Record<string, ChatWaits> = {};
    for (const chatId of candidates()) {
      const entries = list(chatId);
      if (!entries.length) continue;
      const kinds: ChatWaits['kinds'] = {};
      for (const entry of entries) kinds[entry.kind] = (kinds[entry.kind] ?? 0) + 1;
      out[chatId] = { count: entries.length, kinds };
    }
    return out;
  }
  /** Commands, monitors and watches that failed since the chat was last opened: the Inbox lists them. */
  function failedSince(): { chatId: string; itemId: string; createdAt: string }[] {
    const out: { chatId: string; itemId: string; createdAt: string }[] = [];
    for (const r of db.prepare("SELECT id, chat_id, ended_at FROM chat_waits WHERE state = 'failed' AND ended_at IS NOT NULL ORDER BY ended_at DESC LIMIT 200").all() as { id: string; chat_id: string; ended_at: string }[]) {
      const chat = ctx.store.chat(r.chat_id);
      if (!chat || chat.archived || (chat.lastViewedAt && chat.lastViewedAt >= r.ended_at)) continue;
      out.push({ chatId: r.chat_id, itemId: `wait-${r.id}`, createdAt: r.ended_at });
    }
    return out;
  }

  // ---- change events -------------------------------------------------------------------------------------------------
  /** The list each chat was last told about, so only a change is emitted. */
  const shown = new Map<string, string>();
  function changed(chatId: string): void {
    if (disposed) return;
    const entries = list(chatId), key = JSON.stringify(entries);
    if ((shown.get(chatId) ?? '[]') === key) return;
    if (entries.length) shown.set(chatId, key); else shown.delete(chatId);
    ctx.emit({ type: 'waitsChanged', chatId, entries });
    ctx.emitSnapshot();
  }
  /** Chats whose list may have changed: those with an entry now and those last told they had one. */
  function candidates(): Set<string> {
    const ids = new Set<string>(shown.keys());
    for (const r of db.prepare("SELECT DISTINCT chat_id FROM chat_waits WHERE state IN ('waiting', 'question')").all() as { chat_id: string }[]) ids.add(r.chat_id);
    if (hasDelegation()) for (const r of db.prepare("SELECT DISTINCT parent_chat_id FROM delegated_tasks WHERE state != 'cancelled'").all() as { parent_chat_id: string }[]) ids.add(r.parent_chat_id);
    // A provider's own sub-agents live only while a turn is open.
    for (const r of db.prepare(`SELECT id FROM chats WHERE status IN (${[...BUSY].map(() => '?').join(', ')})`).all(...BUSY) as { id: string }[]) ids.add(r.id);
    return ids;
  }
  let refreshTimer: ReturnType<typeof setTimeout> | undefined;
  /** Chat statuses and transcripts move a sub-agent's entry; recomputed shortly after they change, at most every 100 ms. */
  function refreshSoon(): void {
    if (refreshTimer || disposed) return;
    refreshTimer = setTimeout(() => { refreshTimer = undefined; for (const id of candidates()) { try { changed(id); } catch { /* a chat deleted meanwhile */ } } }, 100);
    refreshTimer.unref?.();
  }
  const offEvents = ctx.hooks.onAgentEvent?.(event => { if (event.type === 'snapshot' || event.type === 'timelinePatch') refreshSoon(); });

  // ---- registered entries --------------------------------------------------------------------------------------------
  function insert(chatId: string, kind: WaitKind, sourceId: string, name: string, task: string, extra: { folderId?: string; detail?: unknown } = {}): Row {
    const id = waitId(chatId, kind, sourceId);
    db.prepare("INSERT INTO chat_waits (id, chat_id, kind, source_id, name, task, state, started_at, folder_id, detail) VALUES (?, ?, ?, ?, ?, ?, 'waiting', ?, ?, ?) ON CONFLICT(id) DO UPDATE SET name = excluded.name, task = excluded.task, state = 'waiting', ended_at = NULL, result = NULL, started_at = excluded.started_at")
      .run(id, chatId, kind, sourceId, clip(oneLine(name), 120) || kind, firstLine(task) || clip(oneLine(name), 120), new Date().toISOString(), extra.folderId ?? null, extra.detail === undefined ? null : JSON.stringify(extra.detail));
    return rowById(id)!;
  }
  /** Ends an entry once. Returns the ended row, or undefined when it had ended already. `wake`: a finished or failed
   *  entry reports to its chat (a command's report is main's to decide, #472). */
  function end(r: Row, state: 'finished' | 'failed' | 'stopped', result?: string, wake = true): Row | undefined {
    const done = db.prepare("UPDATE chat_waits SET state = ?, ended_at = ?, result = ? WHERE id = ? AND state IN ('waiting', 'question')").run(state, new Date().toISOString(), result ?? null, r.id);
    if (!Number(done.changes)) return undefined;
    stopPolling(r.id);
    changed(r.chat_id);
    const ended = rowById(r.id)!;
    if (wake && state !== 'stopped') report(r.chat_id, `end:${r.id}`, result || `${label(ended)} ${state}.`);
    return ended;
  }
  const label = (r: Row) => `${r.kind === 'pr-watch' ? 'Pull request watch' : r.kind === 'monitor' ? 'Monitor' : r.kind === 'command' ? 'Background command' : 'Sub-agent'} "${r.name}"`;

  // ---- waking --------------------------------------------------------------------------------------------------------
  const reportsOf = (chatId: string, keys?: string[]) => (db.prepare('SELECT * FROM wait_reports WHERE chat_id = ? ORDER BY created_at, rowid').all(chatId) as unknown as Report[])
    .filter(r => keys ? keys.includes(r.key) : !r.reported);
  const wakesOf = (chatId: string, state: Wake['state']) => db.prepare('SELECT * FROM wait_wakes WHERE chat_id = ? AND state = ? ORDER BY generation').all(chatId, state) as unknown as Wake[];
  const keysOf = (wake: Wake): string[] => { const keys = parsed(wake.keys); return Array.isArray(keys) ? keys.filter((key): key is string => typeof key === 'string') : []; };
  const latestRun = (chatId: string) => (db.prepare('SELECT run_id FROM receipts WHERE chat_id = ? ORDER BY rowid DESC LIMIT 1').get(chatId) as { run_id: string } | undefined)?.run_id;
  const receiptRun = (requestId: string) => (db.prepare('SELECT run_id FROM receipts WHERE request_id = ?').get(requestId) as { run_id: string } | undefined)?.run_id;
  /** Leaves a report for the chat; reports that arrive within the batch window go out together. */
  function report(chatId: string, key: string, body: string): void {
    const added = db.prepare('INSERT OR IGNORE INTO wait_reports (key, chat_id, text, created_at) VALUES (?, ?, ?, ?)').run(key, chatId, clip(body, WAIT_WAKE_BUDGET), new Date().toISOString());
    if (Number(added.changes)) flushSoon(chatId);
  }
  const flushTimers = new Map<string, ReturnType<typeof setTimeout>>();
  function flushSoon(chatId: string): void {
    if (flushTimers.has(chatId) || disposed) return;
    const timer = setTimeout(() => { flushTimers.delete(chatId); void deliver(chatId).catch(error => console.warn(`[waits] waking ${chatId} failed: ${error instanceof Error ? error.message : String(error)}`)); }, seams.batchMs ?? WAIT_BATCH_MS);
    timer.unref?.(); flushTimers.set(chatId, timer);
  }
  /** One message for `reports`, each inlined while the shared budget lasts, and what the chat still waits on. */
  function wakeText(chatId: string, reports: Report[]): string {
    const asks = reports.filter(r => r.key.startsWith('ask:')).length;
    const head = asks === reports.length ? 'Muster: background work you are waiting on needs an answer. This is a report, not a message from the user.'
      : reports.length === 1 ? 'Muster: background work you were waiting on ended. This is its report, not a message from the user.'
      : `Muster: ${reports.length} things you were waiting on ended or need an answer. These are their reports, not a message from the user.`;
    const left = list(chatId), tail = left.length ? `Still waiting on: ${left.slice(0, 8).map(entry => `${entry.name} (${entry.kind})`).join(', ')}${left.length > 8 ? ` and ${left.length - 8} more` : ''}. Muster wakes you again when they end.` : 'Nothing else is running for you.';
    let budget = WAIT_WAKE_BUDGET - head.length - tail.length - 16;
    const parts = reports.map(r => { if (r.text.length <= budget) { budget -= r.text.length; return r.text; } const short = clip(r.text, Math.max(200, budget)); budget -= short.length; return short; });
    return clip([head, parts.join('\n\n'), tail].join('\n\n'), WAIT_WAKE_BUDGET);
  }
  function newWake(chatId: string, keys: string[], state: Wake['state']): Wake {
    const generation = Number((db.prepare('SELECT COALESCE(MAX(generation), 0) + 1 AS n FROM wait_wakes WHERE chat_id = ?').get(chatId) as { n: number }).n);
    const requestId = `waitwake-${sha(chatId).slice(0, 24)}-${generation}`;
    db.prepare('INSERT INTO wait_wakes (chat_id, generation, request_id, keys, state, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(chatId, generation, requestId, JSON.stringify(keys), state, new Date().toISOString());
    return db.prepare('SELECT * FROM wait_wakes WHERE request_id = ?').get(requestId) as unknown as Wake;
  }
  const dropWake = (wake: Wake) => db.prepare('DELETE FROM wait_wakes WHERE request_id = ?').run(wake.request_id);
  const markReported = (chatId: string, keys: string[]) => { for (const key of keys) db.prepare('UPDATE wait_reports SET reported = 1 WHERE chat_id = ? AND key = ?').run(chatId, key); };
  /** Deliveries to one chat run one at a time, so reports that arrive together join one wake. */
  const lanes = new Map<string, Promise<void>>();
  function inLane(chatId: string, work: () => Promise<void>): Promise<void> {
    const next = (lanes.get(chatId) ?? Promise.resolve()).then(work);
    const tail = next.catch(() => undefined);
    lanes.set(chatId, tail); void tail.then(() => { if (lanes.get(chatId) === tail) lanes.delete(chatId); });
    return next;
  }
  /** Sends the chat's pending reports as one wake: steered into its running turn when the provider takes it, else joined to
   *  the wake still waiting in its queue, else a new queued wake (which starts a turn at once when the chat is idle and its
   *  queue is not paused). */
  function deliver(chatId: string): Promise<void> {
    return inLane(chatId, async () => {
      const chat = ctx.store.chat(chatId);
      if (!chat || chat.archived || disposed) return;
      const pending = reportsOf(chatId);
      if (!pending.length) return;
      const keys = pending.map(r => r.key);
      if (chat.status === 'running') {
        const wake = newWake(chatId, keys, 'steered');
        const result = await ctx.invoke('chat.steer', { id: chatId, text: wakeText(chatId, pending), requestId: wake.request_id }).catch(() => ({ steered: false }));
        if (result.steered) { db.prepare('UPDATE wait_wakes SET run_id = ? WHERE request_id = ?').run(latestRun(chatId) ?? null, wake.request_id); markReported(chatId, keys); return; }
        dropWake(wake);
      }
      const open = wakesOf(chatId, 'queued').filter(wake => wake.queue_id && ctx.store.queued(chatId, wake.queue_id)).at(-1);
      if (open && busy(ctx.store.chat(chatId))) {
        const joined = [...new Set([...keysOf(open), ...keys])], text = wakeText(chatId, reportsOf(chatId, joined));
        const updated = await ctx.invoke('chat.queue.update', { id: chatId, queueId: open.queue_id!, text }).then(() => true, () => false);
        if (updated && ctx.store.queued(chatId, open.queue_id!)?.text === text) {
          db.prepare('UPDATE wait_wakes SET keys = ? WHERE request_id = ?').run(JSON.stringify(joined), open.request_id);
          markReported(chatId, keys); return;
        }
      }
      const wake = newWake(chatId, keys, 'queued');
      try {
        const queued = await ctx.invoke('chat.queue.add', { id: chatId, text: wakeText(chatId, pending), requestId: wake.request_id });
        db.prepare('UPDATE wait_wakes SET queue_id = ? WHERE request_id = ?').run(queued.id, wake.request_id);
        markReported(chatId, keys);
      } catch (error) { dropWake(wake); throw error; }
    });
  }
  /** A chat's turn settled: the wakes it carried are delivered. */
  function turnSettled(chatId: string, runId: string, status: ChatStatus): void {
    let delivered = false;
    for (const wake of [...wakesOf(chatId, 'queued'), ...wakesOf(chatId, 'steered')]) {
      if ((wake.state === 'steered' ? wake.run_id : receiptRun(wake.request_id)) !== runId) continue;
      db.prepare("UPDATE wait_wakes SET state = 'delivered', delivered_at = ? WHERE request_id = ?").run(new Date().toISOString(), wake.request_id);
      delivered = true;
    }
    if (delivered && status === 'completed') resumeCompleted(db, chatId);
  }
  const offSettled = ctx.hooks.onRunSettled(run => turnSettled(run.chat.id, run.runId, run.status));
  /** #1371: a wake (and a process exit queued on its own, #472) is Muster's report: its transcript row says so, so it reads
   *  as a note and never names the chat. */
  const offSendData = ctx.hooks.addSendData?.((chatId, requestId) => {
    const ours = requestId.startsWith('process-exit-') || (requestId.startsWith('waitwake-') && !!db.prepare('SELECT 1 AS hit FROM wait_wakes WHERE request_id = ? AND chat_id = ?').get(requestId, chatId));
    return ours ? { origin: MUSTER_REPORT_ORIGIN } : undefined;
  });

  /** A chat started with delegate_task opened an approval or a question: its parent's next turn hears of it. Only the user
   *  answers an approval; the parent is told so, never asked to grant it. */
  function asked(chatId: string, itemId: string): void {
    if (!hasDelegation()) return;
    const item = ctx.store.item(itemId);
    if (!item || (item.kind !== 'approval' && item.kind !== 'question') || item.data?.delegated) return;
    const r = db.prepare('SELECT child_chat_id, parent_chat_id, title, prompt, state, created_at FROM delegated_tasks WHERE child_chat_id = ?').get(chatId) as DelegatedRow | undefined;
    if (!r || !ctx.store.chat(r.parent_chat_id)) return;
    const questions = Array.isArray(item.data?.questions) ? (item.data.questions as unknown[]).flatMap(q => isRecord(q) && text(q.question) ? [String(q.question)] : []) : [];
    const what = clip(oneLine(questions.length ? questions.join(' / ') : item.text || (item.kind === 'approval' ? 'an action' : 'a question')), 600);
    const body = item.kind === 'approval'
      ? `Sub-agent "${r.title}" (${r.child_chat_id}) waits for the user's approval: ${what}. Only the user can approve it, from their Inbox or this chat; you cannot approve it for them. Carry on with other work, or tell the user what it needs.`
      : `Sub-agent "${r.title}" (${r.child_chat_id}) asks: ${what}. It waits until the user answers in their Inbox or this chat. If you know the answer, tell the user; once it continues you can reach it with message_task.`;
    report(r.parent_chat_id, `ask:${itemId}`, body);
    refreshSoon();
  }
  const offAttention = ctx.hooks.onAttention?.(event => { if (event.state === 'pending') asked(event.chatId, event.itemId); else refreshSoon(); });

  // ---- pull request watches ------------------------------------------------------------------------------------------
  const polls = new Map<string, ReturnType<typeof setInterval>>();
  const failures = new Map<string, number>();
  function stopPolling(id: string) { const timer = polls.get(id); if (timer) clearInterval(timer); polls.delete(id); failures.delete(id); }
  function accessibleFolders(chat: Chat): Folder[] {
    const ids = new Set<string>([...(chat.folderId ? [chat.folderId] : []), ...(chat.projectId ? ctx.store.project(chat.projectId)?.folderIds ?? [] : [])]);
    return [...ids].flatMap(id => { const folder = ctx.store.folder(id); return folder ? [folder] : []; });
  }
  /** Reads a watched pull request; it ends when it is merged or closed, or when its checks settle. */
  async function poll(id: string): Promise<void> {
    const r = rowById(id);
    if (!r || disposed || !ACTIVE.has(r.state)) { stopPolling(id); return; }
    const folder = r.folder_id ? ctx.store.folder(r.folder_id) : undefined, number = Number(r.source_id.split('#').at(-1));
    if (!folder) { end(r, 'failed', `Pull request #${number}: its folder was removed, so Muster stopped watching it.`); return; }
    let pr: PullRequestRead;
    try { pr = await (seams.pullRequest ?? readPullRequest)(folder.path, number); failures.delete(id); }
    catch (error) {
      const count = (failures.get(id) ?? 0) + 1; failures.set(id, count);
      if (count >= 5) end(r, 'failed', `Pull request #${number}: Muster could not read it 5 times in a row (${error instanceof Error ? error.message : String(error)}).`);
      return;
    }
    const fresh = rowById(id);
    if (!fresh || !ACTIVE.has(fresh.state)) return;
    const pullRequest: WaitPullRequest = { number, title: pr.title, ...(pr.url ? { url: pr.url } : {}), state: pr.state, additions: pr.additions, deletions: pr.deletions, checks: pr.checks };
    db.prepare('UPDATE chat_waits SET name = ?, detail = ? WHERE id = ?').run(clip(oneLine(`#${number} ${pr.title}`), 120), JSON.stringify({ pullRequest }), id);
    const head = `Pull request #${number} "${clip(oneLine(pr.title), 120)}" (+${pr.additions} −${pr.deletions})`;
    if (pr.state !== 'open') { end(rowById(id)!, 'finished', `${head} was ${pr.state}.`); return; }
    if (pr.checks === 'passing') { end(rowById(id)!, 'finished', `${head}: its checks passed.`); return; }
    if (pr.checks === 'failing') { end(rowById(id)!, 'failed', `${head}: its checks failed. Read the failing checks before you fix them.`); return; }
    changed(r.chat_id);
  }
  function startPolling(id: string) {
    if (polls.has(id) || disposed) return;
    const timer = setInterval(() => void poll(id).catch(() => undefined), seams.pollMs ?? WAIT_PR_POLL_MS); timer.unref?.();
    polls.set(id, timer);
    void poll(id).catch(() => undefined);
  }
  function watchPullRequest(input: WaitsCommands['waits.watchPullRequest']['input']): WaitEntry {
    const chat = ctx.store.chat(chatIdOf(input));
    if (!chat) throw new Error('This chat no longer exists.');
    const number = input.number;
    if (typeof number !== 'number' || !Number.isInteger(number) || number < 1) throw new Error('Name the pull request by its number.');
    const folders = accessibleFolders(chat);
    const folder = input.folderId === undefined ? folders[0] : folders.find(f => f.id === input.folderId || f.path === input.folderId || f.name === input.folderId);
    if (!folder) throw new Error(folders.length ? `Watch a pull request of a folder this chat can use: ${folders.map(f => `"${f.name}"`).join(', ')}.` : 'This chat has no folder, so it has no pull requests to watch.');
    const sourceId = `${folder.id}#${number}`, existing = rowById(waitId(chat.id, 'pr-watch', sourceId));
    if (existing && ACTIVE.has(existing.state)) return toEntry(existing);
    const watching = Number((db.prepare("SELECT COUNT(*) AS n FROM chat_waits WHERE chat_id = ? AND kind = 'pr-watch' AND state IN ('waiting', 'question')").get(chat.id) as { n: number }).n);
    if (watching >= WAIT_MAX_PR_WATCHES) throw new Error(`This chat watches ${watching} pull requests already (at most ${WAIT_MAX_PR_WATCHES}).`);
    const r = insert(chat.id, 'pr-watch', sourceId, `#${number}`, `Checks on pull request #${number} in ${folder.name}`, { folderId: folder.id });
    changed(chat.id);
    startPolling(r.id);
    return toEntry(r);
  }

  // ---- stopping -----------------------------------------------------------------------------------------------------
  /** Stops one entry: a sub-agent (and what it started), a command or monitor (main stops its process), or a watch. */
  async function stopEntry(entry: WaitEntry): Promise<boolean> {
    if (entry.kind === 'sub-agent') {
      if (entry.childChatId) return (await ctx.invoke('delegation.stopChild', { chatId: entry.chatId, childId: entry.childChatId })).stopped > 0;
      const threadId = localThread(entry);
      return !!threadId && (await ctx.invoke('subagents.control', { chatId: entry.chatId, threadId, action: 'stop' }).then(result => result.ok !== false, () => false));
    }
    const r = rowById(entry.id);
    if (!r || !end(r, 'stopped', `${label(r)} was stopped.`)) return false;
    if (r.kind === 'command' || r.kind === 'monitor') ctx.emit({ type: 'waitStop', chatId: r.chat_id, sourceId: r.source_id });
    return true;
  }
  async function stop(chatId: string, id?: string): Promise<number> {
    const entries = list(chatId);
    if (id !== undefined) {
      const entry = entries.find(e => e.id === id);
      if (!entry) throw new Error('This chat is not waiting on that.');
      const stopped = await stopEntry(entry) ? 1 : 0;
      changed(chatId);
      return stopped;
    }
    // Everything: reports not sent yet are dropped too, since the user stopped the chat.
    const timer = flushTimers.get(chatId); if (timer) { clearTimeout(timer); flushTimers.delete(chatId); }
    db.prepare('UPDATE wait_reports SET reported = 1 WHERE chat_id = ? AND reported = 0').run(chatId);
    let stopped = 0;
    if (entries.some(e => e.childChatId)) stopped += (await ctx.invoke('delegation.stopChildren', { chatId })).stopped;
    for (const entry of entries) if (!entry.childChatId && await stopEntry(entry).catch(() => false)) stopped++;
    changed(chatId);
    return stopped;
  }

  // ---- restart repair ------------------------------------------------------------------------------------------------
  /** A command or monitor cannot outlive Muster: it ends as failed and reports. A pull request watch resumes reading.
   *  Reports a restart cut off are offered again, each chat once per resume count. */
  async function repair(): Promise<void> {
    for (const r of db.prepare("SELECT * FROM chat_waits WHERE state IN ('waiting', 'question') ORDER BY started_at, rowid").all() as unknown as Row[]) {
      if (disposed) return;
      if (!ctx.store.chat(r.chat_id)) { db.prepare('DELETE FROM chat_waits WHERE chat_id = ?').run(r.chat_id); continue; }
      if (r.kind === 'pr-watch') startPolling(r.id);
      else if (r.kind === 'command' || r.kind === 'monitor')
        end(r, 'failed', `${label(r)} stopped when Muster restarted; it was not started again. Start it again if it is still needed.`);
    }
    // A wake dropped before it was sent is offered again; one whose turn a restart cut short reached the transcript.
    for (const wake of db.prepare("SELECT * FROM wait_wakes WHERE state IN ('queued', 'steered')").all() as unknown as Wake[]) {
      const sent = wake.state === 'steered' || !!receiptRun(wake.request_id);
      if (!sent && wake.queue_id && ctx.store.queued(wake.chat_id, wake.queue_id)) continue;
      if (sent && ctx.store.chat(wake.chat_id)?.status === 'running') continue;
      db.prepare("UPDATE wait_wakes SET state = 'delivered', delivered_at = ? WHERE request_id = ?").run(new Date().toISOString(), wake.request_id);
      if (!sent) for (const key of keysOf(wake)) db.prepare('UPDATE wait_reports SET reported = 0 WHERE chat_id = ? AND key = ?').run(wake.chat_id, key);
    }
    for (const { chat_id: chatId } of db.prepare('SELECT DISTINCT chat_id FROM wait_reports WHERE reported = 0').all() as { chat_id: string }[]) {
      if (disposed) return;
      const timer = flushTimers.get(chatId); if (timer) { clearTimeout(timer); flushTimers.delete(chatId); }
      const chat = ctx.store.chat(chatId);
      if (!chat || chat.archived || !claimResume(db, chatId, 'waits')) continue;
      await deliver(chatId).catch(error => console.warn(`[waits] resuming ${chatId} failed: ${error instanceof Error ? error.message : String(error)}`));
    }
  }
  queueMicrotask(() => { if (!disposed) void repair().catch(error => console.warn(`[waits] restart repair failed: ${error instanceof Error ? error.message : String(error)}`)); });

  function chatIdOf(input: Record<string, unknown>): string { const id = input.chatId; if (typeof id !== 'string' || !ID.test(id)) throw new Error('Invalid chat id.'); return id; }
  const module: DomainModule = {
    // The service's own reads for each snapshot (not commands of the protocol).
    internal: {
      'waits.summary': () => summary(),
      'waits.failures': () => failedSince(),
    },
    handlers: {
      'waits.list': input => list(chatIdOf(input)),
      'waits.stop': input => { const id = input.id; if (id !== undefined && (typeof id !== 'string' || !ID.test(id))) throw new Error('Invalid entry id.'); return stop(chatIdOf(input), id).then(stopped => ({ stopped })); },
      'waits.register': input => {
        const chatId = chatIdOf(input), kind = input.kind, sourceId = input.sourceId;
        if (kind !== 'command' && kind !== 'monitor') throw new Error('Only a command or a monitor is registered this way.');
        if (typeof sourceId !== 'string' || !SOURCE.test(sourceId)) throw new Error('Invalid source id.');
        if (!ctx.store.chat(chatId)) throw new Error('This chat no longer exists.');
        const r = insert(chatId, kind, sourceId, typeof input.name === 'string' ? input.name : sourceId, typeof input.task === 'string' ? input.task : '');
        changed(chatId);
        return toEntry(r);
      },
      'waits.settle': input => {
        const chatId = chatIdOf(input), sourceId = input.sourceId, state = input.state;
        if (typeof sourceId !== 'string' || !SOURCE.test(sourceId)) throw new Error('Invalid source id.');
        if (state !== 'finished' && state !== 'failed' && state !== 'stopped') throw new Error('Invalid state.');
        const body = typeof input.text === 'string' ? input.text : undefined, wake = input.wake === true && !!body && state !== 'stopped';
        const r = (db.prepare("SELECT * FROM chat_waits WHERE chat_id = ? AND source_id = ? AND kind IN ('command', 'monitor')").get(chatId, sourceId) as Row | undefined);
        if (!r) {
          // Never registered (main could not reach the domain in time): queued on its own as before (#472).
          if (!wake || typeof input.requestId !== 'string' || !ID.test(input.requestId)) return { ended: false, woke: false };
          return ctx.invoke('chat.queue.add', { id: chatId, text: body!, requestId: input.requestId }).then(() => ({ ended: false, woke: true }));
        }
        const ended = !!end(r, state, body, false);
        if (wake) report(chatId, `end:${r.id}`, body!);
        return { ended, woke: wake };
      },
      'waits.watchPullRequest': input => watchPullRequest(input as WaitsCommands['waits.watchPullRequest']['input']),
    },
    dispose() {
      disposed = true; offEvents?.(); offSettled(); offAttention?.(); offSendData?.();
      for (const timer of flushTimers.values()) clearTimeout(timer);
      flushTimers.clear();
      if (refreshTimer) clearTimeout(refreshTimer);
      for (const id of [...polls.keys()]) stopPolling(id);
    },
  };
  return { module, list };
}

/** Waits domain. Handlers are keyed by the command names in shared/domains/waits-protocol.ts. */
export function createWaitsDomain(context: DomainContext): DomainModule {
  return createWaits(context).module;
}

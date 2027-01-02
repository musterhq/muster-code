import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import {
  addUsage, effectivePricing, estimateCostUsd, isModelKey, servedCatalogModel, normalizeModelPolicy, summarizeUsage, validatePricing, validateContextWindow, modelKey,
  type ModelPolicy, type ModelPricing, type UsageReport, type UsageRow, type UsageTotals,
} from '../../shared/model-catalog.ts';
import type { BoundedList, ProjectTask } from '../../shared/protocol.ts';
import { MODEL_REROUTED_EVENT, servedModelOf, usageStep, type UsageCursor } from '../model-usage.ts';
import { readUsageGroups } from '../usage-groups.ts';
import { chatUsageBreakdown, localDay, summarizeUsageGroups, ZERO_FIGURES, addFigures, type ChatModelUsage } from '../../shared/usage-summary.ts';
import type { DomainContext, DomainModule } from './types.ts';

export const MODEL_USAGE_SCHEMA = `
CREATE TABLE IF NOT EXISTS model_usage (
  chat_id TEXT NOT NULL, task_id TEXT NOT NULL DEFAULT '', project_id TEXT, provider_id TEXT NOT NULL, model TEXT NOT NULL,
  input_tokens INTEGER NOT NULL DEFAULT 0, cached_input_tokens INTEGER NOT NULL DEFAULT 0, cache_write_tokens INTEGER NOT NULL DEFAULT 0, output_tokens INTEGER NOT NULL DEFAULT 0,
  reasoning_output_tokens INTEGER NOT NULL DEFAULT 0, requests INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL,
  PRIMARY KEY (chat_id, task_id, provider_id, model));
CREATE INDEX IF NOT EXISTS model_usage_project ON model_usage (project_id);
CREATE TABLE IF NOT EXISTS model_usage_cursor (chat_id TEXT PRIMARY KEY, cursor TEXT NOT NULL);
`;
const ID = /^[A-Za-z0-9_-]{1,128}$/;
const id = (value: unknown, what: string): string => { if (typeof value !== 'string' || !ID.test(value)) throw new Error(`Choose a ${what}.`); return value; };
interface UsageRowDb { chat_id: string; task_id: string; project_id: string | null; provider_id: string; model: string; input_tokens: number; cached_input_tokens: number; cache_write_tokens: number; output_tokens: number; reasoning_output_tokens: number; requests: number; updated_at: string }
const totalsOf = (row: UsageRowDb): UsageTotals => ({ inputTokens: Number(row.input_tokens), cachedInputTokens: Number(row.cached_input_tokens), cacheWriteTokens: Number(row.cache_write_tokens ?? 0), outputTokens: Number(row.output_tokens), reasoningOutputTokens: Number(row.reasoning_output_tokens), requests: Number(row.requests) });
const taskItems = (value: unknown): ProjectTask[] => Array.isArray(value) ? value as ProjectTask[] : Array.isArray((value as BoundedList<ProjectTask> | undefined)?.items) ? (value as BoundedList<ProjectTask>).items : [];

/** Models domain: the user's model visibility/price policy (PRO-04) and per-chat/Project token usage and cost (PRO-06, PRJ-14). */
export function createModelsDomain(ctx: DomainContext): DomainModule {
  const file = () => join(ctx.dataDir, 'model-policy.json');
  let cached: ModelPolicy | undefined;
  const read = (): ModelPolicy => {
    if (cached) return cached;
    try { cached = normalizeModelPolicy((JSON.parse(readFileSync(file(), 'utf8')) as { policy?: unknown }).policy); } catch { cached = normalizeModelPolicy(undefined); }
    return cached;
  };
  const write = (policy: ModelPolicy): ModelPolicy => {
    const path = file();
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    const temp = `${path}.${process.pid}.tmp`;
    writeFileSync(temp, JSON.stringify({ version: 1, policy }, null, 2), { mode: 0o600 });
    renameSync(temp, path);
    cached = policy;
    ctx.emit({ type: 'modelPolicyChanged', policy });
    return policy;
  };

  let ready: DatabaseSync | undefined;
  const db = (): DatabaseSync | undefined => {
    if (ready) return ready;
    try {
      const handle = ctx.db(); handle.exec(MODEL_USAGE_SCHEMA);
      // A table made before cache writes were counted gets the column; its old rows count none.
      if (!(handle.prepare("SELECT name FROM pragma_table_info('model_usage')").all() as { name: string }[]).some(column => column.name === 'cache_write_tokens')) handle.exec('ALTER TABLE model_usage ADD COLUMN cache_write_tokens INTEGER NOT NULL DEFAULT 0');
      return ready = handle;
    } catch { return undefined; }
  };
  /** The Project task each running chat works for, resolved once per run. */
  const runTasks = new Map<string, { taskId: string; projectId: string }>();
  const incremental = (providerId: string): boolean => ctx.modelCatalog?.().providers.some(provider => provider.id === providerId && provider.incrementalInput === true) ?? false;
  // A served model (a dated snapshot, a router's vendor/model id) is priced as the catalog model it extends.
  const catalogPrice = (providerId: string, model: string): ModelPricing | undefined =>
    servedCatalogModel(ctx.modelCatalog?.().providers.find(provider => provider.id === providerId)?.models, model)?.pricing;

  /** Folds one provider event into the chat's usage. True when tokens were added. */
  const record = (input: { chatId: string; providerId: string; model: string; projectId?: string; threadId?: string | null; method: string; params: Record<string, unknown> }): boolean => {
    const handle = db();
    if (!handle || !ID.test(input.chatId) || !input.model) return false;
    const stored = handle.prepare('SELECT cursor FROM model_usage_cursor WHERE chat_id = ?').get(input.chatId) as { cursor: string } | undefined;
    let cursor: UsageCursor | undefined;
    try { cursor = stored ? JSON.parse(stored.cursor) as UsageCursor : undefined; } catch { cursor = undefined; }
    const step = usageStep(cursor, input.method, input.params, input.threadId);
    if (!step) return false;
    const task = runTasks.get(input.chatId), d = step.delta;
    handle.exec('BEGIN');
    try {
      handle.prepare('INSERT INTO model_usage_cursor (chat_id, cursor) VALUES (?, ?) ON CONFLICT(chat_id) DO UPDATE SET cursor = excluded.cursor').run(input.chatId, JSON.stringify(step.cursor));
      if (d.requests) handle.prepare(`INSERT INTO model_usage (chat_id, task_id, project_id, provider_id, model, input_tokens, cached_input_tokens, cache_write_tokens, output_tokens, reasoning_output_tokens, requests, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(chat_id, task_id, provider_id, model) DO UPDATE SET
          input_tokens = input_tokens + excluded.input_tokens, cached_input_tokens = cached_input_tokens + excluded.cached_input_tokens, cache_write_tokens = cache_write_tokens + excluded.cache_write_tokens,
          output_tokens = output_tokens + excluded.output_tokens, reasoning_output_tokens = reasoning_output_tokens + excluded.reasoning_output_tokens,
          requests = requests + excluded.requests, updated_at = excluded.updated_at, project_id = COALESCE(excluded.project_id, project_id)`)
        .run(input.chatId, task?.taskId ?? '', task?.projectId ?? input.projectId ?? null, input.providerId, input.model, d.inputTokens, d.cachedInputTokens, d.cacheWriteTokens, d.outputTokens, d.reasoningOutputTokens, d.requests, new Date().toISOString());
      handle.exec('COMMIT');
    } catch (error) { handle.exec('ROLLBACK'); throw error; }
    return d.requests > 0;
  };

  /** The running turn of each chat, per served model: the chat popover shows it before the turn's ledger entry lands. */
  const live = new Map<string, { rerouted?: string; rows: Map<string, ChatModelUsage>; cursor?: UsageCursor }>();
  const offEvent = ctx.hooks?.onProviderEvent?.(({ chat, method, params }) => {
    const turn = live.get(chat.id);
    if (method === MODEL_REROUTED_EVENT) { const to = servedModelOf(method, params); if (turn && to) turn.rerouted = to; return; }
    if (method !== 'thread/tokenUsage/updated') return;
    // A router's alias is recorded against the model that served the request, when the provider names it.
    const served = servedModelOf(method, params) ?? turn?.rerouted;
    if (turn) {
      const step = usageStep(turn.cursor, method, params);
      if (step) {
        turn.cursor = step.cursor;
        const d = step.delta, model = served ?? chat.model, k = `${chat.providerId ?? ''}\u0000${model}`, row = turn.rows.get(k) ?? { providerId: chat.providerId ?? 'unknown', model, figures: ZERO_FIGURES, served: Boolean(served) };
        if (d.inputTokens || d.outputTokens) {
          const pricing = effectivePricing(read(), chat.providerId ?? '', model, catalogPrice(chat.providerId ?? '', model)) ?? effectivePricing(read(), chat.providerId ?? '', chat.model, catalogPrice(chat.providerId ?? '', chat.model));
          const cost = estimateCostUsd(d, pricing);
          row.figures = addFigures(row.figures, { input: d.inputTokens, cached: d.cachedInputTokens, cacheWrite: d.cacheWriteTokens, output: d.outputTokens, reasoning: d.reasoningOutputTokens, tokens: d.inputTokens + d.outputTokens, costUsd: cost, unpricedTokens: cost === null ? d.inputTokens + d.outputTokens : 0, turns: row.figures.turns ? 0 : 1, requests: d.requests });
          turn.rows.set(k, row);
        }
      }
    }
    if (record({ chatId: chat.id, providerId: chat.providerId ?? '', model: served ?? chat.model, ...(chat.projectId ? { projectId: chat.projectId } : {}), threadId: chat.providerThreadId ?? null, method, params }))
      ctx.emit({ type: 'modelUsageChanged', chatId: chat.id, ...(chat.projectId ? { projectId: chat.projectId } : {}) });
  });
  const offStart = ctx.hooks?.onRunStarted?.(async ({ chat }) => {
    runTasks.delete(chat.id);
    live.set(chat.id, { rows: new Map() });
    if (!chat.projectId) return;
    try {
      const tasks = taskItems(await ctx.invoke('project.tasks.list', { projectId: chat.projectId }));
      const task = tasks.find(entry => entry.runChatId === chat.id && (entry.status === 'running' || (entry as { state?: string }).state === 'needs-input'));
      if (task) runTasks.set(chat.id, { taskId: task.id, projectId: chat.projectId });
    } catch { /* usage is still recorded against the chat and its Project */ }
  });
  const offSettle = ctx.hooks?.onRunSettled?.(({ chat }) => { runTasks.delete(chat.id); live.delete(chat.id); });

  const priced = (rows: UsageRowDb[]): UsageRow[] => {
    const policy = read();
    return rows.map(row => {
      const totals = totalsOf(row), pricing = effectivePricing(policy, row.provider_id, row.model, catalogPrice(row.provider_id, row.model));
      return { providerId: row.provider_id, model: row.model, ...(row.task_id ? { taskId: row.task_id } : {}), totals, pricing, costUsd: estimateCostUsd(totals, pricing) };
    });
  };
  const latest = (rows: UsageRowDb[]) => rows.reduce<string | null>((max, row) => !max || row.updated_at > max ? row.updated_at : max, null);
  /** One line per provider/model (a chat's per-task rows merge). */
  const merge = (rows: UsageRow[]): UsageRow[] => {
    const out = new Map<string, UsageRow>();
    for (const row of rows) {
      const key = `${row.providerId}\u0000${row.model}`, prev = out.get(key);
      if (!prev) { out.set(key, { providerId: row.providerId, model: row.model, totals: row.totals, pricing: row.pricing, costUsd: row.costUsd }); continue; }
      const totals = addUsage(prev.totals, row.totals);
      out.set(key, { ...prev, totals, costUsd: estimateCostUsd(totals, prev.pricing) });
    }
    return [...out.values()];
  };
  const chatReport = (chatId: string): UsageReport => {
    const rows = (db()?.prepare('SELECT * FROM model_usage WHERE chat_id = ?').all(chatId) ?? []) as unknown as UsageRowDb[];
    return summarizeUsage('chat', chatId, merge(priced(rows)), latest(rows), incremental);
  };
  const projectReport = async (projectId: string): Promise<UsageReport> => {
    const handle = db(), rows: UsageRowDb[] = [];
    if (handle) {
      let chatIds: string[] = [];
      try { chatIds = (handle.prepare('SELECT id FROM chats WHERE project_id = ?').all(projectId) as { id: string }[]).map(row => row.id); } catch { chatIds = []; }
      const byProject = handle.prepare('SELECT * FROM model_usage WHERE project_id = ?').all(projectId) as unknown as UsageRowDb[];
      const byChat = chatIds.length ? handle.prepare(`SELECT * FROM model_usage WHERE chat_id IN (${chatIds.map(() => '?').join(',')})`).all(...chatIds) as unknown as UsageRowDb[] : [];
      const seen = new Set<string>();
      for (const row of [...byProject, ...byChat]) { const key = `${row.chat_id}\u0000${row.task_id}\u0000${row.provider_id}\u0000${row.model}`; if (!seen.has(key)) { seen.add(key); rows.push(row); } }
    }
    const all = priced(rows), report = summarizeUsage('project', projectId, merge(all), latest(rows), incremental);
    let titles = new Map<string, string>();
    try { titles = new Map(taskItems(await ctx.invoke('project.tasks.list', { projectId })).map(task => [task.id, task.title])); } catch { /* titles fall back */ }
    const byTask = new Map<string, UsageRow[]>();
    for (const row of all) if (row.taskId) byTask.set(row.taskId, [...(byTask.get(row.taskId) ?? []), row]);
    report.tasks = [...byTask].map(([taskId, taskRows]) => { const summary = summarizeUsage('project', taskId, taskRows, null, incremental); return { taskId, title: titles.get(taskId) ?? 'Deleted task', totals: summary.totals, costUsd: summary.costUsd, unpricedTokens: summary.unpricedTokens }; });
    report.chats = new Set(rows.map(row => row.chat_id)).size;
    return report;
  };

  ctx.hooks.setContextWindowResolver?.((providerId, model) => read().contextWindows[modelKey(providerId, model)]);
  return {
    handlers: {
      'models.policy.get': () => read(),
      'models.policy.setHidden': input => {
        if (!isModelKey(input.key)) throw new Error('Choose a model.');
        if (typeof input.hidden !== 'boolean') throw new Error('hidden must be true or false.');
        const current = read(), key = input.key as string;
        const hidden = current.hidden.filter(entry => entry !== key), shown = current.shown.filter(entry => entry !== key);
        // Switching on also records the choice in `shown`, so a model that is off by default stays on.
        return write({ ...current, hidden: input.hidden ? [...hidden, key] : hidden, shown: input.hidden ? shown : [...shown, key] });
      },
      'models.policy.setPricing': input => {
        if (!isModelKey(input.key)) throw new Error('Choose a model.');
        const current = read(), pricing = { ...current.pricing };
        if (input.pricing === null) delete pricing[input.key as string]; else pricing[input.key as string] = validatePricing(input.pricing);
        return write({ ...current, pricing });
      },
      'models.policy.setContextWindow': input => {
        if (!isModelKey(input.key)) throw new Error('Choose a model.');
        const current = read(), contextWindows = { ...current.contextWindows };
        if (input.tokens === null) delete contextWindows[input.key as string]; else contextWindows[input.key as string] = validateContextWindow(input.tokens);
        return write({ ...current, contextWindows });
      },
      'models.policy.reset': () => write(normalizeModelPolicy(undefined)),
      'models.usage.chat': input => {
        const chatId = id(input.chatId, 'chat');
        if (typeof ctx.store?.chat === 'function' && !ctx.store.chat(chatId)) throw new Error('Chat not found.');
        return chatReport(chatId);
      },
      'models.usage.project': input => projectReport(id(input.projectId, 'project')),
      'models.usage.summary': input => {
        const days = typeof input.days === 'number' && Number.isInteger(input.days) && input.days >= 1 && input.days <= 366 ? input.days : 30;
        const offset = typeof input.utcOffsetMinutes === 'number' && Number.isFinite(input.utcOffsetMinutes) && Math.abs(input.utcOffsetMinutes) <= 14 * 60 ? Math.round(input.utcOffsetMinutes) : 0;
        const untilDay = localDay(Date.now(), offset), handle = db();
        const { groups, truncated } = handle ? readUsageGroups(handle, { days, utcOffsetMinutes: offset, untilDay }) : { groups: [], truncated: false };
        const titles = new Map<string, string>();
        for (const chat of ctx.store?.snapshot?.().chats ?? []) titles.set(chat.id, chat.title);
        return summarizeUsageGroups(groups, { days, untilDay, titles, truncated });
      },
      'models.usage.chatModels': input => {
        const chatId = id(input.chatId, 'chat');
        if (typeof ctx.store?.chat === 'function' && !ctx.store.chat(chatId)) throw new Error('Chat not found.');
        const handle = db(), { groups } = handle ? readUsageGroups(handle, { chatId }) : { groups: [] };
        return chatUsageBreakdown(chatId, groups, [...(live.get(chatId)?.rows.values() ?? [])]);
      },
    },
    dispose() { ctx.hooks.setContextWindowResolver?.(undefined); offEvent?.(); offStart?.(); offSettle?.(); runTasks.clear(); live.clear(); },
  };
}

/**
 * Reads the turn ledger as Usage groups (one row per local day, chat, provider and served model), summed in SQL so the
 * Usage screen never parses a ledger body in JavaScript.
 *
 * A turn whose provider named the models that served it (LedgerEntry.servedModels, e.g. a router alias resolved per
 * request) contributes one row per served model through json_each; any other turn contributes its chat model. Imported
 * history (turn_ledger_history) counts like a live turn. Tables that do not exist yet read as empty.
 */
import type { DatabaseSync } from 'node:sqlite';
import type { UsageGroup } from '../shared/usage-summary.ts';

/** More groups than this are not read; the summary then says it is truncated. */
export const MAX_USAGE_GROUPS = 20_000;

const J = (path: string, column = 'body') => `json_extract(${column},'$.${path}')`;
const offsetModifier = (offsetMin: number) => `${offsetMin >= 0 ? '+' : '-'}${Math.abs(offsetMin)} minutes`;

interface Row { day: string; chat_id: string | null; provider: string | null; model: string | null; turns: number; weight: number; requests: number; tin: number; tc: number; tcw: number; tout: number; tr: number; cost: number; priced: number; unpriced: number; served: number }

/** `days`/`untilDay` bound the window (local days at `utcOffsetMinutes`); `chatId` reads one chat's whole history instead. */
export function readUsageGroups(db: DatabaseSync, filter: { days?: number; utcOffsetMinutes?: number; untilDay?: string; chatId?: string }): { groups: UsageGroup[]; truncated: boolean } {
  const offset = offsetModifier(filter.utcOffsetMinutes ?? 0);
  // The window starts at local midnight `days - 1` days before `untilDay`; a 14-hour margin covers any UTC offset.
  const since = filter.days && filter.untilDay ? new Date(Date.parse(`${filter.untilDay}T00:00:00Z`) - (filter.days - 1) * 86_400_000 - 14 * 3_600_000).toISOString() : null;
  const sources: { table: string; at: string }[] = [{ table: 'turn_ledger', at: 'created_at' }, { table: 'turn_ledger_history', at: 'ended_at' }];
  const rows: Row[] = [];
  let truncated = false;
  for (const { table, at } of sources) {
    const where = [filter.chatId ? 't.chat_id = @chat' : '', since ? `t.${at} >= @since` : ''].filter(Boolean).join(' AND ') || '1';
    const day = `date(t.${at}, '${offset}')`;
    const served = `SELECT ${day} AS day, t.chat_id AS chat_id, ${J('provider', 't.body')} AS provider, ${J('model', 'm.value')} AS model,
        COUNT(*) AS turns, SUM(1.0 / json_array_length(t.body, '$.servedModels')) AS weight, SUM(COALESCE(${J('requests', 'm.value')}, 0)) AS requests,
        SUM(COALESCE(${J('tokens.input', 'm.value')}, 0)) AS tin, SUM(COALESCE(${J('tokens.cached', 'm.value')}, 0)) AS tc, SUM(COALESCE(${J('tokens.cacheWrite', 'm.value')}, 0)) AS tcw,
        SUM(COALESCE(${J('tokens.output', 'm.value')}, 0)) AS tout, SUM(COALESCE(${J('tokens.reasoning', 'm.value')}, 0)) AS tr,
        SUM(COALESCE(${J('costUsd', 'm.value')}, 0)) AS cost, SUM(CASE WHEN ${J('costUsd', 'm.value')} IS NULL THEN 0 ELSE 1 END) AS priced,
        SUM(CASE WHEN ${J('costUsd', 'm.value')} IS NULL THEN COALESCE(${J('tokens.input', 'm.value')}, 0) + COALESCE(${J('tokens.output', 'm.value')}, 0) ELSE 0 END) AS unpriced, 1 AS served
      FROM ${table} t, json_each(t.body, '$.servedModels') m
      WHERE ${where} AND json_type(t.body, '$.servedModels') = 'array'
      GROUP BY day, t.chat_id, provider, model`;
    const whole = `SELECT ${day} AS day, t.chat_id AS chat_id, ${J('provider', 't.body')} AS provider, ${J('model', 't.body')} AS model,
        COUNT(*) AS turns, COUNT(*) AS weight, 0 AS requests,
        SUM(COALESCE(${J('tokens.input', 't.body')}, 0)) AS tin, SUM(COALESCE(${J('tokens.cached', 't.body')}, 0)) AS tc, SUM(COALESCE(${J('tokens.cacheWrite', 't.body')}, 0)) AS tcw,
        SUM(COALESCE(${J('tokens.output', 't.body')}, 0)) AS tout, SUM(COALESCE(${J('tokens.reasoning', 't.body')}, 0)) AS tr,
        SUM(COALESCE(${J('costUsd', 't.body')}, 0)) AS cost, SUM(CASE WHEN ${J('costUsd', 't.body')} IS NULL THEN 0 ELSE 1 END) AS priced,
        SUM(CASE WHEN ${J('costUsd', 't.body')} IS NULL THEN COALESCE(${J('tokens.input', 't.body')}, 0) + COALESCE(${J('tokens.output', 't.body')}, 0) ELSE 0 END) AS unpriced, 0 AS served
      FROM ${table} t
      WHERE ${where} AND json_type(t.body, '$.servedModels') IS NULL
      GROUP BY day, t.chat_id, provider, model`;
    const params: Record<string, string> = {};
    if (filter.chatId) params.chat = filter.chatId;
    if (since) params.since = since;
    for (const sql of [served, whole]) {
      let found: Row[];
      try { found = db.prepare(`${sql} LIMIT ${MAX_USAGE_GROUPS + 1}`).all(params) as unknown as Row[]; } catch { found = []; /* no ledger table yet */ }
      if (found.length > MAX_USAGE_GROUPS) { truncated = true; found = found.slice(0, MAX_USAGE_GROUPS); }
      rows.push(...found);
    }
  }
  const groups = rows.map((row): UsageGroup => ({
    day: row.day, chatId: row.chat_id || null, providerId: row.provider, model: row.model, turns: Number(row.turns), turnWeight: Number(row.weight), requests: Number(row.requests),
    input: Number(row.tin), cached: Number(row.tc), cacheWrite: Number(row.tcw), output: Number(row.tout), reasoning: Number(row.tr),
    cost: Number(row.cost), pricedTurns: Number(row.priced), unpricedTokens: Number(row.unpriced), served: Number(row.served) === 1,
  }));
  return { groups, truncated };
}

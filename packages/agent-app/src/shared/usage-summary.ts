/**
 * The Usage screen's numbers, folded from turn-ledger groups (one row per day, chat, provider and served model).
 *
 * The shape follows the reference app's usage page (MIT, see THIRD_PARTY_NOTICES.md): a headline figure, per-provider
 * totals with their share, a daily series per provider, tokens by kind, a per-model breakdown and the top chats. The
 * figures come from Muster's own turn ledger instead of provider transcripts, so a router chat is broken down by the
 * model that actually served each request (LedgerEntry.servedModels), not by the alias it was sent to.
 *
 * Token kinds follow UsageTotals: `cached` (cache reads) and `cacheWrite` are subsets of `input`; `reasoning` is a subset
 * of `output`. Processed tokens are input + output. A turn without a known price is counted as unpriced, never as $0.
 */

/** One SQL group: every turn of one local day, chat, provider and served model, summed. */
export interface UsageGroup {
  day: string;
  chatId: string | null;
  providerId: string | null;
  model: string | null;
  /** Turns that used this model. */
  turns: number;
  /** This group's share of distinct turns (a turn served by two models adds 0.5 to each), so totals never double count. */
  turnWeight: number;
  requests: number;
  input: number; cached: number; cacheWrite: number; output: number; reasoning: number;
  /** Sum over the priced turns. */
  cost: number;
  pricedTurns: number;
  /** Processed tokens of the turns without a price. */
  unpricedTokens: number;
  /** A provider named this model as the one that served the request (a router alias resolved). */
  served: boolean;
}

export interface UsageFigures {
  input: number; cached: number; cacheWrite: number; output: number; reasoning: number;
  /** Processed tokens: input + output. */
  tokens: number;
  /** Null when nothing here has a known price. */
  costUsd: number | null;
  unpricedTokens: number;
  turns: number;
  requests: number;
}
export interface UsageProviderRow { providerId: string; figures: UsageFigures; chats: number; tokenShare: number; costShare: number }
export interface UsageModelRow { providerId: string; model: string; figures: UsageFigures; chats: number; tokenShare: number; costShare: number; served: boolean }
export interface UsageDay { day: string; figures: UsageFigures; byProvider: Record<string, { tokens: number; costUsd: number }> }
export interface UsageChatRow { chatId: string; title: string; providerId: string | null; models: string[]; figures: UsageFigures }
export interface UsageSummary {
  days: number;
  sinceDay: string;
  untilDay: string;
  figures: UsageFigures;
  chats: number;
  providers: UsageProviderRow[];
  models: UsageModelRow[];
  daily: UsageDay[];
  topChats: UsageChatRow[];
  /** More groups than the reader takes were in the window: the totals are lower bounds. */
  truncated: boolean;
}

/** One chat's usage per served model, for the chat's usage popover. */
export interface ChatModelUsage { providerId: string; model: string; figures: UsageFigures; served: boolean; running?: true }
export interface ChatUsageBreakdown { chatId: string; rows: ChatModelUsage[]; figures: UsageFigures; running: boolean }

export const ZERO_FIGURES: UsageFigures = Object.freeze({ input: 0, cached: 0, cacheWrite: 0, output: 0, reasoning: 0, tokens: 0, costUsd: null, unpricedTokens: 0, turns: 0, requests: 0 });

const addCost = (a: number | null, b: number | null): number | null => a === null ? b : b === null ? a : a + b;
export function addFigures(a: UsageFigures, b: UsageFigures): UsageFigures {
  return { input: a.input + b.input, cached: a.cached + b.cached, cacheWrite: a.cacheWrite + b.cacheWrite, output: a.output + b.output, reasoning: a.reasoning + b.reasoning, tokens: a.tokens + b.tokens, costUsd: addCost(a.costUsd, b.costUsd), unpricedTokens: a.unpricedTokens + b.unpricedTokens, turns: a.turns + b.turns, requests: a.requests + b.requests };
}
/** A group's figures. `turns` is the distinct-turn weight, so summing groups gives real turn counts. */
export function groupFigures(group: UsageGroup, turns: 'weight' | 'count' = 'weight'): UsageFigures {
  const tokens = group.input + group.output;
  return { input: group.input, cached: group.cached, cacheWrite: group.cacheWrite, output: group.output, reasoning: group.reasoning, tokens, costUsd: group.pricedTurns > 0 ? group.cost : null, unpricedTokens: group.unpricedTokens, turns: turns === 'weight' ? group.turnWeight : group.turns, requests: group.requests };
}

const DAY_MS = 86_400_000;
/** The `days` local days ending on `untilDay` (YYYY-MM-DD), oldest first. */
export function enumerateDays(untilDay: string, days: number): string[] {
  const end = Date.parse(`${untilDay}T00:00:00Z`), out: string[] = [];
  for (let index = days - 1; index >= 0; index--) out.push(new Date(end - index * DAY_MS).toISOString().slice(0, 10));
  return out;
}
/** Today's local date for a UTC offset in minutes (east positive). */
export const localDay = (now: number, utcOffsetMinutes: number): string => new Date(now + utcOffsetMinutes * 60_000).toISOString().slice(0, 10);

const share = (part: number, whole: number) => whole > 0 ? part / whole : 0;
const key = (...parts: (string | null)[]) => parts.map(part => part ?? '').join('\u0000');

/** Folds ledger groups into the Usage screen's summary. `titles` names chats; `topChats` caps the chat list. */
export function summarizeUsageGroups(groups: readonly UsageGroup[], options: { days: number; untilDay: string; titles?: ReadonlyMap<string, string>; topChats?: number; truncated?: boolean }): UsageSummary {
  const dayList = enumerateDays(options.untilDay, options.days), inWindow = new Set(dayList);
  let figures = ZERO_FIGURES;
  const providers = new Map<string, { figures: UsageFigures; chats: Set<string> }>();
  const models = new Map<string, { providerId: string; model: string; figures: UsageFigures; chats: Set<string>; served: boolean }>();
  const daily = new Map<string, UsageDay>(dayList.map(day => [day, { day, figures: ZERO_FIGURES, byProvider: {} }]));
  const chats = new Map<string, { providerId: string | null; models: Set<string>; figures: UsageFigures }>();
  for (const group of groups) {
    if (!inWindow.has(group.day)) continue;
    const providerId = group.providerId ?? 'unknown', model = group.model ?? 'unknown';
    const weighted = groupFigures(group), counted = groupFigures(group, 'count');
    figures = addFigures(figures, weighted);
    const provider = providers.get(providerId) ?? { figures: ZERO_FIGURES, chats: new Set<string>() };
    provider.figures = addFigures(provider.figures, weighted); if (group.chatId) provider.chats.add(group.chatId); providers.set(providerId, provider);
    const modelKey = key(providerId, model), row = models.get(modelKey) ?? { providerId, model, figures: ZERO_FIGURES, chats: new Set<string>(), served: false };
    row.figures = addFigures(row.figures, counted); row.served ||= group.served; if (group.chatId) row.chats.add(group.chatId); models.set(modelKey, row);
    const day = daily.get(group.day)!;
    day.figures = addFigures(day.figures, weighted);
    const slot = day.byProvider[providerId] ?? { tokens: 0, costUsd: 0 };
    slot.tokens += weighted.tokens; slot.costUsd += weighted.costUsd ?? 0; day.byProvider[providerId] = slot;
    if (group.chatId) {
      const chat = chats.get(group.chatId) ?? { providerId: group.providerId, models: new Set<string>(), figures: ZERO_FIGURES };
      chat.figures = addFigures(chat.figures, weighted); chat.models.add(model); chats.set(group.chatId, chat);
    }
  }
  const cost = figures.costUsd ?? 0;
  const value = (f: UsageFigures) => f.costUsd ?? 0;
  return {
    days: options.days, sinceDay: dayList[0]!, untilDay: options.untilDay, figures, chats: chats.size,
    providers: [...providers].map(([providerId, entry]) => ({ providerId, figures: entry.figures, chats: entry.chats.size, tokenShare: share(entry.figures.tokens, figures.tokens), costShare: share(value(entry.figures), cost) }))
      .sort((a, b) => b.figures.tokens - a.figures.tokens || a.providerId.localeCompare(b.providerId)),
    models: [...models.values()].map(entry => ({ providerId: entry.providerId, model: entry.model, figures: entry.figures, chats: entry.chats.size, served: entry.served, tokenShare: share(entry.figures.tokens, figures.tokens), costShare: share(value(entry.figures), cost) }))
      .sort((a, b) => b.figures.tokens - a.figures.tokens || value(b.figures) - value(a.figures) || a.model.localeCompare(b.model)),
    daily: dayList.map(day => daily.get(day)!),
    topChats: [...chats].map(([chatId, entry]) => ({ chatId, title: options.titles?.get(chatId) ?? 'Deleted chat', providerId: entry.providerId, models: [...entry.models].sort(), figures: entry.figures }))
      .sort((a, b) => b.figures.tokens - a.figures.tokens || a.chatId.localeCompare(b.chatId)).slice(0, options.topChats ?? 8),
    truncated: options.truncated ?? false,
  };
}

/** One chat's groups (and its running turn, when there is one) as one line per provider and served model. */
export function chatUsageBreakdown(chatId: string, groups: readonly UsageGroup[], running: readonly ChatModelUsage[] = []): ChatUsageBreakdown {
  const rows = new Map<string, ChatModelUsage>();
  for (const group of groups) {
    if (group.chatId !== chatId) continue;
    const providerId = group.providerId ?? 'unknown', model = group.model ?? 'unknown', k = key(providerId, model);
    const row = rows.get(k) ?? { providerId, model, figures: ZERO_FIGURES, served: false };
    row.figures = addFigures(row.figures, groupFigures(group, 'count')); row.served ||= group.served; rows.set(k, row);
  }
  let figures = ZERO_FIGURES;
  for (const group of groups) if (group.chatId === chatId) figures = addFigures(figures, groupFigures(group));
  for (const live of running) {
    const k = key(live.providerId, live.model), row = rows.get(k) ?? { providerId: live.providerId, model: live.model, figures: ZERO_FIGURES, served: false };
    row.figures = addFigures(row.figures, live.figures); row.served ||= live.served; row.running = true; rows.set(k, row);
    figures = addFigures(figures, { ...live.figures, turns: 0 });
  }
  // The running turn is one turn, however many models served it.
  if (running.length) figures = { ...figures, turns: figures.turns + 1 };
  return { chatId, rows: [...rows.values()].sort((a, b) => b.figures.tokens - a.figures.tokens || a.model.localeCompare(b.model)), figures, running: running.length > 0 };
}

/** "1.2M", "34.5K", "812": the compact token counts the Usage screen and the popover share. */
export function formatTokensCompact(value: number): string {
  const n = Math.round(value), short = (scaled: number, big: boolean) => scaled.toFixed(big ? 0 : 1).replace(/\.0$/, '');
  if (n >= 1_000_000_000) return `${short(n / 1_000_000_000, n >= 10_000_000_000)}B`;
  if (n >= 999_500) return `${short(n / 1_000_000, n >= 10_000_000)}M`;
  if (n >= 1_000) return `${short(n / 1_000, n >= 10_000)}K`;
  return String(n);
}

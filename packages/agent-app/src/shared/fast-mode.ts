/**
 * #920: opt-in Fast mode (faster processing, usually at higher usage) for models that offer a tier for it.
 *
 * Muster asks the provider for the tier only when everything below holds, in this order:
 *  1. the person turned Fast on for this chat (or made it their default),
 *  2. the selected model lists a faster tier in its catalog entry,
 *  3. the selected account's own credit snapshot was read recently and says the credits cover it.
 * The snapshot is the account's credit balance. A percentage of a rate-limit window, a previous session log and a
 * live "rate limits updated" notice (which is sparse) are never evidence. Any other state sends no tier request and
 * the turn runs at standard speed, with the reason shown in the composer. The model and reasoning level never change.
 */

/** A model's faster-processing tier, read from its catalog `service_tiers` entry. */
export interface FastTier {
  /** The provider's id for the tier (Codex: `priority`). */
  tier: string;
  /** The provider's name for it ("Fast"). */
  label: string;
  /** Speed the provider quotes, such as "1.5x" or "2x". */
  speed?: string;
  /** The provider says this tier uses more of the account's usage or credits. */
  extraUsage: boolean;
}

/** Credits of one account, separate from its rate-limit windows. */
export type FastCredits =
  | {kind: 'unlimited'}
  | {kind: 'balance'; balance?: string}
  | {kind: 'none'}
  | {kind: 'unknown'};

/** What one account's own snapshot said about Fast, and when. Never inferred from rate-limit percentages. */
export interface FastCoverage {
  providerId: string;
  /** The account binding the snapshot was read from. A snapshot is never used for another binding. */
  bindingId: string;
  /** The backend's account id, when it sent one. */
  accountId?: string;
  accountType: 'chatgpt' | 'api-key' | 'other';
  planType?: string;
  credits: FastCredits;
  /** The backend reports spend blocked right now, whatever the balance says. */
  blocked?: 'spend-control' | 'credits-depleted';
  /** ISO time the snapshot was read. */
  checkedAt: string;
}

export type FastStatus = 'available' | 'off' | 'unsupported' | 'unknown' | 'stale' | 'account-changed' | 'insufficient';

export interface FastDecision {
  /** True only when `available`: the one case that asks the provider for the faster tier. */
  request: boolean;
  status: FastStatus;
  /** Plain words for the composer: why standard speed is used, or what Fast will do. */
  reason: string;
}

/** A snapshot older than this is not trusted. Credits move while a long session runs. */
export const FAST_COVERAGE_MAX_AGE_MS = 5 * 60_000;

export interface FastDecisionInput {
  /** The person's choice for this turn. */
  enabled: boolean;
  /** The selected model's tier, when its catalog entry lists one. */
  model?: FastTier;
  /** The route the turn will run on. */
  route: {providerId: string; bindingId: string};
  /** The newest snapshot read for that route's account, if any. */
  coverage?: FastCoverage;
  now: number;
  maxAgeMs?: number;
}

const STANDARD = 'This message uses standard speed.';

/** Pure: whether this turn may ask for the faster tier. */
export function fastDecision(input: FastDecisionInput): FastDecision {
  const {model, route, coverage} = input;
  if (!input.enabled) return {request: false, status: 'off', reason: 'Fast is off. Messages use standard speed.'};
  if (!model) return {request: false, status: 'unsupported', reason: `This model has no faster tier. ${STANDARD}`};
  if (!coverage) return {request: false, status: 'unknown', reason: `Muster has not confirmed the credits on this account for ${model.label}. ${STANDARD}`};
  if (coverage.providerId !== route.providerId || coverage.bindingId !== route.bindingId) {
    return {request: false, status: 'account-changed', reason: `The account changed since its credits were read. ${STANDARD}`};
  }
  if (coverage.accountType !== 'chatgpt') return {request: false, status: 'unsupported', reason: `${model.label} is only offered on a signed-in ChatGPT account, not an API key. ${STANDARD}`};
  const age = input.now - Date.parse(coverage.checkedAt);
  if (!Number.isFinite(age) || age < 0 || age > (input.maxAgeMs ?? FAST_COVERAGE_MAX_AGE_MS)) {
    return {request: false, status: 'stale', reason: `The account's credits were last confirmed too long ago. ${STANDARD}`};
  }
  if (coverage.blocked) return {request: false, status: 'insufficient', reason: `${coverage.blocked === 'spend-control' ? 'The account has reached its spend limit' : 'The account has run out of credits'}, so ${model.label} is paused. ${STANDARD}`};
  if (coverage.credits.kind === 'unknown') return {request: false, status: 'unknown', reason: `The account did not report its credits. ${STANDARD}`};
  if (coverage.credits.kind === 'none') return {request: false, status: 'insufficient', reason: `The account has no credits for ${model.label}. ${STANDARD}`};
  return {request: true, status: 'available', reason: model.extraUsage ? `${model.label}${model.speed ? ` (${model.speed} speed)` : ''} can use more of your credits than standard speed.` : `${model.label}${model.speed ? ` (${model.speed} speed)` : ''} is on for this message.`};
}

/**
 * What the composer shows for a chat's model and account, without sending anything: whether the model offers Fast, the
 * account's credits (apart from its rate-limit windows) and what a message sent now with Fast on would do.
 */
export interface FastReport {
  /** The model's tier; absent when it offers none (the composer shows no Fast control). */
  tier?: FastTier;
  /** What a message sent now would do if Fast is on, and why. */
  decision: FastDecision;
  /** The selected account's credits, when they were read. Never a rate-limit percentage. */
  credits?: FastCredits;
  accountType?: FastCoverage['accountType'];
  planType?: string;
  /** ISO time the credits were read. */
  checkedAt?: string;
}

/** Pure: the report for a model on a route, from the newest snapshot of that route's account. */
export function fastReport(input: Omit<FastDecisionInput, 'enabled'>): FastReport {
  const {model, coverage, route} = input;
  // The decision answers "if Fast is on": the composer shows availability before the person turns it on.
  const decision = fastDecision({...input, enabled: true});
  const same = coverage && coverage.providerId === route.providerId && coverage.bindingId === route.bindingId ? coverage : undefined;
  return {
    ...(model ? {tier: model} : {}), decision,
    ...(same ? {credits: same.credits, accountType: same.accountType, ...(same.planType ? {planType: same.planType} : {}), checkedAt: same.checkedAt} : {}),
  };
}

/**
 * The `serviceTier` a turn sends. A tier request is sent only when approved. When the model has a faster tier and it is
 * not approved the turn sends an explicit `null`: a provider keeps a turn's tier for the following turns, so standard
 * speed must be stated, not left out. A model without a tier gets nothing, so an older Codex that does not know the field
 * never sees it.
 */
export function serviceTierForTurn(model: FastTier | undefined, decision: FastDecision): string | null | undefined {
  if (!model) return undefined;
  return decision.request ? model.tier : null;
}

const record = (value: unknown): Record<string, unknown> | undefined => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
const text = (value: unknown, max: number): string | undefined => typeof value === 'string' && value.trim() ? value.replace(/[\x00-\x1f]+/g, ' ').trim().slice(0, max) : undefined;

/** The faster tier a Codex catalog entry lists (`service_tiers`, camelCase `serviceTiers` over app-server), or undefined. */
export function fastTierFromCatalog(entry: Record<string, unknown>): FastTier | undefined {
  const list = entry.service_tiers ?? entry.serviceTiers;
  if (!Array.isArray(list)) return undefined;
  for (const raw of list.slice(0, 8)) {
    const tier = record(raw), id = text(tier?.id, 40);
    if (!tier || id !== 'priority') continue;
    const description = text(tier.description, 160) ?? '';
    const speed = /(\d+(?:\.\d+)?)x\b/i.exec(description)?.[1];
    return {tier: id, label: text(tier.name, 40) ?? 'Fast', ...(speed ? {speed: `${speed}x`} : {}), extraUsage: /\b(?:increased|more|higher)\b[^.,]*\busage\b|\bcredits?\b/i.test(description)};
  }
  return undefined;
}

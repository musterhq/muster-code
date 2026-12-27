/**
 * Compare execution plans (13-1440B): what a split request would take with one agent, with the team as written and with every worker slot the
 * project allows, estimated from this project's own measured runs. Medians only: sent-back work, review time and runs that vary widely are not
 * in it, and the screen says it is an estimate. Shared by the web and desktop renderer; no I/O.
 */

/** One ticket of the split form: a stage name before a colon groups tickets side by side; each group waits for every ticket of the one above. */
export interface SplitLine { title: string; stage?: string; after?: number[] }

export function parseSplitLines(text: string): SplitLine[] {
  const parts: SplitLine[] = [];
  let prev: number[] = [], cur: number[] = [], last: string | null = null;
  for (const row of text.split('\n').map(l => l.trim()).filter(Boolean)) {
    const m = /^([^:]{1,40}):\s*(.+)$/.exec(row), stage = m ? m[1]!.trim() : undefined, title = m ? m[2]!.trim() : row;
    if (parts.length && !(stage && stage === last)) { prev = cur; cur = []; }
    parts.push({ title, ...(stage ? { stage } : {}), ...(prev.length ? { after: prev } : {}) });
    cur.push(parts.length - 1); last = stage ?? null;
  }
  return parts;
}

/** How many tickets each stage runs side by side, in order. */
export function stageSizes(parts: SplitLine[]): number[] {
  const sizes: number[] = [];
  parts.forEach((p, i) => { if (i === 0 || !(p.stage && p.stage === parts[i - 1]!.stage)) sizes.push(1); else sizes[sizes.length - 1]!++; });
  return sizes;
}

export const MIN_HISTORY = 3;
export interface RunHistory { tickets: number; medianRunMs: number | null; medianRunUsd: number | null }
export interface PlanEstimate { key: 'single' | 'fixed' | 'adaptive'; label: string; how: string; wallMs: number; costUsd: number | null; same?: boolean }
export type PlanComparison =
  | { ok: true; tickets: number; basis: number; plans: PlanEstimate[] }
  /** No estimate: nothing typed yet (need 0), or `need` more finished tickets of history. */
  | { ok: false; tickets: number; basis: number; need: number };

const rounds = (stages: number[], slots: number) => stages.reduce((n, size) => n + Math.ceil(size / slots), 0);

export function comparePlans(input: { stages: number[]; challenge: boolean; slots: number; projectSlots: number; history: RunHistory }): PlanComparison {
  const stages = input.challenge && input.stages.length ? [...input.stages, 1] : input.stages;
  const tickets = stages.reduce((n, s) => n + s, 0), basis = input.history.tickets;
  if (!tickets) return { ok: false, tickets: 0, basis, need: 0 };
  const run = input.history.medianRunMs;
  if (basis < MIN_HISTORY || run === null) return { ok: false, tickets, basis, need: Math.max(1, MIN_HISTORY - basis) };
  // Every plan runs the same tickets, so it costs the same: only the order and how many run at once change.
  const cost = input.history.medianRunUsd === null ? null : Math.round(tickets * input.history.medianRunUsd * 1e6) / 1e6;
  const slots = Math.max(1, Math.floor(input.slots)), all = Math.max(slots, Math.floor(input.projectSlots));
  const fixed = rounds(stages, slots), adaptive = rounds(stages, all);
  return { ok: true, tickets, basis, plans: [
    { key: 'single', label: 'Single agent', how: 'One agent does every ticket one after another.', wallMs: tickets * run, costUsd: cost },
    { key: 'fixed', label: 'Fixed team', how: `As written: each stage after the one above, up to ${slots === 1 ? '1 worker slot' : `${slots} worker slots`} at once.`, wallMs: fixed * run, costUsd: cost },
    adaptive === fixed && all === slots
      ? { key: 'adaptive', label: 'Adaptive team', how: `The same as the fixed team: this project already uses all ${all} worker slots it allows.`, wallMs: adaptive * run, costUsd: cost, same: true }
      : { key: 'adaptive', label: 'Adaptive team', how: `As written, with all ${all} worker slots the project allows once more workers are free.`, wallMs: adaptive * run, costUsd: cost },
  ] };
}

/**
 * Team cost model (13-1440F): this project's measured all-in cost per accepted ticket (which already carries retries, sent-back and lost runs)
 * scaled to a chosen number of people and tickets. Project totals only, never per person or worker; no number where the data is missing.
 */
export const MIN_ACCEPTED = 3;
export interface CostOutcome { accepted: number; costPerAcceptedUsd: number | null; loadedCostPerAcceptedUsd: number | null; wastedUsd: number; pendingUsd: number; sentBackTickets: number; crashedTickets: number }
export interface ObservedCost { key: 'spent' | 'perAccepted' | 'wasted' | 'inReview'; label: string; usd: number | null }
export interface TeamCostModel {
  currency: 'USD';
  observed: ObservedCost[];
  projected: { kind: 'projected'; tickets: number; monthlyUsd: number; budgetShare: number | null } | { kind: 'unknown'; why: string };
  unknown: string[];
}

const n = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

export function teamCostModel(input: { people: number; ticketsPerPerson: number; outcome: CostOutcome; cost: { usd: number; synthetic: boolean }; budget?: { limitUsd: number | null } }): TeamCostModel {
  const { outcome: o, cost } = input, people = Math.max(0, Math.floor(input.people || 0)), per = Math.max(0, Math.floor(input.ticketsPerPerson || 0));
  const observed: ObservedCost[] = [
    { key: 'spent', label: 'Reported on this project so far', usd: cost.usd },
    { key: 'perAccepted', label: `All spend per accepted ticket (${n(o.accepted, 'accepted ticket')})`, usd: o.loadedCostPerAcceptedUsd },
    { key: 'wasted', label: `Sent back or lost (${o.sentBackTickets} sent back, ${o.crashedTickets} did not finish)`, usd: o.wastedUsd },
    { key: 'inReview', label: 'Awaiting review', usd: o.pendingUsd },
  ];
  const unknown = ['Review time people spend is not measured, so it is not in any figure.', 'Amounts are in US dollars as workers report them; no other currency is converted.'];
  const why = cost.synthetic ? 'Some spend came from a test worker, which has no bill, so the cost per ticket is not real.'
    : o.accepted < MIN_ACCEPTED ? `Not enough accepted tickets yet: ${MIN_ACCEPTED - o.accepted} more accepted ticket${MIN_ACCEPTED - o.accepted === 1 ? '' : 's'} needed.`
    : o.loadedCostPerAcceptedUsd === null ? 'Workers reported no cost for these tickets.'
    : !people || !per ? 'Enter how many people and tickets per person a month.' : null;
  if (why !== null) return { currency: 'USD', observed, projected: { kind: 'unknown', why }, unknown };
  const tickets = people * per, monthlyUsd = Math.round(tickets * o.loadedCostPerAcceptedUsd! * 100) / 100, limit = input.budget?.limitUsd ?? null;
  return { currency: 'USD', observed, projected: { kind: 'projected', tickets, monthlyUsd, budgetShare: limit && limit > 0 ? Math.round(monthlyUsd / limit * 100) / 100 : null }, unknown };
}

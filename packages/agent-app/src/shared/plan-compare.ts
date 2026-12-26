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

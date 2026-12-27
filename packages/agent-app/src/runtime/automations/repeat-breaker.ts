/**
 * Repeated-call circuit breaker for unattended runs (handoff 1222). A run nobody is watching that keeps making the same call and
 * getting the same error, or whose steps keep returning the same thing, burns its turn and spend caps before anyone sees why.
 * This is a pure watcher over completed tool steps. It never touches an attended run: the caller only feeds it unattended ones.
 *
 *  - Same failing call (tool, canonical arguments and the error all identical): the second time earns one fixed note, the third stops the run.
 *  - No progress (consecutive steps with an identical result, whatever they were called with): a note at the fifth, stop at the eighth.
 *    Any different result starts that count again.
 *
 * A stopped run is recorded as failed with a reason that starts `stopped:repeat`, so it is never counted as a success, and it feeds
 * the same crash-loop breaker as any other automatic failure.
 */
import { createHash } from 'node:crypto';

export const STOPPED_REPEAT = 'stopped:repeat';
export const REPEAT_LIMITS = { sameFailureNote: 2, sameFailureStop: 3, noProgressNote: 5, noProgressStop: 8 } as const;
export const REPEAT_NOTE = 'Note from Muster: this exact call has failed with this exact error twice already. Do not repeat it. Change the call, try a different approach, or finish with what you have and say what is blocked.';
export const NO_PROGRESS_NOTE = 'Note from Muster: the last several steps all returned the same result, so they are not making progress. Do something different, or finish with what you have and say what is blocked.';

/** Item types that are not tool steps. */
const NOT_A_STEP = new Set(['agentMessage', 'userMessage', 'reasoning', 'plan', 'todoList', 'contextCompaction', 'enteredReviewMode', 'exitedReviewMode']);

export type RepeatVerdict =
  | { action: 'none' }
  | { action: 'note'; text: string }
  | { action: 'stop'; reason: string };

const short = (text: string, n = 120) => { const t = text.replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
const digest = (text: string) => createHash('sha1').update(text).digest('hex').slice(0, 16);
/** Stable JSON: object keys sorted, so the same arguments in a different order are the same call. */
export function canonical(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  const o = value as Record<string, unknown>;
  return `{${Object.keys(o).sort().map(k => `${JSON.stringify(k)}:${canonical(o[k])}`).join(',')}}`;
}
/** Numbers (times, counters, ids, durations) are masked so output that only differs in them is the same result. */
const normalise = (text: string) => text.replace(/\s+/g, ' ').replace(/\d+/g, '#').trim().slice(0, 2000);
const text = (v: unknown): string => typeof v === 'string' ? v : v == null ? '' : canonical(v);

export interface Step { name: string; args: string; failed: boolean; result: string }

/** What one completed provider item amounts to, or null when it is not a tool step. */
export function stepOf(item: Record<string, unknown>): Step | null {
  const type = String(item.type ?? '');
  if (!type || NOT_A_STEP.has(type)) return null;
  const failed = item.status === 'failed' || item.error != null || item.success === false || (typeof item.exitCode === 'number' && item.exitCode !== 0);
  const errorText = item.error != null ? text((item.error as { message?: unknown })?.message ?? item.error) : '';
  const output = text(item.aggregatedOutput ?? item.output ?? item.result);
  if (type === 'commandExecution') return { name: 'command', args: text(item.command), failed, result: failed ? (errorText || output) : output };
  if (type === 'mcpToolCall') {
    const name = `${text(item.server)}/${text(item.tool)}`;
    return { name, args: canonical(item.arguments ?? {}), failed, result: failed ? (errorText || output) : output };
  }
  if (type === 'fileChange') return { name: 'file change', args: canonical(item.changes ?? []), failed, result: failed ? (errorText || output) : output };
  return { name: type, args: canonical({ name: item.name ?? item.tool ?? item.title, query: item.query, arguments: item.arguments, command: item.command }), failed, result: failed ? (errorText || output) : output };
}

export class RepeatGuard {
  private readonly failures = new Map<string, number>();
  private lastResult = '';
  private streak = 0;
  private noted = new Set<string>();

  observe(step: Step): RepeatVerdict {
    const result = normalise(step.result);
    const label = step.name === 'command' ? `\`${short(step.args, 100)}\`` : `${step.name} ${short(step.args, 100)}`;
    if (step.failed) {
      const key = digest(`${step.name}\0${step.args}\0${result}`);
      const times = (this.failures.get(key) ?? 0) + 1;
      this.failures.set(key, times);
      if (times >= REPEAT_LIMITS.sameFailureStop) return { action: 'stop', reason: `${STOPPED_REPEAT}: ${label} failed ${times} times with the same error (${short(step.result || 'no error text')}). The run was stopped so it does not burn the agent’s limits; check why this call fails, then run the agent again.` };
    }
    // Progress: consecutive steps with an identical result (an empty result is not evidence either way).
    const fingerprint = digest(`${step.failed ? 'x' : 'ok'}\0${result}`);
    if (result && fingerprint === this.lastResult) this.streak++; else { this.streak = result ? 1 : 0; this.noted.clear(); }
    this.lastResult = result ? fingerprint : '';
    if (this.streak >= REPEAT_LIMITS.noProgressStop) return { action: 'stop', reason: `${STOPPED_REPEAT}: no step made progress, the last ${this.streak} steps all returned the same result (${short(step.result)}). The run was stopped so it does not burn the agent’s limits.` };
    if (step.failed && (this.failures.get(digest(`${step.name}\0${step.args}\0${result}`)) ?? 0) === REPEAT_LIMITS.sameFailureNote) return { action: 'note', text: REPEAT_NOTE };
    if (this.streak === REPEAT_LIMITS.noProgressNote && !this.noted.has('np')) { this.noted.add('np'); return { action: 'note', text: NO_PROGRESS_NOTE }; }
    return { action: 'none' };
  }
}

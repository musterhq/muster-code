/** Run liveness (G9): what a finished task run actually did, from facts the runtime observed. */
import type { Liveness } from '../../shared/domains/project-governance-protocol.ts';

export interface RunFacts { status: 'completed' | 'failed' | 'interrupted'; error?: string; assistantText: string; toolCalls: number; fileChanges: number }

const DONE = /\b(done|completed?|finished|fixed|implemented|created|updated|added|wrote|written|removed|renamed|merged|verified|passes|passing|all set)\b/i;
const PLAN = /\b(plan|steps?|approach|proposal|outline|i['’]?ll|i will|i['’]?m going to|let me|next,? i|first,? i|here['’]?s (what|how|my))\b/i;
/** A message that only announces what the agent intends to do. */
export function looksLikePlan(text: string): boolean {
  const t = text.trim();
  if (!t || t.length > 4000) return false;
  // A message that ends by asking you something is a question, not a plan: nothing to push the agent on with.
  if (/\?[\s"'”’)\]*_`]*$/.test(t) || /\b(could you|can you|please (provide|confirm|let me know)|i need (your|you to)|which (one|do you)|do you want)\b/i.test(t)) return false;
  return PLAN.test(t) && !DONE.test(t);
}
/** A closing paragraph that promises future work ("I'll report back when the build finishes"): nothing wakes the agent to keep it. */
const PROMISE = /\b(i['’]?ll|i will|i['’]?m going to)\s+(report back|get back to you|follow up|update you|let you know|check (back|again|on (it|this|that|the)\b)|circle back|ping you|keep you posted|report (the )?results?)\b|\b(once|when|after) (it|that|this|they|the [\w .-]{1,40}) (finish(es)?|complete[sd]?|(is|are) (done|finished|complete)|ends?|exits?)\b[^.!?\n]*\b(i['’]?ll|i will)\b/i;
export function endsWithPromise(text: string): boolean {
  const t = text.trim();
  if (!t) return false;
  const last = t.split(/\n\s*\n/).filter(part => part.trim()).at(-1)!;
  return PROMISE.test(last.slice(-600));
}
export function classifyRun(f: RunFacts): Liveness {
  if (f.status === 'failed') return 'failed';
  if (f.status === 'interrupted') return 'blocked';
  const text = f.assistantText.trim(), worked = f.toolCalls > 0 || f.fileChanges > 0;
  if (!text && !worked) return 'empty_response';
  if (!text && worked) return 'advanced';
  if (!worked && looksLikePlan(text)) return 'plan_only';
  // Ending on a promise of future work is not a finished run, whatever it did before.
  if (endsWithPromise(text)) return worked ? 'advanced' : 'plan_only';
  return 'completed';
}
/** A run's tool row, as the timeline stores it. */
interface ToolRow { kind: string; text: string; status?: string; data?: Record<string, unknown> }
/** A write the access level refused before it reached a tool (HTTP routes show it as `write_file (blocked)`). */
const BLOCKED_WRITE = /^(?:write_file|edit_file) \(blocked\)$/;
/**
 * #1275 (I-7): the file changes a run tried and what became of them, from the tool rows the runtime recorded (never from
 * the model's own words). `refusedAll` is true when it tried at least one and none of them saved anything.
 */
export function writeOutcome(items: readonly ToolRow[]): { attempts: number; saved: number; refusedAll: boolean; reason?: string } {
  let attempts = 0, saved = 0, reason: string | undefined;
  for (const item of items) {
    if (item.kind !== 'tool') continue;
    const type = String(item.data?.type ?? ''), label = [item.data?.command, item.data?.name, item.text.split('\n')[0]].find(value => typeof value === 'string' && value.trim()) as string | undefined;
    if (type !== 'fileChange' && !(type === 'commandExecution' && BLOCKED_WRITE.test((label ?? '').trim()))) continue;
    attempts++;
    if (type === 'fileChange' && item.status === 'completed') { saved++; continue; }
    const why = [item.data?.error, item.data?.output, item.data?.aggregatedOutput].find(value => typeof value === 'string' && value.trim()) as string | undefined;
    reason ??= why?.trim().replace(/\s+/g, ' ').replace(/[.\s]+$/, '').slice(0, 300) || undefined;
  }
  return { attempts, saved, refusedAll: attempts > 0 && saved === 0, ...(reason ? { reason } : {}) };
}
export type FailureKind ='transient' | 'limit' | 'permanent';
/** Temporary failures retry with backoff; a usage window waits for its reset instead of being retried every minute. */
export function failureKind(error?: string): FailureKind {
  const e = (error ?? '').toLowerCase();
  if (/usage limit|quota|weekly limit|session limit|resets? (in|at)|billing|insufficient/.test(e)) return 'limit';
  if (/rate.?limit|429|overload|temporar|timed? ?out|timeout|econnreset|econnrefused|enotfound|network|502|503|504|unavailable|stream (closed|ended)|socket hang up/.test(e)) return 'transient';
  return 'permanent';
}
/** Backoff before retry n (1-based): 30 s, 2 min, 5 min. */
export const retryDelayMs = (n: number): number => [30_000, 120_000, 300_000][Math.min(Math.max(n, 1), 3) - 1]!;
export const continuationPrompt = (kind: 'empty_response' | 'plan_only'): string => kind === 'empty_response'
  ? 'Your last turn ended without doing any work and without a reply. Continue the task now: take the next concrete step, then reply with what you did and what is left.'
  : 'Your last turn only described a plan. Do not stop at the plan: carry out the first step now, then reply with what you did and what is left.';
export const commentRequiredPrompt = 'Your last turn ended without a comment on this task. Reply now with a short comment: what you did, what changed, and what is left or blocked. Do not repeat the work.';

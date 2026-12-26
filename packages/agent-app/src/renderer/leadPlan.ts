/**
 * A plan from a project's lead, as the conversation shows it: which state it is in, and one row per ticket before and after a person applies it.
 * Pure, so it is unit tested. The rows before applying come from the operations the server holds, so what a person reads is what gets applied.
 */
import type {CoordinatorOp, CoordinatorProposal, HostedCapacity, ProjectTaskView} from '../shared/domains/projects-protocol';
import {currentEvidence} from '../shared/run-result.ts';

/**
 * writing: the lead is still typing it. cut: it stopped in the middle. waiting: complete, and the server has not listed it yet. old: complete, and the
 * server no longer lists it, so it can only be read.
 */
export type PlanState = 'writing' | 'cut' | 'waiting' | 'pending' | 'applied' | 'dismissed' | 'invalid' | 'old';
export function planState(p: {closed: boolean; running: boolean; proposal?: Pick<CoordinatorProposal, 'state'>; tickets: number; reread: boolean}): PlanState {
  // The tickets are the proof: they exist only when it was applied, also when the conversation could not record that.
  if (p.tickets) return 'applied';
  if (p.proposal) return p.proposal.state;
  if (!p.closed) return p.running ? 'writing' : 'cut';
  return p.running || !p.reread ? 'waiting' : 'old';
}

/** The tickets a plan became. Their request carries the plan's key. */
export const planTickets = (tasks: readonly ProjectTaskView[], key: string): ProjectTaskView[] =>
  tasks.filter(t => t.request?.id === `coordinator:${key}`).sort((a, b) => a.request!.position - b.request!.position);

export interface PlanRow { title: string; who: string; stage: string | null; after: string | null; check: boolean; ask: string | null; urgent: string | null }
const short = (s: string, n: number) => s.length > n ? `${s.slice(0, n - 1)}…` : s;
const list = (items: string[]) => items.length < 3 ? items.join(' and ') : `${items.slice(0, 2).join(', ')} and ${items.length - 2} more`;

/** One row per ticket the plan would create. `hosted`: workers do the tickets and the server picks who when the lead did not. */
export function planRows(ops: readonly CoordinatorOp[], {hosted, mine, name}: {hosted: boolean; mine: boolean; name: (ref: string) => string | null}): PlanRow[] {
  const own = new Map(ops.flatMap(op => op.op === 'create' && op.ref ? [[op.ref, `“${short(op.title, 60)}”`] as const] : []));
  return ops.flatMap(op => {
    if (op.op !== 'create') return [];
    const check = hosted && op.review === true, waits = [...(check ? ['every part above'] : []), ...(op.dependsOn ?? []).filter(ref => !check || !own.has(ref)).map(ref => own.get(ref) ?? name(ref) ?? ref)];
    return [{
      title: op.title, check, stage: op.stage ?? null, ask: op.acceptance?.trim() || null, urgent: op.priority === 0 ? 'Urgent' : op.priority === 1 ? 'High priority' : null,
      who: op.assignee && hosted ? op.assignee : op.owner === 'user' ? mine ? 'You' : 'Whoever applies the plan' : !hosted ? 'An agent' : check ? 'Someone who did none of the parts' : 'The worker with the least waiting',
      after: waits.length ? `Starts when ${list(waits)} ${waits.length > 1 ? 'are' : 'is'} approved` : null,
    }];
  });
}

const n = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
/** "3 tickets, 2 can start at the same time, 1 independent check". */
export function planSummary(rows: readonly PlanRow[], others: number, noun: string): string {
  const parts = rows.filter(r => !r.check), now = parts.filter(r => !r.after).length, checks = rows.length - parts.length;
  return [rows.length ? n(rows.length, noun) : '', now > 1 ? `${now} can start at the same time` : '', checks ? n(checks, 'independent check') : '', others ? n(others, 'other change') : ''].filter(Boolean).join(', ');
}

/** "Finding: PO-118 | ordered quantity = 50" as a person reads it: "PO-118: ordered quantity 50". Any other line is returned as it is. */
export const plainFinding = (line: string): string => {
  const m = /^Finding:\s*(.+?)\s*\|\s*(.+?)\s*=\s*(.+)$/.exec(line);
  return m ? `${m[1]}: ${m[2]} ${m[3]}` : line.replace(/^Finding:\s*/, '');
};

/** What a ticket handed in, shortest useful form: its findings, or else the first thing it reported. Lines the worker adds itself say nothing. */
export function handedIn(t: Pick<ProjectTaskView, 'evidence'>, max = 3): {lines: string[]; more: number} {
  const said = currentEvidence(t.evidence).map(e => e.replace(/\s+/g, ' ').trim()).filter(e => e && !/^The command exited normally\.$/.test(e));
  const found = said.filter(e => e.startsWith('Finding:')).map(plainFinding);
  const all = found.length ? found : said.slice(0, 1);
  return {lines: all.slice(0, max).map(l => short(l, 220)), more: Math.max(0, all.length - max)};
}

/** The one thing a person does next on a plan that was applied, or null when nobody has to do anything. */
export function nextStep(tickets: readonly ProjectTaskView[], broke: (t: ProjectTaskView) => boolean, capacity: Pick<HostedCapacity, 'runPaused' | 'budget'>, label: (t: ProjectTaskView) => string): {text: string; ticket: ProjectTaskView | null} | null {
  const open = tickets.filter(t => t.state !== 'verified' && t.state !== 'cancelled'), review = open.filter(t => t.state === 'review' || t.state === 'implemented');
  if (!open.length) return null;
  const failed = review.filter(broke), torn = review.filter(t => !broke(t) && t.conflicts?.length), ready = review.filter(t => !broke(t) && !t.conflicts?.length);
  if (torn.length) return {text: `${label(torn[0]!)} has findings that disagree. A person decides which one is right.`, ticket: torn[0]!};
  if (failed.length) return {text: `${failed.length === 1 ? `${label(failed[0]!)} did` : `${failed.length} tickets did`} not finish. A person sends ${failed.length === 1 ? 'it' : 'them'} back to try again.`, ticket: failed[0]!};
  if (ready.length) return {text: `${ready.length === 1 ? `${label(ready[0]!)} is` : `${ready.length} tickets are`} waiting for a person to check and approve.`, ticket: ready[0]!};
  if (capacity.budget?.reached) return {text: 'The monthly budget is used up. Nothing new starts until a person raises it.', ticket: null};
  if (capacity.runPaused) return {text: 'The project is paused. Nothing new starts until a person resumes it.', ticket: null};
  return null;
}

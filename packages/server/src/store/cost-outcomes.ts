import type { Pool } from 'pg';
import type { ProjectTaskView } from '../../../agent-app/src/shared/domains/projects-protocol.ts';

/**
 * Cost per ACCEPTED outcome for PostgreSQL projects.
 *
 * Inputs are two things the server already holds and a client cannot edit: the ticket's immutable revision history (who approved,
 * who sent it back, when) and the append-only usage rows that workers reported against the lease they ran under. A ticket is an
 * accepted outcome only when its newest revision is `verified` by a person's review decision; nothing a worker sends can change that.
 *
 * What is counted, per ticket:
 *   - accepted:  verified. ALL spend on it counts toward the outcome, including runs a reviewer sent back before the approval.
 *   - sent back: a reviewer asked for changes and no approval followed yet.
 *   - crashed:   a run was accepted by a worker and then went silent (needs input), or a run never completed and nothing followed.
 *   - open:      everything else (waiting, running, in review).
 * Spend is split by what happened to the run that incurred it: accepted, rejected (sent back), crashed, running, pending review.
 * Rejected and crashed spend is reported on its own line; it is never hidden inside the per-outcome figure, and the report gives both
 * the narrow figure (spend on accepted tickets / accepted) and the loaded one (all spend / accepted).
 *
 * Limits, stated in the report itself: the amounts are what the workers said they spent. The server bounds and stores them but has
 * no bill to compare them with, so they are not billing-verified. Runs whose worker never reported usage show up as zero spend
 * (`acceptedWithoutUsage` counts accepted tickets with no report at all). A crash before the first report loses that run's spend.
 */
export interface OutcomeLine {
  key: string; label: string; tickets: number; acceptedTickets: number; sentBackTickets: number; crashedTickets: number; openTickets: number;
  reworkRounds: number; acceptedAfterRework: number; acceptedWithoutUsage: number; reports: number;
  totalUsd: number; acceptedTicketsUsd: number; costPerAcceptedUsd: number | null; loadedCostPerAcceptedUsd: number | null;
  wastedUsd: number; rejectedUsd: number; crashedUsd: number; reworkUsd: number; pendingUsd: number; syntheticUsd: number;
  wallToAcceptedMs: { p50: number | null; p95: number | null };
}
export interface OutcomeReport { by: 'project' | 'person'; since: string | null; synthetic: boolean; basis: string; totals: OutcomeLine; lines: OutcomeLine[] }

const BASIS = 'Amounts are what was reported by workers (what they said they spent), bounded and stored by the server; they are not billing-verified. Accepted means a person approved the ticket in review.';
type Cls = 'accepted' | 'rejected' | 'crashed' | 'running' | 'pending';
const MARK = 'Changes requested:';

interface Acc { line: OutcomeLine; micro: { total: number; accepted: number; wasted: number; rejected: number; crashed: number; rework: number; pending: number; synthetic: number; acceptedTickets: number }; walls: number[] }
const blank = (key: string, label: string): Acc => ({ walls: [], micro: { total: 0, accepted: 0, wasted: 0, rejected: 0, crashed: 0, rework: 0, pending: 0, synthetic: 0, acceptedTickets: 0 },
  line: { key, label, tickets: 0, acceptedTickets: 0, sentBackTickets: 0, crashedTickets: 0, openTickets: 0, reworkRounds: 0, acceptedAfterRework: 0, acceptedWithoutUsage: 0, reports: 0,
    totalUsd: 0, acceptedTicketsUsd: 0, costPerAcceptedUsd: null, loadedCostPerAcceptedUsd: null, wastedUsd: 0, rejectedUsd: 0, crashedUsd: 0, reworkUsd: 0, pendingUsd: 0, syntheticUsd: 0,
    wallToAcceptedMs: { p50: null, p95: null } } });
const usd = (micro: number) => micro / 1_000_000;
/** Nearest-rank percentile. */
const percentile = (sorted: number[], p: number): number | null => sorted.length ? sorted[Math.min(sorted.length - 1, Math.ceil(p / 100 * sorted.length) - 1)]! : null;
function finish(a: Acc): OutcomeLine {
  const l = a.line, m = a.micro;
  l.totalUsd = usd(m.total); l.acceptedTicketsUsd = usd(m.acceptedTickets); l.wastedUsd = usd(m.rejected + m.crashed); l.rejectedUsd = usd(m.rejected); l.crashedUsd = usd(m.crashed);
  l.reworkUsd = usd(m.rework); l.pendingUsd = usd(m.pending); l.syntheticUsd = usd(m.synthetic);
  l.costPerAcceptedUsd = l.acceptedTickets ? usd(Math.round(m.acceptedTickets / l.acceptedTickets)) : null;
  l.loadedCostPerAcceptedUsd = l.acceptedTickets ? usd(Math.round(m.total / l.acceptedTickets)) : null;
  const walls = [...a.walls].sort((x, y) => x - y);
  l.wallToAcceptedMs = { p50: percentile(walls, 50), p95: percentile(walls, 95) };
  return l;
}

export async function costOutcomes(pool: Pick<Pool, 'query'>, options: { by: 'project' | 'person'; since?: string | null; project?: string }): Promise<OutcomeReport> {
  const since = options.since ?? null;
  // One after the other: the caller may hand over a single connection, which answers one query at a time.
  const tickets = await pool.query(`SELECT DISTINCT ON (project_id,task_id) project_id,task_id::text AS task_id,record FROM hosted_task_history WHERE ($1::text IS NULL OR project_id=$1) ORDER BY project_id,task_id,revision DESC`, [options.project ?? null]);
  const runs = await pool.query(`SELECT u.project_id,u.task_id::text AS task_id,u.cost_micro::text AS micro,u.synthetic,
        CASE WHEN c.revision IS NULL THEN CASE WHEN l.lease_id IS NOT NULL AND NOT l.completed AND l.expires_at>clock_timestamp() THEN 'running' ELSE 'crashed' END
             WHEN n.operation='project.tasks.setState' THEN 'rejected' WHEN n.operation='project.tasks.verify' THEN 'accepted' ELSE 'pending' END AS class
      FROM hosted_task_usage u
      LEFT JOIN hosted_task_history c ON c.org_id=u.org_id AND c.project_id=u.project_id AND c.task_id=u.task_id AND c.operation='project.tasks.dispatch'
        AND c.payload->>'action'='complete' AND c.payload->>'leaseId'=u.lease_id::text
      LEFT JOIN hosted_task_history n ON n.org_id=c.org_id AND n.project_id=c.project_id AND n.task_id=c.task_id AND n.revision=c.revision+1
      LEFT JOIN hosted_task_leases l ON l.lease_id=u.lease_id WHERE ($1::text IS NULL OR u.project_id=$1)`, [options.project ?? null]);
  const stuck = await pool.query(`SELECT project_id,task_id::text AS task_id FROM hosted_task_leases WHERE NOT completed AND ack_id IS NOT NULL AND expires_at<=clock_timestamp() AND ($1::text IS NULL OR project_id=$1)`, [options.project ?? null]);
  const stuckNow = new Set(stuck.rows.map(r => `${r.project_id}/${r.task_id}`));
  const spend = new Map<string, { micro: Record<Cls, number>; reports: number; synthetic: number }>();
  for (const r of runs.rows) {
    const key = `${r.project_id}/${r.task_id}`;
    const s = spend.get(key) ?? { micro: { accepted: 0, rejected: 0, crashed: 0, running: 0, pending: 0 }, reports: 0, synthetic: 0 };
    spend.set(key, s);
    const micro = Number(r.micro);
    s.micro[r.class as Cls] += micro; s.reports++; if (r.synthetic) s.synthetic += micro;
  }
  const groups = new Map<string, Acc>(), all = blank('total', 'Total');
  let synthetic = false;
  for (const row of tickets.rows) {
    const task = row.record as ProjectTaskView;
    if (since && task.updatedAt < since) continue;
    const key = `${row.project_id}/${row.task_id}`;
    const group = options.by === 'project' ? row.project_id as string : task.owner.kind === 'user' ? task.owner.id : 'unassigned';
    const acc = groups.get(group) ?? blank(group, group); groups.set(group, acc);
    const s = spend.get(key) ?? { micro: { accepted: 0, rejected: 0, crashed: 0, running: 0, pending: 0 }, reports: 0, synthetic: 0 };
    const rounds = task.evidence.filter(e => e.startsWith(MARK)).length;
    const accepted = task.state === 'verified' && !!task.verification;
    const crashed = !accepted && (stuckNow.has(key) || (task.state === 'todo' && rounds === 0 && s.micro.crashed > 0 && s.micro.running === 0));
    const total = s.micro.accepted + s.micro.rejected + s.micro.crashed + s.micro.running + s.micro.pending;
    if (s.synthetic) synthetic = true;
    for (const a of [acc, all]) {
      const l = a.line, m = a.micro;
      l.tickets++; l.reworkRounds += rounds; l.reports += s.reports;
      m.total += total; m.rejected += s.micro.rejected; m.crashed += s.micro.crashed; m.pending += s.micro.running + s.micro.pending; m.synthetic += s.synthetic;
      if (accepted) {
        l.acceptedTickets++; m.acceptedTickets += total; m.rework += s.micro.rejected + s.micro.crashed; if (rounds) l.acceptedAfterRework++; if (!s.reports) l.acceptedWithoutUsage++;
        const wall = Date.parse(task.verification!.verifiedAt) - Date.parse(task.createdAt);
        if (Number.isFinite(wall) && wall >= 0) a.walls.push(wall);
      } else if (crashed) l.crashedTickets++;
      else if (rounds) l.sentBackTickets++;
      else l.openTickets++;
    }
  }
  return { by: options.by, since, synthetic, basis: BASIS, totals: finish(all), lines: [...groups.values()].map(finish).sort((x, y) => y.totalUsd - x.totalUsd || x.key.localeCompare(y.key)) };
}

const money = (v: number | null) => v === null ? 'n/a' : `$${v.toFixed(4)}`;
const ms = (v: number | null) => v === null ? 'n/a' : v < 60_000 ? `${(v / 1000).toFixed(1)} s` : v < 3_600_000 ? `${(v / 60_000).toFixed(1)} min` : `${(v / 3_600_000).toFixed(1)} h`;
/** The human report: the label first, then one block per group. */
export function renderOutcomes(report: OutcomeReport): string {
  const block = (l: OutcomeLine) => [
    `${l.label}`,
    `  tickets ${l.tickets}: accepted ${l.acceptedTickets}, sent back ${l.sentBackTickets}, crashed or abandoned ${l.crashedTickets}, open ${l.openTickets}; rework rounds ${l.reworkRounds} (${l.acceptedAfterRework} accepted after rework)`,
    `  spend ${money(l.totalUsd)} in ${l.reports} reports: on accepted tickets ${money(l.acceptedTicketsUsd)}, wasted ${money(l.wastedUsd)} (rejected ${money(l.rejectedUsd)}, crashed ${money(l.crashedUsd)}), still pending ${money(l.pendingUsd)}`,
    `  cost per accepted outcome ${money(l.costPerAcceptedUsd)} (spend on accepted tickets / accepted); loaded ${money(l.loadedCostPerAcceptedUsd)} (all spend / accepted); rework inside accepted tickets ${money(l.reworkUsd)}`,
    `  wall time to accepted: p50 ${ms(l.wallToAcceptedMs.p50)}, p95 ${ms(l.wallToAcceptedMs.p95)}${l.acceptedWithoutUsage ? `; ${l.acceptedWithoutUsage} accepted without any usage report` : ''}`,
  ].join('\n');
  return [report.synthetic ? 'SYNTHETIC: part of this usage was reported by a fake or test worker. It is not a measurement of a real model bill.' : 'Usage is as reported by workers.',
    report.basis, `Period: ${report.since ? `since ${report.since}` : 'all time'}; grouped by ${report.by}.`, '', ...report.lines.map(block), '', block({ ...report.totals, label: 'TOTAL' })].join('\n');
}

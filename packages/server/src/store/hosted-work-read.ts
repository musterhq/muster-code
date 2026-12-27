import type { PoolClient } from 'pg';
import type { HostedCapacity } from '../../../agent-app/src/shared/domains/projects-protocol.ts';
import { CRASH_RUNS_MAX, PROJECT_DISPATCH_LIMIT } from './task-leases.ts';
import { budgetState } from './hosted-run-control.ts';
import { costOutcomes } from './cost-outcomes.ts';
import { LIVE_LOCAL_SQL } from './hosted-routing.ts';

// What a hosted project's board and chat say about its tickets: the receipts of what already happened (one ordinary activity line
// per saved revision, plus a lease that ran out) and the worker slots. Both are read from the tables the lease protocol writes;
// nothing here is stored separately, so the lines and the numbers cannot drift from the tickets.

type Scope = [string, string];

/**
 * One row per saved revision, and one per accepted lease that ran out without finishing. `at` is the ISO time the change happened
 * (a lease's own expiry for the second kind), in the format the revisions carry, so both sort and page together.
 * A claim or an accept saves no revision and has no timestamp of its own: it is shown as live state, not as a line.
 */
export const FEED_SQL = `
  SELECT 'task:'||h.ordinal AS rid, 'user:'||h.actor AS who, h.operation, h.task_id::text AS task_id, h.record->>'updatedAt' AS at,
    h.record->>'title' AS title, CASE WHEN h.operation='project.tasks.dispatch' THEN 'runs' ELSE 'tasks' END AS cat,
    h.payload->>'action' AS action, h.payload->>'reason' AS reason, w.name AS worker, COALESCE(u.display_name,u.username) AS person,
    (SELECT sum(x.cost_micro) FROM hosted_task_usage x WHERE x.org_id=h.org_id AND x.project_id=h.project_id AND x.task_id=h.task_id AND x.revision=h.revision-1) AS cost_micro
  FROM hosted_task_history h LEFT JOIN hosted_workers w ON w.service_user_id=h.actor LEFT JOIN users u ON u.id=h.actor
  WHERE h.org_id=$1 AND h.project_id=$2
  UNION ALL
  SELECT 'lease:'||l.lease_id, 'user:'||l.actor, 'lease.expired', l.task_id::text,
    to_char(l.expires_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), h.record->>'title', 'runs', NULL, NULL, w.name, NULL, NULL
  FROM hosted_task_leases l
  JOIN hosted_task_history h ON h.org_id=l.org_id AND h.project_id=l.project_id AND h.task_id=l.task_id AND h.revision=l.revision
  LEFT JOIN hosted_workers w ON w.service_user_id=l.actor
  WHERE l.org_id=$1 AND l.project_id=$2 AND NOT l.completed AND l.ack_id IS NOT NULL AND l.expires_at<=clock_timestamp()
  UNION ALL
  SELECT 'retry:'||t.lease_id, 'user:'||t.actor, 'lease.retried', t.task_id::text, to_char(t.at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    h.record->>'title', 'runs', t.attempt::text, t.reason, w.name, NULL, NULL
  FROM hosted_task_retries t
  JOIN hosted_task_history h ON h.org_id=t.org_id AND h.project_id=t.project_id AND h.task_id=t.task_id AND h.revision=t.revision
  LEFT JOIN hosted_workers w ON w.service_user_id=t.actor
  WHERE t.org_id=$1 AND t.project_id=$2
  UNION ALL
  SELECT 'run:'||e.id, 'user:'||e.actor, 'run.'||e.action, NULL::text, to_char(e.at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), NULL::text, 'runs',
    COALESCE(e.detail->>'count', e.detail->>'route'), e.detail->>'inFlight', NULL::text, COALESCE(u.display_name,u.username), NULL
  FROM hosted_task_run_events e LEFT JOIN users u ON u.id=e.actor
  -- A one-ticket cancel or restart is shown by the ticket's own revision; its run event is only the request id's receipt.
  WHERE e.org_id=$1 AND e.project_id=$2 AND e.detail->>'taskId' IS NULL
  UNION ALL
  -- A worker took a ticket over from its owner because of the project's route (hosted-routing.ts).
  SELECT 'move:'||m.lease_id, 'user:'||m.actor, 'lease.moved', m.task_id::text, to_char(m.at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    h.record->>'title', 'runs', NULL::text, m.reason, w.name, NULL, NULL
  FROM hosted_task_moves m
  JOIN hosted_task_history h ON h.org_id=m.org_id AND h.project_id=m.project_id AND h.task_id=m.task_id AND h.revision=m.revision
  LEFT JOIN hosted_workers w ON w.service_user_id=m.actor
  WHERE m.org_id=$1 AND m.project_id=$2
  UNION ALL
  SELECT 'dup:'||d.request_id, 'user:'||d.actor, 'request.duplicate', d.task_id::text, to_char(d.last_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    (SELECT h.record->>'title' FROM hosted_task_history h WHERE h.org_id=d.org_id AND h.project_id=d.project_id AND h.task_id=d.task_id ORDER BY h.revision DESC LIMIT 1),
    'runs', d.times::text, NULL::text, w.name, NULL, NULL
  FROM hosted_task_duplicates d LEFT JOIN hosted_workers w ON w.service_user_id=d.actor
  WHERE d.org_id=$1 AND d.project_id=$2`;

export interface FeedRow { operation: string; title: string; action: string | null; reason: string | null; worker: string | null; person: string | null; cost_micro: string | number | null }

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
const dollars = (micro: string | number) => `$${(Number(micro) / 1_000_000).toFixed(4)}`;

const ROUTE_WORDS: Record<string, string> = { 'local-only': 'office computers only', hybrid: 'office computers first, the cloud when none is online', 'cloud-only': 'cloud computers only' };

/** The activity line for one row: the fact first, the ticket after it. */
export function receiptLine(r: FeedRow): string {
  const who = r.worker ?? r.person ?? 'a worker';
  switch (r.operation) {
    case 'project.tasks.add': case 'project.tasks.create': return `Created: ${r.title}`;
    case 'project.tasks.edit': return `Edited: ${r.title}`;
    case 'project.tasks.addEvidence': return `Evidence added: ${r.title}`;
    case 'project.tasks.verify': return `Approved by ${r.person ?? 'a reviewer'} (independent reviewer): ${r.title}`;
    case 'project.tasks.setState': return `Sent back by ${r.person ?? 'a reviewer'}: ${r.title}${r.reason ? ` · ${r.reason}` : ''}`;
    case 'project.tasks.dispatch': return r.action === 'complete' ? `Completed by ${who}: ${r.title}${r.cost_micro === null ? '' : ` · cost ${dollars(r.cost_micro)}`}` : r.title;
    case 'project.tasks.cancel': return r.action === 'cancel-one'
      ? `Cancelled by ${r.person ?? 'the project owner'}: ${r.title}${r.reason === 'running' ? ', while a worker was running it; anything it sends now is refused' : ''}` : `Cancelled: ${r.title}`;
    case 'project.tasks.restart': return r.action === 'restart-one' ? `Restarted by ${r.person ?? 'the project owner'}: ${r.title} is back on the board` : `Back on the board: ${r.title}`;
    case 'project.tasks.fanOut': return `Created from a request: ${r.title}`;
    case 'run.paused': return `Paused by ${r.person ?? 'the project owner'}: no new ticket starts; work a worker already holds finishes or its lease runs out`;
    case 'run.resumed': return `Resumed by ${r.person ?? 'the project owner'}: workers claim tickets again`;
    case 'run.cancelled': return `Cancelled by ${r.person ?? 'the project owner'}: ${plural(Number(r.action ?? 0), 'open ticket')} stopped${Number(r.reason ?? 0) ? `, ${Number(r.reason)} of them while a worker was running ${Number(r.reason) === 1 ? 'it; anything it sends now is refused' : 'them; anything they send now is refused'}` : ''}`;
    case 'run.restarted': return `Restarted by ${r.person ?? 'the project owner'}: ${plural(Number(r.action ?? 0), 'cancelled ticket')} back on the board and workers claim again`;
    case 'run.routed': return `Where work runs set by ${r.person ?? 'the project owner'}: ${ROUTE_WORDS[r.action ?? ''] ?? r.action}`;
    case 'lease.moved': return `${r.worker ?? 'A worker'} claimed ${r.title}: ${r.reason}`;
    case 'request.duplicate': return `Duplicate request ignored: ${r.title ?? 'a ticket'} · same request ID as one already recorded${Number(r.action ?? 1) > 1 ? `, sent ${r.action} times` : ''} · $0 extra`;
    case 'lease.retried': return `Retried automatically (run ${r.action} of ${CRASH_RUNS_MAX}): ${r.worker ?? 'the worker'} stopped reporting; ${r.title}`;
    case 'lease.expired': return `Worker lost, lease expired, completed work kept: ${r.worker ?? 'the worker'} stopped reporting; it is retried automatically up to 3 attempts, then it needs a person: ${r.title}`;
    default: return r.title;
  }
}

/** The newest `limit` lines of the project's feed, with `truncated` when there are more. */
export async function hostedFeed(db: PoolClient, scope: Scope, limit: number) {
  const rows = (await db.query(`SELECT * FROM (${FEED_SQL}) f ORDER BY at COLLATE "C" DESC, rid COLLATE "C" DESC LIMIT $3`, [...scope, limit + 1])).rows;
  return { truncated: rows.length > limit, items: rows.slice(0, limit).map(r => ({
    id: r.rid as string, projectId: scope[1], actor: r.who as string, kind: r.operation as string, summary: receiptLine(r), refId: r.task_id as string | null, createdAt: r.at as string })) };
}

const HISTORY_TICKETS = 50;
const median = (values: number[]): number | null => {
  if (!values.length) return null;
  const v = [...values].sort((x, y) => x - y), mid = v.length >> 1;
  return v.length % 2 ? v[mid]! : (v[mid - 1]! + v[mid]!) / 2;
};

/** Worker slots for a project. A worker counts only while it is neither revoked nor past its expiry; a paused one holds no slots. */
export async function hostedCapacity(db: PoolClient, scope: Scope): Promise<HostedCapacity> {
  const workers = (await db.query(`SELECT id,service_user_id,name,status,max_active,last_seen,location FROM hosted_workers
    WHERE org_id=$1 AND $2=ANY(project_ids) AND revoked_at IS NULL AND expires_at>clock_timestamp() ORDER BY name,id`, scope)).rows;
  const leases = (await db.query(`SELECT l.task_id::text AS task_id, h.record->>'title' AS title, w.name AS worker, l.ack_id IS NOT NULL AS accepted, l.expires_at,
      l.expires_at<=clock_timestamp() AS expired
    FROM hosted_task_leases l
    JOIN hosted_task_history h ON h.org_id=l.org_id AND h.project_id=l.project_id AND h.task_id=l.task_id AND h.revision=l.revision
    LEFT JOIN hosted_workers w ON w.service_user_id=l.actor
    WHERE l.org_id=$1 AND l.project_id=$2 AND NOT l.completed AND (l.expires_at>clock_timestamp() OR l.ack_id IS NOT NULL)
    ORDER BY l.expires_at,l.task_id`, scope)).rows;
  // The same test the worker's claim applies: a todo ticket owned by a worker, every dependency verified, no lease that is still held or needs a person.
  const waiting = (await db.query(`SELECT count(*)::int AS n FROM hosted_task_latest l
    LEFT JOIN hosted_task_leases s ON s.org_id=l.org_id AND s.project_id=l.project_id AND s.task_id=l.task_id
    WHERE l.org_id=$1 AND l.project_id=$2 AND l.state='todo' AND l.owner_id IN (SELECT service_user_id FROM hosted_workers WHERE org_id=$1)
      AND NOT EXISTS (SELECT 1 FROM unnest(l.deps) d WHERE NOT EXISTS (SELECT 1 FROM hosted_task_latest v
        WHERE v.org_id=l.org_id AND v.project_id=l.project_id AND v.task_id=d::uuid AND v.state='verified'))
      AND (s.task_id IS NULL OR s.completed OR (s.ack_id IS NULL AND s.expires_at<=clock_timestamp()))`, scope)).rows[0].n as number;
  const spent = (await db.query('SELECT COALESCE(sum(cost_micro),0)::bigint AS micro, COALESCE(bool_or(synthetic),false) AS synthetic FROM hosted_task_usage WHERE org_id=$1 AND project_id=$2', scope)).rows[0];
  const flags = (await db.query(`SELECT hp.paused,hp.run_paused,hp.route,${LIVE_LOCAL_SQL('hp.org_id', 'hp.project_id')} AS live_local FROM hosted_task_projects hp WHERE hp.org_id=$1 AND hp.project_id=$2`, scope)).rows[0];
  const route = (flags?.route ?? 'hybrid') as NonNullable<HostedCapacity['route']>;
  const runPaused = flags?.run_paused === true, paused = flags?.paused === true || runPaused;
  const budget = await budgetState(db, scope);
  const accepted = await costOutcomes(db, { by: 'project', project: scope[1] });
  // What "Compare execution plans" estimates from: each ticket's latest run that a worker finished (its usage summed per lease), newest 50 tickets.
  const runs = (await db.query(`SELECT ms, micro FROM (
      SELECT DISTINCT ON (c.task_id) c.ordinal, (SELECT sum(u.duration_ms) FROM hosted_task_usage u WHERE u.org_id=c.org_id AND u.project_id=c.project_id AND u.task_id=c.task_id AND u.lease_id::text=c.payload->>'leaseId')::float8 AS ms,
        (SELECT sum(u.cost_micro) FROM hosted_task_usage u WHERE u.org_id=c.org_id AND u.project_id=c.project_id AND u.task_id=c.task_id AND u.lease_id::text=c.payload->>'leaseId')::float8 AS micro
      FROM hosted_task_history c WHERE c.org_id=$1 AND c.project_id=$2 AND c.operation='project.tasks.dispatch' AND c.payload->>'action'='complete'
      ORDER BY c.task_id, c.ordinal DESC) t WHERE ms IS NOT NULL ORDER BY ordinal DESC LIMIT ${HISTORY_TICKETS}`, scope)).rows;
  // Only workers the route lets claim hold slots (on a hybrid project both kinds do: the cloud is the failover).
  const live = workers.filter(w => w.status === 'active' && (route === 'local-only' ? w.location === 'local' : route === 'cloud-only' ? w.location === 'cloud' : true));
  const workerSlots = live.reduce((sum, w) => sum + (w.max_active as number), 0);
  const limit = Math.min(PROJECT_DISPATCH_LIMIT, workerSlots);
  const running = leases.filter(l => !l.expired);
  const inUse = running.length;
  return {
    limit, projectLimit: PROJECT_DISPATCH_LIMIT, workerSlots, inUse,
    workers: workers.map(w => ({ id: w.id as string, serviceUserId: w.service_user_id as string, name: w.name as string, paused: w.status !== 'active', maxActive: w.max_active as number, lastSeen: w.last_seen ? (w.last_seen as Date).toISOString() : null, location: w.location as 'local' | 'cloud' })),
    route,
    running: running.map(l => ({ taskId: l.task_id as string, title: l.title as string, worker: l.worker as string | null, accepted: l.accepted as boolean, expiresAt: (l.expires_at as Date).toISOString() })),
    lost: leases.filter(l => l.expired).map(l => ({ taskId: l.task_id as string, title: l.title as string, worker: l.worker as string | null, expiredAt: (l.expires_at as Date).toISOString() })),
    waiting, paused, runPaused, cost: { usd: Number(spent.micro) / 1_000_000, synthetic: spent.synthetic === true }, budget,
    outcome: { accepted: accepted.totals.acceptedTickets, costPerAcceptedUsd: accepted.totals.costPerAcceptedUsd, loadedCostPerAcceptedUsd: accepted.totals.loadedCostPerAcceptedUsd,
      wastedUsd: accepted.totals.wastedUsd, pendingUsd: accepted.totals.pendingUsd, sentBackTickets: accepted.totals.sentBackTickets, crashedTickets: accepted.totals.crashedTickets },
    history: { tickets: runs.length, medianRunMs: median(runs.map(r => Number(r.ms))), medianRunUsd: (m => m === null ? null : m / 1_000_000)(median(runs.map(r => Number(r.micro)))) },
    waitingFor: waiting === 0 ? null : paused ? 'paused' : budget.reached ? 'budget' : route === 'local-only' && flags?.live_local !== true ? 'local-machine'
      : route === 'cloud-only' && workerSlots === 0 ? 'cloud-machine' : workerSlots === 0 ? 'no-worker' : inUse >= limit ? 'capacity' : 'worker',
  };
}

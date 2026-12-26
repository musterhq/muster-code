import type { Pool, PoolClient } from 'pg';
import type { ProjectActivity } from '../../../agent-app/src/shared/protocol.ts';
import type { ProjectStats, ProjectTaskView } from '../../../agent-app/src/shared/domains/projects-protocol.ts';
import type { ProjectEventsPage } from '../../../agent-app/src/shared/project-events.ts';
import { PolicyError } from '../policy.ts';

/**
 * The read side of a PostgreSQL-owned (hosted) project, shaped exactly like what the desktop runtime answers for a project it owns,
 * so a dashboard, a change feed and an export are one model whoever stores the tickets. Everything here is derived from the immutable
 * history (hosted_task_history) and the derived latest/lease tables; nothing is written, and nothing here decides who may read:
 * HostedTasks.run() checks the grant inside the same transaction first, and the aggregate reads take project ids the caller has
 * already narrowed to what the person may see.
 */

/** Which decisions already reached the audit chain, so a retry after a lost write adds the entry and a replay of a trailed one adds nothing. */
export const readSchema = `
CREATE TABLE IF NOT EXISTS hosted_task_audited (
  org_id uuid NOT NULL, project_id text NOT NULL, task_id uuid NOT NULL, revision integer NOT NULL,
  at timestamptz NOT NULL DEFAULT clock_timestamp(), PRIMARY KEY(org_id,project_id,task_id,revision)
);`;

/** What the sink hears after a hosted write commits. It is how the server audits a decision and tells connected clients. */
export interface HostedSink {
  /** A human accepted or sent back a ticket. Called once per decision, never for a replay. A rejection makes the command fail, so it is retried. */
  decision?(d: { projectId: string; taskId: string; revision: number; actor: string; decision: 'approved' | 'changes_requested' }): Promise<void>;
  /** A person paused, resumed, cancelled or restarted a project's work (not called when nothing changed). Written to the audit chain; a failure is reported to the caller. */
  control?(c: { projectId: string; actor: string; action: 'pause' | 'resume' | 'cancel' | 'restart' | 'route'; cancelled: number; inFlight: number; restarted: number; taskId?: string; route?: string }): Promise<void>;
  /** An owner or administrator applied a proposal from the project conversation. Called once per proposal that made or changed tickets; a rejection makes the command fail, so it is retried. Ids and counts only. */
  proposal?(p: { projectId: string; actor: string; key: string; created: number; changed: number; decisions: number; goal: boolean }): Promise<void>;
  /** A ticket changed, or its lease did. Called after commit, and not for a refused write or a replay of a saved revision. */
  changed?(c: { projectId: string; taskId: string }): void;
}

/** The stats state of a ticket: an accepted lease makes it running, or needs-input once the lease went quiet (the same rule the ticket view applies). */
const STATE = `CASE WHEN le.ack_id IS NOT NULL THEN CASE WHEN le.expires_at<=clock_timestamp() THEN 'needs-input' ELSE 'running' END ELSE l.state END`;
const LIVE = `FROM hosted_task_latest l
  JOIN hosted_task_projects p ON p.org_id=l.org_id AND p.project_id=l.project_id AND NOT p.paused
  LEFT JOIN hosted_task_leases le ON le.org_id=l.org_id AND le.project_id=l.project_id AND le.task_id=l.task_id AND NOT le.completed`;

export interface StatsInput { projectIds: readonly string[] | null; days: number; utcOffsetMinutes: number; activityLimit: number }

/** Dashboard aggregates for the given hosted projects (every active one when `projectIds` is null), in the runtime's ProjectStats shape. */
export async function hostedStats(pool: Pool, i: StatsInput): Promise<Omit<ProjectStats, 'activity'> & { activity: (ProjectActivity & { projectId: string })[] }> {
  const ids = i.projectIds ? [...i.projectIds] : null;
  if (ids && !ids.length) return { states: {}, byDay: [], runsByDay: [], activity: [] };
  const scope = 'AND ($1::text[] IS NULL OR l.project_id=ANY($1::text[]))';
  const since = new Date(Date.now() - i.days * 86_400_000).toISOString();
  const states: ProjectStats['states'] = {};
  for (const r of (await pool.query(`SELECT ${STATE} AS state, count(*)::int AS n ${LIVE} WHERE true ${scope} GROUP BY 1`, [ids])).rows) states[r.state as keyof typeof states] = r.n;
  // The day is the person's local day: the record's own UTC timestamp shifted by their offset.
  const day = (col: string) => `to_char(((${col})::timestamptz AT TIME ZONE 'UTC') + make_interval(mins=>$3), 'YYYY-MM-DD')`;
  const byDay = (await pool.query(`SELECT ${day(`h.record->>'updatedAt'`)} AS day, ${STATE} AS state, count(*)::int AS n ${LIVE}
    JOIN hosted_task_history h ON h.org_id=l.org_id AND h.project_id=l.project_id AND h.task_id=l.task_id AND h.revision=l.revision
    WHERE (h.record->>'updatedAt')::timestamptz>=$2::timestamptz ${scope} GROUP BY 1,2 ORDER BY 1`, [ids, since, i.utcOffsetMinutes])).rows
    .map(r => ({ day: r.day as string, state: r.state as never, count: r.n as number }));
  // A worker's claim and accept are not revisions, so a run is counted when it finishes: the ticket moved to review under its lease.
  const runsByDay = (await pool.query(`SELECT ${day(`h.record->>'updatedAt'`)} AS day, count(*)::int AS n
    FROM hosted_task_history h JOIN hosted_task_projects p ON p.org_id=h.org_id AND p.project_id=h.project_id AND NOT p.paused
    WHERE h.operation='project.tasks.dispatch' AND (h.record->>'updatedAt')::timestamptz>=$2::timestamptz
      AND ($1::text[] IS NULL OR h.project_id=ANY($1::text[])) GROUP BY 1 ORDER BY 1`, [ids, since, i.utcOffsetMinutes])).rows
    .map(r => ({ day: r.day as string, status: 'completed' as const, count: r.n as number }));
  const limit = Math.max(1, Math.min(50, i.activityLimit));
  const activity = (await pool.query(`SELECT h.project_id, h.ordinal, h.actor, h.operation, h.task_id, h.record->>'updatedAt' AS at, h.record->>'title' AS title
    FROM hosted_task_history h JOIN hosted_task_projects p ON p.org_id=h.org_id AND p.project_id=h.project_id AND NOT p.paused
    WHERE $1::text[] IS NULL OR h.project_id=ANY($1::text[]) ORDER BY h.ordinal DESC LIMIT $2`, [ids, limit])).rows
    .map(r => ({ id: `task:${r.ordinal}`, projectId: r.project_id as string, actor: `user:${r.actor}`, kind: r.operation as string, summary: r.title as string, refId: r.task_id as string, createdAt: r.at as string }));
  return { states, byDay, runsByDay, activity: activity as never };
}

/** Adds several stats answers together (runtime-owned projects and hosted ones) into the one the dashboard draws. */
export function mergeStats(parts: ProjectStats[], activityLimit: number): ProjectStats {
  const states: ProjectStats['states'] = {};
  const byDay = new Map<string, ProjectStats['byDay'][number]>(), runs = new Map<string, ProjectStats['runsByDay'][number]>();
  for (const p of parts) {
    for (const [k, n] of Object.entries(p.states)) states[k as keyof typeof states] = (states[k as keyof typeof states] ?? 0) + (n ?? 0);
    for (const r of p.byDay) { const k = `${r.day}|${r.state}`, at = byDay.get(k); byDay.set(k, { ...r, count: r.count + (at?.count ?? 0) }); }
    for (const r of p.runsByDay) { const k = `${r.day}|${r.status}`, at = runs.get(k); runs.set(k, { ...r, count: r.count + (at?.count ?? 0) }); }
  }
  const by = <T extends { day: string }>(a: T, b: T) => a.day.localeCompare(b.day);
  const activity = parts.flatMap(p => p.activity).sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id)).slice(0, Math.max(1, Math.min(50, activityLimit)));
  return { states, byDay: [...byDay.values()].sort(by), runsByDay: [...runs.values()].sort(by), activity };
}

/**
 * The change feed of one hosted project, in the runtime feed's shape. A sequence number is a revision's place in the project's own
 * history (1, 2, 3, ...), so it is dense and stable because the history is append-only. Nothing is ever trimmed, so a cursor is behind
 * the window only if it is ahead of the server.
 */
export async function hostedEvents(db: PoolClient, scope: [string, string], after: number, limit: number): Promise<ProjectEventsPage> {
  if (!Number.isSafeInteger(after) || after < 0 || !Number.isSafeInteger(limit) || limit < 1) throw new PolicyError('Invalid event cursor.', 400, 'bad-input');
  const size = Math.min(200, limit);
  const latest = Number((await db.query('SELECT count(*) AS n FROM hosted_task_history WHERE org_id=$1 AND project_id=$2', scope)).rows[0].n);
  if (after > latest) return { events: [], latest, reset: true, more: false };
  const rows = (await db.query(`SELECT seq, task_id, at FROM (SELECT row_number() OVER (ORDER BY ordinal) AS seq, task_id, record->>'updatedAt' AS at
    FROM hosted_task_history WHERE org_id=$1 AND project_id=$2) h WHERE seq>$3 ORDER BY seq LIMIT $4`, [...scope, after, size])).rows;
  const events = rows.map(r => ({ seq: Number(r.seq), projectId: scope[1], taskId: r.task_id as string, at: r.at as string }));
  return { events, latest, reset: false, more: events.length > 0 && events.at(-1)!.seq < latest };
}

/** Every ticket of a hosted project, newest revision, in ticket order: the `tasks` half of an export. */
export async function hostedTickets(db: PoolClient, scope: [string, string]): Promise<{ items: ProjectTaskView[]; truncated: boolean }> {
  const rows = await db.query(`SELECT record FROM (SELECT DISTINCT ON (task_id) record FROM hosted_task_history WHERE org_id=$1 AND project_id=$2
    ORDER BY task_id,revision DESC) latest ORDER BY (record->>'seq')::int`, scope);
  return { items: rows.rows.map(r => r.record as ProjectTaskView), truncated: false };
}

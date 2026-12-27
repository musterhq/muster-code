import type { PoolClient } from 'pg';
import { PolicyError } from '../policy.ts';

// Where a hosted project's work runs. Every worker is an office computer (`local`: a machine the organisation approved) or a cloud computer
// (`cloud`), set by an administrator when it is created. Every hosted project has a route:
//   local-only  only office computers claim its tickets;
//   hybrid      office computers first; a cloud computer claims only while no office computer on the project has been seen within the
//               liveness window (failover), and that claim's receipt says so;
//   cloud-only  only cloud computers claim its tickets.
// The rule is part of the claim query and of the lease code, so it holds for every worker and every server process. A ticket is owned by one
// worker; when the route keeps that worker off the project (or, on a hybrid project, it is offline), a worker of the other kind may take the
// ticket over. A worker never takes over from one of its own kind: that is an ordinary reassignment, made by a person.

export const routeSchema = `
-- Additive: an existing worker is an office computer and an existing project is hybrid.
ALTER TABLE hosted_workers ADD COLUMN IF NOT EXISTS location text NOT NULL DEFAULT 'local' CHECK(location IN ('local','cloud'));
ALTER TABLE hosted_task_projects ADD COLUMN IF NOT EXISTS route text NOT NULL DEFAULT 'hybrid' CHECK(route IN ('local-only','hybrid','cloud-only'));
-- Each claim of a ticket by a worker other than its owner, kept for the ticket's activity (one row per lease).
CREATE TABLE IF NOT EXISTS hosted_task_moves (
  org_id uuid NOT NULL, project_id text NOT NULL, task_id uuid NOT NULL, revision integer NOT NULL, lease_id uuid NOT NULL,
  actor text NOT NULL, owner_id text NOT NULL, reason text NOT NULL, at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(org_id,project_id,task_id,lease_id)
);
-- A project's route change is a run event like pause and resume.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='hosted_task_run_events_action_check' AND pg_get_constraintdef(oid) LIKE '%routed%') THEN
    ALTER TABLE hosted_task_run_events DROP CONSTRAINT IF EXISTS hosted_task_run_events_action_check;
    ALTER TABLE hosted_task_run_events ADD CONSTRAINT hosted_task_run_events_action_check CHECK(action IN ('paused','resumed','cancelled','restarted','routed'));
  END IF;
END $$;`;

export const ROUTES = ['local-only', 'hybrid', 'cloud-only'] as const;
export type ProjectRoute = typeof ROUTES[number];
export const LOCATIONS = ['local', 'cloud'] as const;
export type WorkerLocation = typeof LOCATIONS[number];

/**
 * An office computer counts as online when the server heard from it within this many seconds. A running worker calls in at least every few
 * seconds (claims while idle, heartbeats while working) and the server records it at most every 10 seconds, so 30 leaves room for both.
 */
export const WORKER_LIVE_SECONDS = 30;

/** `w` (a hosted_workers alias) may work on project `p` right now: not paused, revoked or expired, and scoped to it. */
export const USABLE_SQL = (w: string, p: string) =>
  `(${w}.status='active' AND ${w}.revoked_at IS NULL AND ${w}.expires_at>clock_timestamp() AND ${p}=ANY(${w}.project_ids) AND 'dispatch'=ANY(${w}.capabilities))`;
/** Some office computer that may work on project `p` of organisation `org` was heard from within the liveness window. */
export const LIVE_LOCAL_SQL = (org: string, p: string) => `EXISTS (SELECT 1 FROM hosted_workers lw WHERE lw.org_id=${org} AND lw.location='local'
  AND ${USABLE_SQL('lw', p)} AND lw.last_seen>clock_timestamp()-interval '${WORKER_LIVE_SECONDS} seconds')`;
/** A worker at `location` (an SQL expression) may claim on the project whose hosted_task_projects row is `hp`. */
export const ROUTE_ALLOWS_SQL = (location: string, hp: string) => `(CASE ${hp}.route WHEN 'local-only' THEN ${location}='local' WHEN 'cloud-only' THEN ${location}='cloud'
  ELSE ${location}='local' OR NOT ${LIVE_LOCAL_SQL(`${hp}.org_id`, `${hp}.project_id`)} END)`;

/** The words a moved claim's receipt carries: what happened, then why. */
export function moveReason(route: ProjectRoute, to: WorkerLocation): string {
  if (to === 'cloud') return route === 'cloud-only' ? 'moved to the cloud: this project runs on cloud computers only' : 'moved to the cloud: no office computer online';
  return route === 'local-only' ? 'moved to an office computer: this project stays on local machines' : 'moved to an office computer: this project prefers office computers';
}

/**
 * Checked in the lease code for a worker's claim, under the project lock: may this worker claim this ticket here? Returns null for its own
 * ticket, the receipt reason when it takes the ticket over from a worker of the other kind, and refuses otherwise (409 when the route keeps
 * this worker off the project, 403 when the ticket is someone else's).
 */
export async function routeClaim(db: PoolClient, scope: [string, string], workerId: string, owner: string | null, actor: string): Promise<string | null> {
  const row = (await db.query(`SELECT w.location, hp.route, ${ROUTE_ALLOWS_SQL('w.location', 'hp')} AS may,
      (SELECT o.location FROM hosted_workers o WHERE o.org_id=hp.org_id AND o.service_user_id=$4 AND ${USABLE_SQL('o', 'hp.project_id')}) AS owner_location
    FROM hosted_workers w JOIN hosted_task_projects hp ON hp.org_id=$1 AND hp.project_id=$2 WHERE w.id=$3`, [...scope, workerId, owner])).rows[0];
  if (!row) throw new PolicyError('Worker credential is not valid.', 401, 'auth');
  const own = owner === actor;
  if (!own && (!row.owner_location || row.owner_location === row.location)) throw new PolicyError('Only the assignee may claim work.', 403, 'forbidden');
  if (!row.may) throw new PolicyError(row.route === 'hybrid' ? 'An office computer is online for this project; it runs the work.' : `This project runs on ${row.route === 'local-only' ? 'office' : 'cloud'} computers only.`, 409, 'conflict');
  return own ? null : moveReason(row.route as ProjectRoute, row.location as WorkerLocation);
}

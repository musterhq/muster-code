import type { Pool, PoolClient } from 'pg';
import { LEGACY_STATUS, type ProjectTaskView, type RunControlResult } from '../../../agent-app/src/shared/domains/projects-protocol.ts';
import { PolicyError } from '../policy.ts';
import { isPerson, type Principal } from '../auth/accounts.ts';
import { ROUTES, type ProjectRoute } from './hosted-routing.ts';

// Who may stop and start a project's work, what it cost against the budget, and the requests that arrived twice.
//
// A project's work is "running" unless a person paused it. Pausing stops workers claiming anything new (a ticket a worker already holds
// finishes or its lease runs out; nothing is killed). Cancelling pauses and moves every open ticket to Cancelled, including one a worker is working on:
// that lease is fenced (closed and past its expiry), so the worker's next heartbeat, cost report or result is refused and costs nothing; the receipt
// says how many were running. Restarting moves the cancelled tickets back to To do and resumes. All four are
// owner commands (the project's owner, or an administrator of the server), are refused for workers and for anything but a person's session,
// and each leaves one receipt row that shows in the project's activity. The same request id sent twice does nothing the second time.
//
// A monthly budget is a limit on what workers reported spending on the project since the first of the month (UTC). When it is reached no
// new ticket is claimed: the check is in the claim query itself, so it holds for every worker and every server process.

export const runControlSchema = `
ALTER TABLE hosted_task_projects ADD COLUMN IF NOT EXISTS run_paused boolean NOT NULL DEFAULT false;
ALTER TABLE hosted_task_projects ADD COLUMN IF NOT EXISTS budget_micro bigint CHECK(budget_micro IS NULL OR budget_micro >= 0);
CREATE TABLE IF NOT EXISTS hosted_task_run_events (
  id bigserial PRIMARY KEY, org_id uuid NOT NULL, project_id text NOT NULL, actor text NOT NULL, request_id text NOT NULL,
  action text NOT NULL CHECK(action IN ('paused','resumed','cancelled','restarted','routed')), detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(org_id,project_id,actor,request_id)
);
CREATE INDEX IF NOT EXISTS hosted_task_run_events_project ON hosted_task_run_events(org_id,project_id,id DESC);
-- A request id seen again after it was recorded: it changed nothing and cost nothing. One row per request id, counting how often it came back.
CREATE TABLE IF NOT EXISTS hosted_task_duplicates (
  org_id uuid NOT NULL, project_id text NOT NULL, actor text NOT NULL, request_id text NOT NULL, task_id uuid NOT NULL, operation text NOT NULL,
  times integer NOT NULL DEFAULT 1, first_at timestamptz NOT NULL DEFAULT clock_timestamp(), last_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(org_id,project_id,actor,request_id)
);`;

type Scope = [string, string];
type Input = Record<string, unknown>;

/** Start of the budget month: the first instant of the current UTC month. */
export const MONTH_START_SQL = `(date_trunc('month', clock_timestamp() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')`;
/**
 * True for a project whose workers must not claim: archived, paused by a person, or past its monthly budget. `hp` is the hosted_task_projects row alias.
 * Reported spend is counted whether or not the worker is a test worker, so a budget also guards a rehearsal.
 */
export const NO_NEW_WORK_SQL = (hp: string) => `(${hp}.paused OR ${hp}.run_paused OR (${hp}.budget_micro IS NOT NULL AND
  COALESCE((SELECT sum(u.cost_micro) FROM hosted_task_usage u WHERE u.org_id=${hp}.org_id AND u.project_id=${hp}.project_id AND u.reported_at>=${MONTH_START_SQL}),0) >= ${hp}.budget_micro))`;

export interface BudgetState { limitUsd: number | null; usedUsd: number; reached: boolean; since: string }

export async function budgetState(db: PoolClient, scope: Scope): Promise<BudgetState> {
  const row = (await db.query(`SELECT p.budget_micro, ${MONTH_START_SQL} AS since,
      COALESCE((SELECT sum(u.cost_micro) FROM hosted_task_usage u WHERE u.org_id=p.org_id AND u.project_id=p.project_id AND u.reported_at>=${MONTH_START_SQL}),0)::bigint AS used
    FROM hosted_task_projects p WHERE p.org_id=$1 AND p.project_id=$2`, scope)).rows[0];
  const limit = row?.budget_micro == null ? null : Number(row.budget_micro), used = Number(row?.used ?? 0);
  return { limitUsd: limit === null ? null : limit / 1_000_000, usedUsd: used / 1_000_000, reached: limit !== null && used >= limit, since: (row?.since as Date | undefined)?.toISOString() ?? new Date().toISOString() };
}

/** Mirrors the project's monthly budget (set in the project's settings) into the table the claim query reads. Idempotent; null removes the limit. */
export async function setBudget(pool: Pool, project: string, usd: number | null) {
  const micro = usd === null ? null : Math.round(usd * 1_000_000);
  if (micro !== null && (!Number.isSafeInteger(micro) || micro < 0)) throw new PolicyError('A monthly budget is between $0 and $1,000,000.', 400, 'bad-input');
  await pool.query('UPDATE hosted_task_projects SET budget_micro=$2 WHERE project_id=$1 AND budget_micro IS DISTINCT FROM $2', [project, micro]);
}

/** A request id that arrived again after it was recorded. It saved nothing and cost nothing; the project's activity says so once, with a count. */
export async function noteDuplicate(db: PoolClient, scope: Scope, actor: string, requestId: string, taskId: string, operation: string) {
  await db.query(`INSERT INTO hosted_task_duplicates(org_id,project_id,actor,request_id,task_id,operation) VALUES($1,$2,$3,$4,$5,$6)
    ON CONFLICT(org_id,project_id,actor,request_id) DO UPDATE SET times=hosted_task_duplicates.times+1, last_at=clock_timestamp()`, [...scope, actor, requestId, taskId, operation]);
}

/** `project.tasks.route` sets where the project's work runs (hosted-routing.ts); it is an owner command with the same checks and receipt as the others. */
export const RUN_COMMANDS = new Set(['project.tasks.pause', 'project.tasks.resume', 'project.tasks.cancel', 'project.tasks.restart', 'project.tasks.route']);

/** The project's owner, or an administrator of the server. Checked here as well as at the RPC so no other entry point can skip it. */
export async function mayControl(db: PoolClient, project: string, user: string) {
  const account = (await db.query("SELECT role FROM users WHERE id=$1 AND status='active'", [user])).rows[0];
  if (!account) return false;
  if (account.role === 'owner' || account.role === 'admin') return true;
  const grant = (await db.query('SELECT role FROM project_access WHERE project_id=$1 AND user_id=$2', [project, user])).rows[0];
  return account.role === 'member' && grant?.role === 'owner';
}

/** What the signed-in person may do on this project, so the screen offers only what the server will accept. Display only: every command is checked again. */
export async function youOn(db: PoolClient, project: string, user: string): Promise<{ canControl: boolean; canEdit: boolean }> {
  const account = (await db.query("SELECT role FROM users WHERE id=$1 AND status='active'", [user])).rows[0];
  if (!account) return { canControl: false, canEdit: false };
  const grant = (await db.query('SELECT role FROM project_access WHERE project_id=$1 AND user_id=$2', [project, user])).rows[0];
  const admin = account.role === 'owner' || account.role === 'admin', member = account.role === 'member';
  return { canControl: admin || (member && grant?.role === 'owner'), canEdit: admin || (member && (grant?.role === 'owner' || grant?.role === 'editor')) };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Closes a ticket's live lease and puts it past its expiry: the fencing both the project-wide and the one-ticket cancel use. */
const fence = (db: PoolClient, scope: Scope, task: string) =>
  db.query('UPDATE hosted_task_leases SET completed=true, expires_at=least(expires_at,clock_timestamp()) WHERE org_id=$1 AND project_id=$2 AND task_id=$3 AND NOT completed', [...scope, task]);

/**
 * Cancel or restart ONE ticket. Cancelling fences that ticket's lease exactly as the project-wide cancel does (a worker running it is refused from
 * its next call on and costs nothing more); the project keeps running and nothing else changes. Restarting puts a cancelled ticket back to To do.
 * One saved revision per change, so the activity has one line for it; the run-event row is the request id's receipt (and is not a line itself).
 */
async function ticketControl(db: PoolClient, scope: Scope, actor: string, action: 'cancelled' | 'restarted', taskId: string, requestId: string, state: 'paused' | 'running'): Promise<RunControlResult> {
  const row = (await db.query(`SELECT h.record, l.state, (s.task_id IS NOT NULL AND NOT s.completed AND (s.ack_id IS NOT NULL OR s.expires_at>clock_timestamp())) AS held
    FROM hosted_task_latest l JOIN hosted_task_history h USING(org_id,project_id,task_id,revision)
    LEFT JOIN hosted_task_leases s ON s.org_id=l.org_id AND s.project_id=l.project_id AND s.task_id=l.task_id
    WHERE l.org_id=$1 AND l.project_id=$2 AND l.task_id=$3 FOR UPDATE OF l`, [...scope, taskId])).rows[0];
  if (!row) throw new PolicyError('Task not found.', 404, 'not-found');
  const record = row.record as ProjectTaskView;
  const open = ['todo', 'backlog', 'blocked'].includes(row.state as string);
  if (action === 'cancelled' && row.state === 'cancelled') return { state, changed: false, cancelled: 0, inFlight: 0, restarted: 0 };
  if (action === 'cancelled' && !open) throw new PolicyError('This ticket is no longer open: it is waiting for review or already decided, so there is no work to cancel.', 409, 'conflict');
  if (action === 'restarted' && row.state !== 'cancelled') throw new PolicyError('Only a cancelled ticket can be restarted; this one is still on the board.', 409, 'conflict');
  const held = action === 'cancelled' && row.held === true;
  if (held) await fence(db, scope, taskId);
  if (action === 'cancelled') { record.state = 'cancelled'; record.status = LEGACY_STATUS.cancelled; record.ready = false; }
  else { record.state = 'todo'; record.status = LEGACY_STATUS.todo; }
  record.revision++; record.updatedAt = new Date().toISOString();
  const operation = action === 'cancelled' ? 'project.tasks.cancel' : 'project.tasks.restart';
  await db.query(`INSERT INTO hosted_task_history(org_id,project_id,task_id,revision,actor,request_id,operation,payload,record) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [...scope, record.id, record.revision, actor, `${requestId}:${record.id}`, operation, { action: action === 'cancelled' ? 'cancel-one' : 'restart-one', requestId, ...(held ? { reason: 'running' } : {}) }, record]);
  await db.query('INSERT INTO hosted_task_run_events(org_id,project_id,actor,request_id,action,detail) VALUES($1,$2,$3,$4,$5,$6)',
    [...scope, actor, requestId, action, { count: 1, inFlight: held ? 1 : 0, taskId }]);
  return { state, changed: true, cancelled: action === 'cancelled' ? 1 : 0, inFlight: held ? 1 : 0, restarted: action === 'restarted' ? 1 : 0, taskId };
}

/**
 * Where the project's work runs: local-only, hybrid or cloud-only. The claim query reads it on the next claim; a lease already held is left
 * alone. Setting the route it already has changes nothing and leaves no receipt; the same request id again changes nothing.
 */
async function setRoute(db: PoolClient, scope: Scope, actor: string, input: Input): Promise<RunControlResult> {
  if (Object.keys(input).some(k => !['projectId', 'requestId', 'route'].includes(k))) throw new PolicyError('Invalid task field.', 400, 'bad-input');
  const requestId = typeof input.requestId === 'string' && input.requestId.length > 0 && input.requestId.length <= 128 ? input.requestId : null;
  if (!requestId) throw new PolicyError('Invalid task field.', 400, 'bad-input');
  if (!(ROUTES as readonly unknown[]).includes(input.route)) throw new PolicyError('Choose local-only, hybrid or cloud-only.', 400, 'bad-input');
  const route = input.route as ProjectRoute;
  const project = (await db.query('SELECT route, run_paused FROM hosted_task_projects WHERE org_id=$1 AND project_id=$2 FOR UPDATE', scope)).rows[0];
  const state = project?.run_paused ? 'paused' as const : 'running' as const;
  const same = { state, changed: false, cancelled: 0, inFlight: 0, restarted: 0, route };
  const seen = (await db.query('SELECT action, detail FROM hosted_task_run_events WHERE org_id=$1 AND project_id=$2 AND actor=$3 AND request_id=$4', [...scope, actor, requestId])).rows[0];
  if (seen) {
    if (seen.action !== 'routed' || seen.detail.route !== route) throw new PolicyError('Request ID already used.', 409, 'conflict');
    return same;
  }
  if (project?.route === route) return same;
  await db.query('UPDATE hosted_task_projects SET route=$3 WHERE org_id=$1 AND project_id=$2', [...scope, route]);
  await db.query('INSERT INTO hosted_task_run_events(org_id,project_id,actor,request_id,action,detail) VALUES($1,$2,$3,$4,$5,$6)',
    [...scope, actor, requestId, 'routed', { route, from: project?.route ?? 'hybrid' }]);
  return { ...same, changed: true };
}

export async function runControl(db: PoolClient, scope: Scope, principal: Principal, command: string, input: Input): Promise<RunControlResult> {
  const actor = principal.user.id;
  if (!isPerson(principal)) throw new PolicyError('Starting and stopping work needs a person\'s session.', 403, 'forbidden');
  if (!await mayControl(db, scope[1], actor)) throw new PolicyError(command === 'project.tasks.route' ? 'Only the project owner or an administrator can choose where its work runs.' : 'Only the project owner or an administrator can pause, resume, cancel or restart work.', 403, 'forbidden');
  if (command === 'project.tasks.route') return setRoute(db, scope, actor, input);
  // Cancel and restart may name one ticket (`taskId`); pause and resume are always the whole project.
  const one = command === 'project.tasks.cancel' || command === 'project.tasks.restart';
  const allowed = one ? ['projectId', 'requestId', 'taskId'] : ['projectId', 'requestId'];
  const extra = Object.keys(input).filter(k => !allowed.includes(k));
  if (extra.length) throw new PolicyError('Invalid task field.', 400, 'bad-input');
  const requestId = typeof input.requestId === 'string' && input.requestId.length > 0 && input.requestId.length <= 128 ? input.requestId : null;
  if (!requestId) throw new PolicyError('Invalid task field.', 400, 'bad-input');
  const taskId = input.taskId === undefined ? null : typeof input.taskId === 'string' && UUID.test(input.taskId) ? input.taskId : undefined;
  if (taskId === undefined) throw new PolicyError('Invalid task field.', 400, 'bad-input');
  const action = ({ 'project.tasks.pause': 'paused', 'project.tasks.resume': 'resumed', 'project.tasks.cancel': 'cancelled', 'project.tasks.restart': 'restarted' } as Record<string, string>)[command]!;
  const seen = (await db.query('SELECT action, detail FROM hosted_task_run_events WHERE org_id=$1 AND project_id=$2 AND actor=$3 AND request_id=$4', [...scope, actor, requestId])).rows[0];
  const state = async () => (await db.query('SELECT run_paused FROM hosted_task_projects WHERE org_id=$1 AND project_id=$2', scope)).rows[0]!.run_paused ? 'paused' as const : 'running' as const;
  if (seen) {
    if (seen.action !== action || (seen.detail.taskId ?? null) !== taskId) throw new PolicyError('Request ID already used.', 409, 'conflict');
    return { state: await state(), changed: false, cancelled: action === 'cancelled' ? Number(seen.detail.count ?? 0) : 0, inFlight: Number(seen.detail.inFlight ?? 0), restarted: action === 'restarted' ? Number(seen.detail.count ?? 0) : 0 };
  }
  if (taskId) return ticketControl(db, scope, actor, action as 'cancelled' | 'restarted', taskId, requestId, await state());
  const was = await state();
  const now = new Date().toISOString();
  let cancelled = 0, inFlight = 0, restarted = 0;
  const save = async (record: ProjectTaskView, operation: string, kind: string, taskRequest: string) => {
    record.revision++; record.updatedAt = now;
    await db.query(`INSERT INTO hosted_task_history(org_id,project_id,task_id,revision,actor,request_id,operation,payload,record) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [...scope, record.id, record.revision, principal.user.id, taskRequest, operation, { action: kind, requestId }, record]);
  };
  if (action === 'cancelled') {
    const rows = (await db.query(`SELECT h.record, (s.task_id IS NOT NULL AND NOT s.completed AND (s.ack_id IS NOT NULL OR s.expires_at>clock_timestamp())) AS held
      FROM hosted_task_latest l JOIN hosted_task_history h USING(org_id,project_id,task_id,revision)
      LEFT JOIN hosted_task_leases s ON s.org_id=l.org_id AND s.project_id=l.project_id AND s.task_id=l.task_id
      WHERE l.org_id=$1 AND l.project_id=$2 AND l.state IN ('todo','backlog','blocked') ORDER BY l.seq FOR UPDATE OF l`, scope)).rows;
    for (const r of rows) {
      const record = r.record as ProjectTaskView;
      if (r.held) {
        // Fence the run: the new revision already refuses its heartbeat and result; closing the lease also refuses a late cost report and frees the slot.
        await fence(db, scope, record.id);
        inFlight++;
      }
      record.state = 'cancelled'; record.status = LEGACY_STATUS.cancelled; record.ready = false;
      await save(record, 'project.tasks.cancel', 'cancel', `${requestId}:${record.id}`);
      cancelled++;
    }
  } else if (action === 'restarted') {
    const rows = (await db.query(`SELECT h.record FROM hosted_task_latest l JOIN hosted_task_history h USING(org_id,project_id,task_id,revision)
      WHERE l.org_id=$1 AND l.project_id=$2 AND l.state='cancelled' AND h.operation='project.tasks.cancel' ORDER BY l.seq FOR UPDATE OF l`, scope)).rows;
    for (const r of rows) {
      const record = r.record as ProjectTaskView;
      record.state = 'todo'; record.status = LEGACY_STATUS.todo;
      await save(record, 'project.tasks.restart', 'restart', `${requestId}:${record.id}`);
      restarted++;
    }
  }
  const paused = action === 'paused' || action === 'cancelled' ? true : false;
  await db.query('UPDATE hosted_task_projects SET run_paused=$3 WHERE org_id=$1 AND project_id=$2', [...scope, paused]);
  const changed = was !== (paused ? 'paused' : 'running') || cancelled > 0 || restarted > 0;
  // Pausing a paused project, or resuming a running one, leaves no receipt: nothing happened.
  if (changed) await db.query('INSERT INTO hosted_task_run_events(org_id,project_id,actor,request_id,action,detail) VALUES($1,$2,$3,$4,$5,$6)',
    [...scope, actor, requestId, action, { count: action === 'restarted' ? restarted : cancelled, inFlight }]);
  return { state: paused ? 'paused' : 'running', changed, cancelled, inFlight, restarted };
}

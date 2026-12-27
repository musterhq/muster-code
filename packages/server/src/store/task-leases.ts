import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { Principal } from '../auth/accounts.ts';
import type { ProjectTaskView } from '../../../agent-app/src/shared/domains/projects-protocol.ts';
import { PolicyError } from '../policy.ts';
import { routeClaim } from './hosted-routing.ts';

export const leaseSchema = `
CREATE TABLE IF NOT EXISTS hosted_task_leases (
  org_id uuid NOT NULL, project_id text NOT NULL, task_id uuid NOT NULL, revision integer NOT NULL,
  lease_id uuid NOT NULL UNIQUE, credential text NOT NULL, actor text NOT NULL,
  claim_id text NOT NULL, ack_id text, heartbeat_id text, attempts integer NOT NULL,
  expires_at timestamptz NOT NULL, deadline timestamptz NOT NULL, completed boolean NOT NULL DEFAULT false,
  PRIMARY KEY(org_id,project_id,task_id),
  FOREIGN KEY(org_id,project_id,task_id,revision) REFERENCES hosted_task_history
);
CREATE INDEX IF NOT EXISTS hosted_task_active ON hosted_task_leases(org_id,project_id) WHERE NOT completed;
-- Each automatic retry of a run that stopped reporting, kept because the next lease replaces the one that ran out. Append-only history for the ticket thread.
CREATE TABLE IF NOT EXISTS hosted_task_retries (
  org_id uuid NOT NULL, project_id text NOT NULL, task_id uuid NOT NULL, revision integer NOT NULL, attempt integer NOT NULL,
  previous_lease uuid NOT NULL, lease_id uuid NOT NULL, actor text NOT NULL, reason text NOT NULL, at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(org_id,project_id,task_id,lease_id)
);`;

/** A project runs at most this many leases at once, whatever its workers' own slots add up to. */
export const PROJECT_DISPATCH_LIMIT = 2;
/** One person's tickets run at most this many leases at once, across every project and worker. */
export const PER_PERSON_ACTIVE = 3;
/**
 * A run that was accepted and then stopped reporting (the worker crashed or lost its connection) is handed to the same worker again, at most this many
 * runs in all, waiting longer each time. After that the ticket waits for a person, as before. The caps and the lease fencing apply to a retry exactly
 * as to a first claim: it is a claim, taken only when the project and the person have a free slot.
 */
export const CRASH_RUNS_MAX = 3;
/** Seconds to wait after the lease ran out before run 2, and before run 3. */
export const CRASH_BACKOFF_SECONDS = [30, 120] as const;
/** The same test in SQL for the worker's candidate query (`s` is the lease row, `l` the ticket's newest revision). */
export const CRASH_RETRY_DUE_SQL = `(s.ack_id IS NOT NULL AND s.revision=l.revision AND s.attempts<${CRASH_RUNS_MAX} AND s.expires_at<=clock_timestamp()
  AND s.expires_at+(ARRAY[${CRASH_BACKOFF_SECONDS.join(',')}])[s.attempts]*interval '1 second'<=clock_timestamp())`;
type Scope = [string,string];
type Input = Record<string,unknown>;
export type DispatchResult =
  | {phase:'claimed'|'accepted'; leaseId:string; expiresAt:string; revision:number}
  | {phase:'review'; task:ProjectTaskView};
const conflict = (message:string):never => { throw new PolicyError(message,409,'conflict'); };

// Revalidate the actual credential after waiting for the project row lock.
export async function credential(db:PoolClient, principal:Principal) {
  if (principal.via === 'worker') {
    // A worker is a database row, not a session: it is checked here, inside the transaction, so revocation, expiry and pause apply to the very next call.
    const id = principal.worker?.id;
    const row = id ? (await db.query(`SELECT w.status FROM hosted_workers w JOIN users u ON u.id=w.service_user_id
      WHERE w.id=$1 AND w.service_user_id=$2 AND w.revoked_at IS NULL AND w.expires_at>clock_timestamp() AND u.status='active'
      FOR SHARE OF w`,[id,principal.user.id])).rows[0] : undefined;
    if (!row) throw new PolicyError('Worker credential is not valid.',401,'auth');
    if (row.status!=='active') throw new PolicyError('Worker is paused.',409,'paused');
    return `worker:${id}`;
  }
  const session = principal.via === 'session';
  const id = session ? principal.session?.idHash : principal.token?.id;
  if (!id || !(await db.query(`SELECT 1 FROM ${session ? 'sessions WHERE id_hash' : 'api_tokens WHERE id'}=$1
    AND user_id=$2 AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at::timestamptz > clock_timestamp()) FOR SHARE`,
    [id,principal.user.id])).rowCount) throw new PolicyError('Sign in again.',401,'auth');
  return `${principal.via}:${id}`;
}

export async function dependencies(db:PoolClient, scope:Scope, id:string, value:unknown) {
  if (!Array.isArray(value) || value.length>50 || value.some(x=>typeof x!=='string' || !/^[0-9a-f-]{36}$/.test(x)))
    throw new PolicyError('Invalid dependencies.',400,'bad-input');
  const ids = [...new Set<string>(value)];
  if (!ids.length) return ids;
  const graph = await db.query(`WITH RECURSIVE latest AS (
    SELECT DISTINCT ON(task_id) task_id::text AS id, record->'dependencies' AS deps
    FROM hosted_task_history WHERE org_id=$1 AND project_id=$2 ORDER BY task_id,revision DESC
  ), ancestors(id) AS (
    SELECT unnest($3::text[]) UNION SELECT jsonb_array_elements_text(deps) FROM latest JOIN ancestors USING(id)
  ) SELECT id FROM ancestors JOIN latest USING(id)`,[...scope,ids]);
  const found = new Set(graph.rows.map(r=>r.id));
  if (ids.includes(id) || found.has(id)) return conflict('Dependency cycle.');
  if (ids.some(x=>!found.has(x))) return conflict('Dependency not found in this project.');
  return ids;
}

export async function lease(db:PoolClient,scope:Scope,id:string) {
  return (await db.query(`SELECT *,expires_at<=clock_timestamp() AS expired,
    expires_at + (ARRAY[1,5,30,120])[attempts] * interval '1 second' > clock_timestamp() AS backing_off FROM hosted_task_leases
    WHERE org_id=$1 AND project_id=$2 AND task_id=$3 FOR UPDATE`,[...scope,id])).rows[0];
}

// Called under the project write lock, which also serializes the capacity check
// against claims for other tasks. Only an unacknowledged lease can be replaced.
export async function dispatchLease(db:PoolClient, scope:Scope, task:ProjectTaskView, input:Input,
  binding:string, actor:string, request:string): Promise<DispatchResult | null> {
  const {action} = input;
  const args = [...scope,task.id];
  const current = await lease(db,scope,task.id);
  const owner = task.owner.kind==='user' ? task.owner.id : null;
  // A worker's claim also follows the project's route (hosted-routing.ts): it may take over a ticket from a worker of the other kind when the
  // route keeps that one off the project. After a claim, the lease decides: whoever holds it acknowledges, heartbeats and completes.
  const moved = action==='claim' && binding.startsWith('worker:') ? await routeClaim(db,scope,binding.slice(7),owner,actor) : null;
  if (owner!==actor && moved===null && !(action!=='claim' && current?.actor===actor && current.credential===binding))
    throw new PolicyError('Only the assignee may claim work.',403,'forbidden');
  const result = (row:NonNullable<typeof current>):DispatchResult => ({
    phase:row.ack_id ? 'accepted':'claimed', leaseId:row.lease_id,
    expiresAt:row.expires_at.toISOString(), revision:task.revision,
  });
  if (action==='claim') {
    // An accepted run that ran out (the worker stopped reporting) may be retried a bounded number of times; one still held, or out of retries, may not.
    const crashed = !!current?.ack_id && !current.completed && current.expired;
    if (current?.ack_id && !current.completed && !crashed) return conflict('Already accepted; cannot retry.');
    if (crashed) {
      if (current.revision!==task.revision) return conflict('Already accepted; cannot retry.');
      if (current.attempts>=CRASH_RUNS_MAX) return conflict('Retry limit reached; the ticket needs a person.');
      if (current.attempts>=1 && (await db.query(`SELECT $1::timestamptz+$2::int*interval '1 second'>clock_timestamp() AS wait`,[current.expires_at,CRASH_BACKOFF_SECONDS[current.attempts-1]!])).rows[0].wait)
        return conflict('Crash retry backoff.');
      if (binding.startsWith('worker:') && (await db.query(`SELECT 1 FROM hosted_workers w WHERE w.id=$1 AND w.status='active' AND w.revoked_at IS NULL AND w.expires_at>clock_timestamp()`,[binding.slice(7)])).rowCount===0)
        return conflict('The worker is paused or revoked; the ticket needs a person.');
    }
    // A finished lease belongs to an earlier revision: after a reviewer sends the task back, a new run may claim it.
    if (current && !current.completed && !current.expired) {
      if (current.credential===binding && current.claim_id===request) return result(current);
      return conflict('Lease already held.');
    }
    if (task.state!=='todo' || !task.ready) return conflict('Task is not ready: check dependencies.');
    const attempts = current?.revision===task.revision ? current.attempts+1 : 1;
    if (attempts>5) return conflict('Lease retry limit reached.');
    if (attempts>1 && current?.backing_off) return conflict('Lease retry backoff.');
    // Only a lease that has not run out holds a slot, accepted or not: an agent that went silent can no longer heartbeat or
    // complete (see below), so its ticket shows "needs input" and waits for a person without blocking the project.
    const busy = await db.query(`SELECT 1 FROM hosted_task_leases WHERE org_id=$1 AND project_id=$2
      AND NOT completed AND expires_at>clock_timestamp() LIMIT ${PROJECT_DISPATCH_LIMIT}`,scope);
    if (busy.rows.length>=PROJECT_DISPATCH_LIMIT) return conflict('Project dispatch capacity reached.');
    if (binding.startsWith('worker:')) {
      // The project lock above does not serialize claims in different projects, so two workers could each see a free slot for the same
      // person. A per-person lock, held until this transaction ends, makes the count and the insert below one atomic step.
      const creator = (await db.query('SELECT creator FROM hosted_task_latest WHERE org_id=$1 AND project_id=$2 AND task_id=$3',args)).rows[0]?.creator as string|undefined;
      if (creator) {
        await db.query("SELECT pg_advisory_xact_lock(hashtextextended('person-active:'||$1,0))",[creator]);
        const active = await db.query(`SELECT count(*)::int AS n FROM hosted_task_leases a JOIN hosted_task_latest l
          ON l.org_id=a.org_id AND l.project_id=a.project_id AND l.task_id=a.task_id
          WHERE l.creator=$1 AND NOT a.completed AND a.expires_at>clock_timestamp() AND NOT (a.project_id=$2 AND a.task_id=$3)`,[creator,scope[1],task.id]);
        if (active.rows[0].n>=PER_PERSON_ACTIVE) return conflict('Requester active-ticket limit reached.');
      }
    }
    const row = (await db.query(`INSERT INTO hosted_task_leases
      (org_id,project_id,task_id,revision,lease_id,credential,actor,claim_id,attempts,expires_at,deadline)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,clock_timestamp()+interval '30 seconds',clock_timestamp()+interval '30 minutes')
      ON CONFLICT(org_id,project_id,task_id) DO UPDATE SET revision=excluded.revision,lease_id=excluded.lease_id,
      credential=excluded.credential,actor=excluded.actor,claim_id=excluded.claim_id,attempts=excluded.attempts,
      expires_at=excluded.expires_at,deadline=excluded.deadline,ack_id=NULL,heartbeat_id=NULL,completed=false RETURNING *`,[...args,task.revision,randomUUID(),binding,actor,request,attempts])).rows[0];
    if (crashed) await db.query(`INSERT INTO hosted_task_retries(org_id,project_id,task_id,revision,attempt,previous_lease,lease_id,actor,reason) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [...args,task.revision,attempts,current.lease_id,row.lease_id,actor,'The worker stopped reporting during the run (its lease ran out).']);
    if (moved) await db.query(`INSERT INTO hosted_task_moves(org_id,project_id,task_id,revision,lease_id,actor,owner_id,reason) VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
      [...args,task.revision,row.lease_id,actor,owner,moved]);
    return result(row);
  }
  if (!current || current.actor!==actor || current.credential!==binding || current.lease_id!==input.leaseId ||
      current.revision!==task.revision || current.completed) return conflict('Invalid lease.');
  if (current.expired) return conflict('Lease expired.');
  if (action==='ack' && current.ack_id) {
    if (current.ack_id!==request) return conflict('Already accepted.');
    return result(current);
  }
  if (action!=='ack' && !current.ack_id) return conflict('Accept the lease before execution.');
  if (action==='complete') {
    const updated = await db.query(`UPDATE hosted_task_leases SET completed=true
      WHERE org_id=$1 AND project_id=$2 AND task_id=$3 AND expires_at>clock_timestamp()`,args);
    if (!updated.rowCount) return conflict('Lease expired.');
    return null; // caller appends the review revision in this transaction
  }
  if (action==='heartbeat' && current.heartbeat_id===request) return result(current);
  const row = (await db.query(`UPDATE hosted_task_leases SET ${action==='ack'?'ack_id':'heartbeat_id'}=$4,
    expires_at=least(deadline,clock_timestamp()+interval '30 seconds') WHERE org_id=$1 AND project_id=$2 AND task_id=$3
    AND expires_at>clock_timestamp() RETURNING *`,[...args,request])).rows[0];
  return row ? result(row) : conflict('Lease expired.');
}

import { NO_NEW_WORK_SQL } from './hosted-run-control.ts';
import { randomUUID } from 'node:crypto';
import { SANDBOX_REPORTS } from '../worker/sandbox.ts';
import type { Pool, PoolClient } from 'pg';
import type { ProjectTaskView } from '../../../agent-app/src/shared/domains/projects-protocol.ts';
import { PolicyError } from '../policy.ts';
import type { Principal } from '../auth/accounts.ts';
import { hashSecret, newSecret, parseDuration } from '../auth/tokens.ts';
import type { HostedTasks } from './hosted-tasks.ts';
import { CRASH_RETRY_DUE_SQL, PER_PERSON_ACTIVE } from './task-leases.ts';
import { claimGate } from './hosted-always-on.ts';
import { LOCATIONS, ROUTE_ALLOWS_SQL, USABLE_SQL, type WorkerLocation } from './hosted-routing.ts';

/**
 * Hosted execution workers (PostgreSQL task path only).
 *
 * A worker is NOT a person and NOT a session. It is an authenticated, expiring, revocable, tenant-bound credential whose only
 * power is the four lease operations (claim, ack, heartbeat, complete) on tasks in the projects it was scoped to when an
 * administrator created it, and only on tasks whose owner is the worker's own service account (or, when the project's route keeps a
 * worker of the other kind off the project, that worker's tickets: see hosted-routing.ts). The service account is a
 * `users` row (authProvider 'worker', no password, no sessions, no API tokens) so ordinary assignment, roster and access
 * rules apply to it; the credential is what the server trusts. Caller-supplied names, loopback and internal-network origin
 * never grant anything: the only thing that does is a token whose SHA-256 is in `hosted_workers`.
 */
export const workerSchema = `
CREATE TABLE IF NOT EXISTS hosted_workers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES hosted_task_org(id),
  name text NOT NULL, status text NOT NULL DEFAULT 'active' CHECK(status IN ('active','paused')),
  created_by text NOT NULL REFERENCES users(id), service_user_id text NOT NULL UNIQUE REFERENCES users(id),
  project_ids text[] NOT NULL CHECK(cardinality(project_ids) BETWEEN 1 AND 50),
  capabilities text[] NOT NULL CHECK(capabilities <@ ARRAY['dispatch']::text[]),
  credential_hash text NOT NULL UNIQUE, prefix text NOT NULL, max_active integer NOT NULL DEFAULT 1 CHECK(max_active BETWEEN 1 AND 16),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(), expires_at timestamptz NOT NULL,
  revoked_at timestamptz, last_seen timestamptz
);
-- Set by an administrator when the worker is created: spend reported by a test or evaluation worker is labelled synthetic by the server, never by the worker.
ALTER TABLE hosted_workers ADD COLUMN IF NOT EXISTS synthetic boolean NOT NULL DEFAULT false;
-- How the worker says its commands are confined (macos, bwrap, off, unavailable). Self-reported and informational: the readiness check shows it, the server does not rely on it.
ALTER TABLE hosted_workers ADD COLUMN IF NOT EXISTS sandbox text;
-- The newest revision of every task, kept by a trigger on the immutable history, so "what may be claimed next" is an index lookup
-- and not a replay of the history. The history stays the only source of truth; this table is derived and can be rebuilt.
DO $$ BEGIN
  IF to_regclass('hosted_task_latest') IS NULL THEN
    CREATE TABLE hosted_task_latest (
      org_id uuid NOT NULL, project_id text NOT NULL, task_id uuid NOT NULL, revision integer NOT NULL,
      state text NOT NULL, owner_id text, priority integer NOT NULL, seq integer NOT NULL, creator text NOT NULL, deps text[] NOT NULL,
      PRIMARY KEY(org_id,project_id,task_id)
    );
    INSERT INTO hosted_task_latest
      SELECT DISTINCT ON(h.org_id,h.project_id,h.task_id) h.org_id,h.project_id,h.task_id,h.revision,h.record->>'state',
        CASE WHEN h.record->'owner'->>'kind'='user' THEN h.record->'owner'->>'id' END,
        COALESCE((h.record->>'priority')::int,2),(h.record->>'seq')::int,
        (SELECT r.actor FROM hosted_task_history r WHERE r.org_id=h.org_id AND r.project_id=h.project_id AND r.task_id=h.task_id AND r.revision=0),
        ARRAY(SELECT jsonb_array_elements_text(h.record->'dependencies'))
      FROM hosted_task_history h ORDER BY h.org_id,h.project_id,h.task_id,h.revision DESC;
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS hosted_task_latest_seq ON hosted_task_latest(org_id,project_id,seq);
CREATE INDEX IF NOT EXISTS hosted_task_latest_todo ON hosted_task_latest(org_id,owner_id,project_id,priority,seq) WHERE state='todo';
CREATE OR REPLACE FUNCTION hosted_task_latest_sync() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO hosted_task_latest(org_id,project_id,task_id,revision,state,owner_id,priority,seq,creator,deps)
  VALUES(NEW.org_id,NEW.project_id,NEW.task_id,NEW.revision,NEW.record->>'state',
    CASE WHEN NEW.record->'owner'->>'kind'='user' THEN NEW.record->'owner'->>'id' END,
    COALESCE((NEW.record->>'priority')::int,2),(NEW.record->>'seq')::int,NEW.actor,
    ARRAY(SELECT jsonb_array_elements_text(NEW.record->'dependencies')))
  ON CONFLICT(org_id,project_id,task_id) DO UPDATE SET revision=EXCLUDED.revision,state=EXCLUDED.state,owner_id=EXCLUDED.owner_id,
    priority=EXCLUDED.priority,seq=EXCLUDED.seq,deps=EXCLUDED.deps WHERE hosted_task_latest.revision<EXCLUDED.revision;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS hosted_task_latest_sync ON hosted_task_history;
CREATE TRIGGER hosted_task_latest_sync AFTER INSERT ON hosted_task_history FOR EACH ROW EXECUTE FUNCTION hosted_task_latest_sync();`;

export const WORKER_CAPABILITIES = ['dispatch'] as const;
const MAX_TTL_MS = 90 * 86_400_000;
const CANDIDATES = 8;
/** What a worker may call. Everything else is refused before any database work. */
export const WORKER_COMMANDS = ['worker.me', 'worker.claimNext', 'worker.ack', 'worker.heartbeat', 'worker.complete', 'worker.usage', 'worker.history'] as const;
export type WorkerCommand = typeof WORKER_COMMANDS[number];

type Input = Record<string, unknown>;
const forbid = (message: string): never => { throw new PolicyError(message, 403, 'forbidden'); };
const bad = (message: string): never => { throw new PolicyError(message, 400, 'bad-input'); };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export interface WorkerView {
  id: string; name: string; status: 'active' | 'paused'; createdBy: string; serviceUserId: string; serviceUsername: string;
  projectIds: string[]; capabilities: string[]; prefix: string; maxActive: number; synthetic: boolean; sandbox: string | null;
  /** An office computer (`local`, an approved machine) or a cloud computer. Set when the worker is created. */
  location: WorkerLocation;
  createdAt: string; expiresAt: string; revokedAt: string | null; lastSeen: string | null;
}
const view = (r: Record<string, any>): WorkerView => ({ id: r.id, name: r.name, status: r.status, createdBy: r.created_by, serviceUserId: r.service_user_id,
  serviceUsername: r.username, projectIds: r.project_ids, capabilities: r.capabilities, prefix: r.prefix, maxActive: r.max_active, synthetic: r.synthetic === true, sandbox: r.sandbox ?? null, location: r.location === 'cloud' ? 'cloud' : 'local',
  createdAt: new Date(r.created_at).toISOString(), expiresAt: new Date(r.expires_at).toISOString(),
  revokedAt: r.revoked_at ? new Date(r.revoked_at).toISOString() : null, lastSeen: r.last_seen ? new Date(r.last_seen).toISOString() : null });
const SELECT = `SELECT w.*,u.username FROM hosted_workers w JOIN users u ON u.id=w.service_user_id`;

async function admin(db: PoolClient, actor: string) {
  const row = (await db.query("SELECT role FROM users WHERE id=$1 AND status='active' AND auth_provider<>'worker' FOR SHARE", [actor])).rows[0];
  if (!row || !['owner', 'admin'].includes(row.role)) forbid('Only owners and admins can manage workers.');
}

export class HostedWorkers {
  constructor(private readonly pool: Pool, private readonly tasks: HostedTasks) {}

  private async tx<T>(fn: (db: PoolClient) => Promise<T>): Promise<T> {
    const db = await this.pool.connect();
    try { await db.query('BEGIN'); const out = await fn(db); await db.query('COMMIT'); return out; }
    catch (error) {
      await db.query('ROLLBACK').catch(() => undefined);
      if (error instanceof PolicyError) throw error;
      throw new PolicyError('Worker transaction failed.', 503, 'task-storage');
    } finally { db.release(); }
  }

  /** Admin only. The token is returned once; only its hash is stored. */
  async create(actor: string, input: { name: unknown; projectIds: unknown; ttl?: unknown; maxActive?: unknown; synthetic?: unknown; location?: unknown }) {
    if (input.synthetic !== undefined && typeof input.synthetic !== 'boolean') bad('synthetic must be true or false.');
    // Where it runs decides which projects' tickets it may claim (hosted-routing.ts). An office computer unless the administrator says cloud.
    const location = input.location === undefined || input.location === null ? 'local' : (LOCATIONS as readonly unknown[]).includes(input.location) ? input.location as WorkerLocation : bad('location must be local (an office computer) or cloud.');
    const name = typeof input.name === 'string' ? input.name.trim() : '';
    if (!name || name.length > 80 || /[\0\n\r]/.test(name)) bad('A worker needs a name of up to 80 characters.');
    const projects = Array.isArray(input.projectIds) ? [...new Set(input.projectIds)] : [];
    if (!projects.length || projects.length > 50 || projects.some(p => typeof p !== 'string' || !p || p.length > 128)) bad('Choose 1 to 50 projects for this worker.');
    let ttl: number;
    try { ttl = parseDuration(typeof input.ttl === 'string' ? input.ttl : undefined, 30 * 86_400_000); } catch (e) { return bad((e as Error).message); }
    if (ttl > MAX_TTL_MS) bad('Worker credentials last at most 90 days.');
    const maxActive = input.maxActive === undefined ? 1 : Number(input.maxActive);
    if (!Number.isInteger(maxActive) || maxActive < 1 || maxActive > 16) bad('maxActive must be 1 to 16.');
    const token = newSecret('mw');
    const id = randomUUID();
    const row = await this.tx(async db => {
      await admin(db, actor);
      const org = (await db.query('SELECT id FROM hosted_task_org')).rows[0].id;
      const found = await db.query('SELECT project_id FROM hosted_task_projects WHERE org_id=$1 AND project_id=ANY($2::text[])', [org, projects]);
      if (found.rowCount !== projects.length) bad('Every project must use PostgreSQL task storage.');
      // One live computer per name (ignoring case and spacing): the lock makes two simultaneous creates of one name take turns, so the second sees the first.
      await db.query(`SELECT pg_advisory_xact_lock(hashtextextended('worker-name:'||$1||':'||lower($2),0))`, [org, name]);
      const taken = await db.query(`SELECT name FROM hosted_workers WHERE org_id=$1 AND revoked_at IS NULL AND expires_at>clock_timestamp() AND lower(btrim(name))=lower($2) LIMIT 1`, [org, name]);
      if (taken.rowCount) throw new PolicyError(`A computer named "${taken.rows[0].name}" already exists. Pick another name, or revoke that computer first.`, 409, 'duplicate-name');
      const username = `worker-${id.slice(0, 8)}`, at = new Date().toISOString();
      await db.query(`INSERT INTO users(id,username,display_name,email,password_hash,role,status,auth_provider,created_at,updated_at,last_login_at)
        VALUES($1,$2,$3,NULL,NULL,'member','active','worker',$4,$4,NULL)`, [randomUUID(), username, name, at]);
      const user = (await db.query('SELECT id FROM users WHERE username=$1', [username])).rows[0].id;
      await db.query(`INSERT INTO hosted_workers(id,org_id,name,created_by,service_user_id,project_ids,capabilities,credential_hash,prefix,max_active,expires_at,synthetic,location)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,clock_timestamp()+$11::bigint*interval '1 millisecond',$12,$13)`,
        [id, org, name, actor, user, projects, [...WORKER_CAPABILITIES], hashSecret(token), token.slice(0, 11), maxActive, ttl, input.synthetic === true, location]);
      return (await db.query(`${SELECT} WHERE w.id=$1`, [id])).rows[0];
    });
    return { token, worker: view(row) };
  }

  /** One page, oldest first. `after` is the id of the last worker already received; the page is at most `limit` (default 200, most 500). */
  async list(actor: string, raw?: unknown): Promise<WorkerView[]> {
    const input = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Input;
    const limit = input.limit === undefined ? 200 : Number.isInteger(input.limit) && (input.limit as number) >= 1 && (input.limit as number) <= 500 ? input.limit as number : bad('limit must be 1 to 500.');
    const after = input.after === undefined ? undefined : typeof input.after === 'string' && UUID.test(input.after) ? input.after : bad('after must be a worker id returned earlier.');
    return this.tx(async db => {
      await admin(db, actor);
      const rows = after
        ? (await db.query(`${SELECT} WHERE (w.created_at,w.id)>(SELECT created_at,id FROM hosted_workers WHERE id=$1) ORDER BY w.created_at,w.id LIMIT $2`, [after, limit])).rows
        : (await db.query(`${SELECT} ORDER BY w.created_at,w.id LIMIT $1`, [limit])).rows;
      return rows.map(view);
    });
  }

  /** Takes effect on the very next call: every lease operation revalidates the credential inside its transaction. */
  async revoke(actor: string, id: unknown): Promise<WorkerView> {
    if (typeof id !== 'string' || !UUID.test(id)) bad('Invalid worker id.');
    return this.tx(async db => {
      await admin(db, actor);
      const worker = (await db.query('SELECT service_user_id FROM hosted_workers WHERE id=$1 FOR UPDATE', [id])).rows[0];
      if (!worker) throw new PolicyError('No worker with that id.', 404, 'not-found');
      await db.query('UPDATE hosted_workers SET revoked_at=COALESCE(revoked_at,clock_timestamp()) WHERE id=$1', [id]);
      await db.query("UPDATE users SET status='revoked' WHERE id=$1", [worker.service_user_id]);
      return view((await db.query(`${SELECT} WHERE w.id=$1`, [id])).rows[0]);
    });
  }

  /**
   * A person left the server (no `projectId`) or a project (`projectId`). Everything held on their behalf stops now, in one transaction:
   * the leases they hold end at once (a lease that ends is the designed release: the ticket shows as waiting and can be reopened),
   * and on a server removal every worker they registered is revoked together with the leases those workers hold. Tickets that still
   * name the person as owner cannot be reassigned here (an owner must be a user, and a removed person is not one a ticket may be
   * handed to), so they are returned for the audit entry and for an administrator to reassign.
   */
  async afterRemoval(userId: string, projectId?: string): Promise<{ workersRevoked: string[]; leasesReleased: number; ticketsStillAssigned: Array<{ projectId: string; taskId: string }> }> {
    return this.tx(async db => {
      let workersRevoked: string[] = [];
      let actors = [userId];
      if (!projectId) {
        const rows = (await db.query(`UPDATE hosted_workers SET revoked_at=clock_timestamp() WHERE created_by=$1 AND revoked_at IS NULL RETURNING id,service_user_id`, [userId])).rows;
        workersRevoked = rows.map(r => r.id as string);
        if (rows.length) await db.query("UPDATE users SET status='revoked' WHERE id=ANY($1::text[])", [rows.map(r => r.service_user_id)]);
        actors = [userId, ...rows.map(r => r.service_user_id as string)];
      }
      const leases = await db.query(`UPDATE hosted_task_leases SET expires_at=clock_timestamp() WHERE NOT completed AND expires_at>clock_timestamp() AND actor=ANY($1::text[])
        ${projectId ? 'AND project_id=$2' : ''}`, projectId ? [actors, projectId] : [actors]);
      const assigned = (await db.query(`SELECT project_id,task_id::text AS task_id FROM hosted_task_latest WHERE owner_id=$1 AND state NOT IN ('verified','cancelled','implemented')
        ${projectId ? 'AND project_id=$2' : ''} ORDER BY project_id,seq`, projectId ? [userId, projectId] : [userId])).rows;
      return { workersRevoked, leasesReleased: leases.rowCount ?? 0, ticketsStillAssigned: assigned.map(r => ({ projectId: r.project_id as string, taskId: r.task_id as string })) };
    });
  }

  /** Pause is the soft kill switch: the worker may not claim, acknowledge, heartbeat or complete until it is resumed. */
  async setStatus(actor: string, id: unknown, status: 'active' | 'paused'): Promise<WorkerView> {
    if (typeof id !== 'string' || !UUID.test(id)) bad('Invalid worker id.');
    return this.tx(async db => {
      await admin(db, actor);
      if (!(await db.query('UPDATE hosted_workers SET status=$2 WHERE id=$1 AND revoked_at IS NULL', [id, status])).rowCount)
        throw new PolicyError('No active worker with that id.', 404, 'not-found');
      return view((await db.query(`${SELECT} WHERE w.id=$1`, [id])).rows[0]);
    });
  }

  /** Resolves a bearer token to a worker principal, or null. Reads only; the transaction checks run again on every operation. */
  async authenticate(token: unknown, sandbox?: unknown): Promise<Principal | null> {
    if (typeof token !== 'string' || !/^mw_[A-Za-z0-9_-]{20,100}$/.test(token)) return null;
    const row = (await this.pool.query(`SELECT w.id AS worker_id,u.* FROM hosted_workers w JOIN users u ON u.id=w.service_user_id
      WHERE w.credential_hash=$1 AND w.revoked_at IS NULL AND w.expires_at>clock_timestamp() AND u.status='active' AND u.auth_provider='worker'`,
      [hashSecret(token)])).rows[0];
    if (!row) return null;
    const reported = typeof sandbox === 'string' && SANDBOX_REPORTS.includes(sandbox) ? sandbox : null;
    await this.pool.query(`UPDATE hosted_workers SET last_seen=clock_timestamp(), sandbox=COALESCE($2,sandbox) WHERE id=$1
      AND (last_seen IS NULL OR last_seen<clock_timestamp()-interval '10 seconds' OR ($2::text IS NOT NULL AND sandbox IS DISTINCT FROM $2))`, [row.worker_id, reported]).catch(() => undefined);
    return { via: 'worker', worker: { id: row.worker_id }, user: { id: row.id, username: row.username, displayName: row.display_name,
      email: null, passwordHash: null, role: row.role, status: row.status, authProvider: 'worker', createdAt: row.created_at, updatedAt: row.updated_at, lastLoginAt: null } as Principal['user'] };
  }

  /** A file for the ticket a worker is running: only what its claim listed (hosted-outputs.ts). */
  inputFile(principal: Principal, input: Parameters<HostedTasks['files']['input']>[1]) { return this.tasks.files.input(principal, input); }
  /** A worker's file for the ticket it holds (the gateway reads the bytes and the query; see hosted-outputs.ts). */
  attachFile(principal: Principal, input: Parameters<HostedTasks['files']['attach']>[1], body: Buffer) { return this.tasks.files.attach(principal, input, body); }

  /**
   * The only entry point for a worker credential. The command is matched against a fixed list, the project must be one the
   * worker was scoped to, and the lease functions then check, inside their own transaction, that the credential is still valid
   * and that the task's owner is this worker's own service account.
   */
  async handle(principal: Principal, command: unknown, raw: unknown) {
    if (principal.via !== 'worker' || !principal.worker) return forbid('Not a worker credential.');
    if (typeof command !== 'string' || !(WORKER_COMMANDS as readonly string[]).includes(command)) return forbid('Workers may only claim, acknowledge, heartbeat, report usage on and complete tasks.');
    const input = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Input;
    const w = principal.worker.id;
    if (command === 'worker.me') return this.tx(async db => {
      const row = (await db.query(`${SELECT} WHERE w.id=$1 AND w.revoked_at IS NULL AND w.expires_at>clock_timestamp() FOR SHARE OF w`, [w])).rows[0];
      if (!row) throw new PolicyError('Worker credential is not valid.', 401, 'auth');
      const v = view(row);
      return { id: v.id, name: v.name, status: v.status, expiresAt: v.expiresAt, projectIds: v.projectIds, maxActive: v.maxActive };
    });
    if (command === 'worker.claimNext') return this.claimNext(principal, input);
    if (command === 'worker.history') return this.history(principal, input);
    const projectId = typeof input.projectId === 'string' ? input.projectId : '';
    const scoped = (await this.pool.query('SELECT 1 FROM hosted_workers WHERE id=$1 AND $2=ANY(project_ids) AND \'dispatch\'=ANY(capabilities)', [w, projectId])).rowCount;
    if (!scoped) return forbid('This worker is not scoped to that project.');
    const action = command.slice('worker.'.length);
    const { projectId: _p, ...rest } = input;
    return this.tasks.run(projectId, principal, 'project.tasks.dispatch', { projectId, ...rest, action });
  }

  /**
   * What the server accepted from this worker, oldest first, one page at a time. `after` is the ordinal of the last entry the caller
   * has already processed (exclusive); `next` is the ordinal to send back. The same page can be asked for again and returns the same
   * entries, so a reader that crashes or reconnects between pages resumes from its own stored cursor without a gap and, if it keys
   * its work on `ordinal`, without a duplicate. Only this worker's own entries in its scoped projects are visible.
   */
  private async history(principal: Principal, input: Input) {
    const w = principal.worker!.id;
    const after = input.after === undefined ? '0' : typeof input.after === 'string' && /^\d{1,15}$/.test(input.after) ? input.after : bad('after must be a cursor returned earlier.');
    const limit = input.limit === undefined ? 50 : Number.isInteger(input.limit) && (input.limit as number) >= 1 && (input.limit as number) <= 100 ? input.limit as number : bad('limit must be 1 to 100.');
    const rows = (await this.pool.query(`SELECT h.ordinal::text,h.project_id,h.task_id,h.revision,h.operation,h.request_id,h.record->>'state' AS state
      FROM hosted_workers k JOIN hosted_task_history h ON h.org_id=k.org_id AND h.actor=k.service_user_id AND h.project_id=ANY(k.project_ids)
      WHERE k.id=$1 AND k.revoked_at IS NULL AND k.expires_at>clock_timestamp() AND h.ordinal>$2::bigint ORDER BY h.ordinal LIMIT $3`, [w, after, limit + 1])).rows;
    if (!rows.length && !(await this.pool.query('SELECT 1 FROM hosted_workers WHERE id=$1 AND revoked_at IS NULL AND expires_at>clock_timestamp()', [w])).rowCount) throw new PolicyError('Worker credential is not valid.', 401, 'auth');
    const page = rows.slice(0, limit);
    return { entries: page.map(r => ({ ordinal: r.ordinal, projectId: r.project_id, taskId: r.task_id, revision: r.revision, operation: r.operation, requestId: r.request_id, state: r.state })),
      next: page.length ? page[page.length - 1].ordinal : after, more: rows.length > limit };
  }

  /**
   * Picks the next ticket to claim for this worker and claims it through the same lease path every other client uses.
   * Candidates come from an index of each task's newest revision (partial index on state='todo'), at most CANDIDATES per call,
   * one lateral lookup per scoped project so a project full of held or blocked tickets cannot hide another project's work.
   * Admission is bounded three ways: the worker's own `maxActive`, a per-requester active-lease cap, and the project's own
   * dispatch capacity (inside the lease code). A repeated request id returns the lease it already won, never a second one.
   */
  private async claimNext(principal: Principal, input: Input) {
    const w = principal.worker!.id;
    const request = typeof input.requestId === 'string' && UUID.test(input.requestId) ? input.requestId : bad('requestId must be a UUID.');
    // A lease that expired is no longer being worked, so it does not use up the worker's own slots; the ticket waits for a person (needs input).
    const mine = await this.pool.query(`SELECT w.org_id,w.project_ids,w.max_active,w.status,w.location,
      (SELECT count(*)::int FROM hosted_task_leases l WHERE l.credential=$2 AND NOT l.completed AND l.expires_at>clock_timestamp()) AS active
      FROM hosted_workers w JOIN users u ON u.id=w.service_user_id WHERE w.id=$1 AND w.revoked_at IS NULL AND w.expires_at>clock_timestamp() AND u.status='active'`, [w, `worker:${w}`]);
    const me = mine.rows[0];
    if (!me) throw new PolicyError('Worker credential is not valid.', 401, 'auth');
    if (me.status !== 'active') throw new PolicyError('Worker is paused.', 409, 'paused');
    // A claim this request id already won (a lost response, a crash before the worker saw it): hand back the same lease.
    const won = (await this.pool.query(`SELECT l.project_id,l.task_id,l.revision,l.lease_id,l.expires_at,l.ack_id FROM hosted_task_leases l
      WHERE l.credential=$1 AND NOT l.completed AND left(l.claim_id,37)=$2`, [`worker:${w}`, `${request}.`])).rows[0];
    const handedOver = async (project: string, task: ProjectTaskView) => {
      const context = await this.tasks.claimContext(project, task);
      return { id: task.id, title: task.title, acceptance: task.acceptance, priority: task.priority, ...(context ? { context } : {}) };
    };
    const reply = async (row: { project_id: string; task_id: string; lease_id: string; expires_at: Date; revision: number; ack_id: string | null }) => {
      const task = await this.tasks.run(row.project_id, principal, 'project.tasks.get', { projectId: row.project_id, id: row.task_id }) as ProjectTaskView;
      return { phase: row.ack_id ? 'accepted' : 'claimed', projectId: row.project_id, leaseId: row.lease_id, revision: row.revision, expiresAt: row.expires_at.toISOString(),
        task: await handedOver(row.project_id, task) };
    };
    if (won) return reply(won);
    // Quiet hours and the agent's own spend cap apply to what it starts, not to a claim it already won or to what it holds (heartbeats and results are other commands).
    const gate = await claimGate(this.pool, w);
    if (gate) return { phase: 'idle', ...gate };
    if (me.active >= me.max_active) return { phase: 'idle', reason: 'worker-quota', retryAfterMs: 2000 };
    const candidates = (await this.pool.query(`
      SELECT c.project_id,c.task_id,c.revision FROM unnest($2::text[]) AS p(project_id)
      -- The project's route decides whether this worker may claim there at all, and whose tickets it may take: its own, and those of workers
      -- of the other kind (the route keeps them off this project, or on a hybrid project no office computer is online). See hosted-routing.ts.
      JOIN hosted_task_projects hp ON hp.org_id=$1 AND hp.project_id=p.project_id AND ${ROUTE_ALLOWS_SQL('$7::text', 'hp')}
      CROSS JOIN LATERAL (SELECT array_append(ARRAY(SELECT o.service_user_id FROM hosted_workers o WHERE o.org_id=$1 AND o.location<>$7::text
        AND ${USABLE_SQL('o', 'p.project_id')}), $3::text) AS ids) owners
      CROSS JOIN LATERAL (
        SELECT l.project_id,l.task_id,l.revision,l.priority,l.seq FROM hosted_task_latest l
        LEFT JOIN hosted_task_leases s ON s.org_id=l.org_id AND s.project_id=l.project_id AND s.task_id=l.task_id
        WHERE l.org_id=$1 AND l.project_id=p.project_id AND l.state='todo' AND l.owner_id=ANY(owners.ids)
          AND NOT EXISTS (SELECT 1 FROM hosted_task_projects hp WHERE hp.org_id=l.org_id AND hp.project_id=l.project_id AND ${NO_NEW_WORK_SQL('hp')})
          AND NOT EXISTS (SELECT 1 FROM unnest(l.deps) d WHERE NOT EXISTS (SELECT 1 FROM hosted_task_latest v
            WHERE v.org_id=l.org_id AND v.project_id=l.project_id AND v.task_id=d::uuid AND v.state='verified'))
          AND (s.task_id IS NULL OR s.completed OR (s.ack_id IS NULL AND s.expires_at<=clock_timestamp() AND (s.revision<>l.revision OR s.attempts<5)) OR ${CRASH_RETRY_DUE_SQL})
          -- A lease that ran out (even an accepted one) is not being worked, so it does not count against the requester's active cap.
          AND (SELECT count(*) FROM hosted_task_leases a JOIN hosted_task_latest al ON al.org_id=a.org_id AND al.project_id=a.project_id AND al.task_id=a.task_id
               WHERE al.creator=l.creator AND NOT a.completed AND a.expires_at>clock_timestamp()) < $4
        ORDER BY l.priority,l.seq LIMIT $5) c
      ORDER BY (SELECT count(*) FROM hosted_task_leases a WHERE a.org_id=$1 AND a.project_id=p.project_id AND NOT a.completed),
        c.priority, md5(p.project_id||$6), c.seq LIMIT $5`,
      [me.org_id, me.project_ids, principal.user.id, PER_PERSON_ACTIVE, CANDIDATES, request, me.location])).rows;
    for (const c of candidates) {
      try {
        const lease = await this.tasks.run(c.project_id, principal, 'project.tasks.dispatch',
          { projectId: c.project_id, id: c.task_id, revision: c.revision, action: 'claim', requestId: `${request}.${c.task_id}` }) as { leaseId: string; expiresAt: string; revision: number };
        const task = await this.tasks.run(c.project_id, principal, 'project.tasks.get', { projectId: c.project_id, id: c.task_id }) as ProjectTaskView;
        return { phase: 'claimed', projectId: c.project_id, leaseId: lease.leaseId, revision: lease.revision, expiresAt: lease.expiresAt,
          task: await handedOver(c.project_id, task) };
      } catch (error) {
        // Lost a race, hit the project's capacity or its retry backoff: try the next candidate. Anything else is a real failure.
        if (!(error instanceof PolicyError) || error.status !== 409) throw error;
      }
    }
    return { phase: 'idle', reason: candidates.length ? 'busy' : 'empty', retryAfterMs: candidates.length ? 1000 : 3000 };
  }
}

/** Run inside the project transaction: the worker may do nothing but lease operations on its scoped projects. */
export async function assertWorkerCommand(db: PoolClient, principal: Principal, project: string, command: string, input: Input) {
  if (principal.via !== 'worker') return;
  const id = principal.worker?.id;
  if (command !== 'project.tasks.dispatch' && command !== 'project.tasks.get') forbid('Workers may only claim, acknowledge, heartbeat, report usage on and complete tasks.');
  if (command === 'project.tasks.dispatch' && !['claim', 'ack', 'heartbeat', 'complete', 'usage'].includes(String(input.action))) forbid('Unsupported worker operation.');
  const ok = id && (await db.query(`SELECT 1 FROM hosted_workers WHERE id=$1 AND service_user_id=$2 AND $3=ANY(project_ids) AND 'dispatch'=ANY(capabilities)
    AND revoked_at IS NULL AND expires_at>clock_timestamp() FOR SHARE`, [id, principal.user.id, project])).rowCount;
  if (!ok) forbid('This worker is not scoped to that project.');
  if (command === 'project.tasks.get') {
    // A worker may read the task it holds a lease on and nothing else.
    const held = await db.query(`SELECT 1 FROM hosted_task_leases WHERE project_id=$1 AND task_id::text=$2 AND credential=$3 AND NOT completed`, [project, String(input.id), `worker:${id}`]);
    if (!held.rowCount) forbid('A worker can only read tasks it holds a lease on.');
  }
}

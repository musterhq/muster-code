import type { Pool, PoolClient } from 'pg';
import type { Principal } from '../auth/accounts.ts';
import { PolicyError } from '../policy.ts';
import { cleanName, digest, extensionOf, KINDS, MAX_OUTPUT_BYTES, MAX_OUTPUT_FILES, OutputRefusal, sniff, typeOfName } from '../output-rules.ts';
import { access } from './task-access.ts';
import { credential, lease } from './task-leases.ts';

/**
 * Files a hosted worker hands in with its result (hosted task path only).
 *
 * A file is attached to one ticket, under the lease that is running it: the lease id, the worker's own credential, the ticket's current
 * revision and an unexpired, accepted, not yet completed lease must all match, so a stale or replaced lease cannot attach anything. The bytes
 * live in PostgreSQL (so the existing backup covers them), keyed by the ticket and the file's name, with the SHA-256 of what was stored.
 * Reading is the ticket's own read rule: whoever may open the ticket may download its files, and nobody else.
 */
export const outputSchema = `
CREATE TABLE IF NOT EXISTS hosted_task_outputs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL, project_id text NOT NULL, task_id uuid NOT NULL, revision integer NOT NULL,
  name text NOT NULL, size bigint NOT NULL CHECK(size >= 0), sha256 text NOT NULL CHECK(sha256 ~ '^[0-9a-f]{64}$'), content_type text NOT NULL,
  state text NOT NULL DEFAULT 'stored' CHECK(state IN ('stored','too-large','removed')),
  content bytea, CHECK((state = 'stored') = (content IS NOT NULL)),
  lease_id text NOT NULL, request_id text NOT NULL, actor text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(), removed_at timestamptz, removed_by text,
  FOREIGN KEY(org_id,project_id) REFERENCES hosted_task_projects,
  UNIQUE(org_id,project_id,task_id,name)
);
CREATE INDEX IF NOT EXISTS hosted_task_outputs_project ON hosted_task_outputs(project_id,created_at DESC);`;

export type OutputState = 'stored' | 'too-large' | 'removed';
/** What a person or a phone is shown about one file: never the bytes. */
export interface HostedFile { id: string; projectId: string; taskId: string; name: string; size: number; sha256: string; contentType: string; state: OutputState; at: string; /** The attempt that attached it (the last one, when a later attempt sent the same name again). */ leaseId: string }

const fail = (message: string, status = 400, code = 'bad-input'): never => { throw new PolicyError(message, status, code); };
export { MAX_OUTPUT_BYTES, MAX_OUTPUT_FILES };
/** The shared file rules refuse with their own error; the server speaks PolicyError. */
const rule = <T>(fn: () => T): T => { try { return fn(); } catch (error) { if (error instanceof OutputRefusal) throw new PolicyError(error.message, error.status, error.code); throw error; } };

const view = (row: Record<string, any>): HostedFile => ({ id: row.id, projectId: row.project_id, taskId: row.task_id, name: row.name, size: Number(row.size), sha256: row.sha256,
  contentType: row.content_type, state: row.state, at: new Date(row.created_at).toISOString(), leaseId: row.lease_id });
const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const COLUMNS = 'id,project_id,task_id::text AS task_id,name,size,sha256,content_type,state,created_at,lease_id';

export interface AttachInput { projectId: string; taskId: string; revision: number; leaseId: string; requestId: string; name: string; sha256?: string; tooLarge?: boolean; size?: number }
/** One file a running ticket asks for: something it was handed with its claim (ticket-context.ts). */
export interface InputRequest { projectId: string; taskId: string; revision: number; leaseId: string; fileId: string }
export interface Download { file: HostedFile; content: Buffer; /** Never rendered by a browser: html and svg. */ attachment: boolean }

export class HostedOutputs {
  constructor(private readonly pool: Pool) {}
  private async tx<T>(fn: (db: PoolClient) => Promise<T>): Promise<T> {
    const db = await this.pool.connect();
    try { await db.query('BEGIN'); const out = await fn(db); await db.query('COMMIT'); return out; }
    catch (error) {
      await db.query('ROLLBACK').catch(() => undefined);
      if (error instanceof PolicyError) throw error;
      throw new PolicyError('Output storage failed.', 503, 'task-storage');
    } finally { db.release(); }
  }

  /** The organization of the project, once it is certain that this worker is running this ticket now: scoped to the project, and its lease accepted, current and not over. */
  private async running(db: PoolClient, principal: Principal, input: Pick<InputRequest, 'projectId' | 'taskId' | 'revision' | 'leaseId'>, refusal: string): Promise<string> {
    const scope = (await db.query('SELECT org_id FROM hosted_task_projects WHERE project_id=$1 FOR SHARE', [input.projectId])).rows[0];
    const scoped = scope && (await db.query(`SELECT 1 FROM hosted_workers WHERE id=$1 AND service_user_id=$2 AND $3=ANY(project_ids) AND 'dispatch'=ANY(capabilities)
      AND revoked_at IS NULL AND expires_at>clock_timestamp() FOR SHARE`, [principal.worker!.id, principal.user.id, input.projectId])).rowCount;
    if (!scoped) return fail('This worker is not scoped to that project.', 403, 'forbidden');
    const binding = await credential(db, principal), org = scope.org_id as string;
    const held = await lease(db, [org, input.projectId], input.taskId);
    const latest = (await db.query('SELECT revision FROM hosted_task_latest WHERE org_id=$1 AND project_id=$2 AND task_id::text=$3', [org, input.projectId, input.taskId])).rows[0];
    // The lease must be this worker's, this run's, accepted, current and still running; anything else is a stale one.
    if (!held || held.credential !== binding || held.lease_id !== input.leaseId || !held.ack_id || held.completed || held.expired || !latest || latest.revision !== input.revision || held.revision !== input.revision)
      return fail(refusal, 403, 'forbidden');
    return org;
  }

  /**
   * One file for the worker that is running a ticket: something an earlier attempt at the same ticket handed in, or what the approved attempt of a ticket it
   * waited for handed in. That is exactly what its claim listed. Any other file is "not found", whether or not it exists.
   */
  async input(principal: Principal, input: InputRequest): Promise<Download> {
    if (principal.via !== 'worker' || !principal.worker) return fail('Only a worker fetches files this way.', 403, 'forbidden');
    if (!UUID.test(input.leaseId) || !UUID.test(input.taskId) || !Number.isInteger(input.revision)) return fail('Invalid request.');
    return this.tx(async db => {
      const org = await this.running(db, principal, input, 'This lease cannot fetch files.');
      const row = UUID.test(input.fileId) ? (await db.query(`SELECT ${COLUMNS.split(',').map(c => `o.${c}`).join(',')},o.content FROM hosted_task_outputs o
        JOIN hosted_task_latest l USING(org_id,project_id,task_id) JOIN hosted_task_leases s USING(org_id,project_id,task_id)
        WHERE o.id=$1 AND o.org_id=$2 AND o.project_id=$3 AND (
          (o.task_id=$4 AND o.lease_id<>s.lease_id::text)
          OR (l.state='verified' AND s.completed AND o.lease_id=s.lease_id::text AND o.task_id::text IN (
            SELECT jsonb_array_elements_text(h.record->'dependencies') FROM hosted_task_history h WHERE h.org_id=$2 AND h.project_id=$3 AND h.task_id=$4 AND h.revision=$5)))`,
        [input.fileId, org, input.projectId, input.taskId, input.revision])).rows[0] : undefined;
      if (!row) return fail('File not found.', 404, 'not-found');
      return this.kept(row);
    });
  }

  /** A worker attaches one file to the ticket it holds. Sending the same request again returns the same record and stores nothing twice. */
  async attach(principal: Principal, input: AttachInput, body: Buffer): Promise<HostedFile> {
    if (principal.via !== 'worker' || !principal.worker) return fail('Only a worker attaches files.', 403, 'forbidden');
    const name = rule(() => cleanName(input.name));
    if (!/^[0-9a-f-]{36}$/.test(input.leaseId) || !input.requestId || input.requestId.length > 128 || !Number.isInteger(input.revision)) return fail('Invalid request.');
    const tooLarge = input.tooLarge === true;
    if (!tooLarge && body.length > MAX_OUTPUT_BYTES) return fail(`A file may be at most ${MAX_OUTPUT_BYTES / 1024 / 1024} MB.`, 413, 'too-large');
    const sha = tooLarge ? (input.sha256 ?? '') : digest(body);
    if (!/^[0-9a-f]{64}$/.test(sha)) return fail('Invalid checksum.');
    if (!tooLarge && input.sha256 && input.sha256 !== sha) return fail('The file did not arrive intact (checksum mismatch).', 422, 'checksum');
    if (tooLarge && !(Number.isInteger(input.size) && (input.size as number) > MAX_OUTPUT_BYTES)) return fail('Invalid size.');
    const kind = tooLarge ? { contentType: rule(() => typeOfName(name)), download: false } : rule(() => sniff(name, body));
    const state: OutputState = tooLarge ? 'too-large' : 'stored';
    const size = tooLarge ? input.size! : body.length;
    return this.tx(async db => {
      const org = await this.running(db, principal, input, 'This lease cannot attach files.');
      const rows = (await db.query(`SELECT ${COLUMNS},request_id FROM hosted_task_outputs WHERE org_id=$1 AND project_id=$2 AND task_id::text=$3`, [org, input.projectId, input.taskId])).rows;
      const same = rows.find(r => r.name === name);
      const reused = rows.find(r => r.request_id === input.requestId);
      if (reused && (reused.name !== name || reused.sha256 !== sha)) return fail('Request ID already used.', 409, 'conflict');
      if (same && same.state === 'removed') return fail('This file was removed by a person and cannot be attached again.', 409, 'conflict');
      // The same bytes from a later attempt become that attempt's file: it is what the attempt handed in, and what is approved with it.
      if (same && same.sha256 === sha && same.state === state && same.lease_id === input.leaseId) return view(same);
      if (!same && rows.length >= MAX_OUTPUT_FILES) return fail(`A ticket may have at most ${MAX_OUTPUT_FILES} files.`, 409, 'too-many');
      const content = state === 'stored' ? body : null;
      const saved = same
        ? await db.query(`UPDATE hosted_task_outputs SET revision=$2,size=$3,sha256=$4,content_type=$5,state=$6,content=$7,lease_id=$8,request_id=$9,actor=$10,created_at=clock_timestamp()
            WHERE id=$1 RETURNING ${COLUMNS}`, [same.id, input.revision, size, sha, kind.contentType, state, content, input.leaseId, input.requestId, principal.user.id])
        : await db.query(`INSERT INTO hosted_task_outputs(org_id,project_id,task_id,revision,name,size,sha256,content_type,state,content,lease_id,request_id,actor)
            VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING ${COLUMNS}`, [org, input.projectId, input.taskId, input.revision, name, size, sha, kind.contentType, state, content, input.leaseId, input.requestId, principal.user.id]);
      return view(saved.rows[0]);
    });
  }

  /** The files of these tickets, newest first, without bytes. The caller has already narrowed the projects to what the person may see. */
  async filesOf(projectIds: readonly string[], taskIds?: readonly string[]): Promise<Map<string, HostedFile[]>> {
    const out = new Map<string, HostedFile[]>();
    if (!projectIds.length) return out;
    const rows = (await this.pool.query(`SELECT ${COLUMNS} FROM hosted_task_outputs WHERE project_id=ANY($1::text[]) AND ($2::text[] IS NULL OR task_id::text=ANY($2::text[]))
      ORDER BY created_at DESC, name LIMIT 5000`, [[...projectIds], taskIds ? [...taskIds] : null])).rows;
    for (const row of rows) { const list = out.get(row.task_id) ?? []; list.push(view(row)); out.set(row.task_id, list); }
    return out;
  }

  /** A file for a person: the ticket's read rule decides, and a ticket the person cannot open is reported as missing. */
  async read(principal: Principal, id: string): Promise<Download> { return this.load(principal, id, true); }
  /** The same checks as `read`, without the bytes: what a download link is made after. */
  async peek(principal: Principal, id: string): Promise<HostedFile> { return (await this.load(principal, id, false)).file; }
  private async load(principal: Principal, id: string, withContent: boolean): Promise<Download> {
    if (!/^[0-9a-f-]{36}$/.test(id)) return fail('File not found.', 404, 'not-found');
    const row = (await this.pool.query(`SELECT ${COLUMNS}${withContent ? ',content' : ''} FROM hosted_task_outputs WHERE id=$1`, [id])).rows[0];
    if (!row) return fail('File not found.', 404, 'not-found');
    await this.canRead(principal, row.project_id);
    return this.kept(row);
  }
  /** What is still there of a file; one that is gone says why. */
  private kept(row: Record<string, any>): Download {
    const file = view(row);
    if (file.state === 'removed') return fail('This file was removed.', 410, 'gone');
    if (file.state === 'too-large') return fail(`This file was larger than ${MAX_OUTPUT_BYTES / 1024 / 1024} MB and was not kept.`, 410, 'too-large');
    return { file, content: row.content as Buffer, attachment: Boolean(KINDS[extensionOf(file.name)]?.download) };
  }

  private async canRead(principal: Principal, projectId: string) {
    if (principal.via === 'worker') return fail('Not found.', 404, 'not-found');
    const db = await this.pool.connect();
    try {
      await access(db, projectId, principal.user.id, false);
    } catch (error) {
      if (error instanceof PolicyError) return fail('File not found.', 404, 'not-found');
      throw error;
    } finally { db.release(); }
  }

  /** An editor of the project (or an administrator) drops a file's bytes. The record stays, as "removed", so the ticket's history is honest. */
  async remove(principal: Principal, id: string): Promise<HostedFile> {
    return this.tx(async db => {
      const row = (await db.query('SELECT project_id FROM hosted_task_outputs WHERE id=$1', [id])).rows[0];
      if (!row) return fail('File not found.', 404, 'not-found');
      await access(db, row.project_id, principal.user.id, true).catch(() => fail('File not found.', 404, 'not-found'));
      const done = await db.query(`UPDATE hosted_task_outputs SET state='removed',content=NULL,removed_at=clock_timestamp(),removed_by=$2 WHERE id=$1 RETURNING ${COLUMNS}`, [id, principal.user.id]);
      return view(done.rows[0]);
    });
  }
}

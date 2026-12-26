import { createHash, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import type { Pool, PoolClient } from 'pg';
import { LEGACY_STATUS, TASK_STATES, type TaskAttempt, type TaskPriority, type TaskState, type ProjectTaskView } from '../../../agent-app/src/shared/domains/projects-protocol.ts';
import { PolicyError } from '../policy.ts';

/*
 * Moves one project's tasks from the desktop runtime's SQLite file (`muster-project-tasks.sqlite`) to PostgreSQL task storage, and back.
 *
 * One owner at every instant. The move is: plan (read-only) -> fence+archive in SQLite (one BEGIN IMMEDIATE transaction) -> copy+verify+enroll
 * in PostgreSQL (one transaction, the single commit point) . A fault before the PostgreSQL commit puts the SQLite rows back and fails the
 * migration; a crash between the two leaves a visible `interrupted` state that `recover` resolves deterministically from the PostgreSQL row.
 * The SQLite fence is enforced by database triggers, so even a runtime process that knows nothing about this module cannot write tasks
 * for the project. There is no silent fallback: while fenced, SQLite refuses task writes and holds no live task rows.
 *
 * Source rows are mutable (current revision only), so each task becomes one PostgreSQL history row at its current revision. Earlier
 * revisions never existed in SQLite and are not invented. The original rows are kept in `task_migration_archive` until rollback.
 */

export const migrationSchema = `
CREATE TABLE IF NOT EXISTS hosted_task_migrations (
  id uuid PRIMARY KEY, org_id uuid NOT NULL REFERENCES hosted_task_org(id), project_id text NOT NULL,
  state text NOT NULL CHECK(state IN ('started','cutover','exporting','rolled-back','failed')),
  plan_hash text NOT NULL, counts jsonb NOT NULL, owner_map jsonb NOT NULL DEFAULT '{}'::jsonb,
  operator text NOT NULL, detail text, export jsonb,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(), updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE UNIQUE INDEX IF NOT EXISTS hosted_task_migration_active ON hosted_task_migrations(project_id) WHERE state IN ('started','cutover','exporting');
CREATE TABLE IF NOT EXISTS hosted_task_seq_floor (
  org_id uuid NOT NULL, project_id text NOT NULL, floor integer NOT NULL CHECK(floor >= 0), PRIMARY KEY(org_id,project_id)
);`;

type Row = Record<string, unknown>;
export interface MigrationIssue { code: string; message: string; count?: number; taskId?: string }
export interface MigrationPlan {
  projectId: string; hash: string; seqFloor: number;
  counts: { tasks: number; byState: Record<string, number>; evidence: number; attempts: number; dependencies: number; revisionsAtSource: number; archivedRows: Record<string, number> };
  blockers: MigrationIssue[]; warnings: Array<MigrationIssue & { needsAck: boolean }>;
  taskHashes: Record<string, string>;
}
export interface MigrationOptions { projectId: string; ownerMap?: Record<string, string>; acknowledge?: string[]; expectPlanHash?: string }
export interface MigrationHooks { afterFence?: () => Promise<void> | void; beforePostgresCommit?: (db: PoolClient) => Promise<void> | void; afterPostgresRelease?: () => Promise<void> | void }
export type TaskOwnerState = 'sqlite' | 'postgres' | 'interrupted';

const TABLES = ['tasks', 'attempts', 'leases', 'dispatch_receipts', 'worker_delivery'] as const;
const FENCED = [...TABLES, 'team_queue'] as const;
const MAX_TASKS = 10_000, MAX_ATTEMPTS = 20, UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const CLOSED_STATES: readonly TaskState[] = ['backlog', 'blocked', 'implemented', 'failed', 'cancelled'];
const DERIVED = ['ready', 'verificationStale', 'waitingChatId'] as const;
const now = () => new Date().toISOString();

const sortKeys = (_: string, v: unknown) => v && typeof v === 'object' && !Array.isArray(v)
  ? Object.fromEntries(Object.entries(v as Row).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) : v;
export const canonical = (v: unknown) => JSON.stringify(v, sortKeys);
export const digest = (v: unknown) => createHash('sha256').update(canonical(v)).digest('hex');
/** The comparable part of a task: derived read-time fields are recomputed by each store and never compared. */
export function stable(record: Row): Row {
  const copy: Row = JSON.parse(JSON.stringify(record));
  for (const key of DERIVED) delete copy[key];
  return copy;
}
export const recordHash = (record: Row) => digest(stable(record));

const parseList = (v: unknown): string[] => { try { const r = JSON.parse(String(v)); return Array.isArray(r) && r.every(x => typeof x === 'string') ? r : []; } catch { return []; } };
const parseObject = (v: unknown) => { if (typeof v !== 'string') return null; try { const r = JSON.parse(v); return r && typeof r === 'object' && typeof r.kind === 'string' ? r : null; } catch { return null; } };
const attemptOf = (r: Row): TaskAttempt => ({ id: String(r.id), chatId: String(r.chat_id), runId: typeof r.run_id === 'string' ? r.run_id : null,
  trigger: (r.trigger as TaskAttempt['trigger']) ?? 'user', startedAt: String(r.started_at), endedAt: typeof r.ended_at === 'string' ? r.ended_at : null,
  status: r.status as TaskAttempt['status'], contextVersion: r.context_version == null ? null : Number(r.context_version), ...(typeof r.error === 'string' ? { error: r.error } : {}) });

interface Source { rows: Record<(typeof FENCED)[number], Row[]>; seq: number; assignments: number; fenced: Row | undefined; suspended: boolean; activity: number; decisions: number }

function readSource(db: DatabaseSync, projectId: string): Source {
  const all = (sql: string, ...args: (string | number)[]) => db.prepare(sql).all(...args) as Row[];
  const rows = Object.fromEntries(FENCED.map(t => [t, all(`SELECT * FROM ${t} WHERE project_id=? ${t === 'tasks' ? 'ORDER BY created_at,id LIMIT ?' : ''}`, projectId, ...(t === 'tasks' ? [MAX_TASKS + 1] : []))])) as Source['rows'];
  const scalar = (sql: string) => Number((db.prepare(sql).get(projectId) as { n: number }).n);
  return { rows, seq: Number((db.prepare('SELECT last FROM task_seq WHERE project_id=?').get(projectId) as { last: number } | undefined)?.last ?? 0),
    assignments: scalar('SELECT count(*) AS n FROM group_assignments WHERE project_id=? AND delivered=0'),
    // The fence table only exists once a migration has been attempted; planning never creates it.
    fenced: db.prepare("SELECT 1 FROM sqlite_master WHERE name='task_migration_fence'").get() ? db.prepare('SELECT * FROM task_migration_fence WHERE project_id=?').get(projectId) as Row | undefined : undefined,
    suspended: Boolean(db.prepare('SELECT 1 FROM suspended_projects WHERE project_id=?').get(projectId)),
    activity: scalar('SELECT count(*) AS n FROM activity WHERE project_id=?'), decisions: scalar('SELECT count(*) AS n FROM decisions WHERE project_id=?') };
}

/** Maps raw SQLite task rows to the records PostgreSQL stores. `owner` is the already-resolved server owner. */
export function taskRecords(tasks: Row[], attempts: Row[], owners: (task: Row) => { kind: 'user' | 'agent'; id: string }): ProjectTaskView[] {
  const byTask = new Map<string, Row[]>();
  for (const a of attempts) { const list = byTask.get(String(a.task_id)) ?? []; list.push(a); byTask.set(String(a.task_id), list); }
  const out = tasks.map((r): ProjectTaskView => {
    const state = TASK_STATES.includes(r.status as TaskState) ? r.status as TaskState : 'todo', priority = Number(r.priority ?? 2);
    const mine = (byTask.get(String(r.id)) ?? []).sort((a, b) => String(b.started_at).localeCompare(String(a.started_at)) || String(b.id).localeCompare(String(a.id))).slice(0, MAX_ATTEMPTS);
    return { id: String(r.id), projectId: String(r.project_id), title: String(r.title), status: LEGACY_STATUS[state], state, dependencies: parseList(r.dependencies),
      acceptance: String(r.acceptance), evidence: parseList(r.evidence),
      ...(typeof r.run_chat_id === 'string' ? { runChatId: r.run_chat_id } : {}), ...(typeof r.run_request_id === 'string' ? { runRequestId: r.run_request_id } : {}),
      ...(typeof r.run_error === 'string' ? { runError: r.run_error } : {}), revision: Number(r.revision), createdAt: String(r.created_at), updatedAt: String(r.updated_at),
      owner: owners(r), priority: (priority >= 0 && priority <= 3 ? priority : 2) as TaskPriority, artifacts: parseList(r.artifacts), attempts: mine.map(attemptOf),
      verification: parseObject(r.verification), permissionMode: ['read-only', 'workspace', 'full'].includes(String(r.permission_mode)) ? r.permission_mode as ProjectTaskView['permissionMode'] : null,
      budgetMinutes: r.budget_minutes == null ? null : Number(r.budget_minutes), blockedBy: typeof r.blocked_by === 'string' ? r.blocked_by : null,
      parentId: typeof r.parent_id === 'string' ? r.parent_id : null, seq: r.seq == null ? null : Number(r.seq),
      ready: false, verificationStale: false, waitingChatId: null };
  });
  const verified = new Set(out.filter(t => t.state === 'verified').map(t => t.id));
  for (const t of out) t.ready = t.state === 'todo' && t.dependencies.every(d => verified.has(d));
  return out;
}

const ownerKey = (r: Row) => `${r.owner_kind === 'user' ? 'user' : 'agent'}:${String(r.owner_id ?? 'agent')}`;

function cycle(tasks: ProjectTaskView[]): string | undefined {
  const deps = new Map(tasks.map(t => [t.id, t.dependencies])), state = new Map<string, 1 | 2>();
  const visit = (id: string): string | undefined => {
    if (state.get(id) === 2) return undefined;
    if (state.get(id) === 1) return id;
    state.set(id, 1);
    for (const d of deps.get(id) ?? []) { const hit = deps.has(d) ? visit(d) : undefined; if (hit) return hit; }
    state.set(id, 2);
    return undefined;
  };
  for (const t of tasks) { const hit = visit(t.id); if (hit) return hit; }
  return undefined;
}

function ensureSqliteSchema(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS task_migration_fence(project_id TEXT PRIMARY KEY,migration_id TEXT NOT NULL,fenced_at TEXT NOT NULL,added_suspension INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS task_migration_archive(migration_id TEXT NOT NULL,table_name TEXT NOT NULL,row_json TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS task_migration_archive_id ON task_migration_archive(migration_id);
    ${FENCED.map(t => `CREATE TRIGGER IF NOT EXISTS task_migration_fence_${t} BEFORE INSERT ON ${t}
      WHEN EXISTS(SELECT 1 FROM task_migration_fence WHERE project_id=NEW.project_id)
      BEGIN SELECT RAISE(ABORT,'Task storage for this project moved to PostgreSQL.'); END;`).join('\n')}`);
}

function openSqlite(path: string, readOnly: boolean): DatabaseSync {
  if (!existsSync(path)) throw new PolicyError('The runtime task database does not exist.', 404, 'not-found');
  const db = new DatabaseSync(path, readOnly ? { readOnly: true } : {});
  db.exec('PRAGMA busy_timeout=5000;');
  return db;
}

async function inTransaction<T>(pool: Pool, fn: (db: PoolClient) => Promise<T>): Promise<T> {
  const db = await pool.connect();
  try { await db.query('BEGIN'); const result = await fn(db); await db.query('COMMIT'); return result; }
  catch (error) { await db.query('ROLLBACK').catch(() => undefined); throw error; }
  finally { db.release(); }
}

export class TaskMigration {
  constructor(private readonly pool: Pool, private readonly sqlitePath: string, private readonly hooks: MigrationHooks = {}) {}

  // ---------------------------------------------------------------- plan (read-only on both stores)
  async plan(options: MigrationOptions): Promise<MigrationPlan> {
    const db = openSqlite(this.sqlitePath, true);
    try { return await this.planFrom(readSource(db, options.projectId), options); } finally { db.close(); }
  }

  private async planFrom(source: Source, options: MigrationOptions): Promise<MigrationPlan> {
    const { projectId } = options, map = options.ownerMap ?? {}, blockers: MigrationIssue[] = [], warnings: MigrationPlan['warnings'] = [];
    const block = (code: string, message: string, extra: Partial<MigrationIssue> = {}) => blockers.push({ code, message, ...extra });
    const tasks = source.rows.tasks;
    if (tasks.length > MAX_TASKS) block('too-many-tasks', `A project may hold at most ${MAX_TASKS} tasks to migrate.`);
    if (source.fenced) block('already-fenced', 'Task storage for this project is already fenced by an earlier migration. Run status, then recover.');
    const existing = (await this.pool.query(`SELECT
      EXISTS(SELECT FROM hosted_task_projects WHERE project_id=$1) AS enrolled, EXISTS(SELECT FROM hosted_task_intents WHERE project_id=$1) AS reserved,
      EXISTS(SELECT FROM hosted_task_migrations WHERE project_id=$1 AND state IN ('started','cutover','exporting')) AS active`, [projectId])).rows[0];
    if (existing.enrolled || existing.reserved) block('already-postgres', 'This project already stores tasks in PostgreSQL.');
    else if (existing.active) block('active-migration', 'A migration for this project is already in progress.');
    for (const t of tasks) if (!UUID.test(String(t.id))) block('bad-task-id', 'PostgreSQL task ids must be UUIDs; renumbering would break links from chats and artifacts.', { taskId: String(t.id) });
    for (const t of tasks) if (t.status === 'running' || t.status === 'needs-input') block('running-task', 'A run is attached to this task. Finish, block or cancel it first.', { taskId: String(t.id) });
    const nowMs = Date.now();
    for (const l of source.rows.leases) if (Number(l.expires_at) > nowMs) block('active-lease', 'A scheduler lease is still live on this task.', { taskId: String(l.task_id) });
    if (source.assignments) block('pending-assignment', 'Group assignments are waiting to be delivered.', { count: source.assignments });
    if (source.rows.team_queue.length) block('queued-team', 'Team launches are queued for this project.', { count: source.rows.team_queue.length });

    // Owners: PostgreSQL tasks belong to people who can write the project.
    const keys = [...new Set(tasks.map(ownerKey))], target = (key: string) => map[key] ?? (key.startsWith('user:') ? key.slice(5) : undefined);
    const users = (await this.pool.query(`SELECT u.id,u.role,u.status,a.role AS grant_role FROM users u
      LEFT JOIN project_access a ON a.user_id=u.id AND a.project_id=$2 WHERE u.id=ANY($1::text[])`, [keys.map(target).filter(Boolean), projectId])).rows;
    const allowed = (id: string | undefined) => { const u = users.find(x => x.id === id); return Boolean(u && u.status === 'active' &&
      (['owner', 'admin'].includes(u.role) || (u.role === 'member' && ['owner', 'editor'].includes(u.grant_role)))); };
    for (const key of keys) {
      const id = target(key);
      if (!id) block('unmapped-owner', `Task owner ${key} has no server user. Map it with ownerMap.`, { count: tasks.filter(t => ownerKey(t) === key).length });
      else if (!allowed(id)) block('owner-no-access', `Owner ${key} maps to a user who is inactive or cannot write this project.`, { count: tasks.filter(t => ownerKey(t) === key).length });
    }

    const owners = (r: Row) => ({ kind: 'user' as const, id: target(ownerKey(r)) ?? String(r.owner_id) });
    const records = taskRecords(tasks.slice(0, MAX_TASKS), source.rows.attempts, owners), ids = new Set(records.map(t => t.id));
    for (const t of records) {
      if (t.dependencies.length > 50) block('too-many-dependencies', 'A task may depend on at most 50 others.', { taskId: t.id });
      if (t.dependencies.some(d => !ids.has(d))) block('dependency-missing', 'A dependency is missing or belongs to another project.', { taskId: t.id });
    }
    const loop = cycle(records);
    if (loop) block('dependency-cycle', 'The dependency graph has a cycle.', { taskId: loop });

    const closed = records.filter(t => CLOSED_STATES.includes(t.state)).length;
    if (closed) warnings.push({ code: 'closed-states', needsAck: true, count: closed, message: 'Tasks in backlog, blocked, implemented, failed or cancelled are kept and readable, but PostgreSQL task storage cannot move them to another state yet.' });
    const revisions = records.filter(t => t.revision > 0).length;
    if (revisions) warnings.push({ code: 'prior-revisions-unavailable', needsAck: false, count: revisions, message: 'SQLite keeps only the current revision of a task. Each task starts its PostgreSQL history at its current revision.' });
    if (source.activity || source.decisions) warnings.push({ code: 'runtime-records-stay', needsAck: false, count: source.activity + source.decisions, message: 'Activity, decisions and coordinator records stay in the runtime and keep showing beside the PostgreSQL task activity.' });

    const taskHashes = Object.fromEntries(records.map(t => [t.id, recordHash(t as unknown as Row)]));
    const byState: Record<string, number> = {};
    for (const t of records) byState[t.state] = (byState[t.state] ?? 0) + 1;
    const seqFloor = Math.max(source.seq, ...records.map(t => t.seq ?? 0), 0);
    const counts = { tasks: records.length, byState, evidence: records.reduce((n, t) => n + t.evidence.length, 0), attempts: records.reduce((n, t) => n + t.attempts.length, 0),
      dependencies: records.reduce((n, t) => n + t.dependencies.length, 0), revisionsAtSource: records.reduce((n, t) => n + t.revision, 0),
      archivedRows: Object.fromEntries(TABLES.map(t => [t, source.rows[t].length])) };
    const hash = digest({ projectId, seqFloor, hashes: Object.entries(taskHashes).sort(([a], [b]) => a < b ? -1 : 1) });
    return { projectId, hash, seqFloor, counts, blockers, warnings, taskHashes };
  }

  // ---------------------------------------------------------------- apply: fence+archive, copy, verify, enroll
  async apply(options: MigrationOptions & { operator: string }) {
    const plan = await this.plan(options);
    this.admit(plan, options);
    const operator = (await this.pool.query("SELECT 1 FROM users WHERE id=$1 AND status='active' AND role IN ('owner','admin')", [options.operator])).rowCount;
    if (!operator) throw new PolicyError('The operator must be an active owner or administrator.', 403, 'forbidden');
    const id = randomUUID();
    try {
      await this.pool.query(`INSERT INTO hosted_task_migrations(id,org_id,project_id,state,plan_hash,counts,owner_map,operator)
        SELECT $1,id,$2,'started',$3,$4,$5,$6 FROM hosted_task_org`, [id, options.projectId, plan.hash, plan.counts, options.ownerMap ?? {}, options.operator]);
    } catch { throw new PolicyError('A migration for this project is already in progress.', 409, 'conflict'); }
    try {
      const frozen = this.fence(id, options, plan);
      await this.hooks.afterFence?.();
      await this.copy(id, frozen, plan, options);
    } catch (error) {
      await this.abort(id, error).catch(() => undefined);
      throw error;
    }
    return { migrationId: id, plan };
  }

  private admit(plan: MigrationPlan, options: MigrationOptions) {
    if (plan.blockers.length) throw Object.assign(new PolicyError(`Migration is blocked: ${plan.blockers.map(b => b.code).join(', ')}.`, 409, 'blocked'), { plan });
    const missing = plan.warnings.filter(w => w.needsAck && !options.acknowledge?.includes(w.code));
    if (missing.length) throw Object.assign(new PolicyError(`Acknowledge before migrating: ${missing.map(w => w.code).join(', ')}.`, 409, 'needs-acknowledgement'), { plan });
    if (options.expectPlanHash && options.expectPlanHash !== plan.hash) throw Object.assign(new PolicyError('The project changed since the dry run. Plan again.', 409, 'conflict'), { plan });
  }

  /** SQLite side: one write transaction that re-checks the plan under lock, archives the rows, empties the live tables and sets the fence. */
  private fence(id: string, options: MigrationOptions, expected: MigrationPlan) {
    const db = openSqlite(this.sqlitePath, false);
    try {
      ensureSqliteSchema(db);
      db.exec('BEGIN IMMEDIATE');
      try {
        const source = readSource(db, options.projectId);
        // Re-plan against the locked source; the PostgreSQL side was checked just before and is checked again at commit.
        const locked = this.localPlan(source, options);
        if (locked.hash !== expected.hash) throw new PolicyError('The project changed while the migration started.', 409, 'conflict');
        const insert = db.prepare('INSERT INTO task_migration_archive VALUES(?,?,?)');
        for (const t of TABLES) for (const row of source.rows[t]) insert.run(id, t, JSON.stringify(row));
        insert.run(id, 'task_seq', JSON.stringify({ last: source.seq }));
        for (const t of ['dispatch_receipts', 'leases', 'attempts', 'tasks'] as const) db.prepare(`DELETE FROM ${t} WHERE project_id=?`).run(options.projectId);
        db.prepare('DELETE FROM worker_delivery WHERE project_id=?').run(options.projectId);
        const added = source.suspended ? 0 : 1;
        if (added) db.prepare('INSERT INTO suspended_projects VALUES(?,?)').run(options.projectId, now());
        db.prepare('INSERT INTO task_migration_fence VALUES(?,?,?,?)').run(options.projectId, id, now(), added);
        db.exec('COMMIT');
        return source;
      } catch (error) { db.exec('ROLLBACK'); throw error; }
    } finally { db.close(); }
  }

  /** The source-only part of planning, usable inside the SQLite lock (the PostgreSQL checks need an async pool). */
  private localPlan(source: Source, options: MigrationOptions): { hash: string } {
    const map = options.ownerMap ?? {}, target = (key: string) => map[key] ?? (key.startsWith('user:') ? key.slice(5) : String(key));
    const records = taskRecords(source.rows.tasks.slice(0, MAX_TASKS), source.rows.attempts, r => ({ kind: 'user', id: target(ownerKey(r)) }));
    const seqFloor = Math.max(source.seq, ...records.map(t => t.seq ?? 0), 0);
    return { hash: digest({ projectId: options.projectId, seqFloor, hashes: records.map(t => [t.id, recordHash(t as unknown as Row)]).sort(([a], [b]) => a! < b! ? -1 : 1) }) };
  }

  /** PostgreSQL side: copy, verify against the plan, enroll. The commit is the cutover. */
  private async copy(id: string, source: Source, plan: MigrationPlan, options: MigrationOptions & { operator: string }) {
    const map = options.ownerMap ?? {}, target = (key: string) => map[key] ?? key.slice(5);
    const records = taskRecords(source.rows.tasks, source.rows.attempts, r => ({ kind: 'user', id: target(ownerKey(r)) }));
    await inTransaction(this.pool, async db => {
      await db.query("SELECT pg_advisory_xact_lock(hashtext('muster.task.migration'))");
      const run = (await db.query("SELECT org_id FROM hosted_task_migrations WHERE id=$1 AND state='started' FOR UPDATE", [id])).rows[0];
      if (!run) throw new PolicyError('Migration is no longer active.', 409, 'conflict');
      const clash = await db.query(`SELECT 1 FROM hosted_task_projects WHERE project_id=$1 UNION ALL SELECT 1 FROM hosted_task_intents WHERE project_id=$1`, [options.projectId]);
      if (clash.rowCount) throw new PolicyError('This project already stores tasks in PostgreSQL.', 409, 'conflict');
      await db.query('INSERT INTO hosted_task_projects(org_id,project_id) VALUES($1,$2)', [run.org_id, options.projectId]);
      for (const t of records) {
        await db.query(`INSERT INTO hosted_task_history(org_id,project_id,task_id,revision,actor,request_id,operation,payload,record) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
          [run.org_id, options.projectId, t.id, t.revision, options.operator, `migrate:${id}:${t.id}`, 'project.tasks.migrate', { migrationId: id, sourceRevision: t.revision }, t]);
      }
      await db.query('INSERT INTO hosted_task_seq_floor(org_id,project_id,floor) VALUES($1,$2,$3)', [run.org_id, options.projectId, plan.seqFloor]);
      // Verify what PostgreSQL now holds, not what we meant to write.
      const stored = (await db.query(`SELECT task_id::text AS id,record FROM hosted_task_history WHERE org_id=$1 AND project_id=$2 AND request_id LIKE $3`,
        [run.org_id, options.projectId, `migrate:${id}:%`])).rows;
      const bad = stored.filter(r => plan.taskHashes[r.id] !== recordHash(r.record)).length;
      if (stored.length !== plan.counts.tasks || bad) throw new PolicyError(`Verification failed: ${stored.length}/${plan.counts.tasks} tasks, ${bad} differ.`, 500, 'verify-failed');
      await this.hooks.beforePostgresCommit?.(db);
      await db.query("UPDATE hosted_task_migrations SET state='cutover',updated_at=clock_timestamp() WHERE id=$1", [id]);
    });
  }

  // ---------------------------------------------------------------- failure handling and recovery
  private async abort(id: string, cause: unknown) {
    this.restore(id, []);
    await this.pool.query("UPDATE hosted_task_migrations SET state='failed',detail=$2,updated_at=clock_timestamp() WHERE id=$1 AND state='started'",
      [id, (cause instanceof Error ? cause.message : String(cause)).slice(0, 500)]);
  }

  /** Puts archived rows back, removes the fence, and writes any PostgreSQL-side changes made since. Idempotent. */
  private restore(id: string, exported: ProjectTaskView[]) {
    const db = openSqlite(this.sqlitePath, false);
    try {
      ensureSqliteSchema(db);
      db.exec('BEGIN IMMEDIATE');
      try {
        const fence = db.prepare('SELECT * FROM task_migration_fence WHERE migration_id=?').get(id) as Row | undefined;
        const archived = db.prepare('SELECT table_name,row_json FROM task_migration_archive WHERE migration_id=?').all(id) as { table_name: string; row_json: string }[];
        if (fence) {
          db.prepare('DELETE FROM task_migration_fence WHERE migration_id=?').run(id);
          if (fence.added_suspension) db.prepare('DELETE FROM suspended_projects WHERE project_id=?').run(fence.project_id as string);
        }
        const projectId = String(fence?.project_id ?? exported[0]?.projectId ?? '');
        for (const order of ['tasks', 'attempts', 'leases', 'dispatch_receipts', 'worker_delivery'] as const)
          for (const { table_name, row_json } of archived) {
            if (table_name !== order) continue;
            const row = JSON.parse(row_json) as Row, cols = Object.keys(row);
            db.prepare(`INSERT OR REPLACE INTO ${order}(${cols.join(',')}) VALUES(${cols.map(() => '?').join(',')})`).run(...cols.map(c => row[c] as string | number | null));
          }
        const changed = this.writeBack(db, exported);
        const seq = archived.find(r => r.table_name === 'task_seq');
        const last = Math.max(seq ? Number(JSON.parse(seq.row_json).last) : 0, ...exported.map(t => t.seq ?? 0));
        if (projectId && last > 0) db.prepare('INSERT INTO task_seq VALUES(?,?) ON CONFLICT(project_id) DO UPDATE SET last=max(last,excluded.last)').run(projectId, last);
        if (fence && exported.length) db.prepare('INSERT INTO activity VALUES(?,?,?,?,?,?,?)').run(randomUUID(), projectId, 'system', 'project.task-storage',
          `Task storage returned to this machine from PostgreSQL (${changed.updated} changed, ${changed.created} new).`, null, now());
        db.prepare('DELETE FROM task_migration_archive WHERE migration_id=?').run(id);
        db.exec('COMMIT');
      } catch (error) { db.exec('ROLLBACK'); throw error; }
    } finally { db.close(); }
  }

  /** Writes PostgreSQL's newer tasks over the restored rows. A task whose revision did not move keeps its original row. */
  private writeBack(db: DatabaseSync, exported: ProjectTaskView[]) {
    let updated = 0, created = 0;
    for (const t of exported) {
      const current = db.prepare('SELECT revision FROM tasks WHERE id=?').get(t.id) as { revision: number } | undefined;
      if (current && Number(current.revision) >= t.revision) continue;
      current ? updated++ : created++;
      db.prepare(`INSERT OR REPLACE INTO tasks(id,project_id,title,status,dependencies,acceptance,evidence,revision,created_at,updated_at,run_chat_id,run_request_id,run_error,owner_kind,owner_id,priority,artifacts,verification,permission_mode,budget_minutes,blocked_by,parent_id,seq)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(t.id, t.projectId, t.title, t.state, JSON.stringify(t.dependencies), t.acceptance, JSON.stringify(t.evidence), t.revision,
        t.createdAt, t.updatedAt, t.runChatId ?? null, t.runRequestId ?? null, t.runError ?? null, t.owner.kind, t.owner.id, t.priority, JSON.stringify(t.artifacts),
        t.verification ? JSON.stringify(t.verification) : null, t.permissionMode, t.budgetMinutes, t.blockedBy, t.parentId ?? null, t.seq ?? null);
      db.prepare('DELETE FROM attempts WHERE task_id=?').run(t.id);
      for (const a of t.attempts) db.prepare('INSERT OR REPLACE INTO attempts VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(a.id, t.id, t.projectId, a.chatId, a.runId, a.trigger, a.startedAt, a.endedAt, a.status, a.contextVersion, a.error ?? null);
    }
    return { updated, created };
  }

  // ---------------------------------------------------------------- status, verify, rollback
  async status(projectId: string): Promise<{ owner: TaskOwnerState; migrationId?: string; state?: string; next?: string }> {
    const db = openSqlite(this.sqlitePath, true);
    let fence: Row | undefined;
    try {
      const has = db.prepare("SELECT 1 FROM sqlite_master WHERE name='task_migration_fence'").get();
      fence = has ? db.prepare('SELECT * FROM task_migration_fence WHERE project_id=?').get(projectId) as Row | undefined : undefined;
    } finally { db.close(); }
    const row = (await this.pool.query(fence ? 'SELECT id,state FROM hosted_task_migrations WHERE id=$1' : 'SELECT id,state FROM hosted_task_migrations WHERE project_id=$1 ORDER BY created_at DESC LIMIT 1',
      [fence ? fence.migration_id : projectId])).rows[0];
    const owned = (await this.pool.query('SELECT 1 FROM hosted_task_projects WHERE project_id=$1', [projectId])).rowCount === 1;
    // PostgreSQL has released the project but SQLite has not taken it back yet: finishing the export is the only safe move, whatever the fence says.
    if (row?.state === 'exporting') return { owner: 'interrupted', migrationId: row.id, state: row.state, next: 'rollback' };
    if (fence && row?.state === 'cutover') return { owner: 'postgres', migrationId: row.id, state: row.state };
    if (fence) return { owner: 'interrupted', migrationId: String(fence.migration_id), state: row?.state ?? 'missing', next: 'recover' };
    if (owned) return { owner: 'postgres', ...(row ? { migrationId: row.id, state: row.state } : {}) };
    return { owner: 'sqlite', ...(row ? { migrationId: row.id, state: row.state } : {}) };
  }

  /** Resolves an interrupted move: before the PostgreSQL commit the rows go back to SQLite; once committed there is nothing to undo. */
  async recover(projectId: string) {
    const s = await this.status(projectId);
    if (s.owner !== 'interrupted') return s;
    if (s.next === 'rollback') return this.rollback({ projectId });
    await this.pool.query("UPDATE hosted_task_migrations SET state='failed',detail='interrupted before cutover',updated_at=clock_timestamp() WHERE id=$1 AND state='started'", [s.migrationId]);
    this.restore(s.migrationId!, []);
    return this.status(projectId);
  }

  /** Re-derives every source hash from the archived SQLite rows and compares it with what PostgreSQL holds now. */
  async verify(projectId: string) {
    const run = (await this.pool.query("SELECT id,owner_map FROM hosted_task_migrations WHERE project_id=$1 AND state='cutover'", [projectId])).rows[0];
    if (!run) throw new PolicyError('No completed migration for this project.', 404, 'not-found');
    const db = openSqlite(this.sqlitePath, true);
    let archived: { table_name: string; row_json: string }[];
    try { archived = db.prepare('SELECT table_name,row_json FROM task_migration_archive WHERE migration_id=?').all(run.id) as typeof archived; } finally { db.close(); }
    const rows = (t: string) => archived.filter(r => r.table_name === t).map(r => JSON.parse(r.row_json) as Row);
    const map = run.owner_map as Record<string, string>, target = (key: string) => map[key] ?? key.slice(5);
    const source = taskRecords(rows('tasks'), rows('attempts'), r => ({ kind: 'user', id: target(ownerKey(r)) }));
    const current = new Map((await this.pool.query(`SELECT DISTINCT ON (task_id) task_id::text AS id,record FROM hosted_task_history WHERE project_id=$1 ORDER BY task_id,revision DESC`, [projectId])).rows.map(r => [r.id, r.record as Row]));
    const result = { ok: true, checked: source.length, unchanged: 0, changedSince: 0, createdSince: 0, missing: [] as string[], mismatched: [] as string[] };
    for (const t of source) {
      const now_ = current.get(t.id);
      if (!now_) { result.missing.push(t.id); continue; }
      if (Number(now_.revision) > t.revision) { result.changedSince++; continue; }
      if (recordHash(now_) === recordHash(t as unknown as Row)) result.unchanged++; else result.mismatched.push(t.id);
    }
    result.createdSince = [...current.keys()].filter(id => !source.some(t => t.id === id)).length;
    result.ok = !result.missing.length && !result.mismatched.length;
    return result;
  }

  /** PostgreSQL releases the project (history archived in the migration row), then SQLite takes it back with every newer change. Resumable. */
  /**
   * What a rollback would do, and whether it may. Read-only on both stores. A rollback deletes the project's PostgreSQL history, so it
   * refuses (blockers) when the machine that is to take the tasks back is no longer what the migration left: the fence is gone, the
   * archived originals are missing, or the runtime holds live task rows for the project. Edits made in PostgreSQL are not a blocker:
   * they are written back (`editedSinceCutover`).
   */
  async rollbackPlan(projectId: string) {
    const run = (await this.pool.query("SELECT id,state,counts,created_at FROM hosted_task_migrations WHERE project_id=$1 AND state IN ('cutover','exporting')", [projectId])).rows[0];
    if (!run) throw new PolicyError('No active migration to roll back.', 404, 'not-found');
    const blockers: MigrationIssue[] = [];
    const db = openSqlite(this.sqlitePath, true);
    let fenced = false, archived = 0, liveRows = 0;
    try {
      const has = (name: string) => Boolean(db.prepare('SELECT 1 FROM sqlite_master WHERE name=?').get(name));
      fenced = has('task_migration_fence') && Boolean(db.prepare('SELECT 1 FROM task_migration_fence WHERE project_id=? AND migration_id=?').get(projectId, run.id));
      archived = has('task_migration_archive') ? Number((db.prepare("SELECT count(*) AS n FROM task_migration_archive WHERE migration_id=? AND table_name='tasks'").get(run.id) as { n: number }).n) : 0;
      liveRows = Number((db.prepare('SELECT count(*) AS n FROM tasks WHERE project_id=?').get(projectId) as { n: number }).n);
    } finally { db.close(); }
    const expected = Number((run.counts as { tasks?: number })?.tasks ?? 0);
    if (!fenced) blockers.push({ code: 'target-unfenced', message: 'The runtime no longer holds this migration\'s fence. It may have been changed by hand, so a rollback would not know what to return. Run status and recover first.' });
    if (archived < expected) blockers.push({ code: 'archive-missing', message: `The runtime kept ${archived} of the ${expected} original tasks. Rolling back would delete the PostgreSQL history without a complete place to return it.`, count: expected - archived });
    if (liveRows) blockers.push({ code: 'target-changed', message: 'The runtime holds task rows for this project while its storage is in PostgreSQL. Rolling back could overwrite them.', count: liveRows });
    const scope = (await this.pool.query('SELECT org_id FROM hosted_task_projects WHERE project_id=$1', [projectId])).rows[0];
    let tasks = 0, historyRows = 0, editedSinceCutover = 0, liveLeases = 0;
    if (scope) {
      const rows = (await this.pool.query('SELECT task_id::text AS id,max(revision) AS top,min(revision) AS first,count(*) AS n FROM hosted_task_history WHERE org_id=$1 AND project_id=$2 GROUP BY task_id', [scope.org_id, projectId])).rows;
      tasks = rows.length; historyRows = rows.reduce((n, r) => n + Number(r.n), 0); editedSinceCutover = rows.filter(r => Number(r.n) > 1).length;
      liveLeases = (await this.pool.query('SELECT 1 FROM hosted_task_leases WHERE project_id=$1 AND NOT completed AND (ack_id IS NOT NULL OR expires_at>clock_timestamp())', [projectId])).rowCount ?? 0;
      if (liveLeases) blockers.push({ code: 'live-lease', message: 'Workers still hold leases on this project. Let them finish or expire first.', count: liveLeases });
    }
    return { migrationId: run.id as string, state: run.state as string, tasks, historyRows, editedSinceCutover, blockers, ok: blockers.length === 0 };
  }

  async rollback(options: { projectId: string; dryRun?: boolean; operator?: string }) {
    const { projectId } = options;
    const plan = await this.rollbackPlan(projectId);
    if (options.dryRun) return { dryRun: true as const, ...plan };
    if (plan.blockers.length) throw new PolicyError(`Rollback refused: ${plan.blockers.map(b => b.message).join(' ')}`, 409, 'conflict');
    let run = (await this.pool.query("SELECT id,state,export FROM hosted_task_migrations WHERE project_id=$1 AND state IN ('cutover','exporting')", [projectId])).rows[0];
    if (!run) throw new PolicyError('No active migration to roll back.', 404, 'not-found');
    if (run.state === 'cutover') {
      await inTransaction(this.pool, async db => {
        await db.query("SELECT pg_advisory_xact_lock(hashtext('muster.task.migration'))");
        const scope = (await db.query('SELECT org_id FROM hosted_task_projects WHERE project_id=$1 FOR UPDATE', [projectId])).rows[0];
        if (!scope) throw new PolicyError('Project is not stored in PostgreSQL.', 409, 'conflict');
        const live = await db.query(`SELECT 1 FROM hosted_task_leases WHERE project_id=$1 AND NOT completed AND (ack_id IS NOT NULL OR expires_at>clock_timestamp())`, [projectId]);
        if (live.rowCount) throw new PolicyError('Workers still hold leases on this project. Let them finish or expire first.', 409, 'conflict');
        const history = (await db.query('SELECT task_id::text AS id,revision,actor,request_id,operation,record FROM hosted_task_history WHERE org_id=$1 AND project_id=$2 ORDER BY ordinal', [scope.org_id, projectId])).rows;
        const latest = new Map<string, Row>();
        for (const h of history) if (!latest.has(h.id) || Number(latest.get(h.id)!.revision) < h.revision) latest.set(h.id, h);
        const exported = [...latest.values()].map(h => h.record);
        await db.query('UPDATE hosted_task_migrations SET state=$2,export=$3,updated_at=clock_timestamp() WHERE id=$1', [run.id, 'exporting', { tasks: exported, history: history.map(({ id, revision, actor, request_id, operation }) => ({ id, revision, actor, requestId: request_id, operation })) }]);
        for (const table of ['hosted_task_handoffs', 'hosted_task_leases', 'hosted_task_audited', 'hosted_task_history', 'hosted_task_seq_floor', 'hosted_task_projects'])
          await db.query(`DELETE FROM ${table} WHERE org_id=$1 AND project_id=$2`, [scope.org_id, projectId]);
      });
      await this.hooks.afterPostgresRelease?.();
      run = (await this.pool.query("SELECT id,state,export FROM hosted_task_migrations WHERE id=$1", [run.id])).rows[0];
    }
    this.restore(run.id, (run.export?.tasks ?? []) as ProjectTaskView[]);
    await this.pool.query("UPDATE hosted_task_migrations SET state='rolled-back',detail=$2,updated_at=clock_timestamp() WHERE id=$1", [run.id, options.operator ? `rolled back by ${options.operator}` : null]);
    return { dryRun: false as const, migrationId: run.id as string, tasks: (run.export?.tasks ?? []).length as number };
  }
}

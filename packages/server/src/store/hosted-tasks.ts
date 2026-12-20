import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import type { ProjectTaskView, TaskOwner } from '../../../agent-app/src/shared/domains/projects-protocol.ts';
import { PolicyError } from '../policy.ts';

// One server database per organisation. Never use the editable display name as an identity.
// Each immutable revision is also its own idempotency receipt and activity entry.
export const taskSchema = `
CREATE TABLE IF NOT EXISTS hosted_task_org (
  singleton boolean PRIMARY KEY CHECK(singleton), id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid()
);
INSERT INTO hosted_task_org(singleton) VALUES(true) ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS hosted_task_projects (
  org_id uuid NOT NULL REFERENCES hosted_task_org(id), project_id text NOT NULL,
  PRIMARY KEY(org_id, project_id)
);
CREATE TABLE IF NOT EXISTS hosted_task_intents (
  org_id uuid NOT NULL REFERENCES hosted_task_org(id), project_id text PRIMARY KEY,
  creator text NOT NULL REFERENCES users(id)
);
CREATE TABLE IF NOT EXISTS hosted_task_history (
  org_id uuid NOT NULL, project_id text NOT NULL, task_id uuid NOT NULL, revision integer NOT NULL CHECK(revision >= 0),
  actor text NOT NULL, request_id text NOT NULL, operation text NOT NULL, payload jsonb NOT NULL,
  record jsonb NOT NULL, ordinal bigserial UNIQUE,
  FOREIGN KEY(org_id,project_id) REFERENCES hosted_task_projects,
  PRIMARY KEY(org_id,project_id,task_id,revision),
  UNIQUE(org_id,project_id,actor,request_id),
  CHECK(record->>'projectId'=project_id AND record->>'id'=task_id::text AND (record->>'revision')::integer=revision)
);
CREATE INDEX IF NOT EXISTS hosted_task_activity ON hosted_task_history(org_id,project_id,ordinal DESC);`;

type Input = Record<string, unknown>;
const bad = (message: string): never => { throw new PolicyError(message, 400, 'bad-input'); };
const refuse = (): never => { throw new PolicyError('No project access.', 403, 'forbidden'); };
function text(value: unknown, max = 128): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max || value.includes('\0')) return bad('Invalid task field.');
  return value.trim();
}
function fields(input: Input, allowed: string[]) {
  if (Object.keys(input).some(key => !allowed.includes(key))) bad('Unsupported task field.');
}
async function access(db: PoolClient, project: string, user: string, write: boolean) {
  const account = (await db.query("SELECT role FROM users WHERE id=$1 AND status='active' FOR SHARE", [user])).rows[0];
  if (!account) return refuse();
  if (['owner','admin'].includes(account.role)) return;
  const grant = (await db.query('SELECT role FROM project_access WHERE project_id=$1 AND user_id=$2 FOR SHARE', [project,user])).rows[0];
  if (!grant || (write && (account.role !== 'member' || !['owner','editor'].includes(grant.role)))) refuse();
}

async function assign(db: PoolClient, project: string, value: unknown): Promise<TaskOwner> {
  const owner = value as Partial<TaskOwner>;
  if (owner?.kind !== 'user') return bad('Unsupported owner kind.');
  const id = text(owner.id);
  await access(db, project, id, true);
  return {kind:'user', id};
}

export class HostedTasks {
  constructor(private readonly pool: Pool) {}
  async reserve(project: string, actor: string) {
    const result = await this.pool.query(`INSERT INTO hosted_task_intents(org_id,project_id,creator)
      SELECT id,$1,$2 FROM hosted_task_org`, [project,actor]);
    if (result.rowCount !== 1) throw new PolicyError('Cannot reserve task storage.',503,'task-storage');
  }
  // The first successful insertion alone grants the original creator access.
  // One SQL statement: no grant on rollback, no re-grant on later restarts.
  async enroll(project: string) {
    try {
      await this.pool.query(`WITH enrolled AS (
        INSERT INTO hosted_task_projects(org_id,project_id)
        SELECT i.org_id,i.project_id FROM hosted_task_intents i JOIN users u ON u.id=i.creator
        WHERE i.project_id=$1 AND u.status='active' AND u.role IN ('member','admin','owner')
        ON CONFLICT DO NOTHING RETURNING org_id,project_id
      )
      INSERT INTO project_access(project_id,user_id,role,granted_by,created_at)
      SELECT project_id,creator,'owner',creator,$2 FROM enrolled JOIN hosted_task_intents USING(org_id,project_id)`,
      [project,new Date().toISOString()]);
      if (!await this.owns(project)) throw new Error();
    } catch {
      throw new PolicyError('PostgreSQL task storage is awaiting enrollment.',503,'task-storage-pending');
    }
  }
  async reconcile(projectIds: readonly string[]) {
    const pending = await this.pool.query(`SELECT i.project_id FROM hosted_task_intents i
      LEFT JOIN hosted_task_projects p USING(org_id,project_id)
      WHERE p.project_id IS NULL AND i.project_id=ANY($1::text[])`,[projectIds]);
    for (const row of pending.rows) {
      try { await this.enroll(row.project_id); }
      catch { console.warn('A PostgreSQL task project remains pending enrollment.'); }
    }
  }
  async owns(project: string) {
    // A single snapshot covers both old enrollments and the new pending state.
    const row = (await this.pool.query(`SELECT
      EXISTS(SELECT FROM hosted_task_projects WHERE project_id=$1) AS enrolled,
      EXISTS(SELECT FROM hosted_task_intents WHERE project_id=$1) AS reserved`,[project])).rows[0];
    if (row.reserved && !row.enrolled) throw new PolicyError('PostgreSQL task storage is awaiting enrollment.',503,'task-storage-pending');
    return Boolean(row.enrolled);
  }

  async run(project: string, actor: string, command: string, input: Input) {
    const db = await this.pool.connect();
    try {
      await db.query('BEGIN');
      // Serialize mutations, including first creates and retries, across server processes.
      const read = ['project.tasks.get','project.tasks.list','project.activity.list','project.work'].includes(command);
      const scope = (await db.query(`SELECT org_id FROM hosted_task_projects WHERE project_id=$1 FOR ${read ? 'SHARE' : 'UPDATE'}`, [project])).rows[0];
      if (!scope) return refuse();
      await access(db, project, actor, !read);
      const result = await execute(db, [scope.org_id,project], actor, command, input);
      await db.query('COMMIT');
      return result;
    } catch (error) {
      await db.query('ROLLBACK').catch(() => undefined);
      if (error instanceof PolicyError) throw error;
      throw new PolicyError('Task transaction failed.', 503, 'task-storage');
    } finally { db.release(); }
  }
}

async function execute(db: PoolClient, scope: [string,string], actor: string, command: string, input: Input) {
  const projectId = scope[1];
  const from = 'FROM hosted_task_history WHERE org_id=$1 AND project_id=$2';
  const list = async () => {
    const rows = await db.query(`SELECT record FROM (SELECT DISTINCT ON (task_id) record ${from}
      ORDER BY task_id,revision DESC) latest ORDER BY (record->>'seq')::int`, scope);
    return { items: rows.rows.map(row => row.record as ProjectTaskView), truncated: false };
  };
  const get = async (): Promise<ProjectTaskView> => {
    const row = (await db.query(`SELECT record ${from} AND task_id::text=$3 ORDER BY revision DESC LIMIT 1`, [...scope,text(input.id)])).rows[0];
    if (!row) throw new PolicyError('Task not found.',404,'not-found');
    return row.record;
  };
  if (command === 'project.tasks.list') return list();
  if (command === 'project.tasks.get') return get();
  if (command === 'project.work' || command === 'project.activity.list') {
    const limit = Number((command === 'project.work' ? input.activityLimit : input.limit) ?? 100);
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 200) return bad('Invalid activity limit.');
    const rows = await db.query(`SELECT ordinal,actor,operation,task_id,record->>'updatedAt' AS at,record->>'title' AS title
      ${from} ORDER BY ordinal DESC LIMIT $3`, [...scope,limit+1]);
    const activity = { truncated: rows.rows.length > limit, items: rows.rows.slice(0,limit).map(r => ({
      id:`task:${r.ordinal}`, projectId, actor:`user:${r.actor}`, kind:r.operation, summary:r.title, refId:r.task_id, createdAt:r.at,
    })) };
    return command === 'project.work' ? { tasks:await list(), activity } : activity;
  }
  if (!['project.tasks.add','project.tasks.create','project.tasks.edit','project.tasks.addEvidence'].includes(command))
    throw new PolicyError('Unsupported operation for PostgreSQL tasks.',409,'unsupported');
  const requestId = text(input.requestId);
  const receipt = (await db.query(`SELECT record, operation=$5 AND payload=$6::jsonb AS matches ${from}
    AND actor=$3 AND request_id=$4`, [...scope,actor,requestId,command,input])).rows[0];
  if (receipt) {
    if (!receipt.matches) throw new PolicyError('Request ID already used.',409,'conflict');
    return receipt.record;
  }
  const now = new Date().toISOString();
  let record: ProjectTaskView;
  const common = ['projectId','requestId'];
  if (command === 'project.tasks.add' || command === 'project.tasks.create') {
    fields(input,[...common,'title','dependencies','acceptance','owner','priority']);
    if (!Array.isArray(input.dependencies) || input.dependencies.length) return bad('Only independent tasks are supported.');
    const priority = input.priority ?? 2;
    if (priority !== 0 && priority !== 1 && priority !== 2 && priority !== 3) return bad('Invalid priority.');
    const seq = (await db.query(`SELECT count(*)::int+1 AS seq ${from} AND revision=0`,scope)).rows[0].seq;
    record = { id:randomUUID(), projectId, seq, title:text(input.title,500), acceptance:input.acceptance ? text(input.acceptance,4000) : '',
      state:'todo', status:'todo', revision:0, createdAt:now, updatedAt:now, priority,
      owner:input.owner === undefined ? {kind:'user',id:actor} : await assign(db,projectId,input.owner),
      dependencies:[], evidence:[], artifacts:[], attempts:[], verification:null, permissionMode:null, budgetMinutes:null,
      blockedBy:null, parentId:null, ready:true, verificationStale:false, waitingChatId:null };
  } else {
    record = await get();
    if (input.revision !== record.revision) throw new PolicyError('Task revision changed.',409,'conflict');
    if (command === 'project.tasks.edit') {
      fields(input,[...common,'id','revision','patch']);
      const patch = input.patch as Input;
      if (!patch || typeof patch !== 'object' || !Object.keys(patch).length) return bad('Missing edit.');
      fields(patch,['owner','title','acceptance']);
      if (patch.owner !== undefined) record.owner = await assign(db,projectId,patch.owner);
      if (patch.title !== undefined) record.title = text(patch.title,500);
      if (patch.acceptance !== undefined) record.acceptance = patch.acceptance === '' ? '' : text(patch.acceptance,4000);
    } else {
      fields(input,[...common,'id','revision','entries']);
      if (!Array.isArray(input.entries) || !input.entries.length || input.entries.length > 50) return bad('Invalid evidence.');
      record.evidence.push(...input.entries.map(entry => text(entry,2000)));
    }
    record.revision++;
    record.updatedAt = now;
  }
  await db.query(`INSERT INTO hosted_task_history(org_id,project_id,task_id,revision,actor,request_id,operation,payload,record)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`, [...scope,record.id,record.revision,actor,requestId,command,input,record]);
  return record;
}

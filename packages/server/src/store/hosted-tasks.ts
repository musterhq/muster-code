import { assertConsistentEvidence } from '../../../agent-app/src/runtime/task-evidence.ts';
import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import type { ProjectTaskView, TaskOwner } from '../../../agent-app/src/shared/domains/projects-protocol.ts';
import { PolicyError } from '../policy.ts';
import { isPerson, type Principal } from '../auth/accounts.ts';
import { assertWorkerCommand, workerSchema } from './hosted-workers.ts';
import { decisionInput, disagreements, evidenceDetail, govRead, reviewRead, stageOf, type ReviewRead, handIns, pageStage, type TicketPage } from './hosted-review.ts';
import { blockers, conflictsAmong, currentFindings } from './task-conflicts.ts';
import { CHANGES_MARKER, currentEvidence, runFailure } from '../../../agent-app/src/shared/run-result.ts';
import { credential, dependencies, dispatchLease, lease, leaseSchema, type DispatchResult } from './task-leases.ts';
import { costOutcomes } from './cost-outcomes.ts';
import { hostedEvents, hostedStats, hostedTickets, readSchema, type HostedSink, type StatsInput } from './hosted-read.ts';
import { hostedCapacity, hostedFeed } from './hosted-work-read.ts';
import { hostedActivity, hostedOutputs, hostedReceipts } from './hosted-receipts.ts';
import { parseUsage, recordUsage, usageSchema } from './task-usage.ts';
import { alwaysOnSchema } from './hosted-always-on.ts';
import { deleteTemplate, listTemplates, saveTemplate, stageTemplateSchema, type TemplateActor } from './stage-templates.ts';
import { dismissInbox, dismissedInbox, inboxDismissalSchema, restoreInbox, ticketProject } from './inbox-dismissals.ts';
import { access } from './task-access.ts';
import { insertTickets, MAX_PROJECT_TASKS } from './ticket-insert.ts';
import { ticketContext, type TicketContext } from './ticket-context.ts';
import { applyProposal, leadBoard, proposalRows, PROPOSAL_PREFIX, type LeadBoard, type ProposalInput, type ProposalResult } from './hosted-proposal.ts';
import { HostedOutputs, outputSchema } from './hosted-outputs.ts';
import { receiptChainSchema, verifyReceiptChain, type ReceiptSigner } from './receipt-chain.ts';
import { noteDuplicate, RUN_COMMANDS, runControl, runControlSchema, setBudget, youOn } from './hosted-run-control.ts';
import { migrationSchema } from './task-migration.ts';
import { routeSchema } from './hosted-routing.ts';
import { handoffAck, handoffBuild, handoffLatest, handoffSchema, hostedActivityQuery, type HandoffContext } from './hosted-handoff.ts';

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
-- Mirrors the desktop project's archived flag so workers stop claiming from an archived project.
ALTER TABLE hosted_task_projects ADD COLUMN IF NOT EXISTS paused boolean NOT NULL DEFAULT false;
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
CREATE INDEX IF NOT EXISTS hosted_task_activity ON hosted_task_history(org_id,project_id,ordinal DESC);
${leaseSchema}
${migrationSchema}
${workerSchema}
${usageSchema}
${alwaysOnSchema}
${receiptChainSchema}
${inboxDismissalSchema}
${stageTemplateSchema}
${outputSchema}
${readSchema}
${handoffSchema}
${runControlSchema}
${routeSchema}`;

type Input = Record<string, unknown>;
// A board holds at most MAX_PROJECT_TASKS tickets; asking for them comes in pages of at most TASK_PAGE.
export { MAX_PROJECT_TASKS } from './ticket-insert.ts';
export const TASK_PAGE = 1000;
/** One request is split into at most this many tickets (the challenge ticket included). */
export const MAX_FANOUT = 50;
const changesMarker = CHANGES_MARKER;
const bad = (message: string): never => { throw new PolicyError(message, 400, 'bad-input'); };
const refuse = (): never => { throw new PolicyError('No project access.', 403, 'forbidden'); };
function text(value: unknown, max = 128): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max || value.includes('\0')) return bad('Invalid task field.');
  return value.trim();
}
function fields(input: Input, allowed: string[]) {
  if (Object.keys(input).some(key => !allowed.includes(key))) bad('Unsupported task field.');
}
async function assign(db: PoolClient, project: string, value: unknown): Promise<TaskOwner> {
  const owner = value as Partial<TaskOwner>;
  if (owner?.kind !== 'user') return bad('Unsupported owner kind.');
  const id = text(owner.id);
  await access(db, project, id, true);
  return {kind:'user', id};
}

/**
 * Who gets a ticket nobody named: the project's highest eligible lead, that is the earliest project-owner grant whose account may still write to the
 * project (an active member, or an administrator). A project with no eligible lead (for example one moved from a desktop, which has no owner grant)
 * keeps the old rule: the person who added it, who may write here or the call would already have been refused.
 */
async function untaggedOwner(db: PoolClient, project: string, creator: string): Promise<TaskOwner> {
  const leads = (await db.query(`SELECT a.user_id FROM project_access a JOIN users u ON u.id=a.user_id
    WHERE a.project_id=$1 AND a.role='owner' AND u.status='active' AND u.role IN ('owner','admin','member') AND u.auth_provider IS DISTINCT FROM 'worker'
    ORDER BY a.created_at COLLATE "C",a.user_id COLLATE "C" FOR SHARE OF a`, [project])).rows;
  for (const lead of leads) {
    const ok = await access(db, project, lead.user_id as string, true).then(() => true, () => false);
    if (ok) return { kind: 'user', id: lead.user_id as string };
  }
  return { kind: 'user', id: creator };
}

export class HostedTasks {
  constructor(private readonly pool: Pool) { this.files = new HostedOutputs(pool); }
  /** Files workers attach to tickets (see hosted-outputs.ts). */
  readonly files: HostedOutputs;
  private receiptSigner: ReceiptSigner | null = null;
  /** Signs the receipt chain from now on (the server calls this once with a key derived from its secret). */
  setReceiptSigner(signer: ReceiptSigner | null) { this.receiptSigner = signer; }
  /** The signed-in person's own hidden Inbox rows for hosted tickets (inbox-dismissals.ts). */
  dismissInbox(userId: string, id: string, at: string) { return dismissInbox(this.pool, userId, id, at); }
  restoreInbox(userId: string, id: string) { return restoreInbox(this.pool, userId, id); }
  dismissedInbox(userId: string) { return dismissedInbox(this.pool, userId); }
  /** Reusable stage templates, private or team (stage-templates.ts). */
  listTemplates(me: TemplateActor) { return listTemplates(this.pool, me); }
  saveTemplate(me: TemplateActor, input: Record<string, unknown>) { return saveTemplate(this.pool, me, input); }
  deleteTemplate(me: TemplateActor, input: Record<string, unknown>) { return deleteTemplate(this.pool, me, input); }
  ticketProject(taskId: string) { return ticketProject(this.pool, taskId); }
  /** Checks every worker usage report against the receipt chain (admin; see receipt-chain.ts). */
  verifyReceipts() { return verifyReceiptChain(this.pool, this.receiptSigner); }
  /** Admin report: cost per accepted outcome over every PostgreSQL project (see cost-outcomes.ts). */
  costOutcomes(options: { by: 'project' | 'person'; since?: string | null }) { return costOutcomes(this.pool, options); }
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
  /** The project's monthly budget in dollars (null: none), as the claim query reads it. Idempotent. */
  setBudget(project: string, usd: number | null) { return setBudget(this.pool,project,usd); }
  /** Archive and restore pause and resume the workers of a project this store owns. Idempotent. */
  async setPaused(project: string, paused: boolean) {
    await this.pool.query('UPDATE hosted_task_projects SET paused=$2 WHERE project_id=$1',[project,paused]);
  }
  /** The ticket half of the archive/delete preview, in the shape the desktop runtime returns. */
  async impact(project: string, principal: Principal) {
    const tasks: ProjectTaskView[] = [];
    for (let after: number|undefined, page = 0; page <= MAX_PROJECT_TASKS/TASK_PAGE; page++) {
      const got = await this.run(project,principal,'project.tasks.list',{projectId:project,...(after===undefined?{}:{after})}) as {items:ProjectTaskView[];next?:number};
      tasks.push(...got.items);
      if (got.next===undefined) break;
      after = got.next;
    }
    const running = (t: ProjectTaskView) => t.state==='running' || t.state==='needs-input';
    const open = (t: ProjectTaskView) => !['verified','cancelled','implemented'].includes(t.state);
    const sorted = [...tasks.filter(running),...tasks.filter(t => !running(t))];
    return { total:tasks.length, running:tasks.filter(running).length, open:tasks.filter(open).length,
      items:sorted.slice(0,50).map(t => ({id:t.id,title:t.title,status:t.status})) };
  }
  async owns(project: string) {
    // A single snapshot covers both old enrollments and the new pending state.
    const row = (await this.pool.query(`SELECT
      EXISTS(SELECT FROM hosted_task_projects WHERE project_id=$1) AS enrolled,
      EXISTS(SELECT FROM hosted_task_intents WHERE project_id=$1) AS reserved`,[project])).rows[0];
    if (row.reserved && !row.enrolled) throw new PolicyError('PostgreSQL task storage is awaiting enrollment.',503,'task-storage-pending');
    return Boolean(row.enrolled);
  }

  /** Dashboard aggregates over the given hosted projects (null: every active one). The caller has already narrowed the ids to what the person may see. */
  stats(input: StatsInput) { return hostedStats(this.pool,input); }
  /** What workers reported spending, what they handed in and what happened, read for these hosted projects (already narrowed to what the person may see). */
  receipts(projectIds: readonly string[], limit: number, taskId: string|null = null) { return hostedReceipts(this.pool,projectIds,limit,taskId); }
  /** What the ticket page adds to a ticket: what was handed in and the review as this person may act on it. Not reachable by command name. */
  page(project: string, principal: Principal, id: string) { return this.run(project,principal,'project.tasks.page',{id}) as Promise<TicketPage>; }
  outputs(projectIds: readonly string[], limit: number) { return hostedOutputs(this.pool,projectIds,limit); }
  activity(projectIds: readonly string[], limit: number) { return hostedActivity(this.pool,projectIds,limit); }
  /** The names people go by, for the ids given (a person without a display name goes by their username). */
  async names(ids: readonly string[]) {
    if (!ids.length) return new Map<string, string>();
    return new Map((await this.pool.query(`SELECT id,COALESCE(NULLIF(display_name,''),username) AS name FROM users WHERE id=ANY($1::text[])`,[[...ids]])).rows.map(r => [r.id as string,r.name as string]));
  }
  /** Which of these projects this store owns. */
  async ownedAmong(projects: readonly string[]) {
    if (!projects.length) return new Set<string>();
    return new Set((await this.pool.query('SELECT project_id FROM hosted_task_projects WHERE project_id=ANY($1::text[])',[[...projects]])).rows.map(r => r.project_id as string));
  }

  /** The person's approval of a proposal from the project's conversation (hosted-proposal.ts). Not reachable by command name: only coordinatorCommand calls it. */
  async applyProposal(project: string, principal: Principal, input: ProposalInput, sink?: HostedSink) {
    const done = await this.run(project,principal,APPLY_PROPOSAL,input as unknown as Input,sink) as ProposalResult, first = done.tickets[0] ?? done.edited[0];
    if (sink?.proposal) {
      const write = () => sink.proposal!({ projectId:project, actor:principal.user.id, key:input.key, created:done.tickets.length, changed:done.edited.length, decisions:done.decisions.length, goal:done.goal!==undefined });
      // A proposal of only decisions or a goal writes no ticket to mark; its entry is written each time it is tried.
      if (!first) await write();
      else await this.trailOnce([(await this.pool.query('SELECT org_id FROM hosted_task_projects WHERE project_id=$1',[project])).rows[0].org_id,project],first,write,
        'The tickets were created but the audit entry was not written. Apply the proposal again to finish; nothing is created twice.');
    }
    return done;
  }
  /** Whether an approved proposal already made or changed tickets. */
  async proposalApplied(project: string, key: string) {
    const org = (await this.pool.query('SELECT org_id FROM hosted_task_projects WHERE project_id=$1',[project])).rows[0]?.org_id as string|undefined;
    return !!org && (await proposalRows(this.pool as never,[org,project],key)).size>0;
  }
  /** What a worker that just claimed a ticket is told besides the ticket: the request, the approved results it waited for, the last review's reason (ticket-context.ts). */
  async claimContext(project: string, task: ProjectTaskView): Promise<TicketContext|undefined> {
    const org = (await this.pool.query('SELECT org_id FROM hosted_task_projects WHERE project_id=$1',[project])).rows[0]?.org_id as string|undefined;
    return org ? ticketContext(this.pool,[org,project],task) : undefined;
  }
  /** What the project's lead is told about its board; null when this store does not own the project. The caller is the server itself, never a request. */
  async leadBoard(project: string): Promise<LeadBoard|null> {
    if (!await this.owns(project)) return null;
    const db = await this.pool.connect();
    try {
      await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      const org = (await db.query('SELECT org_id FROM hosted_task_projects WHERE project_id=$1',[project])).rows[0].org_id as string;
      const board = await leadBoard(db,[org,project]);
      await db.query('COMMIT');
      return board;
    } catch (error) { await db.query('ROLLBACK').catch(() => undefined); throw error; }
    finally { db.release(); }
  }

  /** The desktop's review commands, answered from the hosted history for a project this store owns (see hosted-review.ts). */
  async review(project: string, principal: Principal, name: string, input: Input, sink?: HostedSink) {
    if (name === 'project.gov.summary') return { items: (await this.run(project,principal,'project.tasks.reviewList',{}) as { items: unknown[] }).items, hidden: [], held: [] };
    if (name === 'project.gov.task') return govRead(await this.run(project,principal,'project.tasks.reviewView',{id:input.taskId}) as ReviewRead);
    if (name === 'paperclip.task') return evidenceDetail(await this.run(project,principal,'project.tasks.reviewView',{id:input.id}) as ReviewRead);
    const d = decisionInput(project,principal.user.id,input);
    await this.run(project,principal,d.decision==='approve' ? 'project.tasks.verify' : 'project.tasks.setState',d.write,sink);
    const after = await this.run(project,principal,'project.tasks.reviewView',{id:d.id}) as ReviewRead;
    return stageOf(after,d.decision==='approve' ? 'approved' : 'changes_requested');
  }

  /** Writes one audit entry for a saved revision, once: the marker row silences a replay, and is withdrawn when the entry could not be written, so asking again writes it. */
  private async trailOnce(scope: [string,string], record: Pick<ProjectTaskView,'id'|'revision'>, write: () => Promise<void>, failed: string) {
    const key = [...scope,record.id,record.revision];
    if (!(await this.pool.query('INSERT INTO hosted_task_audited(org_id,project_id,task_id,revision) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING',key)).rowCount) return;
    try { await write(); }
    catch {
      await this.pool.query('DELETE FROM hosted_task_audited WHERE org_id=$1 AND project_id=$2 AND task_id=$3 AND revision=$4',key).catch(() => undefined);
      throw new PolicyError(failed,503,'audit');
    }
  }

  async run(project: string, principal: Principal, command: string, input: Input, sink?: HostedSink, context: HandoffContext = {}) {
    // An approved proposal is recognised by these request ids, so nobody may write one by hand and make a proposal look applied.
    if (typeof input.requestId === 'string' && input.requestId.trimStart().startsWith(PROPOSAL_PREFIX)) bad('This request ID is reserved.');
    const db = await this.pool.connect();
    const out: Outcome = { chain: this.receiptSigner };
    let result: unknown, org = '';
    try {
      await db.query('BEGIN');
      // Serialize mutations, including first creates and retries, across server processes.
      const read = ['project.tasks.get','project.tasks.list','project.activity.list','project.work','project.tasks.reviewView','project.tasks.page','project.tasks.reviewList','project.events','project.export','project.activity.query','project.handoff.latest','project.handoff.build'].includes(command);
      const scope = (await db.query(`SELECT org_id FROM hosted_task_projects WHERE project_id=$1 FOR ${read && command !== 'project.handoff.build' ? 'SHARE' : 'UPDATE'}`, [project])).rows[0];
      if (!scope) return refuse();
      org = scope.org_id;
      await assertWorkerCommand(db, principal, project, command, input);
      await access(db, project, principal.user.id, !read);
      result = await execute(db, [scope.org_id,project], principal, command, input, out, context);
      await db.query('COMMIT');
    } catch (error) {
      await db.query('ROLLBACK').catch(() => undefined);
      if (error instanceof PolicyError) throw error;
      throw new PolicyError('Task transaction failed.', 503, 'task-storage');
    } finally { db.release(); }
    // Committed. A decision is trailed once: the marker row is what makes a replay silent, and it is withdrawn if the entry cannot be written,
    // so sending the same request again trails it.
    if (sink?.decision && out.decision) {
      const { kind, record } = out.decision;
      await this.trailOnce([org,project],record,() => sink.decision!({ projectId: project, taskId: record.id, revision: record.revision, actor: principal.user.id, decision: kind }),
        'The decision was saved but its audit entry was not written. Send the same request again.');
    }
    if (RUN_COMMANDS.has(command) && (result as { changed: boolean }).changed && sink?.control) {
      const r = result as { cancelled: number; inFlight: number; restarted: number; taskId?: string; route?: string };
      await sink.control({ projectId: project, actor: principal.user.id, action: command.slice('project.tasks.'.length) as 'pause', cancelled: r.cancelled, inFlight: r.inFlight, restarted: r.restarted, ...(r.taskId ? { taskId: r.taskId } : {}), ...(r.route ? { route: r.route } : {}) });
    }
    if (out.changed) sink?.changed?.({ projectId: project, taskId: out.changed });
    return result;
  }
}

/** Internal: no request can name it, because only names that start with "project." reach run(). */
const APPLY_PROPOSAL = 'proposal:apply';

/** What a write did, reported by execute() so run() can act after the commit. */
interface Outcome { decision?: { kind: 'approved' | 'changes_requested'; record: ProjectTaskView }; changed?: string; chain?: ReceiptSigner | null }

async function execute(db: PoolClient, scope: [string,string], principal: Principal, command: string, input: Input, out: Outcome = {}, context: HandoffContext = {}) {
  const actor = principal.user.id;
  const projectId = scope[1];
  const from = 'FROM hosted_task_history WHERE org_id=$1 AND project_id=$2';
  const active = `FROM hosted_task_leases WHERE org_id=$1 AND project_id=$2 AND NOT completed`;
  const ready = async (task:ProjectTaskView) => {
    if (!task.dependencies.length) return true;
    const verified = await db.query(`SELECT DISTINCT task_id ${from} AND task_id=ANY($3::uuid[])
      AND record->>'state'='verified'`,[...scope,task.dependencies]);
    return verified.rows.length===task.dependencies.length;
  };
  function view(task:ProjectTaskView, held?:{expired:boolean;ack_id:string|null}) {
    if (held?.ack_id) {
      task.status='running';
      task.state=held.expired?'needs-input':'running';
    }
    if (held && (!held.expired || held.ack_id)) task.ready=false;
    return task;
  }
  // Tickets whose current evidence cites findings; only these can disagree with each other.
  const conflictsFor = async (task:ProjectTaskView) => {
    if (!currentFindings(task.evidence,changesMarker).length) return [];
    const rows = (await db.query(`SELECT h.record FROM hosted_task_latest l JOIN hosted_task_history h USING(org_id,project_id,task_id,revision)
      WHERE l.org_id=$1 AND l.project_id=$2 AND jsonb_path_exists(h.record->'evidence','$[*] ? (@ starts with "Finding:")')`,scope)).rows;
    const others = rows.map(r=>r.record as ProjectTaskView).filter(r=>r.id!==task.id);
    return conflictsAmong([task,...others],changesMarker).get(task.id) ?? [];
  };
  // One page of the board in ticket-number order. Readiness and conflicts are decided against the whole board, not just this page.
  const list = async (paging: Input = {}) => {
    const limit = paging.limit === undefined ? TASK_PAGE : Number.isInteger(paging.limit) && (paging.limit as number) >= 1 && (paging.limit as number) <= TASK_PAGE ? paging.limit as number : bad(`limit must be 1 to ${TASK_PAGE}.`);
    const after = paging.after === undefined ? 0 : Number.isInteger(paging.after) && (paging.after as number) >= 0 ? paging.after as number : bad('after must be a ticket number returned earlier.');
    const rows = (await db.query(`SELECT h.record FROM hosted_task_latest l JOIN hosted_task_history h USING(org_id,project_id,task_id,revision)
      WHERE l.org_id=$1 AND l.project_id=$2 AND l.seq>$3 ORDER BY l.seq LIMIT $4`,[...scope,after,limit+1])).rows;
    const more = rows.length>limit;
    const tasks = rows.slice(0,limit).map(row=>row.record as ProjectTaskView);
    const leases = (await db.query(`SELECT task_id,ack_id,expires_at<=clock_timestamp() AS expired ${active}`,scope)).rows;
    const byId = new Map(leases.map(r=>[r.task_id,{ack_id:r.ack_id,expired:r.expired}]));
    const wanted = [...new Set(tasks.flatMap(t=>t.dependencies))];
    const verified = new Set(wanted.length ? (await db.query(`SELECT task_id::text AS id FROM hosted_task_latest WHERE org_id=$1 AND project_id=$2
      AND state='verified' AND task_id=ANY($3::uuid[])`,[...scope,wanted])).rows.map(r=>r.id as string) : []);
    // Only tickets whose evidence cites findings can disagree with each other, and they may be on any page.
    const cited = tasks.some(t=>currentFindings(t.evidence,changesMarker).length) ? (await db.query(`SELECT h.record FROM hosted_task_latest l JOIN hosted_task_history h USING(org_id,project_id,task_id,revision)
      WHERE l.org_id=$1 AND l.project_id=$2 AND jsonb_path_exists(h.record->'evidence','$[*] ? (@ starts with "Finding:")')`,scope)).rows.map(r=>r.record as ProjectTaskView) : [];
    const conflicts = conflictsAmong(cited,changesMarker);
    for (const task of tasks) {
      task.ready=task.state==='todo' && task.dependencies.every(id=>verified.has(id));
      view(task,byId.get(task.id));
      if (conflicts.has(task.id)) task.conflicts=conflicts.get(task.id);
    }
    return more ? { items:tasks, truncated:true, next:tasks[tasks.length-1]!.seq } : { items:tasks, truncated:false };
  };
  const get = async (id = text(input.id)): Promise<ProjectTaskView> => {
    const row = (await db.query(`SELECT record ${from} AND task_id::text=$3 ORDER BY revision DESC LIMIT 1`, [...scope,id])).rows[0];
    if (!row) throw new PolicyError('Task not found.',404,'not-found');
    return row.record;
  };
  if (command === 'project.tasks.list') return list(input);
  const judge = () => reviewRead(db,scope,principal,command,() => access(db,projectId,actor,true).then(() => true,() => false),get);
  /** What other tickets report differently from this one, and the titles to name them by. */
  const disputed = async (task: ProjectTaskView) => {
    const conflicts = task.state==='review' ? await conflictsFor(task) : [], cited = [...new Set(conflicts.flatMap(c=>c.values.flatMap(v=>v.taskIds)))];
    const titles = new Map<string,string>(cited.length ? (await db.query(`SELECT h.task_id::text AS id,h.record->>'title' AS title FROM hosted_task_latest l JOIN hosted_task_history h USING(org_id,project_id,task_id,revision)
      WHERE l.org_id=$1 AND l.project_id=$2 AND l.task_id=ANY($3::uuid[])`,[...scope,cited])).rows.map(r=>[r.id as string,r.title as string]) : []);
    return { conflicts, title: (id: string) => titles.get(id) ?? 'another ticket' };
  };
  if (command === 'project.tasks.reviewList') return judge();
  if (command === 'project.tasks.reviewView') {
    const view = await judge() as ReviewRead;
    if (!view.eligible) return view;
    const { conflicts, title } = await disputed(view.task);
    return { ...view, conflicts: disagreements(view.task,conflicts,title) } satisfies ReviewRead;
  }
  if (command === 'project.tasks.page') {
    const view = await judge() as ReviewRead, { conflicts, title } = await disputed(view.task);
    const by = view.task.verification?.reviewer, reviewer = by ? by===actor ? 'You' : (await db.query(`SELECT COALESCE(NULLIF(display_name,''),username) AS name FROM users WHERE id=$1`,[by])).rows[0]?.name ?? null : null;
    return { ...await handIns(db,scope,view.task), stage: pageStage(view,conflicts,title,reviewer) } satisfies TicketPage;
  }
  if (command === 'project.tasks.get') {
    const task = await get();
    task.ready=task.state==='todo' && await ready(task);
    const held = (await db.query(`SELECT ack_id,expires_at<=clock_timestamp() AS expired ${active} AND task_id=$3`,[...scope,task.id])).rows[0];
    const seen = view(task,held && {ack_id:held.ack_id,expired:held.expired});
    const mine = await conflictsFor(task);
    if (mine.length) seen.conflicts=mine;
    return seen;
  }
  const activityOf = (limit: number) => hostedFeed(db,scope,limit);
  if (command === 'project.activity.query') return hostedActivityQuery(db,scope,input);
  // Building a packet writes one row, so it holds the project's row lock; reading is allowed to anyone who may open the project.
  if (command === 'project.handoff.latest') return handoffLatest(db,scope,text(input.taskId));
  if (command === 'project.handoff.build') return handoffBuild(db,scope,await get(text(input.taskId)),context);
  if (command === 'project.handoff.ack') return handoffAck(db,scope,actor,input);
  if (command === 'project.events') {
    const limit = input.limit === undefined ? 200 : Number(input.limit);
    return hostedEvents(db,scope,Number(input.after),limit);
  }
  if (command === 'project.export') return { tasks:await hostedTickets(db,scope), activity:await activityOf(200) };
  if (command === 'project.work' || command === 'project.activity.list') {
    const limit = Number((command === 'project.work' ? input.activityLimit : input.limit) ?? 100);
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 200) return bad('Invalid activity limit.');
    const activity = await activityOf(limit);
    if (command !== 'project.work') return activity;
    const dispatching = (await db.query(`SELECT task_id ${active} AND expires_at>clock_timestamp()`,scope)).rows.map(r=>r.task_id);
    return { tasks:await list(), activity, dispatching, capacity:{ ...await hostedCapacity(db,scope), you:await youOn(db,scope[1],principal.user.id) } };
  }
  // A lead splits one request into tickets: parts that may run side by side or after each other, and an optional independent challenge that waits for all of
  // them. One transaction, so the whole split exists or none of it does; the same request id sent again returns the first split and creates nothing.
  async function fanOut() {
    fields(input,['projectId','requestId','title','acceptance','parts','review']);
    const requestId = text(input.requestId), title = text(input.title,500);
    const prior = (await db.query(`SELECT record, payload=$4::jsonb AS matches ${from} AND actor=$3 AND operation='project.tasks.fanOut' AND left(request_id,length($5)+1)=$5||':' ORDER BY (record->'request'->>'position')::int`,
      [...scope,actor,input,requestId])).rows;
    if (prior.length) {
      if (prior.some(r=>!r.matches)) throw new PolicyError('Request ID already used.',409,'conflict');
      await noteDuplicate(db,scope,actor,requestId,prior[0].record.id,command);
      return { tickets:prior.map(r=>r.record as ProjectTaskView), replayed:true };
    }
    if (!Array.isArray(input.parts) || input.parts.length<1 || input.parts.length>MAX_FANOUT) return bad(`A request is split into 1 to ${MAX_FANOUT} tickets.`);
    const review = input.review === undefined ? null : input.review as Input;
    if (review !== null && (typeof review!=='object' || Array.isArray(review))) return bad('Invalid review ticket.');
    const specs = (input.parts as Input[]).map((raw,i) => {
      if (!raw || typeof raw!=='object' || Array.isArray(raw)) return bad('Invalid ticket in the split.');
      fields(raw,['title','acceptance','owner','after','stage']);
      const after = raw.after === undefined ? [] : Array.isArray(raw.after) && raw.after.every(n=>Number.isInteger(n) && (n as number)>=0 && (n as number)<i) ? [...new Set(raw.after as number[])] : bad('A ticket can only wait for tickets listed before it.');
      return { title:text(raw.title,500), acceptance:raw.acceptance ? text(raw.acceptance,4000) : '', owner:raw.owner, after, stage:raw.stage===undefined ? undefined : text(raw.stage,60), role:'part' as const };
    });
    if (review) {
      fields(review,['title','acceptance','owner','stage']);
      specs.push({ title:text(review.title,500), acceptance:review.acceptance ? text(review.acceptance,4000) : '', owner:review.owner, after:specs.map((_,i)=>i), stage:review.stage===undefined ? 'Independent challenge' : text(review.stage,60), role:'challenge' as never });
    }
    const by = principal.user.displayName || principal.user.username, ids = specs.map(()=>randomUUID()), owners: TaskOwner[] = [];
    for (const spec of specs) owners.push(spec.owner === undefined ? await untaggedOwner(db,projectId,actor) : await assign(db,projectId,spec.owner));
    const made = await insertTickets(db,scope,actor,command,specs.map((spec,i) => ({ id:ids[i]!, title:spec.title, acceptance:spec.acceptance, owner:owners[i]!, dependencies:spec.after.map(n=>ids[n]!), priority:2,
      requestId:`${requestId}:${i}`, payload:input, request:{ id:requestId, title, by, position:i+1, total:specs.length, role:spec.role, ...(spec.stage ? {stage:spec.stage} : {}) } })));
    out.changed = made[0]!.id;
    return { tickets:made, replayed:false };
  }
  if (command === APPLY_PROPOSAL) {
    const done = await applyProposal(db,scope,{ id:actor, name:principal.user.displayName || principal.user.username },input as unknown as ProposalInput,
      edit => execute(db,scope,principal,'project.tasks.edit',edit) as Promise<ProjectTaskView>);
    if (!done.replayed) out.changed = (done.tickets[0] ?? done.edited[0])?.id;
    return done;
  }
  if (RUN_COMMANDS.has(command)) { const r = await runControl(db,scope,principal,command,input); if (r.changed && r.taskId) out.changed = r.taskId; return r; }
  if (command === 'project.tasks.fanOut') return fanOut();
  const dispatch = command==='project.tasks.dispatch', verify = command==='project.tasks.verify';
  // Sending a reviewed task back for correction is a review decision: same human, independent reviewer rule.
  const reopen = command==='project.tasks.setState';
  if (dispatch ? typeof input.action!=='string' || !['claim','ack','heartbeat','complete','usage'].includes(input.action) :
      !verify && !reopen && !['project.tasks.add','project.tasks.create','project.tasks.edit','project.tasks.addEvidence'].includes(command))
    throw new PolicyError('Unsupported operation for PostgreSQL tasks.',409,'unsupported');
  const binding = dispatch || verify || reopen ? await credential(db,principal) : '';
  if ((verify || reopen) && !isPerson(principal)) throw new PolicyError('Review requires a human session.',403,'forbidden');
  const requestId = text(input.requestId);
  const receipt = (await db.query(`SELECT record, operation=$5 AND payload=$6::jsonb AS matches ${from}
    AND actor=$3 AND request_id=$4`, [...scope,actor,requestId,command,input])).rows[0];
  if (receipt) {
    if (!receipt.matches) throw new PolicyError('Request ID already used.',409,'conflict');
    await noteDuplicate(db,scope,actor,requestId,receipt.record.id,command);
    // A replay saved nothing and announces nothing; a decision is trailed again only if its first trail never landed (see run()).
    if (verify || reopen) out.decision = { kind: verify ? 'approved' : 'changes_requested', record: receipt.record };
    if (dispatch) {
      const held = await lease(db,scope,receipt.record.id);
      if (held?.credential!==binding) throw new PolicyError('Invalid lease.',403,'forbidden');
      return {phase:'review',task:receipt.record} satisfies DispatchResult;
    }
    return receipt.record;
  }
  const now = new Date().toISOString();
  let record: ProjectTaskView;
  const common = ['projectId','requestId'];
  if (command === 'project.tasks.add' || command === 'project.tasks.create') {
    fields(input,[...common,'title','dependencies','acceptance','owner','priority']);
    const id = randomUUID();
    const deps = await dependencies(db,scope,id,input.dependencies);
    const priority = input.priority ?? 2;
    if (priority !== 0 && priority !== 1 && priority !== 2 && priority !== 3) return bad('Invalid priority.');
    // Highest number ever used, not a count: migrated tasks start at their current revision, and the floor keeps deleted numbers retired.
    const board = (await db.query(`SELECT count(*)::int AS n, COALESCE(max(seq),0) AS top FROM hosted_task_latest WHERE org_id=$1 AND project_id=$2`,scope)).rows[0];
    if (board.n>=MAX_PROJECT_TASKS) throw new PolicyError(`This board is full (${MAX_PROJECT_TASKS} tickets). Close or move some before adding more.`,409,'conflict');
    const seq = (await db.query(`SELECT GREATEST($3::int,COALESCE((SELECT floor FROM hosted_task_seq_floor WHERE org_id=$1 AND project_id=$2),0))+1 AS seq`,[...scope,board.top])).rows[0].seq;
    record = { id, projectId, seq, title:text(input.title,500), acceptance:input.acceptance ? text(input.acceptance,4000) : '',
      state:'todo', status:'todo', revision:0, createdAt:now, updatedAt:now, priority,
      owner:input.owner === undefined ? await untaggedOwner(db,projectId,actor) : await assign(db,projectId,input.owner),
      dependencies:deps, evidence:[], artifacts:[], attempts:[], verification:null, permissionMode:null, budgetMinutes:null,
      blockedBy:null, parentId:null, ready:true, verificationStale:false, waitingChatId:null };
  } else {
    record = await get();
    if (input.revision !== record.revision) throw new PolicyError('Task revision changed.',409,'conflict');
    const held = await lease(db,scope,record.id);
    // Accepted, then silent past the lease: the ticket shows "needs input". A late heartbeat or completion can no longer revive it,
    // so a person may send it back, which closes the dead lease and starts a fresh generation of evidence.
    const stuck = reopen && record.state==='todo' && !!held && !held.completed && !!held.ack_id && held.expired;
    if (!dispatch && held && !held.completed && (held.ack_id || !held.expired) && !stuck)
      throw new PolicyError('Task locked by lease.',409,'conflict');
    if (!verify && !reopen && record.state!=='todo') throw new PolicyError('Task closed for review.',409,'conflict');
    if (reopen) {
      fields(input,[...common,'id','revision','state','reason']);
      if (input.state!=='todo') throw new PolicyError('Unsupported operation for PostgreSQL tasks.',409,'unsupported');
      if (!stuck && (record.state!=='review' || !held?.completed || held.actor===actor))
        throw new PolicyError('Independent human review required.',403,'forbidden');
      if (stuck) await db.query('UPDATE hosted_task_leases SET completed=true WHERE org_id=$1 AND project_id=$2 AND task_id=$3 AND expires_at<=clock_timestamp()',[...scope,record.id]);
      // The earlier evidence stays as history; only what follows this marker can support the next approval.
      record.evidence.push(`${changesMarker} ${text(input.reason,1800)}`);
      record.state='todo'; record.status='todo'; record.verification=null;
    } else if (verify) {
      fields(input,[...common,'id','revision','notes','kind','reviewer']);
      if (record.state!=='review' || !held?.completed || held.actor===actor || (input.kind!=='manual' && input.kind!=='review'))
        throw new PolicyError('Independent human review required.',403,'forbidden');
      const notes=text(input.notes,4000);
      // The reviewer's note and every entry of the current evidence generation must be consistent with a successful result.
      const current = currentEvidence(record.evidence), failure = runFailure(record.evidence);
      // A run that broke hands in why. That is a reason to try again, never a result: approving it would start whatever waits for this ticket.
      if (failure) throw new PolicyError(`This run did not finish: ${failure} Send it back to try again.`,409,'run-failed');
      const reads = (line:string) => { try { assertConsistentEvidence(line,false); return true; } catch { return false; } };
      if (!reads(notes)) throw new PolicyError('Your note does not confirm the result. Include the evidence you checked, for example "46 on the slip and 46 in the count".',400,'bad-input');
      if (!current.length) throw new PolicyError('Nothing was handed in since the last review, so there is nothing to approve.',400,'bad-input');
      const doubtful = current.find(entry=>!reads(entry));
      if (doubtful) throw new PolicyError(`The evidence says "${doubtful.replace(/\s+/g,' ').slice(0,160)}", which reads as a failed or unfinished check. Send it back and say what is missing.`,400,'bad-input');
      // Two tickets that report different values for the same source stay in evidence side by side; only a person's recorded decision lets one through.
      const open = await conflictsFor(record);
      const stopped = blockers(currentFindings(record.evidence,changesMarker),open,notes);
      if (stopped.length) throw new PolicyError(stopped[0]!,409,'conflicted');
      record.verification={kind:input.kind==='manual'?'manual':'review',reviewer:actor,notes,verifiedAt:now};
      record.state=record.status='verified';
    } else if (command === 'project.tasks.edit') {
      fields(input,[...common,'id','revision','patch']);
      const patch = input.patch as Input;
      if (!patch || typeof patch !== 'object' || !Object.keys(patch).length) return bad('Missing edit.');
      fields(patch,['owner','title','acceptance','dependencies','priority']);
      if (patch.priority !== undefined) record.priority = patch.priority === 0 || patch.priority === 1 || patch.priority === 2 || patch.priority === 3 ? patch.priority : bad('Invalid priority.');
      if (patch.dependencies!==undefined) record.dependencies=await dependencies(db,scope,record.id,patch.dependencies);
      if (patch.owner !== undefined) record.owner = await assign(db,projectId,patch.owner);
      if (patch.title !== undefined) record.title = text(patch.title,500);
      if (patch.acceptance !== undefined) record.acceptance = patch.acceptance === '' ? '' : text(patch.acceptance,4000);
    } else {
      if (dispatch) {
        fields(input,[...common,'id','revision','action',...(input.action==='claim'?[]:['leaseId']),...(input.action==='complete'?['entries']:[]),...(input.action==='complete' || input.action==='usage'?['usage']:[])]);
        // What a run cost is attributed to the lease it ran under. It never changes the ticket and never says whether the work was accepted.
        const spent = input.action==='usage' || input.usage!==undefined ? parseUsage(input.usage) : null;
        if (input.action==='usage') {
          if ((record.owner.kind!=='user' || record.owner.id!==actor) && (await lease(db,scope,record.id))?.actor!==actor) throw new PolicyError('Only the assignee may report usage.',403,'forbidden');
          const recorded = await recordUsage(db,scope,record.id,record.revision,String(input.leaseId),binding,actor,requestId,spent!,true,false,out.chain ?? null);
          return {phase:'usage',recorded};
        }
        record.ready=await ready(record);
        const result = await dispatchLease(db,scope,record,input,binding,actor,requestId);
        // A claim or an accept changes who is working on the ticket without saving a revision; a heartbeat changes nothing anyone sees.
        if (result) { if (input.action==='claim' || input.action==='ack') out.changed = record.id; return result; }
        if (spent) await recordUsage(db,scope,record.id,record.revision,String(input.leaseId),binding,actor,requestId,spent,true,true,out.chain ?? null);
        record.state='review';
        record.status='implemented';
      } else fields(input,[...common,'id','revision','entries']);
      if (!Array.isArray(input.entries) || !input.entries.length || input.entries.length > 50) return bad('Invalid evidence.');
      const entries = input.entries.map(entry => text(entry,2000));
      if (entries.some(entry => entry.startsWith(changesMarker))) return bad('Reserved evidence prefix.');
      record.evidence.push(...entries);
    }
    record.revision++;
    record.updatedAt = now;
  }
  record.ready=record.state==='todo' && await ready(record);
  await db.query(`INSERT INTO hosted_task_history(org_id,project_id,task_id,revision,actor,request_id,operation,payload,record)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`, [...scope,record.id,record.revision,actor,requestId,command,input,record]);
  out.changed = record.id;
  if (verify || reopen) out.decision = { kind: verify ? 'approved' : 'changes_requested', record };
  return dispatch ? {phase:'review',task:record} satisfies DispatchResult : record;
}

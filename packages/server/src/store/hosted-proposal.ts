import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { CoordinatorOp, ProjectTaskView, TaskOwner } from '../../../agent-app/src/shared/domains/projects-protocol.ts';
import { PolicyError } from '../policy.ts';
import { budgetState, type BudgetState } from './hosted-run-control.ts';
import { insertTickets } from './ticket-insert.ts';

// A project's lead proposes tickets in the project conversation; an owner or administrator approves the proposal; this file turns it into
// real tickets. Everything a proposal creates or changes is one transaction, done at most once per proposal: every row it writes carries a
// request id made of the proposal's own key, so a retry after a crash, or a second administrator approving the same proposal, finds the rows.

type Scope = [string, string];
/** Request ids that start with this belong to approved proposals. People and clients may not use them (see HostedTasks.run). */
export const PROPOSAL_PREFIX = 'coordinator:';
export const proposalRequest = (key: string) => `${PROPOSAL_PREFIX}${key}`;

export interface ProposalInput { key: string; /** What the person asked: the name of the request the tickets belong to. */ request: string; ops: CoordinatorOp[] }
export interface ProposalDecision { title: string; rationale: string; scope: string }
export interface ProposalResult { tickets: ProjectTaskView[]; edited: ProjectTaskView[]; goal?: string; decisions: ProposalDecision[]; /** The tickets existed already: nothing was written this time. */ replayed: boolean }
/** A worker or a person who can be given a ticket of this project. */
export interface Doer { id: string; name: string; username: string | null; worker: boolean; paused: boolean; maxActive: number; open: number; member: boolean }

const bad = (message: string): never => { throw new PolicyError(message, 400, 'bad-input'); };
const conflict = (message: string): never => { throw new PolicyError(message, 409, 'conflict'); };
const fold = (s: string) => s.trim().replace(/^@/, '').toLocaleLowerCase('en');
const quoted = (s: string) => `“${s.length > 80 ? `${s.slice(0, 79)}…` : s}”`;

/** Everyone who can do a ticket here: workers scoped to the project, then the people who may write to it. */
export async function doers(db: PoolClient, scope: Scope): Promise<Doer[]> {
  const workers = (await db.query(`SELECT w.service_user_id AS id,w.name,w.status,w.max_active,
      (SELECT count(*)::int FROM hosted_task_latest l WHERE l.org_id=$1 AND l.project_id=$2 AND l.owner_id=w.service_user_id AND l.state='todo') AS open
    FROM hosted_workers w WHERE w.org_id=$1 AND $2=ANY(w.project_ids) AND w.revoked_at IS NULL AND w.expires_at>clock_timestamp() ORDER BY w.name,w.id`, scope)).rows;
  const people = (await db.query(`SELECT u.id,COALESCE(NULLIF(u.display_name,''),u.username) AS name,u.username,a.user_id IS NOT NULL AS member
    FROM users u LEFT JOIN project_access a ON a.user_id=u.id AND a.project_id=$1
    WHERE u.status='active' AND u.auth_provider IS DISTINCT FROM 'worker' AND (u.role IN ('owner','admin') OR (u.role='member' AND a.role IN ('owner','editor'))) ORDER BY 2,1`, [scope[1]])).rows;
  return [
    ...workers.map(w => ({ id: w.id as string, name: w.name as string, username: null, worker: true, paused: w.status !== 'active', maxActive: Math.max(1, w.max_active as number), open: w.open as number, member: true })),
    ...people.map(p => ({ id: p.id as string, name: p.name as string, username: p.username as string, worker: false, paused: false, maxActive: 1, open: 0, member: p.member as boolean })),
  ];
}

function named(all: readonly Doer[], name: string): Doer {
  const key = fold(name), hits = all.filter(d => fold(d.name) === key || (d.username !== null && fold(d.username) === key));
  if (hits.length > 1) return conflict(`More than one worker or person here is called ${quoted(name)}. Nothing was created. Use the person’s username, or rename one of the workers.`);
  return hits[0] ?? bad(`No worker or person called ${quoted(name)} can work in this project. Nothing was created.`);
}

/** Who does each new ticket. A name is kept; the rest goes to the workers with the least waiting for them, and the independent check to someone who did none of the parts. */
function assignments(ops: readonly CoordinatorOp[], all: readonly Doer[], me: string): Map<number, string> {
  const out = new Map<number, string>(), load = new Map(all.map(d => [d.id, d.open]));
  const creates = ops.flatMap((op, i) => op.op === 'create' ? [{ op, i }] : []), check = creates.find(c => c.op.review);
  const parts = creates.filter(c => c !== check && (!check || c.i < check.i)), later = creates.filter(c => c !== check && !parts.includes(c));
  const take = (i: number, id: string) => { out.set(i, id); load.set(id, (load.get(id) ?? 0) + 1); };
  const explicit = (op: Extract<CoordinatorOp, { op: 'create' }>) => op.assignee ? named(all, op.assignee).id : op.owner === 'user' ? me : null;
  for (const c of creates) { const id = explicit(c.op); if (id) take(c.i, id); }
  const free = all.filter(d => d.worker && !d.paused);
  const least = (from: readonly Doer[]) => [...from].sort((a, b) => (load.get(a.id)! + 1) / a.maxActive - (load.get(b.id)! + 1) / b.maxActive)[0];
  const open = parts.filter(c => !out.has(c.i)), did = new Set(parts.map(c => out.get(c.i)).filter(Boolean));
  if (check) {
    const chosen = out.get(check.i) ?? least(free.filter(d => !did.has(d.id)))?.id;
    if (!chosen || did.has(chosen) || (open.length && !free.some(d => d.id !== chosen)))
      return conflict('The independent check needs someone who does none of the parts. Nothing was created. Add another worker to this project, or name a person for the check.');
    if (!out.has(check.i)) take(check.i, chosen);
  }
  const reviewer = check && out.get(check.i);
  for (const c of [...open, ...later.filter(l => !out.has(l.i))]) {
    const next = least(parts.includes(c) ? free.filter(d => d.id !== reviewer) : free);
    if (!next) return conflict('No worker can take tickets in this project right now. Nothing was created. Add or resume a worker, or name a person for each ticket.');
    take(c.i, next.id);
  }
  return out;
}

/** The tickets an approved proposal already made or changed, by the position of the operation that did it. Empty: it has not been applied. */
export async function proposalRows(db: { query: PoolClient['query'] }, scope: Scope, key: string): Promise<Map<number, ProjectTaskView>> {
  const prefix = `${proposalRequest(key)}:`;
  const rows = (await db.query(`SELECT request_id,record FROM hosted_task_history WHERE org_id=$1 AND project_id=$2 AND left(request_id,length($3))=$3 ORDER BY ordinal`, [...scope, prefix])).rows;
  return new Map(rows.map(r => [Number((r.request_id as string).slice(prefix.length)), r.record as ProjectTaskView]));
}

/**
 * Applies a proposal's ticket operations. `edit` runs the ordinary ticket edit in the same transaction, so a proposal can change exactly what a
 * person could: a ticket that is still to do and that nobody has started. Any refusal leaves the board as it was.
 */
export async function applyProposal(db: PoolClient, scope: Scope, actor: { id: string; name: string }, input: ProposalInput,
  edit: (input: Record<string, unknown>) => Promise<ProjectTaskView>): Promise<ProposalResult> {
  const refs = new Map<string, ProjectTaskView>(), prior = await proposalRows(db, scope, input.key), { ops } = input;
  const ticket = async (ref: string): Promise<ProjectTaskView> => {
    const own = refs.get(ref); if (own) return own;
    const seq = /^#?(\d{1,9})$/.exec(ref.trim())?.[1];
    const rows = (await db.query(`SELECT h.record FROM hosted_task_latest l JOIN hosted_task_history h USING(org_id,project_id,task_id,revision)
      WHERE l.org_id=$1 AND l.project_id=$2 AND ${seq ? 'l.seq=$3::int' : 'length($3)>=8 AND left(l.task_id::text,length($3))=$3'} LIMIT 2`, [...scope, seq ?? ref.trim().toLowerCase()])).rows;
    if (rows.length !== 1) return bad(`There is no ticket ${quoted(ref)} in this project or earlier in this proposal. Nothing was created.`);
    return rows[0].record as ProjectTaskView;
  };
  // One connection, one query at a time.
  const tickets = async (list: readonly string[] = []) => { const out: ProjectTaskView[] = []; for (const ref of list) out.push(await ticket(ref)); return out; };
  const related = async (op: Extract<CoordinatorOp, { op: 'decision' }>): Promise<ProposalDecision> => {
    const list = await tickets(op.relatedTaskIds);
    // The decision log is the runtime's, which knows no server ticket: the numbers go into the text.
    const note = list.length ? `Related tickets: ${[...new Set(list.map(t => `#${t.seq}`))].join(', ')}.` : '';
    return { title: op.title, rationale: [(op.rationale ?? '').slice(0, 7000), note].filter(Boolean).join('\n\n'), scope: op.scope ?? '' };
  };
  const rest = async () => {
    const decisions: ProposalDecision[] = []; let goal: string | undefined;
    for (const op of ops) if (op.op === 'decision') decisions.push(await related(op)); else if (op.op === 'goal') goal = op.text;
    return { decisions, ...(goal !== undefined ? { goal } : {}) };
  };
  if (prior.size) {
    const made: ProjectTaskView[] = [], edited: ProjectTaskView[] = [];
    ops.forEach((op, i) => { const row = prior.get(i); if (!row) return; if (op.op === 'create') { made.push(row); if (op.ref) refs.set(op.ref, row); } else edited.push(row); });
    return { tickets: made, edited, ...await rest(), replayed: true };
  }
  if (ops.some(op => op.op === 'status')) return bad('A proposal here cannot change a ticket’s status: a worker’s result and a person’s review do that. Nothing was created. Ask the lead for a proposal without the status change.');
  const creates = ops.flatMap((op, i) => op.op === 'create' ? [{ op, i }] : []), names = creates.flatMap(c => c.op.ref ? [c.op.ref] : []);
  if (new Set(names).size !== names.length) return bad('Two tickets in this proposal use the same reference. Nothing was created. Ask the lead to send it again.');
  if (creates.filter(c => c.op.review).length > 1) return bad('A proposal has at most one independent check. Nothing was created.');
  if (creates[0]?.op.review) return bad('The independent check needs at least one ticket listed before it. Nothing was created.');
  const everyone = await doers(db, scope), who = assignments(ops, everyone, actor.id);
  const requestId = proposalRequest(input.key), title = input.request.trim().slice(0, 500) || creates[0]?.op.title || 'Request';
  const made: ProjectTaskView[] = [], edited: ProjectTaskView[] = [];
  for (const [i, op] of ops.entries()) {
    if (op.op === 'create') {
      const waits = [...(op.review ? made.map(t => t.id) : []), ...(await tickets(op.dependsOn)).map(t => t.id)];
      const owner: TaskOwner = { kind: 'user', id: who.get(i)! };
      const [record] = await insertTickets(db, scope, actor.id, 'project.tasks.fanOut', [{ id: randomUUID(), title: op.title, acceptance: op.acceptance?.trim() ?? '', owner, dependencies: [...new Set(waits)], priority: op.priority ?? 2,
        requestId: `${requestId}:${i}`, payload: { proposal: input.key, op },
        request: { id: requestId, title, by: actor.name, position: made.length + 1, total: creates.length, role: op.review ? 'challenge' : 'part', ...(op.stage || op.review ? { stage: op.stage ?? 'Independent check' } : {}) } }]);
      made.push(record!); if (op.ref) refs.set(op.ref, record!);
    } else if (op.op === 'update') {
      const t = await ticket(op.id);
      const owner = op.assignee ? named(everyone, op.assignee).id : op.owner === 'user' ? actor.id : undefined;
      const patch = { ...(op.title !== undefined ? { title: op.title } : {}), ...(op.acceptance !== undefined ? { acceptance: op.acceptance } : {}), ...(op.priority !== undefined ? { priority: op.priority } : {}),
        ...(owner ? { owner: { kind: 'user', id: owner } } : {}), ...(op.dependsOn ? { dependencies: (await tickets(op.dependsOn)).map(d => d.id) } : {}) };
      if (!Object.keys(patch).length) return bad(`The change to #${t.seq} says nothing to change. Nothing was applied.`);
      try { edited.push(await edit({ projectId: scope[1], requestId: `${requestId}:${i}`, id: t.id, revision: t.revision, patch })); }
      catch (error) {
        if (!(error instanceof PolicyError) || error.status !== 409) throw error;
        const why = /locked/.test(error.message) ? 'someone is already working on it' : /closed/.test(error.message) ? 'it is no longer to do' : error.message.replace(/\.$/, '');
        return conflict(`#${t.seq} ${quoted(t.title)} can’t be changed: ${why}. Nothing was applied.`);
      }
      const last = edited[edited.length - 1]!; for (const [ref, r] of refs) if (r.id === last.id) refs.set(ref, last);
    }
  }
  return { tickets: made, edited, ...await rest(), replayed: false };
}

/** What a project's lead is told about the board (see hosted-coordinator.ts for the wording). */
export interface LeadBoard {
  doers: Doer[]; budget: BudgetState; paused: boolean; states: Record<string, number>; total: number;
  /** Newest first, at most LEAD_TICKETS. */ tickets: LeadTicket[];
}
export interface LeadTicket { record: ProjectTaskView; assignee: string; ready: boolean; run: 'working' | 'stopped' | null }
const LEAD_TICKETS = 200;

export async function leadBoard(db: PoolClient, scope: Scope): Promise<LeadBoard> {
  const states = Object.fromEntries((await db.query('SELECT state,count(*)::int AS n FROM hosted_task_latest WHERE org_id=$1 AND project_id=$2 GROUP BY state', scope)).rows.map(r => [r.state as string, r.n as number]));
  const flags = (await db.query('SELECT paused,run_paused FROM hosted_task_projects WHERE org_id=$1 AND project_id=$2', scope)).rows[0];
  // Open tickets first, so a long history never pushes current work out of what the lead sees.
  const rows = (await db.query(`SELECT h.record,l.seq,COALESCE(w.name,NULLIF(u.display_name,''),u.username,'nobody') AS assignee,
      NOT EXISTS (SELECT 1 FROM unnest(l.deps) d WHERE NOT EXISTS (SELECT 1 FROM hosted_task_latest v WHERE v.org_id=l.org_id AND v.project_id=l.project_id AND v.task_id=d::uuid AND v.state='verified')) AS ready,
      CASE WHEN s.ack_id IS NULL OR s.completed THEN NULL WHEN s.expires_at<=clock_timestamp() THEN 'stopped' ELSE 'working' END AS run
    FROM hosted_task_latest l JOIN hosted_task_history h USING(org_id,project_id,task_id,revision)
    LEFT JOIN hosted_workers w ON w.service_user_id=l.owner_id LEFT JOIN users u ON u.id=l.owner_id
    LEFT JOIN hosted_task_leases s ON s.org_id=l.org_id AND s.project_id=l.project_id AND s.task_id=l.task_id AND s.revision=l.revision
    WHERE l.org_id=$1 AND l.project_id=$2 ORDER BY (l.state IN ('verified','cancelled')),l.seq DESC LIMIT ${LEAD_TICKETS}`, scope)).rows;
  return { doers: await doers(db, scope), budget: await budgetState(db, scope), paused: flags?.paused === true || flags?.run_paused === true, states, total: Object.values(states).reduce((a, b) => a + b, 0),
    tickets: rows.map(r => ({ record: r.record as ProjectTaskView, assignee: r.assignee as string, ready: r.ready as boolean, run: r.run as LeadTicket['run'] })).sort((a, b) => (b.record.seq ?? 0) - (a.record.seq ?? 0)) };
}

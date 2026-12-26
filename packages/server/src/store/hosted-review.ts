import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { ProjectTaskView } from '../../../agent-app/src/shared/domains/projects-protocol.ts';
import type { StageConflict, StageDecision, TaskGovernanceRead, TaskStageState } from '../../../agent-app/src/shared/domains/project-governance-protocol.ts';
import { CHANGES_MARKER as MARKER, currentEvidence, runFailure } from '../../../agent-app/src/shared/run-result.ts';
import { PolicyError } from '../policy.ts';
import { isPerson, type Principal } from '../auth/accounts.ts';
import type { TaskConflict } from './task-conflicts.ts';

/**
 * Review of a PostgreSQL-owned ticket for a person on a phone (or any client that speaks the desktop's governance commands).
 * The desktop commands project.gov.task, project.gov.summary, paperclip.task and project.tasks.decide read the desktop runtime's own
 * database, which has none of these tickets. For a project the hosted store owns they are answered from the hosted history instead,
 * and a decision goes through exactly the two writes the dispatcher path already has: verify (approve) and send back (request changes).
 * Nothing here decides who may review: the independent-human rules stay in hosted-tasks.ts, and the view below only mirrors them so a
 * client is not offered a button the write would refuse.
 */
type Scope = [string, string];

/** The ticket reads the review view needs, run inside the project transaction under a read lock. */
export async function reviewRead(db: PoolClient, scope: Scope, principal: Principal, command: string,
  canWrite: () => Promise<boolean>, load: () => Promise<ProjectTaskView>) {
  const actor = principal.user.id;
  const standing = async (task: ProjectTaskView): Promise<Standing> => {
    if (task.state !== 'review') return 'closed';
    const held = (await db.query('SELECT actor,completed FROM hosted_task_leases WHERE org_id=$1 AND project_id=$2 AND task_id=$3', [...scope, task.id])).rows[0];
    return !held?.completed ? 'closed' : !await canWrite() ? 'view-only' : held.actor === actor ? 'own-work' : isPerson(principal) ? 'may-decide' : 'elsewhere';
  };
  if (command === 'project.tasks.reviewList') {
    const rows = (await db.query(`SELECT l.record FROM (SELECT DISTINCT ON (task_id) record FROM hosted_task_history WHERE org_id=$1 AND project_id=$2 ORDER BY task_id,revision DESC) l
      WHERE l.record->>'state'='review' ORDER BY l.record->>'updatedAt' DESC LIMIT 200`, scope)).rows.map(r => r.record as ProjectTaskView);
    if (!isPerson(principal) || !rows.length || !await canWrite()) return { items: [] };
    const done = new Set((await db.query('SELECT task_id FROM hosted_task_leases WHERE org_id=$1 AND project_id=$2 AND completed AND actor<>$3', [...scope, actor])).rows.map(r => r.task_id));
    return { items: rows.filter(t => done.has(t.id)).map(t => ({ id: `review:${t.id}:${t.revision}`, kind: 'review' as const, title: t.title, why: runFailure(t.evidence) ? 'Did not finish: send it back to try again' : 'Ready for your review',
      severity: runFailure(t.evidence) ? 'high' as const : 'medium' as const, at: t.updatedAt, taskId: t.id, agentId: null, area: 'tasks' })) };
  }
  const task = await load();
  const decisions = (await db.query(`SELECT h.actor,h.record->>'updatedAt' AS at,h.record->'evidence' AS evidence,COALESCE(u.display_name,u.username) AS name FROM hosted_task_history h
    LEFT JOIN users u ON u.id=h.actor WHERE h.org_id=$1 AND h.project_id=$2 AND h.task_id=$3 AND h.operation='project.tasks.setState' ORDER BY h.revision`, [...scope, task.id])).rows;
  const may = await standing(task);
  return { task, eligible: may === 'may-decide', standing: may, decisions: decisions.map(r => ({ by: String(r.name ?? 'Reviewer'), at: String(r.at), note: String((r.evidence as string[]).at(-1) ?? '').replace(MARKER, '').trim() })) };
}

/** Where a person stands on a ticket's review: `closed` when there is nothing to decide. */
export type Standing = 'may-decide' | 'elsewhere' | 'view-only' | 'own-work' | 'closed';
export type ReviewRead = { task: ProjectTaskView; eligible: boolean; standing: Standing; decisions: { by: string; at: string; note: string }[]; conflicts?: StageConflict[] };

/** One time evidence was added to a ticket: a worker's finished attempt, or a person's note. `leaseId` names the attempt; `worker` is null for a person.
 *  `carried` is evidence the ticket already had when the project moved here: the row's actor moved it and did not write it, so nobody is named. */
export interface HandIn { revision: number; leaseId: string | null; at: string; actor: string; worker: { id: string; name: string } | null; person: string | null; carried: boolean; entries: string[] }
/** How many hand-ins the ticket page reads, newest first; older ones stay in the ticket's history. */
export const HAND_INS = 50;
/** The ticket page's own part of a review: what was handed in, and the review card. */
export interface TicketPage { handIns: HandIn[]; older: boolean; stage: TaskStageState | null }

/** What was handed in to a ticket, oldest first, each with who and which attempt. Evidence is append-only, so a revision's share is the slice its own row added. */
export async function handIns(db: PoolClient, scope: Scope, task: ProjectTaskView): Promise<Pick<TicketPage, 'handIns' | 'older'>> {
  const rows = (await db.query(`SELECT g.*, w.id::text AS worker_id, w.name AS worker, COALESCE(NULLIF(u.display_name,''),u.username) AS person FROM (
      SELECT revision,actor,operation,payload->>'leaseId' AS lease,record->>'updatedAt' AS at,jsonb_array_length(record->'evidence') AS upto,
        lag(jsonb_array_length(record->'evidence'),1,0) OVER (ORDER BY revision) AS since
      FROM hosted_task_history WHERE org_id=$1 AND project_id=$2 AND task_id=$3) g
    LEFT JOIN hosted_workers w ON w.service_user_id=g.actor LEFT JOIN users u ON u.id=g.actor
    WHERE g.upto>g.since AND g.operation<>'project.tasks.setState' ORDER BY g.revision DESC LIMIT ${HAND_INS + 1}`, [...scope, task.id])).rows;
  return { older: rows.length > HAND_INS, handIns: rows.slice(0, HAND_INS).reverse().map(r => { const carried = r.operation === 'project.tasks.migrate'; return { revision: r.revision, leaseId: r.operation === 'project.tasks.dispatch' ? r.lease : null,
    at: String(r.at), actor: String(r.actor), carried, worker: r.worker_id && !carried ? { id: r.worker_id, name: r.worker } : null, person: r.worker_id || carried ? null : r.person ?? null, entries: task.evidence.slice(r.since, r.upto) }; }) };
}

/** What this ticket found and other tickets contradict, with the titles of the tickets that do. */
export const disagreements = (task: ProjectTaskView, conflicts: readonly TaskConflict[], ticket: (id: string) => string): StageConflict[] => conflicts.flatMap(c => {
  const mine = c.values.find(v => v.taskIds.includes(task.id));
  return mine ? [{ source: c.source, key: c.key, value: mine.value, others: c.values.filter(v => v !== mine).map(v => ({ value: v.value, tickets: v.taskIds.map(ticket) })) }] : [];
});

/** What the ticket page shows of a review: the same decision a phone is offered, or why this person is not offered it, and the approval once it is given. */
export function pageStage(read: ReviewRead, conflicts: readonly TaskConflict[], ticket: (id: string) => string, reviewer: string | null): TaskStageState | null {
  const { task, standing } = read;
  if (task.state === 'verified' && task.verification) {
    const { notes, verifiedAt } = task.verification;
    return { ...stageOf(read, 'approved')!, approverName: reviewer ?? 'a reviewer', updatedAt: verifiedAt, feedback: !notes || notes === 'Approved.' ? null : notes };
  }
  if (standing === 'closed') return null;
  const stage = stageOf({ ...read, eligible: true, conflicts: disagreements(task, conflicts, ticket) })!;
  return { ...stage, ...(standing === 'may-decide' ? {} : standing === 'own-work'
    ? { approverName: 'someone else', locked: 'You did this work, so someone else has to check it.' }
    : standing === 'elsewhere' ? { elsewhere: true, locked: 'This is decided signed in as yourself, in your browser or on your phone.' }
    : { approverName: 'someone with edit access', locked: 'You have view-only access to this project, so someone who can edit it decides.' }) };
}

function history(read: ReviewRead): StageDecision[] {
  return read.decisions.map((d, i) => ({ stage: 0, kind: 'review', decision: 'changes_requested', by: d.by, note: d.note, at: d.at, round: i + 1 }));
}

/** The stage a person is asked to decide: null unless they can decide it right now. */
export function stageOf(read: ReviewRead, status: TaskStageState['status'] = 'awaiting'): TaskStageState | null {
  if (status === 'awaiting' && !read.eligible) return null;
  const log = history(read), problem = status === 'awaiting' ? runFailure(read.task.evidence) : null;
  return { taskId: read.task.id, stage: 0, stages: 1, round: log.length, status, kind: 'review', approver: { kind: 'user' }, approverName: 'You', reviewChatId: null,
    history: log, updatedAt: read.task.updatedAt, feedback: status === 'changes_requested' ? log.at(-1)?.note ?? null : null, reviewedRevision: read.task.revision, ...(problem ? { problem } : {}), ...(status === 'awaiting' && read.conflicts?.length ? { conflicts: read.conflicts } : {}) };
}

export const govRead = (read: ReviewRead): TaskGovernanceRead => ({ stage: stageOf(read), policy: null, effectivePolicy: null, hold: null, hidden: false, runs: [], monitor: null,
  watchdog: null, agents: [], proposals: [], secureStorage: false, defaultPolicy: null, holdStatus: null });

/** What a reviewer weighs: only the current generation of evidence, the one an approval would rest on. */
export function evidenceDetail(read: ReviewRead) {
  const entries = currentEvidence(read.task.evidence).slice(0, 50).map(e => e.slice(0, 2000));
  const t = read.task;
  return { task: { id: t.id, projectId: t.projectId, title: t.title, status: t.state, state: t.state, revision: t.revision, updatedAt: t.updatedAt }, description: t.acceptance,
    comments: [], runs: [], addressee: null, composerNote: null, subtasks: [], blocking: [], receipts: [], cards: [], mentionable: [],
    evidence: { revision: t.revision, entries } };
}

/**
 * One request id per decision, never taken from the client: a second tap, a retry after a lost answer, or the same decision from a
 * second screen is the same decision (the dispatcher answers it from its receipt), while a different decision on the same revision is a conflict.
 */
export function decisionId(project: string, task: string, actor: string, decision: string, revision: number, note: string) {
  return createHash('sha256').update(JSON.stringify([project, task, actor, decision, revision, note])).digest('hex').slice(0, 48);
}

export function decisionInput(project: string, actor: string, raw: Record<string, unknown>) {
  const allowed = ['projectId', 'id', 'decision', 'note', 'revision', 'expectedReview', 'requestId'];
  if (Object.keys(raw).some(k => !allowed.includes(k))) throw new PolicyError('Unsupported task field.', 400, 'bad-input');
  const id = typeof raw.id === 'string' ? raw.id : '';
  const decision = raw.decision;
  if (decision !== 'approve' && decision !== 'request_changes') throw new PolicyError('Choose approve or request changes.', 400, 'bad-input');
  const note = raw.note === undefined ? '' : typeof raw.note === 'string' ? raw.note.trim() : null;
  if (note === null || note.length > 4000 || note.includes('\0')) throw new PolicyError('Invalid note.', 400, 'bad-input');
  if (decision === 'request_changes' && !note) throw new PolicyError('Add a note for the changes you want.', 400, 'bad-input');
  const revision = raw.revision;
  if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 0) throw new PolicyError('Say which revision you reviewed.', 400, 'bad-input');
  const requestId = decisionId(project, id, actor, decision, revision, note);
  return { decision, id, revision, note, requestId, write: decision === 'approve'
    ? { projectId: project, id, revision, kind: 'review', notes: note || 'Approved.', requestId }
    : { projectId: project, id, revision, state: 'todo', reason: note, requestId } };
}

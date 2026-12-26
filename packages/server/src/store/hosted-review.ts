import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { ProjectTaskView } from '../../../agent-app/src/shared/domains/projects-protocol.ts';
import type { StageDecision, TaskGovernanceRead, TaskStageState } from '../../../agent-app/src/shared/domains/project-governance-protocol.ts';
import { CHANGES_MARKER as MARKER, currentEvidence, runFailure } from '../../../agent-app/src/shared/run-result.ts';
import { PolicyError } from '../policy.ts';
import type { Principal } from '../auth/accounts.ts';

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
  const eligibleFor = async (task: ProjectTaskView) => {
    if (principal.via !== 'session' || task.state !== 'review') return false;
    const held = (await db.query('SELECT actor,completed FROM hosted_task_leases WHERE org_id=$1 AND project_id=$2 AND task_id=$3', [...scope, task.id])).rows[0];
    return !!held?.completed && held.actor !== actor && await canWrite();
  };
  if (command === 'project.tasks.reviewList') {
    const rows = (await db.query(`SELECT l.record FROM (SELECT DISTINCT ON (task_id) record FROM hosted_task_history WHERE org_id=$1 AND project_id=$2 ORDER BY task_id,revision DESC) l
      WHERE l.record->>'state'='review' ORDER BY l.record->>'updatedAt' DESC LIMIT 200`, scope)).rows.map(r => r.record as ProjectTaskView);
    if (principal.via !== 'session' || !rows.length || !await canWrite()) return { items: [] };
    const done = new Set((await db.query('SELECT task_id FROM hosted_task_leases WHERE org_id=$1 AND project_id=$2 AND completed AND actor<>$3', [...scope, actor])).rows.map(r => r.task_id));
    return { items: rows.filter(t => done.has(t.id)).map(t => ({ id: `review:${t.id}:${t.revision}`, kind: 'review' as const, title: t.title, why: runFailure(t.evidence) ? 'Did not finish: send it back to try again' : 'Ready for your review',
      severity: runFailure(t.evidence) ? 'high' as const : 'medium' as const, at: t.updatedAt, taskId: t.id, agentId: null, area: 'tasks' })) };
  }
  const task = await load();
  const decisions = (await db.query(`SELECT h.actor,h.record->>'updatedAt' AS at,h.record->'evidence' AS evidence,COALESCE(u.display_name,u.username) AS name FROM hosted_task_history h
    LEFT JOIN users u ON u.id=h.actor WHERE h.org_id=$1 AND h.project_id=$2 AND h.task_id=$3 AND h.operation='project.tasks.setState' ORDER BY h.revision`, [...scope, task.id])).rows;
  return { task, eligible: await eligibleFor(task), decisions: decisions.map(r => ({ by: String(r.name ?? 'Reviewer'), at: String(r.at), note: String((r.evidence as string[]).at(-1) ?? '').replace(MARKER, '').trim() })) };
}

export type ReviewRead = { task: ProjectTaskView; eligible: boolean; decisions: { by: string; at: string; note: string }[] };

function history(read: ReviewRead): StageDecision[] {
  return read.decisions.map((d, i) => ({ stage: 0, kind: 'review', decision: 'changes_requested', by: d.by, note: d.note, at: d.at, round: i + 1 }));
}

/** The stage a person is asked to decide: null unless they can decide it right now. */
export function stageOf(read: ReviewRead, status: TaskStageState['status'] = 'awaiting'): TaskStageState | null {
  if (status === 'awaiting' && !read.eligible) return null;
  const log = history(read), problem = status === 'awaiting' ? runFailure(read.task.evidence) : null;
  return { taskId: read.task.id, stage: 0, stages: 1, round: log.length, status, kind: 'review', approver: { kind: 'user' }, approverName: 'You', reviewChatId: null,
    history: log, updatedAt: read.task.updatedAt, feedback: status === 'changes_requested' ? log.at(-1)?.note ?? null : null, reviewedRevision: read.task.revision, ...(problem ? { problem } : {}) };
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

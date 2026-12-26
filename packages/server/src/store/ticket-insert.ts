import type { PoolClient } from 'pg';
import type { ProjectTaskView, TaskOwner, TaskPriority, TaskRequest } from '../../../agent-app/src/shared/domains/projects-protocol.ts';
import { PolicyError } from '../policy.ts';
import { dependencies } from './task-leases.ts';

type Scope = [string, string];
/** A board holds at most this many tickets. */
export const MAX_PROJECT_TASKS = 5000;

export interface NewTicket { id: string; title: string; acceptance: string; owner: TaskOwner; dependencies: string[]; priority: TaskPriority; request: TaskRequest;
  /** What makes this insert happen once: the person's or proposal's request id, and what they sent. */ requestId: string; payload: unknown }

/** Writes the tickets of one request in order, inside the caller's transaction (which holds the project row, so the numbers cannot collide). */
export async function insertTickets(db: PoolClient, scope: Scope, actor: string, operation: string, tickets: readonly NewTicket[]): Promise<ProjectTaskView[]> {
  if (!tickets.length) return [];
  const board = (await db.query('SELECT count(*)::int AS n, COALESCE(max(seq),0) AS top FROM hosted_task_latest WHERE org_id=$1 AND project_id=$2', scope)).rows[0];
  if (board.n + tickets.length > MAX_PROJECT_TASKS) throw new PolicyError(`This board is full (${MAX_PROJECT_TASKS} tickets). Close or move some before adding more.`, 409, 'conflict');
  // Highest number ever used, not a count: the floor keeps deleted numbers retired.
  const first = (await db.query('SELECT GREATEST($3::int,COALESCE((SELECT floor FROM hosted_task_seq_floor WHERE org_id=$1 AND project_id=$2),0))+1 AS seq', [...scope, board.top])).rows[0].seq as number;
  const now = new Date().toISOString(), made: ProjectTaskView[] = [];
  for (const [i, t] of tickets.entries()) {
    const deps = await dependencies(db, scope, t.id, t.dependencies);
    const record: ProjectTaskView = { id: t.id, projectId: scope[1], seq: first + i, title: t.title, acceptance: t.acceptance, state: 'todo', status: 'todo', revision: 0, createdAt: now, updatedAt: now,
      priority: t.priority, owner: t.owner, dependencies: deps, evidence: [], artifacts: [], attempts: [], verification: null, permissionMode: null, budgetMinutes: null, blockedBy: null, parentId: null,
      ready: deps.length === 0, verificationStale: false, waitingChatId: null, request: t.request };
    await db.query('INSERT INTO hosted_task_history(org_id,project_id,task_id,revision,actor,request_id,operation,payload,record) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',
      [...scope, t.id, 0, actor, t.requestId, operation, t.payload, record]);
    made.push(record);
  }
  return made;
}

import { createHash } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import type { ProjectTaskView } from '../../../agent-app/src/shared/domains/projects-protocol.ts';
import { PolicyError } from '../policy.ts';
import type { Principal } from '../auth/accounts.ts';
import type { UserRecord } from './types.ts';
import type { HostedTasks } from './hosted-tasks.ts';

/**
 * Always-on agents (PostgreSQL hosted path). A worker is a person's persistent computer; this adds what makes it an agent that is "on" without
 * anyone sitting in front of it: wake rules (a schedule, a scoped connector event, a person's request), quiet hours, a per-agent spend cap and wake
 * cap, and one read that says what it is doing, why it last woke, when it wakes next and what it has cost.
 *
 * A wake is never a side channel. It creates an ordinary ticket on the project board, owned by the agent's own service account, made by a real
 * person's access (the one who set the schedule, or the linked person whose connector message it was), so the existing rules apply unchanged:
 * the person must still be able to write to the project, the worker only claims what it owns, leases fence a crash, and a person still reviews.
 * Sleeping is not a process state the server controls; it is the ledger's: nothing assigned, nothing running, nothing accruing cost.
 */
export const alwaysOnSchema = `
CREATE TABLE IF NOT EXISTS hosted_agent_wake (
  worker_id uuid PRIMARY KEY REFERENCES hosted_workers(id),
  configured_by text NOT NULL REFERENCES users(id), project_id text NOT NULL,
  schedule_seconds integer CHECK(schedule_seconds IS NULL OR schedule_seconds BETWEEN 60 AND 604800),
  schedule_title text, schedule_text text, next_wake_at timestamptz,
  quiet_start time, quiet_end time, quiet_tz text NOT NULL DEFAULT 'UTC',
  daily_cost_cap_micro bigint CHECK(daily_cost_cap_micro IS NULL OR daily_cost_cap_micro >= 0),
  daily_wake_cap integer CHECK(daily_wake_cap IS NULL OR daily_wake_cap BETWEEN 1 AND 1000),
  connector_ids text[] NOT NULL DEFAULT '{}',
  last_wake_at timestamptz, last_wake_reason text, last_wake_source text, updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK((quiet_start IS NULL)=(quiet_end IS NULL)),
  CHECK((schedule_seconds IS NULL)=(next_wake_at IS NULL))
);
CREATE TABLE IF NOT EXISTS hosted_agent_wakes (
  worker_id uuid NOT NULL REFERENCES hosted_workers(id), dedupe_key text NOT NULL,
  source text NOT NULL, reason text NOT NULL, status text NOT NULL CHECK(status IN ('ticket','held','refused')),
  requester text NOT NULL, title text NOT NULL, body text NOT NULL, task_id uuid, detail text,
  at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(worker_id, dedupe_key)
);
CREATE INDEX IF NOT EXISTS hosted_agent_wakes_recent ON hosted_agent_wakes(worker_id, at DESC);`;

type Input = Record<string, unknown>;
const bad = (message: string): never => { throw new PolicyError(message, 400, 'bad-input'); };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;
/** What a wake may say about itself. Never the body of a message: the reason shows on the board and the phone. */
const clip = (value: unknown, max: number, name: string): string => {
  if (typeof value !== 'string' || !value.trim() || value.length > max || /[\0]/.test(value)) return bad(`${name} must be 1 to ${max} characters.`);
  return value.trim();
};
/** The same request id for the same wake, on every server and every retry. */
const requestIdFor = (workerId: string, key: string) => {
  const h = createHash('sha256').update(`always-on:${workerId}:${key}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
};

export type AgentState = 'working' | 'waiting' | 'needs-input' | 'sleeping' | 'quiet' | 'paused' | 'budget' | 'revoked';
export interface AgentView {
  workerId: string; name: string; projectId: string; state: AgentState;
  /** The account its tickets are filed under, so a reader can put the agent's name on work it has finished. Tickets already show it. */
  accountId: string;
  /** The ticket it is working on or about to start (never its contents beyond the title). */
  doingNow: { taskId: string; title: string } | null;
  lastWake: { at: string; source: string; reason: string } | null;
  nextWake: { at: string; reason: 'schedule' | 'quiet-hours-end' } | null;
  schedule: { everySeconds: number; title: string } | null;
  quiet: { start: string; end: string; tz: string } | null;
  connectorIds: string[]; heldWakes: number;
  cost: { todayMicro: number; totalMicro: number; dailyCapMicro: number | null; wakesToday: number; dailyWakeCap: number | null };
  lastSeen: string | null;
}
export interface Wake { workerId: string; source: string; reason: string; dedupeKey: string; requester: string; title: string; text: string }
export type WakeResult = { status: 'ticket' | 'held' | 'refused'; duplicate: boolean; taskId: string | null; detail: string | null; heldUntil?: string };

/** SQL: is this agent inside its quiet hours right now. `p` is the hosted_agent_wake row. */
const QUIET_NOW = (p: string) => `(${p}.quiet_start IS NOT NULL AND (CASE WHEN ${p}.quiet_start<=${p}.quiet_end
  THEN (clock_timestamp() AT TIME ZONE ${p}.quiet_tz)::time>=${p}.quiet_start AND (clock_timestamp() AT TIME ZONE ${p}.quiet_tz)::time<${p}.quiet_end
  ELSE (clock_timestamp() AT TIME ZONE ${p}.quiet_tz)::time>=${p}.quiet_start OR (clock_timestamp() AT TIME ZONE ${p}.quiet_tz)::time<${p}.quiet_end END))`;
/** SQL: the next moment quiet hours end (only meaningful while inside them). */
const QUIET_END = (p: string) => `(CASE WHEN (date_trunc('day',clock_timestamp() AT TIME ZONE ${p}.quiet_tz)+${p}.quiet_end) > (clock_timestamp() AT TIME ZONE ${p}.quiet_tz)
  THEN (date_trunc('day',clock_timestamp() AT TIME ZONE ${p}.quiet_tz)+${p}.quiet_end) ELSE (date_trunc('day',clock_timestamp() AT TIME ZONE ${p}.quiet_tz)+interval '1 day'+${p}.quiet_end) END) AT TIME ZONE ${p}.quiet_tz`;
const SPENT_24H = (worker: string) => `COALESCE((SELECT sum(u.cost_micro) FROM hosted_task_usage u WHERE u.actor=${worker}.service_user_id AND u.reported_at>clock_timestamp()-interval '24 hours'),0)::bigint`;

/** What the claim path asks before it hands this worker anything: null means go ahead. Used inside hosted-workers.claimNext. */
export const CLAIM_GATE_SQL = `SELECT
    ${QUIET_NOW('p')} AS quiet,
    (p.daily_cost_cap_micro IS NOT NULL AND ${SPENT_24H('w')} >= p.daily_cost_cap_micro) AS over_budget
  FROM hosted_agent_wake p JOIN hosted_workers w ON w.id=p.worker_id WHERE p.worker_id=$1`;

export class AlwaysOn {
  constructor(private readonly pool: Pool, private readonly tasks: HostedTasks, private readonly userById: (id: string) => Promise<UserRecord | null>) {}

  /** Admin or the project's owner. The caller decides who may; this checks only that the inputs are sound and the worker really covers the project. */
  async configure(actor: string, workerId: unknown, raw: unknown): Promise<AgentView> {
    if (typeof workerId !== 'string' || !UUID.test(workerId)) bad('Invalid worker id.');
    const i = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Input;
    const projectId = clip(i.projectId, 128, 'projectId');
    const known = ['projectId', 'schedule', 'quiet', 'dailyCostCapUsd', 'dailyWakeCap', 'connectorIds'];
    for (const key of Object.keys(i)) if (!known.includes(key)) bad(`Unknown setting "${key}".`);
    let schedule: { seconds: number; title: string; text: string } | null = null;
    if (i.schedule !== undefined && i.schedule !== null) {
      const s = i.schedule as Input;
      if (typeof s !== 'object' || !Number.isInteger(s.everySeconds) || (s.everySeconds as number) < 60 || (s.everySeconds as number) > 604800) bad('A schedule repeats every 60 seconds to 7 days.');
      schedule = { seconds: s.everySeconds as number, title: clip(s.title, 200, 'The schedule title'), text: typeof s.text === 'string' ? clip(s.text, 4000, 'The schedule text') : '' };
    }
    let quiet: { start: string; end: string; tz: string } | null = null;
    if (i.quiet !== undefined && i.quiet !== null) {
      const q = i.quiet as Input;
      if (typeof q !== 'object' || typeof q.start !== 'string' || typeof q.end !== 'string' || !CLOCK.test(q.start) || !CLOCK.test(q.end) || q.start === q.end) bad('Quiet hours need a start and an end as HH:MM, and they must differ.');
      quiet = { start: q.start as string, end: q.end as string, tz: typeof q.tz === 'string' ? clip(q.tz, 64, 'The time zone') : 'UTC' };
      if (!(await this.pool.query('SELECT 1 FROM pg_timezone_names WHERE name=$1', [quiet.tz])).rowCount) bad('Unknown time zone.');
    }
    let cap: number | null = null;
    if (i.dailyCostCapUsd !== undefined && i.dailyCostCapUsd !== null) {
      if (typeof i.dailyCostCapUsd !== 'number' || !Number.isFinite(i.dailyCostCapUsd) || i.dailyCostCapUsd < 0 || i.dailyCostCapUsd > 100_000) bad('The daily spend cap is 0 to 100000 dollars.');
      cap = Math.round((i.dailyCostCapUsd as number) * 1_000_000);
    }
    let wakeCap: number | null = null;
    if (i.dailyWakeCap !== undefined && i.dailyWakeCap !== null) {
      if (!Number.isInteger(i.dailyWakeCap) || (i.dailyWakeCap as number) < 1 || (i.dailyWakeCap as number) > 1000) bad('The daily wake cap is 1 to 1000.');
      wakeCap = i.dailyWakeCap as number;
    }
    const connectors = i.connectorIds === undefined ? [] : Array.isArray(i.connectorIds) && i.connectorIds.length <= 20 && i.connectorIds.every(c => typeof c === 'string' && c.length > 0 && c.length <= 128) ? [...new Set(i.connectorIds as string[])] : bad('Name up to 20 connectors.');
    const db = await this.pool.connect();
    try {
      await db.query('BEGIN');
      const w = (await db.query('SELECT 1 FROM hosted_workers WHERE id=$1 AND revoked_at IS NULL AND $2=ANY(project_ids) FOR SHARE', [workerId, projectId])).rowCount;
      if (!w) throw new PolicyError('That computer is not scoped to this project.', 404, 'not-found');
      await db.query(`INSERT INTO hosted_agent_wake(worker_id,configured_by,project_id,schedule_seconds,schedule_title,schedule_text,next_wake_at,quiet_start,quiet_end,quiet_tz,daily_cost_cap_micro,daily_wake_cap,connector_ids,updated_at)
        VALUES($1,$2,$3,$4,$5,$6,CASE WHEN $4::int IS NULL THEN NULL ELSE clock_timestamp()+$4::int*interval '1 second' END,$7,$8,$9,$10,$11,$12,clock_timestamp())
        ON CONFLICT(worker_id) DO UPDATE SET configured_by=EXCLUDED.configured_by,project_id=EXCLUDED.project_id,schedule_seconds=EXCLUDED.schedule_seconds,schedule_title=EXCLUDED.schedule_title,
          schedule_text=EXCLUDED.schedule_text,next_wake_at=CASE WHEN EXCLUDED.schedule_seconds IS NULL THEN NULL WHEN hosted_agent_wake.schedule_seconds IS NOT DISTINCT FROM EXCLUDED.schedule_seconds AND hosted_agent_wake.next_wake_at IS NOT NULL THEN hosted_agent_wake.next_wake_at ELSE EXCLUDED.next_wake_at END,
          quiet_start=EXCLUDED.quiet_start,quiet_end=EXCLUDED.quiet_end,quiet_tz=EXCLUDED.quiet_tz,daily_cost_cap_micro=EXCLUDED.daily_cost_cap_micro,daily_wake_cap=EXCLUDED.daily_wake_cap,
          connector_ids=EXCLUDED.connector_ids,updated_at=clock_timestamp()`,
        [workerId, actor, projectId, schedule?.seconds ?? null, schedule?.title ?? null, schedule?.text ?? null, quiet?.start ?? null, quiet?.end ?? null, quiet?.tz ?? 'UTC', cap, wakeCap, connectors]);
      await db.query('COMMIT');
    } catch (error) {
      await db.query('ROLLBACK').catch(() => undefined);
      if (error instanceof PolicyError) throw error;
      throw new PolicyError('Could not save the always-on settings.', 503, 'task-storage');
    } finally { db.release(); }
    return (await this.status(projectId, workerId as string))[0]!;
  }

  /** Every computer is an agent from the day it exists (asleep, no schedule, no limits); the row is made on first use so computers created before this feature appear too. */
  private async ensure(projectId: string | null, workerId?: string): Promise<void> {
    await this.pool.query(`INSERT INTO hosted_agent_wake(worker_id,configured_by,project_id) SELECT w.id,w.created_by,COALESCE($1::text,w.project_ids[1]) FROM hosted_workers w
      WHERE w.revoked_at IS NULL AND ($2::uuid IS NULL OR w.id=$2::uuid) AND ($1::text IS NULL OR $1::text=ANY(w.project_ids)) ON CONFLICT DO NOTHING`, [projectId, workerId ?? null]);
  }

  /** Every project a computer is scoped to (for the owner check: one machine, one budget). */
  async workerProjects(workerId: string): Promise<string[]> {
    return (await this.pool.query('SELECT project_ids FROM hosted_workers WHERE id=$1 AND revoked_at IS NULL', [workerId])).rows[0]?.project_ids ?? [];
  }

  /** Stops the agent being "on": the settings and the wake history stay for the audit trail. */
  async clear(workerId: string): Promise<void> {
    await this.pool.query('UPDATE hosted_agent_wake SET schedule_seconds=NULL,next_wake_at=NULL,connector_ids=\'{}\',updated_at=clock_timestamp() WHERE worker_id=$1', [workerId]);
  }

  /**
   * Turns one event into a ticket for the agent, once. The same `dedupeKey` (a connector message id, a schedule slot, a client request id) is answered
   * with what the first delivery did and creates nothing, so a replayed webhook, a retried request or a restart cannot start work twice.
   */
  async wake(input: Wake): Promise<WakeResult> {
    const key = clip(input.dedupeKey, 200, 'The wake key');
    const reason = clip(input.reason, 200, 'The wake reason'), source = clip(input.source, 100, 'The wake source');
    const title = clip(input.title, 500, 'The title'), text = input.text.length > 4000 ? input.text.slice(0, 4000) : input.text;
    const seen = (await this.pool.query('SELECT status,task_id,detail FROM hosted_agent_wakes WHERE worker_id=$1 AND dedupe_key=$2', [input.workerId, key])).rows[0];
    if (seen) return { status: seen.status, duplicate: true, taskId: seen.task_id, detail: seen.detail };
    if (UUID.test(input.workerId)) await this.ensure(null, input.workerId);
    const p =(await this.pool.query(`SELECT p.*,w.service_user_id,w.status AS worker_status,w.revoked_at,w.expires_at<=clock_timestamp() AS expired,
        ${QUIET_NOW('p')} AS quiet, CASE WHEN ${QUIET_NOW('p')} THEN ${QUIET_END('p')} END AS quiet_until,
        ${SPENT_24H('w')} AS spent,
        (SELECT count(*)::int FROM hosted_agent_wakes k WHERE k.worker_id=p.worker_id AND k.status='ticket' AND k.at>clock_timestamp()-interval '24 hours') AS wakes_today
      FROM hosted_agent_wake p JOIN hosted_workers w ON w.id=p.worker_id WHERE p.worker_id=$1`, [input.workerId])).rows[0];
    if (!p || p.revoked_at || p.expired) throw new PolicyError('That agent is not available.', 404, 'not-found');
    if (input.source.startsWith('connector:') && !(p.connector_ids as string[]).includes(input.source.slice('connector:'.length)))
      throw new PolicyError('This agent does not take wakes from that connector.', 403, 'forbidden');
    const record = async (status: 'ticket' | 'held' | 'refused', taskId: string | null, detail: string | null) => {
      await this.pool.query(`INSERT INTO hosted_agent_wakes(worker_id,dedupe_key,source,reason,status,requester,title,body,task_id,detail) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT DO NOTHING`,
        [input.workerId, key, source, reason, status, input.requester, title, status === 'held' ? text : '', taskId, detail]);
    };
    if (p.worker_status !== 'active') { await record('refused', null, 'The agent is paused.'); return { status: 'refused', duplicate: false, taskId: null, detail: 'The agent is paused.' }; }
    if (p.daily_cost_cap_micro !== null && BigInt(p.spent) >= BigInt(p.daily_cost_cap_micro)) {
      const detail = 'The agent reached its daily spend cap; it wakes again when spend in the last 24 hours drops under the cap, or an owner raises it.';
      await record('refused', null, detail); return { status: 'refused', duplicate: false, taskId: null, detail };
    }
    if (p.daily_wake_cap !== null && p.wakes_today >= p.daily_wake_cap) {
      const detail = 'The agent reached its daily wake cap.'; await record('refused', null, detail); return { status: 'refused', duplicate: false, taskId: null, detail };
    }
    if (p.quiet) {
      await record('held', null, 'Held until quiet hours end.');
      return { status: 'held', duplicate: false, taskId: null, detail: 'Held until quiet hours end.', heldUntil: new Date(p.quiet_until).toISOString() };
    }
    return this.create(p, input.workerId, key, source, reason, input.requester, title, text);
  }

  private async create(p: Record<string, any>, workerId: string, key: string, source: string, reason: string, requesterId: string, title: string, text: string): Promise<WakeResult> {
    const requester = await this.userById(requesterId);
    if (!requester || requester.status !== 'active') throw new PolicyError('The person this wake came from no longer has access.', 403, 'forbidden');
    const principal: Principal = { user: requester, via: 'token' };
    // The ticket is made by the person (so their write access is checked now, and a removed person can start nothing) and owned by the agent.
    const task = await this.tasks.run(p.project_id, principal, 'project.tasks.add',
      { projectId: p.project_id, title, acceptance: text, dependencies: [], owner: { kind: 'user', id: p.service_user_id }, requestId: requestIdFor(workerId, key) }) as ProjectTaskView;
    await this.pool.query(`INSERT INTO hosted_agent_wakes(worker_id,dedupe_key,source,reason,status,requester,title,body,task_id) VALUES($1,$2,$3,$4,'ticket',$5,$6,'',$7)
      ON CONFLICT(worker_id,dedupe_key) DO UPDATE SET status='ticket',task_id=EXCLUDED.task_id,body='',detail=NULL,at=clock_timestamp() WHERE hosted_agent_wakes.status='held'`,
      [workerId, key, source, reason, requesterId, title, task.id]);
    await this.pool.query('UPDATE hosted_agent_wake SET last_wake_at=clock_timestamp(),last_wake_reason=$2,last_wake_source=$3 WHERE worker_id=$1', [workerId, reason, source]);
    return { status: 'ticket', duplicate: false, taskId: task.id, detail: null };
  }

  /**
   * One pass of the clock: release wakes that waited out quiet hours, then fire every due schedule once. A schedule that was missed (the server
   * was down) fires once and then continues from now, so a long outage never produces a flood of catch-up tickets. Safe to run on several servers.
   */
  async tick(): Promise<{ released: number; scheduled: number; skipped: number }> {
    let released = 0, scheduled = 0, skipped = 0;
    const held = (await this.pool.query(`SELECT k.worker_id,k.dedupe_key,k.source,k.reason,k.requester,k.title,k.body FROM hosted_agent_wakes k JOIN hosted_agent_wake p ON p.worker_id=k.worker_id
      JOIN hosted_workers w ON w.id=k.worker_id WHERE k.status='held' AND NOT ${QUIET_NOW('p')} AND w.revoked_at IS NULL AND w.status='active' ORDER BY k.at LIMIT 100`)).rows;
    for (const h of held) {
      const p = (await this.pool.query(`SELECT p.*,w.service_user_id,${SPENT_24H('w')} AS spent FROM hosted_agent_wake p JOIN hosted_workers w ON w.id=p.worker_id WHERE p.worker_id=$1`, [h.worker_id])).rows[0];
      if (p.daily_cost_cap_micro !== null && BigInt(p.spent) >= BigInt(p.daily_cost_cap_micro)) {
        await this.pool.query(`UPDATE hosted_agent_wakes SET status='refused',body='',detail='The agent reached its daily spend cap before this held wake could run.' WHERE worker_id=$1 AND dedupe_key=$2 AND status='held'`, [h.worker_id, h.dedupe_key]);
        skipped++; continue;
      }
      try { await this.create(p, h.worker_id, h.dedupe_key, h.source, h.reason, h.requester, h.title, h.body); released++; }
      catch (error) {
        if (!(error instanceof PolicyError) || error.status >= 500) throw error;
        await this.pool.query(`UPDATE hosted_agent_wakes SET status='refused',body='',detail=$3 WHERE worker_id=$1 AND dedupe_key=$2 AND status='held'`, [h.worker_id, h.dedupe_key, error.message.slice(0, 300)]);
        skipped++;
      }
    }
    for (;;) {
      // Taking the slot and moving the next one are one statement, so two servers cannot both fire the same slot.
      const due = (await this.pool.query(`WITH due AS (SELECT p2.worker_id,p2.next_wake_at AS slot FROM hosted_agent_wake p2 JOIN hosted_workers w ON w.id=p2.worker_id
          WHERE p2.schedule_seconds IS NOT NULL AND p2.next_wake_at<=clock_timestamp() AND w.revoked_at IS NULL AND w.expires_at>clock_timestamp()
          ORDER BY p2.next_wake_at LIMIT 1 FOR UPDATE OF p2 SKIP LOCKED)
        UPDATE hosted_agent_wake p SET next_wake_at=clock_timestamp()+p.schedule_seconds*interval '1 second' FROM due WHERE p.worker_id=due.worker_id
        RETURNING p.worker_id,p.configured_by,p.schedule_title,p.schedule_text,due.slot`)).rows[0];
      if (!due) break;
      try {
        const r = await this.wake({ workerId: due.worker_id, source: 'schedule', reason: 'Scheduled wake', dedupeKey: `schedule:${new Date(due.slot).toISOString()}`,
          requester: due.configured_by, title: due.schedule_title, text: due.schedule_text ?? '' });
        if (r.status === 'ticket') scheduled++; else skipped++;
      } catch (error) {
        if (!(error instanceof PolicyError) || error.status >= 500) throw error;
        skipped++;
      }
    }
    return { released, scheduled, skipped };
  }

  /** The agent a connector wake should reach in this project: named by id or name, or the only one that accepts that connector. */
  async resolveForConnector(projectId: string, connectorId: string, agent?: string | null): Promise<string> {
    const rows = (await this.pool.query(`SELECT w.id,w.name FROM hosted_agent_wake p JOIN hosted_workers w ON w.id=p.worker_id
      WHERE p.project_id=$1 AND $2=ANY(p.connector_ids) AND w.revoked_at IS NULL AND w.expires_at>clock_timestamp()`, [projectId, connectorId])).rows;
    const named = agent ? rows.filter(r => r.id === agent || String(r.name).toLowerCase() === agent.toLowerCase()) : rows;
    if (named.length === 1) return named[0].id;
    throw new PolicyError(named.length ? 'More than one always-on agent takes wakes from this connector here; name one in the route.' : 'No always-on agent in this project takes wakes from this connector.', 409, 'unsupported');
  }

  /** Who is doing what in a project, for the people who can see it. One query per agent set, not per agent. */
  async status(projectId: string, only?: string): Promise<AgentView[]> {
    await this.ensure(projectId);
    const rows = (await this.pool.query(`SELECT w.id,w.name,w.status AS worker_status,w.revoked_at,w.last_seen,w.service_user_id,p.*,
        ${QUIET_NOW('p')} AS quiet, CASE WHEN ${QUIET_NOW('p')} THEN ${QUIET_END('p')} END AS quiet_until,
        ${SPENT_24H('w')} AS spent,
        COALESCE((SELECT sum(u.cost_micro) FROM hosted_task_usage u WHERE u.actor=w.service_user_id),0)::bigint AS total,
        (SELECT count(*)::int FROM hosted_agent_wakes k WHERE k.worker_id=p.worker_id AND k.status='ticket' AND k.at>clock_timestamp()-interval '24 hours') AS wakes_today,
        (SELECT count(*)::int FROM hosted_agent_wakes k WHERE k.worker_id=p.worker_id AND k.status='held') AS held,
        (SELECT row_to_json(r) FROM (SELECT l.task_id::text AS task_id,(h.record->>'title') AS title,(s.ack_id IS NOT NULL AND s.expires_at<=clock_timestamp()) AS stuck,(s.ack_id IS NOT NULL AND s.expires_at>clock_timestamp()) AS running
            FROM hosted_task_latest l JOIN hosted_task_history h USING(org_id,project_id,task_id,revision)
            LEFT JOIN hosted_task_leases s ON s.org_id=l.org_id AND s.project_id=l.project_id AND s.task_id=l.task_id AND NOT s.completed
            WHERE l.project_id=p.project_id AND l.owner_id=w.service_user_id AND l.state='todo'
            ORDER BY (s.ack_id IS NOT NULL AND s.expires_at>clock_timestamp()) DESC,(s.ack_id IS NOT NULL) DESC,l.priority,l.seq LIMIT 1) r) AS current
      FROM hosted_agent_wake p JOIN hosted_workers w ON w.id=p.worker_id
      WHERE p.project_id=$1 AND w.expires_at>clock_timestamp() ${only ? 'AND w.id=$2' : ''} ORDER BY w.name,w.id`, only ? [projectId, only] : [projectId])).rows;
    return rows.map(r => {
      const cur = r.current as { task_id: string; title: string; stuck: boolean; running: boolean } | null;
      const over = r.daily_cost_cap_micro !== null && BigInt(r.spent) >= BigInt(r.daily_cost_cap_micro);
      const state: AgentState = r.revoked_at ? 'revoked' : r.worker_status !== 'active' ? 'paused' : over ? 'budget' : r.quiet ? 'quiet' : cur?.running ? 'working' : cur?.stuck ? 'needs-input' : cur ? 'waiting' : 'sleeping';
      const nextSchedule = r.next_wake_at ? new Date(r.next_wake_at).toISOString() : null;
      const nextQuiet = r.quiet && r.held > 0 && r.quiet_until ? new Date(r.quiet_until).toISOString() : null;
      const nextWake = state === 'revoked' || state === 'paused' ? null
        : nextQuiet && (!nextSchedule || nextQuiet <= nextSchedule) ? { at: nextQuiet, reason: 'quiet-hours-end' as const } : nextSchedule ? { at: nextSchedule, reason: 'schedule' as const } : null;
      return { workerId: r.id, accountId: r.service_user_id, name: r.name, projectId: r.project_id, state, doingNow: cur ? { taskId: cur.task_id, title: cur.title } : null,
        lastWake: r.last_wake_at ? { at: new Date(r.last_wake_at).toISOString(), source: r.last_wake_source, reason: r.last_wake_reason } : null, nextWake,
        schedule: r.schedule_seconds ? { everySeconds: r.schedule_seconds, title: r.schedule_title } : null,
        quiet: r.quiet_start ? { start: String(r.quiet_start).slice(0, 5), end: String(r.quiet_end).slice(0, 5), tz: r.quiet_tz } : null,
        connectorIds: r.connector_ids, heldWakes: r.held,
        cost: { todayMicro: Number(r.spent), totalMicro: Number(r.total), dailyCapMicro: r.daily_cost_cap_micro === null ? null : Number(r.daily_cost_cap_micro), wakesToday: r.wakes_today, dailyWakeCap: r.daily_wake_cap },
        lastSeen: r.last_seen ? new Date(r.last_seen).toISOString() : null } satisfies AgentView;
    });
  }
}

/** Used by claimNext: an agent in quiet hours or over its spend cap is handed nothing, and says why. */
export async function claimGate(db: Pool | PoolClient, workerId: string): Promise<{ reason: 'quiet-hours' | 'budget'; retryAfterMs: number } | null> {
  const row = (await db.query(CLAIM_GATE_SQL, [workerId])).rows[0];
  if (!row) return null;
  if (row.over_budget) return { reason: 'budget', retryAfterMs: 30_000 };
  if (row.quiet) return { reason: 'quiet-hours', retryAfterMs: 30_000 };
  return null;
}

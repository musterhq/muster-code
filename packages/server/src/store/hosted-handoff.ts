/**
 * Handoff packets and filtered activity for tickets this PostgreSQL store owns (the two commands that answered 409 for a hosted project).
 *
 * A packet is what the next person or agent receives: the ticket as it stands (title, acceptance, state, revision), its artifacts, and the
 * project's goal and rules versions and active decisions, which the desktop runtime owns and the caller passes in. It never carries
 * memory notes: a packet is stored where every member with access can read it, and a note may belong to one person.
 * A packet is versioned per ticket. Building the same content again returns the same packet; a change makes the next version.
 * Acknowledging is refused (409) for a version that is not the one named, for a packet a newer one has replaced, and for a ticket
 * that changed after the packet was built, so a stale handoff never reads as accepted.
 */
import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { HandoffAck, HandoffPacket, ProjectSourceRef, ProjectTaskView } from '../../../agent-app/src/shared/domains/projects-protocol.ts';
import { ACTIVITY_CATEGORIES, activityWindowStart, type ActivityCategory, type ActivityWindow } from '../../../agent-app/src/shared/domains/project-team-protocol.ts';
import { PolicyError } from '../policy.ts';

export const handoffSchema = `
CREATE TABLE IF NOT EXISTS hosted_task_handoffs (
  org_id uuid NOT NULL, project_id text NOT NULL, task_id uuid NOT NULL, version integer NOT NULL CHECK(version >= 1),
  hash text NOT NULL, task_revision integer NOT NULL, packet jsonb NOT NULL, acks jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY(org_id,project_id) REFERENCES hosted_task_projects,
  PRIMARY KEY(org_id,project_id,task_id,version)
);`;

type Input = Record<string, unknown>;
type Scope = [string, string];
/** What the desktop runtime owns and the packet quotes. Every field is optional: a missing runtime gives a packet without them, not an error. */
export interface HandoffContext { goalVersion?: number; instructionsVersion?: number; headSha?: string | null; sources?: ProjectSourceRef[]; decisions?: { id: string; title: string }[] }

const bad = (message: string): never => { throw new PolicyError(message, 400, 'bad-input'); };
const conflict = (message: string): never => { throw new PolicyError(message, 409, 'conflict'); };
const clip = (value: string, max: number) => value.length > max ? `${value.slice(0, max - 1)}…` : value;
const KEEP = 20, ACK_KEEP = 50, ARTIFACTS = 20, DECISIONS = 30;
/** A packet id names the ticket and the version, so it can be told from a runtime packet (a UUID) without a lookup. */
export const HOSTED_PACKET = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.(\d{1,9})$/;
const idOf = (taskId: string, version: number) => `${taskId}.${version}`;

function textOf(p: Omit<HandoffPacket, 'id' | 'createdAt' | 'acks' | 'stale' | 'text'>): string {
  const out = [`Handoff packet v${p.version} (task revision ${p.taskRevision}) — goal v${p.goalVersion}, rules v${p.instructionsVersion}${p.headSha ? `, HEAD ${p.headSha.slice(0, 12)}` : ''}.`];
  if (p.task) out.push(`Task: ${clip(p.task.title, 200)} [${p.task.state}]`, `Acceptance: ${clip(p.task.acceptance.replace(/\s+/g, ' ').trim() || '(not specified)', 1000)}`);
  if (p.decisions.length) out.push(`Active decisions: ${p.decisions.map(d => clip(d.title, 120)).join('; ')}`);
  if (p.artifacts.length) out.push(`Artifacts (referenced, open as needed): ${p.artifacts.join(', ')}`);
  if (p.sources.length) out.push(`Sources: ${p.sources.map(s => `${clip(s.title, 80)} v${s.version}`).join(', ')}`);
  return out.join('\n');
}

async function currentRevision(db: PoolClient, scope: Scope, taskId: string): Promise<number> {
  const row = (await db.query('SELECT max(revision) AS top FROM hosted_task_history WHERE org_id=$1 AND project_id=$2 AND task_id::text=$3', [...scope, taskId])).rows[0];
  return row?.top === null || row?.top === undefined ? -1 : Number(row.top);
}

async function packetOf(db: PoolClient, scope: Scope, row: { task_id: string; version: number; task_revision: number; packet: Record<string, unknown>; acks: HandoffAck[]; created_at: Date | string }): Promise<HandoffPacket> {
  const newest = (await db.query('SELECT max(version) AS v FROM hosted_task_handoffs WHERE org_id=$1 AND project_id=$2 AND task_id=$3', [...scope, row.task_id])).rows[0];
  const stale = Number(newest.v) > row.version || await currentRevision(db, scope, row.task_id) > row.task_revision;
  return { ...(row.packet as unknown as HandoffPacket), id: idOf(row.task_id, row.version), version: row.version, createdAt: new Date(row.created_at).toISOString(), acks: row.acks, stale };
}

export async function handoffLatest(db: PoolClient, scope: Scope, taskId: string): Promise<{ packet: HandoffPacket | null }> {
  const row = (await db.query('SELECT * FROM hosted_task_handoffs WHERE org_id=$1 AND project_id=$2 AND task_id::text=$3 ORDER BY version DESC LIMIT 1', [...scope, taskId])).rows[0];
  return { packet: row ? await packetOf(db, scope, row) : null };
}

export async function handoffBuild(db: PoolClient, scope: Scope, ticket: ProjectTaskView, context: HandoffContext): Promise<HandoffPacket> {
  const content = {
    projectId: scope[1], taskId: ticket.id, taskRevision: ticket.revision,
    task: { title: ticket.title, acceptance: ticket.acceptance, state: ticket.state },
    goalVersion: Number(context.goalVersion) || 0, instructionsVersion: Number(context.instructionsVersion) || 0, headSha: typeof context.headSha === 'string' ? context.headSha : null,
    decisions: (context.decisions ?? []).slice(0, DECISIONS).map(d => ({ id: String(d.id), title: clip(String(d.title), 300) })),
    artifacts: ticket.artifacts.slice(0, ARTIFACTS).map(a => clip(a, 300)), sources: (context.sources ?? []).slice(0, 50), memory: [],
  };
  const hash = createHash('sha256').update(JSON.stringify(content)).digest('hex');
  const latest = (await db.query('SELECT * FROM hosted_task_handoffs WHERE org_id=$1 AND project_id=$2 AND task_id=$3 ORDER BY version DESC LIMIT 1', [...scope, ticket.id])).rows[0];
  if (latest?.hash === hash) return packetOf(db, scope, latest);
  const version = (latest ? Number(latest.version) : 0) + 1;
  const body = { ...content, version, text: textOf({ ...content, version }) };
  const created = (await db.query('INSERT INTO hosted_task_handoffs(org_id,project_id,task_id,version,hash,task_revision,packet) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING created_at',
    [...scope, ticket.id, version, hash, ticket.revision, body])).rows[0];
  await db.query('DELETE FROM hosted_task_handoffs WHERE org_id=$1 AND project_id=$2 AND task_id=$3 AND version < $4', [...scope, ticket.id, version - KEEP]);
  return { ...body, id: idOf(ticket.id, version), createdAt: new Date(created.created_at).toISOString(), acks: [], stale: false };
}

/** The named person or agent accepts a packet. `actor` is who signed in, `chatId` is optional (a hosted ticket is not worked in a chat). */
export async function handoffAck(db: PoolClient, scope: Scope, actor: string, input: Input): Promise<HandoffAck & { actor: string }> {
  const match = HOSTED_PACKET.exec(typeof input.packetId === 'string' ? input.packetId : '');
  if (!match) return bad('Invalid packet id.');
  const version = Number(input.version);
  if (!Number.isSafeInteger(version) || version < 1) return bad('Invalid handoff version.');
  if (input.chatId !== undefined && (typeof input.chatId !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(input.chatId))) return bad('Invalid chat id.');
  const row = (await db.query('SELECT * FROM hosted_task_handoffs WHERE org_id=$1 AND project_id=$2 AND task_id::text=$3 AND version=$4 FOR UPDATE', [...scope, match[1], Number(match[2])])).rows[0];
  if (!row) throw new PolicyError('That handoff packet is not in this project.', 404, 'not-found');
  const packet = await packetOf(db, scope, row);
  if (version !== packet.version) return conflict(`This is handoff v${packet.version}, not v${version}.`);
  if (packet.stale) return conflict(`Handoff v${packet.version} is stale: the ticket or a newer packet replaced it. Build the handoff again and acknowledge the new version.`);
  const chatId = typeof input.chatId === 'string' ? input.chatId : '';
  const existing = packet.acks.find(a => (a as HandoffAck & { actor?: string }).actor === actor && a.chatId === chatId && a.version === version);
  if (existing) return existing as HandoffAck & { actor: string };
  const ack = { chatId, version, acknowledgedAt: new Date().toISOString(), via: 'explicit' as const, actor };
  await db.query('UPDATE hosted_task_handoffs SET acks=$5::jsonb WHERE org_id=$1 AND project_id=$2 AND task_id=$3 AND version=$4', [...scope, match[1], version, JSON.stringify([...packet.acks, ack].slice(-ACK_KEEP))]);
  return ack;
}

// ── Filtered activity (PRJ-11), for the ticket history this store owns ──────────────────────────────────────────────────────────────

/** A ticket change is 'runs' when it is the lease protocol (claim, accept, finish, usage) and 'tasks' for everything a person edits. */
const CATEGORY = `CASE WHEN operation='project.tasks.dispatch' THEN 'runs' ELSE 'tasks' END`;
const CATEGORY_IDS = new Set<string>(ACTIVITY_CATEGORIES.map(c => c.id));
const WINDOWS: readonly string[] = ['any', '24h', '7d', '30d'];

export interface HostedActivity { items: { id: string; projectId: string; actor: string; kind: string; summary: string; refId: string | null; createdAt: string }[]; truncated: boolean; actors: string[] }

/** The same filters, window, limit and keyset cursor as the runtime's `project.activity.query`; the caller merges this page with the runtime's own. */
export async function hostedActivityQuery(db: PoolClient, scope: Scope, input: Input): Promise<HostedActivity> {
  const categories = input.categories === undefined ? [] : Array.isArray(input.categories) && input.categories.length <= CATEGORY_IDS.size && input.categories.every(c => typeof c === 'string' && CATEGORY_IDS.has(c)) ? input.categories as ActivityCategory[] : bad('Invalid activity types.');
  const actors = input.actors === undefined ? [] : Array.isArray(input.actors) && input.actors.length <= 50 && input.actors.every(a => typeof a === 'string' && a.length > 0 && a.length <= 128) ? input.actors as string[] : bad('Invalid actors.');
  const window = input.window === undefined ? 'any' : typeof input.window === 'string' && WINDOWS.includes(input.window) ? input.window as ActivityWindow : bad('Invalid time window.');
  const limit = input.limit === undefined ? 50 : Number(input.limit);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 200) return bad('Invalid limit.');
  let before: { at: string; id: string } | null = null;
  if (input.before !== undefined) {
    const raw = typeof input.before === 'string' ? input.before : '', cut = raw.lastIndexOf('|');
    if (cut < 1 || !Number.isFinite(Date.parse(raw.slice(0, cut))) || !/^[a-zA-Z0-9_:-]{1,128}$/.test(raw.slice(cut + 1))) return bad('Invalid activity cursor.');
    before = { at: raw.slice(0, cut), id: raw.slice(cut + 1) };
  }
  const since = activityWindowStart(window);
  const args: unknown[] = [...scope];
  const where: string[] = [];
  const arg = (v: unknown) => { args.push(v); return `$${args.length}`; };
  if (categories.length) where.push(`cat = ANY(${arg(categories)}::text[])`);
  if (actors.length) where.push(`who = ANY(${arg(actors)}::text[])`);
  if (since) where.push(`at >= ${arg(since)} COLLATE "C"`);
  // The order is (time, id) as plain strings, in both stores, so the two lists merge and the cursor means the same in each.
  if (before) where.push(`(at < ${arg(before.at)} COLLATE "C" OR (at = ${arg(before.at)} COLLATE "C" AND rid < ${arg(before.id)} COLLATE "C"))`);
  const rows = (await db.query(`SELECT * FROM (SELECT 'task:'||ordinal AS rid, 'user:'||actor AS who, operation, task_id::text AS task_id, record->>'updatedAt' AS at, record->>'title' AS title, ${CATEGORY} AS cat
      FROM hosted_task_history WHERE org_id=$1 AND project_id=$2) h ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY at COLLATE "C" DESC, rid COLLATE "C" DESC LIMIT ${arg(limit + 1)}`, args)).rows;
  const everyone = (await db.query(`SELECT DISTINCT 'user:'||actor AS who FROM hosted_task_history WHERE org_id=$1 AND project_id=$2 ORDER BY 1`, scope)).rows;
  return { truncated: rows.length > limit, actors: everyone.map(r => String(r.who)),
    items: rows.slice(0, limit).map(r => ({ id: r.rid, projectId: scope[1], actor: r.who, kind: r.operation, summary: r.title, refId: r.task_id, createdAt: r.at })) };
}

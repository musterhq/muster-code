import type { Pool } from 'pg';
import type { ProjectTaskView } from '../../../agent-app/src/shared/domains/projects-protocol.ts';
import { redactSecrets } from '../../../agent-app/src/runtime/secret-redaction.ts';
import { CHANGES_MARKER, currentEvidence } from '../../../agent-app/src/shared/run-result.ts';

// What a worker is told besides the ticket itself. A ticket that waits for others only starts once a person approved them, so their approved
// results travel with the claim: without them an independent check would have nothing to check. A ticket that was sent back carries the
// reviewer's reason and what was handed in before it, so the second attempt answers the first review.

/** A file that comes with the claim. The worker fetches it before the work starts and replaces the id with where it is (`path`), or with why it is not there (`missing`). */
export interface TicketFile { name: string; size: number; sha256: string; id?: string; path?: string; missing?: string }
export interface TicketResult { ticket: string; title: string; by: string; evidence: string[]; /** What the person who approved it wrote. */ approval?: string; /** What the approved attempt handed in. */ files?: TicketFile[] }
export interface TicketContext {
  request?: { title: string; by: string; position: number; total: number; role: 'part' | 'challenge'; stage?: string };
  /** The last review sent this ticket back. */ changes?: { reason: string; previous: string[]; /** What earlier attempts at this ticket handed in. */ files?: TicketFile[] };
  /** Approved results of the tickets this one waited for, in ticket order. */ results: TicketResult[];
  /** Something above was cut to keep the hand-over within CONTEXT_CHARS. */ shortened?: true;
  /** How many files are on the tickets but not listed here (more than HANDED_FILES). */ filesLeftOut?: number;
}
export const CONTEXT_CHARS = 32_000;
/** Files listed with one claim, over all the tickets it quotes. */
export const HANDED_FILES = 50;
const PREVIOUS_CHARS = 6_000, APPROVAL_CHARS = 600;

const clip = (s: string, max: number) => s.length > max ? `${s.slice(0, Math.max(0, max - 1))}…` : s;
/** Entries that fit in `room`, in their own order. Findings are kept before anything else: they are what two tickets can be compared on. */
function fit(entries: readonly string[], room: number): { kept: string[]; cut: boolean } {
  const kept = new Map<number, string>(); let left = room, cut = false;
  const order = entries.map((_, i) => i).sort((a, b) => Number(!entries[a]!.startsWith('Finding:')) - Number(!entries[b]!.startsWith('Finding:')) || a - b);
  for (const i of order) {
    const entry = redactSecrets(entries[i]!);
    if (entry.length <= left) { kept.set(i, entry); left -= entry.length; continue; }
    cut = true;
    if (left > 80 && !entry.startsWith('Finding:')) { kept.set(i, clip(entry, left)); left = 0; }
  }
  return { kept: [...kept.entries()].sort((a, b) => a[0] - b[0]).map(e => e[1]), cut };
}

interface FileRow { id: string; task: string; name: string; size: string; sha256: string; state: string }
/** The files of a ticket next to its lease row, which is the last attempt at it. */
const FILES = `SELECT o.id,o.task_id::text AS task,o.name,o.size,o.sha256,o.state FROM hosted_task_outputs o JOIN hosted_task_leases s USING(org_id,project_id,task_id) WHERE o.org_id=$1 AND o.project_id=$2`;

/** Read outside the claim's transaction: the approved revisions it quotes are history and do not change. The caller has checked that the worker may read the ticket. */
export async function ticketContext(pool: Pick<Pool, 'query'>, scope: [string, string], task: ProjectTaskView): Promise<TicketContext | undefined> {
  const out: TicketContext = { results: [] }; let shortened = false, room = CONTEXT_CHARS, filesLeft = HANDED_FILES, filesLeftOut = 0;
  const list = (rows: readonly FileRow[]): { files?: TicketFile[] } => {
    const kept = rows.slice(0, filesLeft); filesLeft -= kept.length; filesLeftOut += rows.length - kept.length;
    return kept.length ? { files: kept.map(f => ({ name: f.name, size: Number(f.size), sha256: f.sha256, ...(f.state === 'stored' ? { id: f.id } : { missing: f.state === 'removed' ? 'removed by a person' : 'too large to be kept' }) })) } : {};
  };
  if (task.request) { const { title, by, position, total, role, stage } = task.request; out.request = { title, by, position, total, role, ...(stage ? { stage } : {}) }; }
  const last = task.evidence.findLastIndex(e => e.startsWith(CHANGES_MARKER));
  if (last >= 0 && last === task.evidence.length - 1) {
    const previous = fit(currentEvidence(task.evidence.slice(0, last)), PREVIOUS_CHARS);
    out.changes = { reason: redactSecrets(task.evidence[last]!.slice(CHANGES_MARKER.length).trim()), previous: previous.kept,
      ...list((await pool.query(`${FILES} AND o.task_id=$3 AND o.lease_id<>s.lease_id::text ORDER BY o.name`, [...scope, task.id])).rows as FileRow[]) };
    shortened ||= previous.cut; room -= PREVIOUS_CHARS;
  }
  if (task.dependencies.length) {
    const rows = (await pool.query(`SELECT l.task_id::text AS id,h.record,COALESCE(w.name,NULLIF(u.display_name,''),u.username,'someone') AS by
      FROM hosted_task_latest l JOIN hosted_task_history h USING(org_id,project_id,task_id,revision)
      LEFT JOIN hosted_workers w ON w.service_user_id=l.owner_id LEFT JOIN users u ON u.id=l.owner_id
      WHERE l.org_id=$1 AND l.project_id=$2 AND l.task_id=ANY($3::uuid[]) AND l.state='verified' ORDER BY l.seq`, [...scope, task.dependencies])).rows as { id: string; record: ProjectTaskView; by: string }[];
    // Only what the approved attempt handed in: a file from an attempt that was sent back was never approved.
    const files = (await pool.query(`${FILES} AND o.task_id=ANY($3::uuid[]) AND s.completed AND o.lease_id=s.lease_id::text ORDER BY o.name`, [...scope, rows.map(r => r.id)])).rows as FileRow[];
    rows.forEach((r, i) => {
      // An even share of what is left, so one long result cannot push the others out.
      const share = Math.floor(room / (rows.length - i)), approval = clip(redactSecrets(r.record.verification?.notes ?? '').trim(), APPROVAL_CHARS);
      const { kept, cut } = fit(currentEvidence(r.record.evidence), Math.max(0, share - approval.length - r.record.title.length));
      shortened ||= cut; room -= kept.join('').length + approval.length + r.record.title.length;
      out.results.push({ ticket: `#${r.record.seq}`, title: r.record.title, by: r.by, evidence: kept, ...(approval ? { approval } : {}), ...list(files.filter(f => f.task === r.id)) });
    });
  }
  if (!out.request && !out.changes && !out.results.length) return undefined;
  return { ...out, ...(shortened ? { shortened: true } : {}), ...(filesLeftOut ? { filesLeftOut } : {}) };
}

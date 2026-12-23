import type { Pool } from 'pg';

/**
 * A person's dismissed Inbox rows for hosted tickets. The desktop runtime keeps one dismissed list for the whole install; on a server that is
 * shared by everyone and does not know the server's tickets, so a row dismissed on one screen came back on the next, and for everyone else.
 * Here each person has their own list, kept in the database so it survives a reconnect, a restart and a change of device.
 * `item_at` is the row's own time when it was dismissed: a ticket that changes afterwards (a new failure, a new review) shows again.
 */
export const inboxDismissalSchema = `
CREATE TABLE IF NOT EXISTS hosted_inbox_dismissals (
  user_id text NOT NULL, item_id text NOT NULL, item_at text NOT NULL, dismissed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(user_id,item_id)
);`;

export const HOSTED_ITEM = /^task:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;

export interface Dismissal { id: string; at: string }

export async function dismissInbox(pool: Pool, userId: string, id: string, at: string): Promise<void> {
  await pool.query(`INSERT INTO hosted_inbox_dismissals(user_id,item_id,item_at) VALUES($1,$2,$3)
    ON CONFLICT(user_id,item_id) DO UPDATE SET item_at=EXCLUDED.item_at, dismissed_at=clock_timestamp()`, [userId, id, at]);
}
export async function restoreInbox(pool: Pool, userId: string, id: string): Promise<void> {
  await pool.query('DELETE FROM hosted_inbox_dismissals WHERE user_id=$1 AND item_id=$2', [userId, id]);
}
export async function dismissedInbox(pool: Pool, userId: string): Promise<Dismissal[]> {
  return (await pool.query('SELECT item_id AS id, item_at AS at FROM hosted_inbox_dismissals WHERE user_id=$1 ORDER BY dismissed_at DESC LIMIT 5000', [userId])).rows;
}
/** The project of a hosted ticket, or null when the id is not one. */
export async function ticketProject(pool: Pool, taskId: string): Promise<string | null> {
  return (await pool.query('SELECT project_id FROM hosted_task_latest WHERE task_id=$1::uuid LIMIT 1', [taskId])).rows[0]?.project_id ?? null;
}
/** Whether a row stays hidden: it was dismissed at the time it still shows (a changed ticket has a later time and comes back). */
export function stillHidden(row: { id: string; at: string }, dismissed: ReadonlyMap<string, string>): boolean {
  const at = dismissed.get(row.id);
  if (at === undefined) return false;
  const a = Date.parse(at), b = Date.parse(row.at);
  return Number.isNaN(a) || Number.isNaN(b) ? at === row.at : b <= a;
}

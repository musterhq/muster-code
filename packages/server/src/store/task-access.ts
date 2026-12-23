import type { PoolClient } from 'pg';
import { PolicyError } from '../policy.ts';

/** Whether a person may read (or, with `write`, change) the tickets of a project: administrators always, otherwise a grant, and only members may write. */
export async function access(db: PoolClient, project: string, user: string, write: boolean) {
  const refuse = (): never => { throw new PolicyError('No project access.', 403, 'forbidden'); };
  const account = (await db.query("SELECT role FROM users WHERE id=$1 AND status='active' FOR SHARE", [user])).rows[0];
  if (!account) return refuse();
  if (['owner','admin'].includes(account.role)) return;
  const grant = (await db.query('SELECT role FROM project_access WHERE project_id=$1 AND user_id=$2 FOR SHARE', [project,user])).rows[0];
  if (!grant || (write && (account.role !== 'member' || !['owner','editor'].includes(grant.role)))) refuse();
}

/**
 * `muster-server task-storage`: move one project's tasks between the runtime's SQLite file and PostgreSQL, with a dry run first and a way back.
 * Works on the server's own data directory and PostgreSQL URL. It never contacts anything else and sends nothing anywhere.
 */
import { join } from 'node:path';
import { Pool } from 'pg';
import { databaseLocation, paths, readConfig } from './config.ts';
import { flag, flagList, out, UsageError, type Parsed } from './cli.ts';
import { openAuditLog } from './audit.ts';
import { loadSecretKey } from './secret-box.ts';
import { openServerStore } from './store/sqlite.ts';
import { TaskMigration, type MigrationPlan } from './store/task-migration.ts';

export const TASK_STORAGE_USAGE = `  task-storage  Move a project's tasks between this machine's SQLite file and PostgreSQL (opt-in, reversible)
              plan|apply|verify|status|recover|rollback --project ID [--owner-map KEY=USER]... [--ack closed-states] [--expect-hash H] [--operator USER]
              rollback needs --operator USER and --dry-run shows what it would do (and what refuses it) without changing anything`;

const describe = (plan: MigrationPlan) => [
  `Project ${plan.projectId}: ${plan.counts.tasks} tasks (${Object.entries(plan.counts.byState).map(([k, v]) => `${v} ${k}`).join(', ') || 'none'}), ${plan.counts.evidence} evidence entries, ${plan.counts.attempts} attempts, ${plan.counts.dependencies} dependencies`,
  `Plan hash ${plan.hash}`,
  ...plan.blockers.map(b => `BLOCKED  ${b.code}${b.taskId ? ` (${b.taskId})` : ''}${b.count ? ` x${b.count}` : ''}: ${b.message}`),
  ...plan.warnings.map(w => `${w.needsAck ? 'ACK      ' : 'note     '}${w.code}${w.count ? ` x${w.count}` : ''}: ${w.message}`),
  plan.blockers.length ? 'Not ready: fix the blockers and plan again.' : `Ready. Apply with: muster-server task-storage apply --project ${plan.projectId} --expect-hash ${plan.hash}${plan.warnings.some(w => w.needsAck) ? ` --ack ${plan.warnings.filter(w => w.needsAck).map(w => w.code).join(',')}` : ''}`,
].join('\n');

export async function runTaskStorage(p: Parsed, dataDir: string): Promise<void> {
  const [, action] = p.cmd, projectId = flag(p, 'project');
  if (!action || !['plan', 'apply', 'verify', 'status', 'recover', 'rollback'].includes(action)) throw new UsageError('Use: task-storage plan|apply|verify|status|recover|rollback --project ID');
  if (!projectId) throw new UsageError('Name the project with --project ID.');
  const pt = paths(dataDir), config = readConfig(pt);
  if (!config) throw new Error(`No Muster Server at ${dataDir}.`);
  const url = databaseLocation(pt, config);
  if (url === pt.db) throw new Error('This server stores its data in SQLite. Set MUSTER_SERVER_DATABASE_URL to the PostgreSQL database first.');
  const store = await openServerStore(url);                  // creates or upgrades the schema, including the migration tables
  const pool = new Pool({ connectionString: url, max: 2 });
  try {
    const migration = new TaskMigration(pool, join(pt.runtime, 'muster-project-tasks.sqlite'));
    const user = async (ref: string) => {
      const row = (await pool.query('SELECT id FROM users WHERE id=$1 OR lower(username)=lower($1)', [ref])).rows[0];
      if (!row) throw new Error(`No user "${ref}".`);
      return row.id as string;
    };
    const ownerMap: Record<string, string> = {};
    for (const entry of flagList(p, 'owner-map')) {
      const [key, ref] = entry.split(/=(.*)/s, 2);
      if (!key || !ref || !/^(user|agent):.+/.test(key)) throw new UsageError('--owner-map takes user:ID=USERNAME or agent:ID=USERNAME.');
      ownerMap[key] = await user(ref);
    }
    const options = { projectId, ownerMap, acknowledge: flagList(p, 'ack'), ...(flag(p, 'expect-hash') ? { expectPlanHash: flag(p, 'expect-hash')! } : {}) };
    if (action === 'plan') { const plan = await migration.plan(options); return out(describe(plan), { ok: !plan.blockers.length, plan }); }
    if (action === 'apply') {
      const operator = flag(p, 'operator');
      if (!operator) throw new UsageError('Name the administrator performing the move with --operator USERNAME.');
      const result = await migration.apply({ ...options, operator: await user(operator) });
      return out(`Moved ${result.plan.counts.tasks} tasks to PostgreSQL (migration ${result.migrationId}). Verify with: muster-server task-storage verify --project ${projectId}`, { ok: true, ...result });
    }
    if (action === 'verify') { const r = await migration.verify(projectId); return out(`${r.ok ? 'OK' : 'MISMATCH'}: ${r.checked} checked, ${r.unchanged} identical, ${r.changedSince} edited since, ${r.createdSince} created since, ${r.missing.length} missing, ${r.mismatched.length} different.`, r); }
    if (action === 'status') { const s = await migration.status(projectId); return out(`Tasks of ${projectId}: ${s.owner}${s.next ? ` (next: task-storage ${s.next})` : ''}${s.state ? `, migration ${s.state}` : ''}`, s); }
    if (action === 'recover') { const s = await migration.recover(projectId); return out(`Recovered. Tasks of ${projectId}: ${'owner' in s ? s.owner : 'sqlite'}`, s); }
    if (p.bools.has('dry-run')) {
      const r = await migration.rollbackPlan(projectId);
      return out([`Rollback of ${projectId} (migration ${r.migrationId}, ${r.state}): ${r.tasks} tasks, ${r.historyRows} history rows, ${r.editedSinceCutover} edited in PostgreSQL.`,
        ...r.blockers.map(b => `BLOCKED  ${b.code}${b.count ? ` x${b.count}` : ''}: ${b.message}`), r.ok ? `Ready. Run it with: muster-server task-storage rollback --project ${projectId} --operator USER` : 'Refused: fix the blockers first.'].join('\n'), { ...r, dryRun: true });
    }
    const operator = flag(p, 'operator');
    if (!operator) throw new UsageError('Rolling back deletes this project\'s PostgreSQL history. Name the administrator with --operator USERNAME (or look first with --dry-run).');
    const operatorId = await user(operator);
    // Opened first: a server without its key must refuse here, not after the tasks have moved with nobody on record.
    const audit = openAuditLog(store, pt, loadSecretKey(pt.key, process.env, false).key);
    const r = await migration.rollback({ projectId, operator: operatorId });
    await audit.append({ actor: `user:${operatorId}`, action: 'task-storage.rollback', target: `project:${projectId}`, detail: { migrationId: r.migrationId, tasks: r.tasks } });
    out(`Rolled back: ${r.tasks} tasks returned to this machine with every change made in PostgreSQL.`, { ok: true, ...r });
  } finally { await pool.end(); await store.close(); }
}

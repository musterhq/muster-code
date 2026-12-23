import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Client } from 'pg';
import { PostgresServerStore } from '../src/store/postgres.ts';
import { openServerStore } from '../src/store/sqlite.ts';
import { cluster, skip } from './worker-harness.ts';

// Found by the simulated load harness (13-1285): a server that started while a PostgreSQL backup was running froze. The backup holds a snapshot
// transaction (ACCESS SHARE on every table) and then pg_dump takes the same locks; every start re-ran DDL that needs ACCESS EXCLUSIVE
// (ALTER TABLE ... ADD COLUMN IF NOT EXISTS, DROP TRIGGER), which waited on the snapshot while pg_dump queued behind it. Nothing could end the wait,
// and every worker claim (a read of hosted_task_projects) queued behind the pending lock too.

const TABLES = ['hosted_task_projects', 'hosted_workers', 'hosted_task_history', 'hosted_receipt_chain', 'hosted_task_usage'];
const within = async <T>(ms: number, p: Promise<T>, what: string): Promise<T> => Promise.race([p, new Promise<never>((_, no) => setTimeout(() => no(new Error(`${what} did not finish in ${ms} ms`)), ms))]);

/** What backupDatabase() does before it runs pg_dump: a read-only snapshot transaction that has counted every table. */
async function snapshotHolder(url: string) {
  const c = new Client({ connectionString: url }); await c.connect();
  await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  for (const t of TABLES) await c.query(`SELECT count(*) FROM ${t}`);
  return { end: async () => { await c.query('ROLLBACK'); await c.end(); } };
}

// Spec: MUS-SPEC-13-1285E (docs/spec/clauses/13-muster-server.md#mus-spec-13-1285e)
test('Starting a server while a PostgreSQL backup holds its snapshot does not wait on the backup, and does not block the workers', async t => {
  if (skip(t)) return;
  const shared = cluster(t), url = shared.url();
  (await openServerStore(url)).close();
  const probe = new Client({ connectionString: url }); await probe.connect(); t.after(() => probe.end());
  const fingerprint = async () => (await probe.query("SELECT value FROM server_meta WHERE key='task_schema_fingerprint'")).rows[0]?.value as string | undefined;
  const first = await fingerprint();
  assert.match(first ?? '', /^[0-9a-f]{64}$/, 'the first start records which task-table DDL it applied');

  const backup = await snapshotHolder(url);
  try {
    // Nothing changed since the last start: no DDL runs, so the start neither waits for the backup nor queues a lock behind it.
    const second = await within(8000, openServerStore(url), 'a start during a backup');
    await second.close();
    await within(3000, probe.query('SELECT count(*) FROM hosted_task_projects'), 'a worker read of hosted_task_projects');
    assert.equal(await fingerprint(), first);

    // The DDL did change (an upgrade): the start gives up with a clear message after the lock timeout instead of waiting for ever,
    // and the lock request it queued is gone, so the workers' reads are not stuck behind it.
    await probe.query("UPDATE server_meta SET value='older' WHERE key='task_schema_fingerprint'");
    const began = Date.now();
    await assert.rejects(within(15_000, PostgresServerStore.open(url, { lockTimeoutMs: 1500 }), 'an upgrading start during a backup'), /backup in progress/);
    assert.ok(Date.now() - began < 10_000);
    await within(3000, probe.query('SELECT count(*) FROM hosted_task_projects'), 'a worker read after the refused start');
    assert.equal(await fingerprint(), 'older', 'the refused start changed nothing');
    const open = await probe.query("SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname=current_database() AND state='idle in transaction'");
    assert.equal(open.rows[0].n, 1, 'only the backup\'s own transaction is open: the refused start left none behind');
  } finally { await backup.end(); }

  // Once the backup is over, the same upgrade goes through and records the DDL it applied.
  const done = await within(8000, openServerStore(url), 'the upgrade after the backup');
  await done.close();
  assert.equal(await fingerprint(), first);
});

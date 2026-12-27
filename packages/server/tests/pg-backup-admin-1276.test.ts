import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { PgBackups, type PgBackupStatus } from '../src/store/pg-backup-admin.ts';
import { skip, workspace } from './worker-harness.ts';

// An administrator takes and lists PostgreSQL backups from the server. Real PostgreSQL and the real pg_dump; the only stub is the agent runtime.

async function fixture(t: TestContext, minGapMs = 0) {
  const w = await workspace(t);
  const dir = mkdtempSync('/tmp/muster-pgbackups-');
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const keys = join(dir, 'keys'); const data = join(dir, 'data');
  writeFileSync(join(dir, 'secret.key'), 'not-a-real-key-but-must-never-be-returned');
  const backups = new PgBackups({ url: w.url, dir: data, minGapMs, keys: [
    { name: 'keys/secret.key', why: 'secret', path: join(dir, 'secret.key') },
    { name: 'keys/audit-chain.keyed-from', why: 'audit anchor', path: join(keys, 'audit-chain.keyed-from') }] });
  Object.assign(w.extras, { pgBackups: backups });
  return { w, dir, data, backups };
}
const sha = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex');

// Spec: MUS-SPEC-13-1276A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1276a)
test('an administrator takes a PostgreSQL backup now: the file exists, its checksum matches and the list shows it', async t => {
  if (skip(t)) return;
  const { w, data } = await fixture(t);
  const before = await w.call('server.backup.pg.status', {}, w.adminSession) as PgBackupStatus;
  assert.deepEqual(before.backups, []);
  const made = await w.call('server.backup.pg.run', {}, w.adminSession) as { name: string; bytes: number; sha256: string; verified: boolean; status: PgBackupStatus };
  const dump = join(data, made.name, 'database.dump');
  assert.equal(existsSync(dump), true);
  assert.equal(sha(dump), made.sha256, 'the reported checksum is the dump file’s own');
  assert.equal(made.verified, true);
  const listed = await w.call('server.backup.pg.status', {}, w.adminSession) as PgBackupStatus;
  assert.deepEqual(listed.backups.map(b => [b.name, b.bytes, b.sha256, b.verified]), [[made.name, readFileSync(dump).length, made.sha256, true]]);
  assert.ok(listed.lastRunAt && listed.lastError === null && listed.running === false);
  // The restore text is a command to run by hand, and it names what must be saved separately.
  assert.match(listed.restore.command, /^muster-server restore --from .*<backup name>$/);
  assert.match(listed.restore.stopFirst, /Stop the Muster Server/);
  assert.deepEqual(listed.restore.restoreWith, ['keys/secret.key', 'keys/audit-chain.keyed-from']);
  assert.equal(listed.keys.included, false);
  assert.deepEqual(listed.keys.saveSeparately.map(k => [k.name, k.present]), [['keys/secret.key', true], ['keys/audit-chain.keyed-from', false]]);
});

// Spec: MUS-SPEC-13-1276B (docs/spec/clauses/13-muster-server.md#mus-spec-13-1276b)
test('members, viewers and a worker credential cannot list or take backups', async t => {
  if (skip(t)) return;
  const { w, data } = await fixture(t);
  await w.person('mia', 'member'); await w.person('vic', 'viewer');
  for (const who of ['mia', 'vic']) for (const command of ['server.backup.pg.status', 'server.backup.pg.run']) {
    await assert.rejects(w.call(command, {}, await w.session(who)), (e: { status?: number }) => e.status === 403, `${who} ${command}`);
  }
  await assert.rejects(w.call('server.backup.pg.run', {}, { via: 'worker', worker: { id: 'x' }, user: w.adminSession.user } as never), (e: { status?: number }) => e.status === 403);
  assert.equal(existsSync(data), false, 'a refused call writes nothing');
  // A server without PostgreSQL has nothing to offer.
  delete (w.extras as { pgBackups?: unknown }).pgBackups;
  await assert.rejects(w.call('server.backup.pg.status', {}, w.adminSession), (e: { status?: number }) => e.status === 409);
});

// Spec: MUS-SPEC-13-1276C (docs/spec/clauses/13-muster-server.md#mus-spec-13-1276c)
test('a second backup while one is running is refused, and another straight after one started is rate limited', async t => {
  if (skip(t)) return;
  const { w, data } = await fixture(t);
  const first = w.call('server.backup.pg.run', {}, w.adminSession);
  const second = await w.call('server.backup.pg.run', {}, w.adminSession).then(() => null, (e: { status?: number; code?: string }) => e);
  assert.deepEqual([second?.status, second?.code], [409, 'busy'], 'refused while the first is still running');
  await first;
  assert.equal(readdirSync(data).filter(n => existsSync(join(data, n, 'database.manifest.json'))).length, 1, 'only one backup folder was made');

  const limited = await fixture(t, 60_000);
  await limited.w.call('server.backup.pg.run', {}, limited.w.adminSession);
  const again = await limited.w.call('server.backup.pg.run', {}, limited.w.adminSession).then(() => null, (e: { status?: number; code?: string }) => e);
  assert.deepEqual([again?.status, again?.code], [429, 'rate-limited']);
});

// Spec: MUS-SPEC-13-1276D (docs/spec/clauses/13-muster-server.md#mus-spec-13-1276d)
test('a backup is audited without its contents, and the answer never holds a secret, a connection string or file contents', async t => {
  if (skip(t)) return;
  const { w, data, dir } = await fixture(t);
  const made = await w.call('server.backup.pg.run', {}, w.adminSession) as { name: string; sha256: string };
  const entries = (await w.store.listAudit(50)).filter(a => a.action === 'backup.pg.run');
  assert.equal(entries.length, 1);
  assert.equal(entries[0]!.actor, `user:${w.admin.id}`);
  assert.deepEqual(Object.keys(entries[0]!.detail as object).sort(), ['bytes', 'name', 'pruned', 'sha256']);
  const text = JSON.stringify(await w.call('server.backup.pg.status', {}, w.adminSession)) + JSON.stringify(entries);
  assert.equal(text.includes('not-a-real-key'), false);
  assert.equal(/postgres(ql)?:\/\//.test(text), false, 'no connection string');
  assert.equal(text.includes(w.password), false);
  assert.equal(JSON.stringify(entries).includes(data), false, 'the audit entry has no path');
  assert.ok(made.name && dir);
});

// Spec: MUS-SPEC-13-1276E (docs/spec/clauses/13-muster-server.md#mus-spec-13-1276e)
test('a failed backup says why in plain words and is audited', async t => {
  if (skip(t)) return;
  const { w, data } = await fixture(t);
  const broken = new PgBackups({ url: 'postgresql://nobody@127.0.0.1:1/none', dir: data, minGapMs: 0, keys: [] });
  Object.assign(w.extras, { pgBackups: broken });
  await assert.rejects(w.call('server.backup.pg.run', {}, w.adminSession), (e: { status?: number; message?: string }) => e.status === 502 && /Cannot connect to PostgreSQL/.test(e.message ?? ''));
  const status = await w.call('server.backup.pg.status', {}, w.adminSession) as PgBackupStatus;
  assert.match(status.lastError ?? '', /Cannot connect/);
  assert.equal(status.running, false);
  assert.equal((await w.store.listAudit(50)).filter(a => a.action === 'backup.pg.failed').length, 1);
});

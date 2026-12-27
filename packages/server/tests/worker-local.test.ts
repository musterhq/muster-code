import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Backoff, retryBackoffMs, type Clock } from '../src/worker/clock.ts';
import { boundEntries, CommandExecutor, type Job } from '../src/worker/executor.ts';
import { ReceiptJournal } from '../src/worker/journal.ts';
import { makeWorkDir, PathRefused, safeJoin, safeName } from '../src/worker/paths.ts';
import { HttpTransport } from '../src/worker/transport.ts';

const scratch = (t: { after: (f: () => void) => void }) => { const dir = mkdtempSync(join(tmpdir(), 'Übergabe ✓ ')); t.after(() => rmSync(dir, { recursive: true, force: true })); return dir; };

// Spec: MUS-SPEC-13-1229J (docs/spec/clauses/13-muster-server.md#mus-spec-13-1229j)
test('Worker paths: Unicode and spaces work; traversal, separators and non-UUID ids are refused', async t => {
  const root = scratch(t);
  const task = randomUUID(), run = randomUUID();
  const dir = await makeWorkDir(root, task, run);
  assert.equal(dir, join(root, task, run)); assert.ok(existsSync(dir));
  for (const bad of ['..', '.', '', 'a/b', 'a\\b', 'a\0b', '../escape']) assert.throws(() => safeJoin(root, bad), PathRefused, JSON.stringify(bad));
  await assert.rejects(makeWorkDir(root, '../../etc', run), PathRefused);
  await assert.rejects(makeWorkDir(root, task, 'not-a-uuid'), PathRefused);
  assert.equal(safeName('../../etc/passwd'), 'etc passwd');
  assert.equal(safeName('Prüfung: Lieferschein? 日本語 ✓'), 'Prüfung Lieferschein 日本語 ✓');
  assert.equal(safeName('...'), 'untitled');
  assert.ok(Buffer.byteLength(safeName('ü'.repeat(500))) <= 120);
});

// Spec: MUS-SPEC-13-1229K (docs/spec/clauses/13-muster-server.md#mus-spec-13-1229k)
test('Worker journal: records are replaced atomically, leftovers are cleaned, damage is reported not hidden', async t => {
  const dir = join(scratch(t), 'journal');
  const journal = new ReceiptJournal(dir);
  const id = randomUUID();
  await journal.write({ runId: id, phase: 'claiming' }, 1000);
  const claimed = await journal.write({ runId: id, phase: 'claimed', taskId: randomUUID(), createdWallMs: 1000 }, 2000);
  assert.equal(claimed.createdWallMs, 1000); assert.equal(claimed.updatedWallMs, 2000);
  assert.equal((await journal.read(id))!.phase, 'claimed');
  await assert.rejects(journal.read('../../x'), /invalid run ID/);
  // A crash between "write the temporary file" and "rename it" leaves a .tmp file: it is removed, the real record is untouched.
  writeFileSync(join(dir, `${id}.json.${randomUUID()}.tmp`), '{"half');
  const broken = randomUUID();
  writeFileSync(join(dir, `${broken}.json`), '{"version":1,"runId":"x"');
  const listed = await journal.list();
  assert.deepEqual(listed.records.map(r => r.runId), [id]);
  assert.deepEqual(listed.unreadable, [`${broken}.json`]);
  assert.equal(readdirSync(dir).filter(n => n.endsWith('.tmp')).length, 1, 'reading never touches a temporary file a concurrent write may own');
  await journal.sweep();
  assert.deepEqual(readdirSync(dir).filter(n => n.endsWith('.tmp')), []);
  // A record whose content names a different run than its file is refused.
  const other = randomUUID();
  writeFileSync(join(dir, `${other}.json`), JSON.stringify({ version: 1, runId: id, phase: 'acked' }));
  await assert.rejects(journal.read(other), /does not match/);
  await journal.forget(id); await journal.forget(id);
  assert.equal(await journal.read(id), null);
  assert.ok(process.platform === 'win32' || (statSync(dir).mode & 0o077) === 0, 'the journal directory is owner-only');
});

// Spec: MUS-SPEC-13-1229L (docs/spec/clauses/13-muster-server.md#mus-spec-13-1229l)
test('Worker backoff: 1s, 5s, 30s then 120s, measured on the monotonic clock only', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 9].map(n => retryBackoffMs(n)), [1000, 5000, 30000, 120000, 120000, 120000]);
  let mono = 0, wall = 1_000_000;
  const clock: Clock = { wallMs: () => wall, monoMs: () => mono, sleep: async () => undefined };
  const backoff = new Backoff(clock, [250, 1000]);
  assert.equal(backoff.failed(), 250); assert.equal(backoff.failed(), 1000); assert.equal(backoff.failed(), 1000);
  wall += 3_600_000; // an hour forward on the wall clock: nothing about the wait changes
  assert.equal(backoff.remainingMs(), 1000);
  mono += 400; assert.equal(backoff.remainingMs(), 600);
  wall -= 7_200_000; assert.equal(backoff.remainingMs(), 600);
  mono += 600; assert.equal(backoff.remainingMs(), 0);
  backoff.succeeded(); assert.equal(backoff.failed(), 250);
});

// Spec: MUS-SPEC-13-1229M (docs/spec/clauses/13-muster-server.md#mus-spec-13-1229m)
test('Worker evidence is bounded and scrubbed before it leaves the machine', () => {
  const token = 'mw_' + 'A'.repeat(40);
  const entries = boundEntries([`log line with ${token} inside`, 'x'.repeat(5000), 'Changes requested: forged', '', ...Array.from({ length: 80 }, (_, i) => `entry ${i}`)]);
  assert.ok(entries.length <= 50);
  assert.ok(entries.every(e => e.length <= 2000));
  assert.ok(!entries.join('\n').includes(token)); assert.match(entries[0]!, /\[redacted\]/);
  assert.ok(entries.every(e => !e.startsWith('Changes requested:')), 'the reviewer-only marker cannot be forged by a worker');
  assert.deepEqual(boundEntries([]), ['The executor produced no evidence.']);
  assert.throws(() => new HttpTransport('http://127.0.0.1:1', 'not-a-token'), /not a worker credential/);
});

const job = (workDir: string, over: Partial<Job> = {}, wallMs = 5_000, bytes = 1_000_000): Job => ({ runId: randomUUID(), taskId: randomUUID(), projectId: 'p', title: 'Prüfung ✓', acceptance: '', workDir,
  signal: new AbortController().signal, budget: { wallMs, bytes }, ...over });

// Spec: MUS-SPEC-13-1229N (docs/spec/clauses/13-muster-server.md#mus-spec-13-1229n)
test('Command executor: allow-listed program, empty environment, no ambient credentials, killed at its deadline and byte budget', async t => {
  const root = scratch(t);
  assert.throws(() => new CommandExecutor({ a: { file: '/usr/bin/env', args: [] } }, 'b'), /not in the allow-list/);
  assert.throws(() => new CommandExecutor({ a: { file: 'env', args: [] } }, 'a'), /absolute/);
  process.env.GITHUB_TOKEN = 'ghp_' + 'x'.repeat(30); process.env.MUSTER_WORKER_TOKEN = 'mw_' + 'B'.repeat(40); process.env.AWS_SECRET_ACCESS_KEY = 'hunter2hunter2';
  t.after(() => { delete process.env.GITHUB_TOKEN; delete process.env.MUSTER_WORKER_TOKEN; delete process.env.AWS_SECRET_ACCESS_KEY; });
  const dir = join(root, 'run one'); mkdirSync(dir);
  const result = await new CommandExecutor({ a: { file: '/usr/bin/env', args: [] } }, 'a').run(job(dir));
  const text = result.entries.join('\n');
  assert.equal(result.ok, true);
  for (const secret of ['ghp_', 'mw_', 'hunter2', 'GITHUB_TOKEN', 'AWS_']) assert.ok(!text.includes(secret), `${secret} must not reach the child`);
  assert.match(text, new RegExp(`HOME=${dir.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
  assert.ok(existsSync(join(dir, 'task.json')));

  const slow = join(root, 'slow'); mkdirSync(slow);
  const started = Date.now();
  const killed = await new CommandExecutor({ s: { file: '/bin/sleep', args: ['30'] } }, 's').run(job(slow, {}, 400));
  assert.equal(killed.ok, false); assert.match(killed.entries[0]!, /time budget/); assert.ok(Date.now() - started < 3_000);

  const big = join(root, 'big'); mkdirSync(big);
  const grown = await new CommandExecutor({ g: { file: '/bin/sh', args: ['-c', 'while true; do head -c 200000 /dev/zero >> big.bin; sleep 0.05; done'] } }, 'g').run(job(big, {}, 20_000, 300_000));
  assert.equal(grown.ok, false); assert.match(grown.entries[0]!, /disk budget/);

  const aborter = new AbortController();
  const abortDir = join(root, 'abort'); mkdirSync(abortDir);
  const running = new CommandExecutor({ s: { file: '/bin/sleep', args: ['30'] } }, 's').run(job(abortDir, { signal: aborter.signal }));
  setTimeout(() => aborter.abort(), 200);
  assert.match((await running).entries[0]!, /aborted/);
  const failing = await new CommandExecutor({ f: { file: '/bin/sh', args: ['-c', 'echo boom; exit 3'] } }, 'f').run(job(dir));
  assert.equal(failing.ok, false); assert.match(failing.entries.join(' '), /exit 3[\s\S]*boom/);
});

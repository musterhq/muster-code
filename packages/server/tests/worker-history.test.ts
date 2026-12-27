import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { HistoryCursor, syncHistory, type HistoryEntry } from '../src/worker/history.ts';
import { HttpTransport, WorkerApiError, WorkerNetworkError, type Transport } from '../src/worker/transport.ts';
import { scratch, skip, workspace } from './worker-harness.ts';

const lines = (file: string) => existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean) : [];

// Spec: MUS-SPEC-13-1229T (docs/spec/clauses/13-muster-server.md#mus-spec-13-1229t)
test('Worker history: pages are repeatable, a crash or a dropped connection resumes from the durable cursor, and no ordinal is applied twice', async t => {
  if (skip(t)) return;
  const w = await workspace(t), dir = scratch(t);
  const p = await w.project('History');
  const lead = await w.person('lead', 'member'); await w.grant(p, lead, 'editor');
  const asLead = await w.session('lead');
  const mine = await w.createWorker('Reader', [p]), other = await w.createWorker('Someone else', [p]);
  for (let i = 0; i < 7; i++) {
    const task = await w.add(p, asLead, `History ticket ${i}`, { id: mine.worker.serviceUserId });
    const claim = (await w.worker(mine.token, 'worker.claimNext', { requestId: randomUUID() })).body.value;
    assert.equal(claim.task.id, task.id);
    const key = { projectId: p, id: claim.task.id, revision: claim.revision, leaseId: claim.leaseId };
    await w.worker(mine.token, 'worker.ack', { ...key, requestId: randomUUID() });
    assert.equal((await w.worker(mine.token, 'worker.complete', { ...key, requestId: randomUUID(), entries: ['done'] })).status, 200);
  }
  const page = (token: string, input: object) => w.worker(token, 'worker.history', input);

  // 1. The same page asked for twice is identical; the cursor is exclusive; limits are bounded.
  const first = (await page(mine.token, { after: '0', limit: 3 })).body.value;
  assert.equal(first.entries.length, 3); assert.equal(first.more, true);
  assert.deepEqual((await page(mine.token, { after: '0', limit: 3 })).body.value, first, 'a repeated page returns the same entries');
  const second = (await page(mine.token, { after: first.next, limit: 3 })).body.value;
  assert.ok(BigInt(second.entries[0].ordinal) > BigInt(first.next));
  assert.equal((await page(mine.token, { after: 'abc' })).status, 400); assert.equal((await page(mine.token, { limit: 1000 })).status, 400);
  // 2. Only the caller's own accepted work is visible, and a revoked credential sees nothing.
  assert.deepEqual((await page(other.token, {})).body.value.entries, []);
  const everything = (await page(mine.token, { limit: 100 })).body.value;
  assert.ok(everything.entries.every((e: HistoryEntry) => e.projectId === p));
  assert.equal(everything.entries.filter((e: HistoryEntry) => e.revision > 0).length >= 7, true);

  // 3. A real process is killed -9 after it applied an entry and before the cursor moved; the restart resumes from the cursor.
  const cursorFile = join(dir, 'state', 'history-cursor.json'), effectsFile = join(dir, 'applied.txt'), repeatsFile = join(dir, 'repeats.txt');
  const child = (killAfter?: number) => new Promise<{ code: number | null; signal: NodeJS.Signals | null }>(resolve => {
    const c = spawn(process.execPath, ['--experimental-transform-types', '--disable-warning=ExperimentalWarning', '--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', join(import.meta.dirname, 'fixtures', 'history-child.ts'),
      JSON.stringify({ gateway: w.gateway, cursorFile, effectsFile, repeatsFile, killAfter, limit: 3 })], { env: { ...process.env, MUSTER_WORKER_TOKEN: mine.token }, stdio: 'ignore' });
    c.on('exit', (code, signal) => resolve({ code, signal }));
  });
  assert.equal((await child(4)).signal, 'SIGKILL');
  assert.equal(lines(effectsFile).length, 4, 'four entries applied before the kill');
  assert.equal(await new HistoryCursor(cursorFile).read(), lines(effectsFile)[2], 'the cursor had moved past three; the fourth was applied but not yet recorded');
  assert.equal((await child(undefined)).code, 0);
  const applied = lines(effectsFile);
  assert.equal(applied.length, everything.entries.length, 'every entry applied');
  assert.equal(new Set(applied).size, applied.length, 'no ordinal applied twice');
  assert.deepEqual(applied, everything.entries.map((e: HistoryEntry) => e.ordinal), 'in order, with no gap');
  assert.deepEqual(lines(repeatsFile), [applied[3]], 'only the entry in flight at the kill was seen again, and it was recognised as a repeat');
  assert.equal(await new HistoryCursor(cursorFile).read(), applied.at(-1));

  // 4. A dropped connection and a repeated page inside one run: retried on backoff, applied once.
  const base = new HttpTransport(w.gateway, mine.token);
  let calls = 0, repeated: unknown = null;
  const flaky: Transport = { async call(command, input, options) {
    calls++;
    if (calls <= 2) throw new WorkerNetworkError('Cannot reach the server (ECONNRESET).');
    const value = await base.call(command, input, options) as { entries: HistoryEntry[]; next: string; more: boolean };
    if (!repeated && value.entries.length) { repeated = true; return { ...value, entries: [...value.entries, ...value.entries] }; }
    return value;
  } };
  const clock = { wallMs: () => Date.now(), monoMs: () => performance.now(), sleep: async () => undefined };
  const seen: string[] = [];
  const result = await syncHistory({ transport: flaky, cursor: new HistoryCursor(join(dir, 'other-cursor.json')), clock, limit: 4, handle: async e => { seen.push(e.ordinal); } });
  assert.deepEqual(seen, everything.entries.map((e: HistoryEntry) => e.ordinal), 'two lost connections and a duplicated page still produce each entry once, in order');
  assert.equal(result.handled, seen.length); assert.equal(calls, 2 + Math.ceil(seen.length / 4), "two failed calls, then one call per page of four");
  // 5. A handler that fails leaves the cursor just before the failed entry.
  let boom = 0; const cur = new HistoryCursor(join(dir, 'third-cursor.json'));
  await assert.rejects(syncHistory({ transport: base, cursor: cur, limit: 2, handle: async () => { if (++boom === 3) throw new Error('apply failed'); } }), /apply failed/);
  assert.equal(await cur.read(), everything.entries[1].ordinal);
  // 6. Revocation ends it.
  await w.call('server.workers.revoke', { id: mine.worker.id }, w.adminSession);
  await assert.rejects(syncHistory({ transport: base, cursor: new HistoryCursor(join(dir, 'x.json')), handle: async () => undefined }), (e: unknown) => e instanceof WorkerApiError && e.status === 401);
});

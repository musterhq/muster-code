import assert from 'node:assert/strict';
import * as realFs from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { FakeExecutor } from '../src/worker/executor.ts';
import { ReceiptJournal, type FsOps } from '../src/worker/journal.ts';
import { WorkerRuntime } from '../src/worker/runtime.ts';
import { HttpTransport } from '../src/worker/transport.ts';
import { effects, inProcess, scratch, skip, startWorker, until, workspace, type Workspace } from './worker-harness.ts';

const expire = (w: Workspace, taskId: string) => w.db.query("UPDATE hosted_task_leases SET expires_at=clock_timestamp()-interval '1 second' WHERE task_id=$1", [taskId]);
const states = async (w: Workspace, ids: { projectId: string; id: string }[]) => Promise.all(ids.map(async t => (await w.task(t.projectId, t.id)).state));

// Spec: MUS-SPEC-13-1224E (docs/spec/clauses/13-muster-server.md#mus-spec-13-1224e)
test('Worker runtime: two real worker processes, 20 tickets, kill -9 after the server committed a claim, after a complete, and mid-task: nothing runs twice', async t => {
  if (skip(t)) return;
  const w = await workspace(t);
  const dirA = scratch(t, 'A Prüfung ✓'), dirB = scratch(t, 'B Übergabe');
  const [p1, p2, p3, p4] = [await w.project('P1'), await w.project('P2'), await w.project('P3'), await w.project('P4')];
  // Each side has its own requester so the per-requester limit (3 active) is not what bounds the fleet.
  const leadA = await w.person('lead-a', 'member'), leadB = await w.person('lead-b', 'member');
  for (const p of [p1, p2, p3, p4]) { await w.grant(p, leadA, 'editor'); await w.grant(p, leadB, 'editor'); }
  const asA = await w.session('lead-a'), asB = await w.session('lead-b');
  const A = await w.createWorker('Worker A', [p1, p2], { maxActive: 2 }), B = await w.createWorker('Worker B', [p3, p4], { maxActive: 2 });
  const all: { projectId: string; id: string; title: string }[] = [];
  for (const [projects, as, owner] of [[[p1, p2], asA, A.worker.serviceUserId], [[p3, p4], asB, B.worker.serviceUserId]] as const)
    for (const projectId of projects) for (let i = 0; i < 5; i++) {
      const title = projectId === p3 && i === 0 ? 'Mid-task victim [slow:120000]' : `Lieferschein Übergabe ✓ ${projectId.slice(0, 4)}-${i}`;
      all.push({ projectId, title, id: (await w.add(projectId, as, title, { id: owner })).id });
    }
  assert.equal(all.length, 20);
  const effectsA = join(dirA, 'effects.log'), effectsB = join(dirB, 'effects.log');
  const common = (dir: string, extra: object) => ({ stateDir: dir, effectsFile: join(dir, 'effects.log'), ...extra });

  // A1: killed the instant the server's answer to the first claim arrives. The server has committed the claim; the worker never saw it.
  const a1 = startWorker(t, w.gateway, A.token, common(dirA, { killAt: 'claim-response' }));
  assert.equal((await a1.exited).signal, 'SIGKILL');
  const orphan = (await w.db.query("SELECT task_id,ack_id FROM hosted_task_leases WHERE credential=$1", [`worker:${A.worker.id}`])).rows;
  assert.equal(orphan.length, 1, 'the server committed one claim');
  assert.equal(orphan[0].ack_id, null, 'and nobody acknowledged it');
  assert.deepEqual((await new ReceiptJournal(join(dirA, 'journal')).list()).records.map(r => r.phase), ['claiming']);
  assert.equal(effects(effectsA).size, 0);

  // B1: killed -9 while its first ticket is executing.
  const b1 = startWorker(t, w.gateway, B.token, common(dirB, {}));
  const victim = all.find(x => x.title.startsWith('Mid-task'))!;
  await until(() => effects(effectsB).has(victim.id), 30_000, 'the mid-task victim to start');
  b1.child.kill('SIGKILL');
  assert.equal((await b1.exited).signal, 'SIGKILL');
  assert.equal(effects(effectsB).get(victim.id), 1);

  // A2: restarts, reconciles the orphaned claim by its run id, runs that ticket once, and is killed after the server committed the completion.
  const a2 = startWorker(t, w.gateway, A.token, common(dirA, { killAt: 'complete-response' }));
  assert.equal((await a2.exited).signal, 'SIGKILL', a2.output());
  const executed = (await new ReceiptJournal(join(dirA, 'journal')).list()).records;
  assert.deepEqual(executed.map(r => r.phase), ['executed'], 'the result is on disk, the worker did not see the server confirm it');
  const doneByServer = await w.task(executed[0]!.projectId!, executed[0]!.taskId!);
  assert.equal(doneByServer.state, 'review', 'the server had already committed the completion');

  // A3 and B2: clean restarts finish everything. Replaying the completion must not execute anything again.
  const [a3, b2] = [startWorker(t, w.gateway, A.token, common(dirA, { lanes: 2 })), startWorker(t, w.gateway, B.token, common(dirB, { lanes: 2 }))];
  assert.equal((await a3.exited).code, 0, a3.output()); assert.equal((await b2.exited).code, 0, b2.output());

  const countA = effects(effectsA), countB = effects(effectsB);
  for (const task of all) assert.equal((countA.get(task.id) ?? 0) + (countB.get(task.id) ?? 0), 1, `${task.title} ran exactly once`);
  const finalStates = await states(w, all);
  assert.equal(finalStates.filter(s => s === 'review').length, 19, 'every other ticket reached review exactly once');
  // The mid-task victim: its outcome is unknown, it was never run again, and it is visibly waiting for a person.
  await expire(w, victim.id);
  assert.equal((await w.task(victim.projectId, victim.id)).state, 'needs-input');
  const unknown = (await new ReceiptJournal(join(dirB, 'journal')).list()).records.filter(r => r.phase === 'unknown-outcome');
  assert.equal(unknown.length, 1); assert.equal(unknown[0]!.taskId, victim.id);
  // A person sends it back: the dead lease is closed and the ticket is claimable again with a fresh evidence generation.
  const reopened = await w.call('project.tasks.setState', { projectId: victim.projectId, id: victim.id, revision: 0, state: 'todo', reason: 'Worker B was killed while running this; its effects are unknown. Check before re-running.', requestId: crypto.randomUUID() }, w.adminSession) as { state: string; evidence: string[] };
  assert.equal(reopened.state, 'todo'); assert.match(reopened.evidence.at(-1)!, /^Changes requested:/);
  assert.equal(effects(effectsB).get(victim.id), 1, 'still only the one execution');
});

// Spec: MUS-SPEC-13-1224F (docs/spec/clauses/13-muster-server.md#mus-spec-13-1224f)
test('Worker runtime: a stuck executor is aborted at its deadline and the other tickets keep moving', async t => {
  if (skip(t)) return;
  const w = await workspace(t), dir = scratch(t);
  const p1 = await w.project('Stuck'), p2 = await w.project('Healthy');
  const lead = await w.person('lead', 'member'); await w.grant(p1, lead, 'editor'); await w.grant(p2, lead, 'editor');
  const asLead = await w.session('lead');
  const { token, worker } = await w.createWorker('Mixed', [p1, p2], { maxActive: 4 });
  const owner = { id: worker.serviceUserId };
  const hang = await w.add(p1, asLead, 'Waits for the abort [hang]', owner), deaf = await w.add(p1, asLead, 'Never returns [deaf]', owner);
  const normal = [await w.add(p2, asLead, 'Normal one', owner)];
  const { runtime, journal, effectsFile } = inProcess(w, token, dir, { lanes: 3, taskWallMs: 2_000, abortGraceMs: 300 });
  const started = Date.now();
  const finished = runtime.run();
  await until(async () => (await w.task(p2, normal[0]!.id)).state === 'review', 10_000, 'the healthy ticket');
  assert.ok(Date.now() - started < 1_900, 'the healthy ticket finished before the stuck ones hit their deadline');
  assert.equal((await w.task(p1, hang.id)).state, 'running', 'the stuck ticket is still running at that point');
  assert.equal(await finished, 'idle');
  const phases = Object.fromEntries((await journal.list()).records.map(r => [r.taskId, r.phase]));
  assert.equal(phases[hang.id], 'unknown-outcome'); assert.equal(phases[deaf.id], 'unknown-outcome');
  assert.ok(runtime.leaked >= 1, 'the executor that ignored its abort was left behind and counted');
  for (const id of [hang.id, deaf.id]) { await expire(w, id); assert.equal((await w.task(p1, id)).state, 'needs-input'); }
  assert.equal(effects(effectsFile).get(hang.id), 1); assert.equal(effects(effectsFile).get(deaf.id), 1);
});

// Spec: MUS-SPEC-13-1224G (docs/spec/clauses/13-muster-server.md#mus-spec-13-1224g)
test('Worker runtime: a wall-clock jump does not expire a healthy lease, and without heartbeats the same lease does expire', async t => {
  if (skip(t)) return;
  const w = await workspace(t);
  const [healthyDir, silentDir] = [scratch(t), scratch(t)];
  const p1 = await w.project('Healthy'), p2 = await w.project('Silent');
  const lead = await w.person('lead', 'member'); await w.grant(p1, lead, 'editor'); await w.grant(p2, lead, 'editor');
  const asLead = await w.session('lead');
  const healthy = await w.createWorker('Healthy', [p1]), silent = await w.createWorker('Silent', [p2]);
  const a = await w.add(p1, asLead, 'Long job [slow:5000]', { id: healthy.worker.serviceUserId });
  const b = await w.add(p2, asLead, 'Long job without heartbeats [slow:5000]', { id: silent.worker.serviceUserId });
  let skew = 0;
  const clock = (offset: () => number) => ({ wallMs: () => Date.now() + offset(), monoMs: () => Number(process.hrtime.bigint() / 1000n) / 1000,
    sleep: (ms: number, signal?: AbortSignal) => new Promise<void>(resolve => { if (signal?.aborted) return resolve(); const done = () => { clearTimeout(timer); signal?.removeEventListener('abort', done); resolve(); }; const timer = setTimeout(done, ms); signal?.addEventListener('abort', done, { once: true }); }) });
  const one = inProcess(w, healthy.token, healthyDir, { clock: clock(() => skew), heartbeatMs: 400 });
  const two = inProcess(w, silent.token, silentDir, { clock: clock(() => skew), heartbeatMs: 3_600_000, leaseTtlMs: 3_600_000 });
  const runs = Promise.all([one.runtime.run(), two.runtime.run()]);
  // Both leases are made short (3 s) once running. Only heartbeats can keep one alive. Then the wall clock jumps an hour forward.
  await until(async () => (await w.db.query("SELECT 1 FROM hosted_task_leases WHERE ack_id IS NOT NULL AND NOT completed")).rowCount === 2, 10_000, 'both leases accepted');
  await w.db.query("UPDATE hosted_task_leases SET expires_at=clock_timestamp()+interval '3 seconds' WHERE NOT completed");
  skew = 3_600_000;
  await runs;
  assert.equal((await w.task(p1, a.id)).state, 'review', 'heartbeats on the monotonic clock kept the lease alive across a one hour wall-clock jump');
  assert.equal((await w.task(p2, b.id)).state, 'needs-input', 'the control: with no heartbeats the same lease expired and the late result was refused');
  assert.deepEqual((await two.journal.list()).records.map(r => r.phase), ['orphaned-result']);
});

// Spec: MUS-SPEC-13-1224H (docs/spec/clauses/13-muster-server.md#mus-spec-13-1224h)
test('Worker runtime: revoking the credential stops a running ticket; pausing stops it and the worker resumes later', async t => {
  if (skip(t)) return;
  const w = await workspace(t), dir = scratch(t);
  const p = await w.project('Kill switch');
  const lead = await w.person('lead', 'member'); await w.grant(p, lead, 'editor');
  const asLead = await w.session('lead');
  const { token, worker } = await w.createWorker('Doomed', [p]);
  const long = await w.add(p, asLead, 'Long job [slow:20000]', { id: worker.serviceUserId });
  const { runtime, journal, effectsFile } = inProcess(w, token, dir, { heartbeatMs: 200 });
  const run = runtime.run();
  await until(() => effects(effectsFile).has(long.id), 10_000, 'the job to start');
  const at = Date.now();
  await w.call('server.workers.revoke', { id: worker.id }, w.adminSession);
  assert.equal(await run, 'revoked');
  assert.ok(Date.now() - at < 3_000, 'stopped within a heartbeat or two, not at the 20 s the job wanted');
  assert.deepEqual((await journal.list()).records.map(r => [r.phase, /revoked/.test(r.reason ?? '')]), [['abandoned', true]]);
  assert.equal(effects(effectsFile).get(long.id), 1);
  // Its lease would lapse on its own within 30 s. A lapsed, accepted ticket keeps holding one of the project's two dispatch slots until
  // a person sends it back, which is the recovery path the second half of this test needs.
  await expire(w, long.id);
  const stuck = await w.task(p, long.id);
  await w.call('project.tasks.setState', { projectId: p, id: long.id, revision: stuck.revision, state: 'todo', reason: 'Credential revoked while running.', requestId: crypto.randomUUID() }, w.adminSession);
  assert.equal((await w.db.query("SELECT completed FROM hosted_task_leases WHERE task_id=$1", [long.id])).rows[0].completed, true, 'the dead lease is closed');
  // Pause: the running ticket is stopped; the worker keeps polling, and picks work up again after resume.
  // Two slots: the stopped ticket's lease stays live on the server for up to 30 s, and counts against the worker until it lapses.
  const second = await w.createWorker('Pausable', [p], { maxActive: 2 });
  const job = await w.add(p, asLead, 'Another long job [slow:20000]', { id: second.worker.serviceUserId });
  const dir2 = scratch(t);
  const b = inProcess(w, second.token, dir2, { heartbeatMs: 200, idleExit: false });
  const running = b.runtime.run();
  try {
  await until(() => effects(b.effectsFile).has(job.id), 10_000, 'the second job to start');
  await w.call('server.workers.pause', { id: second.worker.id }, w.adminSession);
  await until(async () => (await b.journal.list()).records.some(r => r.phase === 'abandoned'), 5_000, 'the paused run to be abandoned');
  const next = await w.add(p, asLead, 'After the pause', { id: second.worker.serviceUserId });
  await new Promise(r => setTimeout(r, 400));
  assert.equal((await w.task(p, next.id)).state, 'todo', 'nothing is claimed while paused');
  await w.call('server.workers.resume', { id: second.worker.id }, w.adminSession);
  await until(async () => (await w.task(p, next.id)).state === 'review', 15_000, 'work after resume');
  } finally { b.runtime.stop(); await running; }
});

const fullDisk = (fails: (content: string) => boolean, state: { on: boolean }): FsOps => ({ ...realFs, async open(path: any, flags: any, mode: any) {
  const handle = await realFs.open(path, flags, mode);
  if (String(path).endsWith('.tmp')) {
    const write = handle.writeFile.bind(handle);
    (handle as any).writeFile = async (data: any, options: any) => {
      if (state.on && fails(String(data))) throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' });
      return write(data, options);
    };
  }
  return handle;
} }) as FsOps;

// Spec: MUS-SPEC-13-1224I (docs/spec/clauses/13-muster-server.md#mus-spec-13-1224i)
test('Worker runtime: a full disk never runs a ticket without a receipt, never loses a valid receipt, and never re-runs after recovery', async t => {
  if (skip(t)) return;
  const w = await workspace(t), dir = scratch(t);
  const p = await w.project('Disk');
  const lead = await w.person('lead', 'member'); await w.grant(p, lead, 'editor');
  const asLead = await w.session('lead');
  const { token, worker } = await w.createWorker('Disk worker', [p], { maxActive: 2 });
  const owner = { id: worker.serviceUserId };
  const noTemp = async () => assert.deepEqual((await readdir(join(dir, 'journal'))).filter(n => n.endsWith('.tmp')), [], 'no torn temporary files are left behind');

  // 1. The disk fills before the "executing" receipt can be written: the executor must not run.
  const first = await w.add(p, asLead, 'Prüfung Lieferschein 日本語 ✓', owner);
  const state = { on: true };
  const fs1 = fullDisk(content => content.includes('"phase":"executing"'), state);
  const a = inProcess(w, token, dir, { idleExit: false });
  (a as any).runtime = new WorkerRuntime({ transport: new HttpTransport(w.gateway, token), executor: new FakeExecutor(a.effectsFile), journal: new ReceiptJournal(join(dir, 'journal'), fs1),
    workRoot: join(dir, 'work'), maxIdleMs: 100, heartbeatMs: 300 });
  const running1 = a.runtime.run();
  await new Promise(r => setTimeout(r, 1_500));
  a.runtime.stop(); await running1;
  assert.equal(effects(a.effectsFile).size, 0, 'nothing ran without its receipt');
  // A stop that lands while a further claim is in flight leaves that claim's receipt ('claiming'); it is replayed, not lost, on restart.
  const kept = (await a.journal.list()).records.filter(r => r.phase !== 'claiming');
  assert.deepEqual(kept.map(r => r.phase), ['acked'], 'the last valid receipt survived the failed write intact');
  await noTemp();
  // Disk space returns; a restart picks the receipt up and runs the ticket once. The artifact is named from the Unicode title.
  const b = inProcess(w, token, dir, { maxIdleMs: 100 });
  assert.equal(await b.runtime.run(), 'idle');
  assert.equal(effects(b.effectsFile).get(first.id), 1);
  assert.equal((await w.task(p, first.id)).state, 'review');
  assert.equal(readFileSync(join(dir, 'work', first.id, kept[0]!.runId, 'Prüfung Lieferschein 日本語 ✓.txt'), 'utf8'), 'Prüfung Lieferschein 日本語 ✓\n');

  // 2. The disk fills after the ticket ran, before its result could be journaled: the artifact is intact, the state is recoverable,
  //    and a restart treats the outcome as unknown instead of running it again.
  const second = await w.add(p, asLead, 'Second ticket', owner);
  const full = { on: true };
  const log: string[] = [];
  const c = new WorkerRuntime({ transport: new HttpTransport(w.gateway, token), executor: new FakeExecutor(b.effectsFile), workRoot: join(dir, 'work'), maxIdleMs: 100, heartbeatMs: 300,
    journal: new ReceiptJournal(join(dir, 'journal'), fullDisk(content => content.includes('"phase":"executed"'), full)), log: (event, detail) => { if (event === 'journal-failed') log.push(String(detail?.error)); } });
  const running2 = c.run();
  await until(() => log.length >= 4, 15_000, 'the result write to be retried and given up');
  c.stop(); await running2;
  assert.equal(effects(b.effectsFile).get(second.id), 1);
  const stranded = (await b.journal.list()).records;
  assert.deepEqual(stranded.map(r => r.phase), ['executing']);
  assert.equal(readFileSync(join(stranded[0]!.workDir!, 'Second ticket.txt'), 'utf8'), 'Second ticket\n', 'the artifact is valid');
  await noTemp();
  assert.equal((await w.task(p, second.id)).state, 'running', 'the server was never told it was done');
  const d = inProcess(w, token, dir, { maxIdleMs: 100 });
  await d.runtime.run();
  assert.equal(effects(b.effectsFile).get(second.id), 1, 'still exactly one execution after recovery');
  assert.deepEqual((await b.journal.list()).records.map(r => r.phase), ['unknown-outcome']);
  await expire(w, second.id);
  assert.equal((await w.task(p, second.id)).state, 'needs-input');
});

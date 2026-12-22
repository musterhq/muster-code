import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { ReceiptJournal } from '../src/worker/journal.ts';
import { effects, inProcess, scratch, skip, startWorker, until, workspace, type Workspace } from './worker-harness.ts';

const expire = (w: Workspace, taskId: string) => w.db.query("UPDATE hosted_task_leases SET expires_at=clock_timestamp()-interval '1 second' WHERE task_id=$1", [taskId]);
const states = async (w: Workspace, ids: { projectId: string; id: string }[]) => Promise.all(ids.map(async t => (await w.task(t.projectId, t.id)).state));

// Spec: MUS-SPEC-13-WORKER2 (docs/spec/clauses/13-muster-server.md#mus-spec-13-worker2)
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

// Spec: MUS-SPEC-13-WORKER2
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

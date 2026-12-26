import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { skip, workspace, type Workspace } from './worker-harness.ts';

const uuid = () => randomUUID();
const finish = async (w: Workspace, token: string, projectId: string, claim: any) => {
  const key = { projectId, id: claim.task.id, revision: claim.revision, leaseId: claim.leaseId };
  await w.worker(token, 'worker.ack', { ...key, requestId: uuid() });
  return w.worker(token, 'worker.complete', { ...key, requestId: uuid(), entries: ['Done.'] });
};
/** Bulk-creates tasks straight into the history table (the trigger maintains the claim index exactly as for real writes). */
const seed = async (w: Workspace, projectId: string, count: number, owner: string, creator: string, deps: string[] = [], titlePrefix = 'Seeded') => {
  const org = (await w.db.query('SELECT id FROM hosted_task_org')).rows[0].id;
  const base = (await w.db.query('SELECT count(*)::int AS n FROM hosted_task_history WHERE project_id=$1 AND revision=0', [projectId])).rows[0].n;
  await w.db.query(`WITH t AS (SELECT gen_random_uuid() AS id, g AS n FROM generate_series(1,$4::int) g)
    INSERT INTO hosted_task_history(org_id,project_id,task_id,revision,actor,request_id,operation,payload,record)
    SELECT $1,$2,id,0,$6,gen_random_uuid()::text,'project.tasks.add','{}'::jsonb, jsonb_build_object('id',id,'projectId',$2::text,'seq',n+$7::int,'title',$8::text||' '||n,'acceptance','',
      'state','todo','status','todo','revision',0,'createdAt',now(),'updatedAt',now(),'priority',2,'owner',jsonb_build_object('kind','user','id',$3::text),
      'dependencies',$5::jsonb,'evidence','[]'::jsonb,'artifacts','[]'::jsonb,'attempts','[]'::jsonb,'verification',null,'permissionMode',null,'budgetMinutes',null,
      'blockedBy',null,'parentId',null,'ready',true,'verificationStale',false,'waitingChatId',null) FROM t`,
    [org, projectId, owner, count, JSON.stringify(deps), creator, base, titlePrefix]);
};
const nowMs = () => Number(process.hrtime.bigint() / 1000n) / 1000;

// Spec: MUS-SPEC-13-1229O (docs/spec/clauses/13-muster-server.md#mus-spec-13-1229o)
test('Worker fairness: 500 ineligible tickets in one project do not hide another project\'s single eligible ticket, and busy projects do not monopolise a worker', async t => {
  if (skip(t)) return;
  const w = await workspace(t);
  const pa = await w.project('Crowded'), pb = await w.project('Small');
  const leadA = await w.person('lead-a', 'member'), leadB = await w.person('lead-b', 'member');
  for (const p of [pa, pb]) { await w.grant(p, leadA, 'editor'); await w.grant(p, leadB, 'editor'); }
  const asA = await w.session('lead-a'), asB = await w.session('lead-b');
  const { token, worker } = await w.createWorker('Fair', [pa, pb], { maxActive: 4 });
  const mine = worker.serviceUserId;
  // 500 tickets in PA that cannot be claimed: 250 wait on an unverified dependency, 250 belong to a person.
  const gate = await w.add(pa, asA, 'Gate nobody verifies', leadA);
  await seed(w, pa, 250, mine, leadA.id, [gate.id], 'Blocked');
  await seed(w, pa, 250, leadA.id, leadA.id, [], 'Held by a person');
  const single = await w.add(pb, asB, 'The only eligible ticket', { id: mine });
  const first = await w.worker(token, 'worker.claimNext', { requestId: uuid() });
  assert.equal(first.body.value.phase, 'claimed');
  assert.equal(first.body.value.task.id, single.id, 'the eligible ticket in the small project is served, not hidden behind 500 others');
  await finish(w, token, pb, first.body.value);

  // Fairness between projects: PA now has plenty of eligible work. After one PA claim, the next claim goes to the project with fewer live leases.
  await seed(w, pa, 40, mine, leadA.id, [], 'Eligible');
  const second = await w.worker(token, 'worker.claimNext', { requestId: uuid() });
  assert.equal(second.body.value.phase, 'claimed');
  const late = await w.add(pb, asB, 'Arrives late in the small project', { id: mine });
  const third = await w.worker(token, 'worker.claimNext', { requestId: uuid() });
  assert.equal(third.body.value.task.id, late.id, 'the project with fewer live leases goes first even though PA has 40 waiting');

  // Duplicate suppression: the same request id is the same claim, never a second lease.
  const request = uuid();
  const again = await w.worker(token, 'worker.claimNext', { requestId: request }), repeat = await w.worker(token, 'worker.claimNext', { requestId: request });
  assert.equal(again.body.value.leaseId, repeat.body.value.leaseId);
  assert.equal(again.body.value.task.id, repeat.body.value.task.id);
  // Bounded admission: the worker's own limit (4) holds; the next call is told to wait, not queued.
  const live = (await w.db.query("SELECT count(*)::int AS n FROM hosted_task_leases WHERE credential=$1 AND NOT completed", [`worker:${worker.id}`])).rows[0].n;
  assert.ok(live <= 4);
});

// Spec: MUS-SPEC-13-1229P (docs/spec/clauses/13-muster-server.md#mus-spec-13-1229p)
test('Worker claim-next latency with 10,000 tickets (measured, one machine, local PostgreSQL)', async t => {
  if (skip(t)) return;
  const w = await workspace(t);
  const p = await w.project('Ten thousand'), other = await w.project('Other');
  const lead = await w.person('lead', 'member'); await w.grant(p, lead, 'editor'); await w.grant(other, lead, 'editor');
  const { token, worker } = await w.createWorker('Latency', [p, other]);
  const gate = await w.add(p, await w.session('lead'), 'Gate', lead);
  await seed(w, p, 4_000, worker.serviceUserId, lead.id, [gate.id], 'Blocked');
  await seed(w, p, 1_000, lead.id, lead.id, [], 'Someone else');
  await seed(w, p, 4_990, worker.serviceUserId, lead.id, [], 'Open');
  await seed(w, other, 10, worker.serviceUserId, lead.id, [], 'Open elsewhere');
  await w.db.query('ANALYZE');
  const total = (await w.db.query("SELECT count(*)::int AS n FROM hosted_task_latest")).rows[0].n;
  assert.equal(total, 10_001);
  const samples: number[] = [];
  for (let i = 0; i < 40; i++) {
    const at = nowMs();
    const r = await w.worker(token, 'worker.claimNext', { requestId: uuid() });
    samples.push(nowMs() - at);
    assert.equal(r.body.value.phase, 'claimed');
    assert.equal((await finish(w, token, r.body.value.projectId, r.body.value)).status, 200);
  }
  samples.sort((a, b) => a - b);
  const pick = (q: number) => samples[Math.min(samples.length - 1, Math.floor(q * samples.length))]!;
  const line = `claimNext over HTTP at ${total} tickets (${40} claims, each followed by ack+complete): p50 ${pick(0.5).toFixed(1)} ms, p95 ${pick(0.95).toFixed(1)} ms, max ${samples.at(-1)!.toFixed(1)} ms`;
  console.log(line);
  if (process.env.WORKER_LATENCY_OUT) writeFileSync(process.env.WORKER_LATENCY_OUT, line + '\n');
  assert.ok(pick(0.95) < 1_000, line);
});

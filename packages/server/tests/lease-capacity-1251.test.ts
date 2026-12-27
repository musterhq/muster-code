import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { skip, workspace } from './worker-harness.ts';

// Hosted tickets on PostgreSQL: a project runs at most two leases at once. A lease that has run out holds no slot, accepted or not.
// A real temporary cluster and the real dispatch code; leases are aged with SQL, never by waiting 30 seconds.

const uuid = () => randomUUID();
type Harness = Awaited<ReturnType<typeof workspace>>;

async function setup(t: Parameters<typeof workspace>[0]) {
  const w = await workspace(t);
  const projectId = await w.project();
  const lead = await w.person('lead', 'member');
  await w.grant(projectId, lead, 'editor');
  const asLead = await w.session('lead');
  const ticket = (title: string) => w.add(projectId, w.adminSession, title, lead);
  const dispatch = (id: string, action: string, extra: object = {}) =>
    w.call('project.tasks.dispatch', { projectId, id, revision: 0, action, requestId: uuid(), ...extra }, asLead) as Promise<{ phase: string; leaseId: string; revision: number }>;
  const refused = (p: Promise<unknown>) => p.then(() => 'ok', e => `${(e as { status?: number }).status}:${(e as Error).message}`);
  const accept = async (id: string) => {
    const lease = await dispatch(id, 'claim');
    await dispatch(id, 'ack', { revision: lease.revision, leaseId: lease.leaseId });
    return { id, revision: lease.revision, leaseId: lease.leaseId };
  };
  // The agent went silent: its lease ran out. Nothing else about the row changes.
  const expire = (id: string) => w.db.query(`UPDATE hosted_task_leases SET expires_at=clock_timestamp()-interval '1 second' WHERE task_id=$1`, [id]);
  return { w: w as Harness, projectId, ticket, dispatch, refused, accept, expire };
}

// Spec: MUS-SPEC-13-1251A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1251a)
test('two accepted leases that have expired no longer hold the project: a third ticket can be claimed', async t => {
  if (skip(t)) return;
  const { w, projectId, ticket, dispatch, refused, accept, expire } = await setup(t);
  const x = await ticket('X'), y = await ticket('Y'), z = await ticket('Z');
  const dx = await accept(x.id), dy = await accept(y.id);
  assert.match(await refused(dispatch(z.id, 'claim')), /Project dispatch capacity reached/, 'two live accepted leases fill the project');

  await expire(x.id); await expire(y.id);

  assert.equal((await w.task(projectId, x.id)).state, 'needs-input', 'the board still shows the silent ticket as needing a person');
  assert.equal((await w.task(projectId, y.id)).state, 'needs-input');
  const third = await dispatch(z.id, 'claim');
  assert.equal(third.phase, 'claimed', 'the third ticket dispatches');
  // The dead agents cannot come back: their lease is over, and nothing about it was revived by the new claim.
  for (const d of [dx, dy]) {
    assert.match(await refused(dispatch(d.id, 'heartbeat', d)), /Lease expired/);
    assert.match(await refused(dispatch(d.id, 'complete', { ...d, entries: [] })), /Lease expired/);
  }
  assert.equal((await w.task(projectId, x.id)).state, 'needs-input', 'a late heartbeat did not revive the ticket');
  // A person can still send a dead ticket back and run it again.
  const reopened = await w.call('project.tasks.setState', { projectId, id: x.id, revision: (await w.task(projectId, x.id)).revision, state: 'todo', reason: 'agent died', requestId: uuid() }, w.adminSession);
  assert.ok(reopened);
});

// Spec: MUS-SPEC-13-1251B (docs/spec/clauses/13-muster-server.md#mus-spec-13-1251b)
test('a live lease still holds its slot: capacity is two at a time, counting only leases that have not run out', async t => {
  if (skip(t)) return;
  const { ticket, dispatch, refused, accept, expire } = await setup(t);
  const a = await ticket('A'), b = await ticket('B'), c = await ticket('C'), d = await ticket('D');
  await accept(a.id); await accept(b.id);
  assert.match(await refused(dispatch(c.id, 'claim')), /409:Project dispatch capacity reached/, 'two live accepted leases fill the project');

  await expire(a.id);                      // one dies, one lives
  const third = await dispatch(c.id, 'claim');
  assert.equal(third.phase, 'claimed', 'the dead lease freed one slot');
  assert.match(await refused(dispatch(d.id, 'claim')), /409:Project dispatch capacity reached/, 'the live accepted lease and the new claim fill the project again');

  await expire(c.id);                      // an unaccepted claim that ran out frees its slot too (unchanged behaviour)
  assert.equal((await dispatch(d.id, 'claim')).phase, 'claimed');
});

// Spec: MUS-SPEC-13-1251C (docs/spec/clauses/13-muster-server.md#mus-spec-13-1251c)
test('three silent accepted tickets no longer stop a requester\'s next ticket from being dispatched to a worker', async t => {
  if (skip(t)) return;
  const w = await workspace(t);
  const projectId = await w.project();
  const { token, worker } = await w.createWorker('Dead and alive', [projectId], { maxActive: 4 });
  const owner = { id: worker.serviceUserId };
  const dead: string[] = [];
  for (const title of ['T1', 'T2', 'T3']) {
    const task = await w.add(projectId, w.adminSession, title, owner);
    const claimed = (await w.worker(token, 'worker.claimNext', { requestId: uuid() })).body.value;
    assert.equal(claimed.task.id, task.id, `${title} is dispatched`);
    assert.equal((await w.worker(token, 'worker.ack', { projectId, id: task.id, revision: claimed.revision, leaseId: claimed.leaseId, requestId: uuid() })).status, 200);
    // The agent dies: its lease runs out. Then the next ticket arrives.
    await w.db.query(`UPDATE hosted_task_leases SET expires_at=clock_timestamp()-interval '1 second' WHERE task_id=$1`, [task.id]);
    dead.push(task.id);
  }
  const next = await w.add(projectId, w.adminSession, 'T4', owner);
  const claim = (await w.worker(token, 'worker.claimNext', { requestId: uuid() })).body.value;
  assert.equal(claim.phase, 'claimed', `T4 is dispatched; got ${JSON.stringify(claim)}`);
  assert.equal(claim.task.id, next.id);
  for (const id of dead) assert.equal((await w.task(projectId, id)).state, 'needs-input', 'the silent tickets still wait for a person');
});

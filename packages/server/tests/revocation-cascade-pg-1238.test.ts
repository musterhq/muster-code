import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { dispatch, type RpcContext } from '../src/rpc.ts';
import { RemovalCascade } from '../src/removal.ts';
import { skip, workspace } from './worker-harness.ts';

// Hosted tickets on PostgreSQL: what a removed person holds (leases, workers they registered, tickets still assigned) stops at once.
// A real temporary cluster and the real worker gateway; the agent runtime is a stub.

const uuid = () => randomUUID();

async function setup(t: Parameters<typeof workspace>[0]) {
  const w = await workspace(t);
  // The same wiring the server does: the removal hook runs inside the one removal, and its result lands in the one audit entry.
  const cascade = new RemovalCascade({ store: w.store, registry: () => null, audit: w.audit });
  w.accounts.onRemoval(id => cascade.removed(id));
  const projectId = await w.project();
  // The harness's own context has no cascade; this is the server's: same dispatch, with the removal wired in.
  const runtime = { running: true, async invoke() { return { ok: true }; }, snapshot: async () => ({ projects: [], folders: [], chats: [], version: 1 }) };
  const asServer = (command: string, input: object) => dispatch({ store: w.store, runtime, audit: w.audit, accounts: w.accounts, removal: cascade, bumpAccess() {} } as unknown as RpcContext, w.adminSession, command, input);
  return { w, cascade, projectId, asServer };
}
const claim = async (w: Awaited<ReturnType<typeof workspace>>, projectId: string, who: Awaited<ReturnType<typeof workspace>>['adminSession'], taskId: string) => {
  const lease = await w.call('project.tasks.dispatch', { projectId, id: taskId, revision: 0, action: 'claim', requestId: uuid() }, who) as { leaseId: string; revision: number };
  return { projectId, id: taskId, revision: lease.revision, leaseId: lease.leaseId };
};

// Spec: MUS-SPEC-13-1238G (docs/spec/clauses/13-muster-server.md#mus-spec-13-1238g)
test('removing a person releases the leases they hold at once, lists the tickets still assigned to them, and the ticket can be reopened', async t => {
  if (skip(t)) return;
  const { w, projectId } = await setup(t);
  const lead = await w.person('lead', 'member');
  await w.grant(projectId, lead, 'editor');
  const asLead = await w.session('lead');
  const held = await w.add(projectId, w.adminSession, 'In progress with lead', lead);
  const waiting = await w.add(projectId, w.adminSession, 'Not started, lead owns it', lead);
  const key = await claim(w, projectId, asLead, held.id);
  assert.equal((await w.call('project.tasks.dispatch', { ...key, action: 'ack', requestId: uuid() }, asLead) as { phase: string }).phase, 'accepted');

  await w.accounts.revokeUser(w.admin, lead.id);

  const lease = (await w.db.query('SELECT expires_at<=clock_timestamp() AS over,completed FROM hosted_task_leases WHERE task_id=$1', [held.id])).rows[0];
  assert.equal(lease.over, true, 'the lease ended with the removal, not at its own expiry');
  const entries = (await w.store.listAudit(100)).filter(e => e.action === 'auth.access.revoked' && e.target === `user:${lead.id}`);
  assert.equal(entries.length, 1, 'one audit entry');
  const detail = entries[0]!.detail as { leasesReleased?: number; ticketsStillAssigned?: Array<{ taskId: string }> };
  assert.equal(detail.leasesReleased, 1);
  assert.deepEqual(detail.ticketsStillAssigned!.map(x => x.taskId).sort(), [held.id, waiting.id].sort(), 'the audit entry names the tickets an administrator must reassign');
  assert.equal((await w.task(projectId, held.id)).state, 'needs-input', 'the ticket shows as waiting, so an administrator can reopen it');
  // The person themselves can do nothing more with that lease: their session is gone.
  await assert.rejects(w.call('project.tasks.dispatch', { ...key, action: 'heartbeat', requestId: uuid() }, asLead));
  // Removing again changes nothing.
  await w.accounts.revokeUser(w.admin, lead.id);
  assert.equal((await w.store.listAudit(100)).filter(e => e.action === 'auth.access.revoked' && e.target === `user:${lead.id}`).length, 1);
});

// Spec: MUS-SPEC-13-1238H (docs/spec/clauses/13-muster-server.md#mus-spec-13-1238h)
test('workers a removed administrator registered stop working at once, with the leases they hold; other administrators\' workers keep going', async t => {
  if (skip(t)) return;
  const { w, projectId } = await setup(t);
  const boss = await w.person('boss', 'admin');
  const asBoss = await w.session('boss');
  const mine = await w.call('server.workers.create', { name: 'boss-worker', projectIds: [projectId] }, asBoss) as { token: string; worker: { id: string; serviceUserId: string } };
  const ours = await w.createWorker('owner-worker', [projectId]);
  const job = await w.add(projectId, w.adminSession, 'Check the delivery note', { id: mine.worker.serviceUserId });
  const other = await w.add(projectId, w.adminSession, 'Other worker task', { id: ours.worker.serviceUserId });
  const first = await w.worker(mine.token, 'worker.claimNext', { requestId: uuid() });
  assert.equal(first.body.value.task.id, job.id);
  assert.equal((await w.worker(ours.token, 'worker.claimNext', { requestId: uuid() })).body.value.task.id, other.id);

  await w.accounts.revokeUser(w.admin, boss.id);

  const key = { projectId, id: job.id, revision: first.body.value.revision, leaseId: first.body.value.leaseId };
  for (const command of ['worker.me', 'worker.claimNext', 'worker.ack', 'worker.heartbeat', 'worker.complete'])
    assert.equal((await w.worker(mine.token, command, { ...key, requestId: uuid() })).status, 401, `${command} is refused for a worker the removed person registered`);
  const row = (await w.db.query('SELECT revoked_at FROM hosted_workers WHERE id=$1', [mine.worker.id])).rows[0];
  assert.ok(row.revoked_at, 'the worker row is revoked');
  const lease = (await w.db.query('SELECT expires_at<=clock_timestamp() AS over FROM hosted_task_leases WHERE task_id=$1', [job.id])).rows[0];
  assert.equal(lease.over, true, 'its lease ended too');
  assert.equal((await w.worker(ours.token, 'worker.me', {})).status, 200, 'another administrator\'s worker is untouched');
  const detail = (await w.store.listAudit(100)).find(e => e.action === 'auth.access.revoked' && e.target === `user:${boss.id}`)!.detail as { workersRevoked?: string[]; leasesReleased?: number };
  assert.deepEqual(detail.workersRevoked, [mine.worker.id]);
  assert.equal(detail.leasesReleased, 1);
});

// Spec: MUS-SPEC-13-1238I (docs/spec/clauses/13-muster-server.md#mus-spec-13-1238i)
test('removing a person from one project ends their leases there only, and a removed person probing a ticket gets the answer a stranger gets', async t => {
  if (skip(t)) return;
  const { w, projectId, asServer } = await setup(t);
  const other = await w.project('Other');
  const lead = await w.person('lead', 'member');
  await w.grant(projectId, lead, 'editor'); await w.grant(other, lead, 'editor');
  const asLead = await w.session('lead');
  const here = await w.add(projectId, w.adminSession, 'Here', lead), there = await w.add(other, w.adminSession, 'There', lead);
  await claim(w, projectId, asLead, here.id); await claim(w, other, asLead, there.id);

  await asServer('server.access.remove', { projectId, userId: lead.id });

  const over = async (id: string) => (await w.db.query('SELECT expires_at<=clock_timestamp() AS over FROM hosted_task_leases WHERE task_id=$1', [id])).rows[0].over;
  assert.equal(await over(here.id), true, 'the lease in the removed project ended');
  assert.equal(await over(there.id), false, 'the lease in the other project is untouched');
  const entry = (await w.store.listAudit(100)).find(e => e.action === 'access.project.revoked')!.detail as { leasesReleased?: number };
  assert.equal(entry.leasesReleased, 1);
  // Same refusal for a ticket that exists and one that never did.
  const probe = async (id: string) => w.call('project.tasks.get', { projectId, id }, asLead).then(() => 'ok', e => `${(e as { status?: number }).status}:${(e as Error).message}`);
  assert.equal(await probe(here.id), await probe(uuid()), 'no hint whether the id exists');
  assert.notEqual(await probe(uuid()), 'ok');
});

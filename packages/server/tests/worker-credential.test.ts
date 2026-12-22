import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { skip, workspace, cluster } from './worker-harness.ts';

const uuid = () => randomUUID();

// Spec: MUS-SPEC-13-1224A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1224a)
test('Worker credential: only an administrator makes one; the token is shown once and only its hash is stored', async t => {
  if (skip(t)) return;
  const w = await workspace(t);
  const projectId = await w.project();
  const member = await w.person('lead', 'member');
  const asMember = await w.session('lead');
  await assert.rejects(w.call('server.workers.create', { name: 'x', projectIds: [projectId] }, asMember), /Only owners and admins/);
  const { token, worker } = await w.createWorker('Doc checker', [projectId]);
  assert.match(token, /^mw_/);
  const stored = (await w.db.query('SELECT credential_hash,prefix FROM hosted_workers')).rows[0];
  assert.notEqual(stored.credential_hash, token);
  assert.ok(!JSON.stringify(await w.call('server.workers.list', {}, w.adminSession)).includes(token.slice(12)));
  assert.equal(worker.serviceUsername.startsWith('worker-'), true);
  // The service account can neither sign in nor hold an API token, and the worker token is not a person's token.
  await assert.rejects(w.accounts.createToken(w.admin, { userId: worker.serviceUserId }), /Worker accounts cannot have API tokens/);
  assert.equal(await w.accounts.authenticateToken(token), null);
  await assert.rejects(w.accounts.login(worker.serviceUsername, 'anything-at-all-1234'), /Wrong username or password/);
  void member;
});

// Spec: MUS-SPEC-13-1224B (docs/spec/clauses/13-muster-server.md#mus-spec-13-1224b)
test('Worker credential: runs claim, ack, heartbeat and complete on its own task and can never review, verify or act as admin', async t => {
  if (skip(t)) return;
  const w = await workspace(t);
  const projectId = await w.project(), otherProject = await w.project('Other');
  const lead = await w.person('lead', 'member');
  await w.grant(projectId, lead, 'editor'); await w.grant(otherProject, lead, 'editor');
  const asLead = await w.session('lead');
  const { token, worker } = await w.createWorker('Doc checker', [projectId]);
  const mine = await w.add(projectId, asLead, 'Check the delivery note', { id: worker.serviceUserId });
  const notMine = await w.add(projectId, asLead, 'A person owns this', lead);
  await w.grant(otherProject, { id: worker.serviceUserId }, 'editor'); // access alone is not scope: the worker row decides
  const elsewhere = await w.add(otherProject, asLead, 'Other project', { id: worker.serviceUserId });

  const next = await w.worker(token, 'worker.claimNext', { requestId: uuid() });
  assert.equal(next.status, 200); assert.equal(next.body.value.phase, 'claimed');
  assert.equal(next.body.value.task.id, mine.id, 'only its own task in its own project is offered');
  const key = { projectId, id: mine.id, revision: next.body.value.revision, leaseId: next.body.value.leaseId };
  assert.equal((await w.worker(token, 'worker.ack', { ...key, requestId: uuid() })).body.value.phase, 'accepted');
  assert.equal((await w.worker(token, 'worker.heartbeat', { ...key, requestId: uuid() })).status, 200);

  // Everything outside the four lease operations is refused, by name and by direct call.
  for (const command of ['project.tasks.verify', 'project.tasks.setState', 'project.tasks.add', 'project.tasks.list', 'server.workers.list', 'worker.verify'])
    assert.equal((await w.worker(token, command, { projectId, id: mine.id, revision: 1, requestId: uuid() })).status, 403, command);
  const principal = (await w.store.hostedWorkers!.authenticate(token))!;
  for (const command of ['project.tasks.verify', 'project.tasks.setState', 'project.tasks.add', 'project.tasks.list', 'project.activity.list', 'project.work'])
    await assert.rejects(w.store.hostedTasks!.run(projectId, principal, command, { projectId, id: mine.id, revision: 1, requestId: uuid(), kind: 'review', notes: 'ok' }), /Workers may only|only read tasks/);

  // Another project, another person's task, and a worker that tries to name its own actor or owner.
  assert.equal((await w.worker(token, 'worker.ack', { projectId: otherProject, id: elsewhere.id, revision: 0, leaseId: uuid(), requestId: uuid() })).status, 403);
  await assert.rejects(w.store.hostedTasks!.run(projectId, principal, 'project.tasks.dispatch', { projectId, id: notMine.id, revision: 0, action: 'claim', requestId: uuid() }), /Only the assignee/);
  const forged = await w.worker(token, 'worker.complete', { ...key, requestId: uuid(), entries: ['x'], actor: lead.id, owner: { kind: 'user', id: lead.id } });
  assert.equal(forged.status, 400);

  const done = await w.worker(token, 'worker.complete', { ...key, requestId: uuid(), entries: ['Checked the delivery note: 46 received, 4 outstanding.'] });
  assert.equal(done.status, 200); assert.equal(done.body.value.task.state, 'review');
  // The worker never saw the other tickets.
  assert.equal((await w.task(projectId, notMine.id)).state, 'todo');
  assert.equal((await w.task(otherProject, elsewhere.id)).state, 'todo');
});

// Spec: MUS-SPEC-13-1224C (docs/spec/clauses/13-muster-server.md#mus-spec-13-1224c)
test('Worker credential: a forged owner name never claims; a name is not an identity', async t => {
  if (skip(t)) return;
  const w = await workspace(t);
  const projectId = await w.project();
  const lead = await w.person('lead', 'member'); await w.grant(projectId, lead, 'editor');
  const asLead = await w.session('lead');
  const { token } = await w.createWorker('Doc checker', [projectId]);
  // A person who signs up with the worker's display name does not become that worker.
  const impostor = await w.person('doc-checker', 'member'); await w.grant(projectId, impostor, 'editor');
  await w.db.query("UPDATE users SET display_name='Doc checker' WHERE id=$1", [impostor.id]);
  await w.add(projectId, asLead, 'Owned by the lookalike', impostor);
  const next = await w.worker(token, 'worker.claimNext', { requestId: uuid() });
  assert.equal(next.body.value.phase, 'idle');
  assert.equal(next.body.value.reason, 'empty');
});

// Spec: MUS-SPEC-13-1224D (docs/spec/clauses/13-muster-server.md#mus-spec-13-1224d)
test('Worker credential: expired, revoked, paused and wrong-tenant credentials are refused, including in the middle of a run', async t => {
  if (skip(t)) return;
  const shared = cluster(t);
  const w = await workspace(t, shared), other = await workspace(t, shared, 'tenant_two');
  const projectId = await w.project();
  const lead = await w.person('lead', 'member'); await w.grant(projectId, lead, 'editor');
  const asLead = await w.session('lead');
  const make = async (name: string) => {
    // One project per worker: a project allows two live leases at a time.
    const projectId = await w.project(name); await w.grant(projectId, lead, 'editor');
    const made = await w.createWorker(name, [projectId]);
    const ticket = await w.add(projectId, asLead, `Task for ${name}`, { id: made.worker.serviceUserId });
    const claim = (await w.worker(made.token, 'worker.claimNext', { requestId: uuid() })).body.value;
    assert.equal(claim.task?.id, ticket.id, JSON.stringify(claim));
    const key = { projectId, id: ticket.id, revision: claim.revision, leaseId: claim.leaseId };
    assert.equal((await w.worker(made.token, 'worker.ack', { ...key, requestId: uuid() })).status, 200);
    return { ...made, key };
  };
  // Expired in the middle of a run.
  const a = await make('expiring');
  await w.db.query("UPDATE hosted_workers SET expires_at=clock_timestamp()-interval '1 second' WHERE id=$1", [a.worker.id]);
  assert.equal((await w.worker(a.token, 'worker.heartbeat', { ...a.key, requestId: uuid() })).status, 401);
  assert.equal((await w.worker(a.token, 'worker.complete', { ...a.key, requestId: uuid(), entries: ['done'] })).status, 401);
  // Revoked in the middle of a run: the next call fails, and the service account is closed too.
  const b = await make('revoked');
  assert.equal((await w.worker(b.token, 'worker.heartbeat', { ...b.key, requestId: uuid() })).status, 200);
  await w.call('server.workers.revoke', { id: b.worker.id }, w.adminSession);
  assert.equal((await w.worker(b.token, 'worker.heartbeat', { ...b.key, requestId: uuid() })).status, 401);
  assert.equal((await w.store.userById(b.worker.serviceUserId))!.status, 'revoked');
  // Paused is the soft kill switch: nothing moves until it is resumed, then the same lease continues.
  const c = await make('paused');
  await w.call('server.workers.pause', { id: c.worker.id }, w.adminSession);
  for (const command of ['worker.heartbeat', 'worker.complete']) {
    const r = await w.worker(c.token, command, { ...c.key, requestId: uuid(), entries: ['done'] });
    assert.equal(r.status, 409); assert.equal(r.body.code, 'paused');
  }
  assert.equal((await w.worker(c.token, 'worker.claimNext', { requestId: uuid() })).body.code, 'paused');
  await w.call('server.workers.resume', { id: c.worker.id }, w.adminSession);
  assert.equal((await w.worker(c.token, 'worker.heartbeat', { ...c.key, requestId: uuid() })).status, 200);
  // A credential made for another server database (tenant) is unknown here, even with the same project id.
  const foreign = await other.createWorker('foreign', [await other.project()]);
  assert.equal((await w.worker(foreign.token, 'worker.me')).status, 401);
  assert.equal((await w.worker('mw_' + 'a'.repeat(43), 'worker.me')).status, 401);
  assert.equal((await w.worker(c.token, 'worker.me')).body.value.projectIds[0], c.key.projectId);
  // No project outside the creation scope can be added by a later request, and creation needs PostgreSQL-enrolled projects.
  await assert.rejects(w.call('server.workers.create', { name: 'x', projectIds: ['not-a-project'] }, w.adminSession), /PostgreSQL task storage/);
});

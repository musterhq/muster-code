import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { test } from 'node:test';
import type { ProjectTaskView, ProjectWorkState, RunControlResult } from '../../agent-app/src/shared/domains/projects-protocol.ts';
import { taskSchema } from '../src/store/hosted-tasks.ts';
import { cluster, effects, scratch, skip, startWorker, until, workspace } from './worker-harness.ts';

// Where a hosted project's work runs: office computers (location 'local') or cloud computers, chosen per project as local-only, hybrid
// (office first, the cloud only when no office computer is online) or cloud-only. A real temporary PostgreSQL cluster, the real RPC dispatch,
// the real worker gateway and, for the routing itself, two real worker processes: one office computer and one cloud computer.

const uuid = () => randomUUID();
const handlers = { 'project.team.settings': () => ({ monthlyBudgetUsd: null }) };
const refused = async (promise: Promise<unknown>, status = 403) => assert.rejects(promise, (e: any) => e?.status === status, `expected a ${status} refusal`);
type Route = 'local-only' | 'hybrid' | 'cloud-only';

async function setup(t: Parameters<typeof workspace>[0], route?: Route) {
  const w = await workspace(t, cluster(t), 'postgres', handlers);
  const projectId = await w.project('Month-end close');
  const office = await w.createWorker('office-mac-1', [projectId], { maxActive: 1, synthetic: true, location: 'local' });
  const cloud = await w.createWorker('cloud-runner-1', [projectId], { maxActive: 1, synthetic: true, location: 'cloud' });
  const setRoute = (to: string, who = w.adminSession, requestId = uuid()) => w.call('project.tasks.route', { projectId, route: to, requestId }, who) as Promise<RunControlResult>;
  if (route) await setRoute(route);
  const add = (title: string, owner: { worker: { serviceUserId: string } }) =>
    w.call('project.tasks.add', { projectId, title, acceptance: '', dependencies: [], owner: { kind: 'user', id: owner.worker.serviceUserId }, requestId: uuid() }, w.adminSession) as Promise<ProjectTaskView>;
  const work = () => w.call('project.work', { projectId, activityLimit: 200 }, w.adminSession) as Promise<ProjectWorkState>;
  const lines = async () => (await work()).activity.items.map(a => a.summary);
  const state = async (id: string) => (await work()).tasks.items.find(x => x.id === id)!;
  /** One run of a real worker process until it has nothing left to do (it exits when idle). */
  const run = async (who: { token: string }, dir: string) => {
    const child = startWorker(t, w.gateway, who.token, { stateDir: dir, effectsFile: join(dir, 'effects.log'), maxIdleMs: 400, heartbeatMs: 500 });
    const exit = await child.exited;
    assert.equal(exit.code, 0, child.output());
    return effects(join(dir, 'effects.log'));
  };
  const held = async (who: { worker: { id: string } }) => (await w.db.query('SELECT count(*)::int AS n FROM hosted_task_leases WHERE credential=$1', [`worker:${who.worker.id}`])).rows[0].n as number;
  const claimNext = async (who: { token: string }) => (await w.worker(who.token, 'worker.claimNext', { requestId: uuid() })).body.value as { phase: string };
  return { w, projectId, office, cloud, setRoute, add, work, lines, state, run, held, claimNext };
}

// Spec: MUS-SPEC-13-1450A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1450a)
test("A worker's location is set when it is created, stored and listed, and the migration reads every existing worker as an office computer and every existing project as hybrid", async t => {
  if (skip(t)) return;
  const s = await setup(t);
  const { w, projectId } = s;
  const plain = await w.createWorker('office-mac-2', [projectId]);
  assert.equal((plain.worker as { location?: string }).location, 'local', 'no location means an office computer');
  assert.equal((s.office.worker as { location?: string }).location, 'local');
  assert.equal((s.cloud.worker as { location?: string }).location, 'cloud');
  await refused(w.createWorker('moon-base', [projectId], { location: 'moon' }), 400);
  const list = await w.call('server.workers.list', {}, w.adminSession) as { name: string; location: string }[];
  assert.deepEqual(list.map(x => [x.name, x.location]), [['office-mac-1', 'local'], ['cloud-runner-1', 'cloud'], ['office-mac-2', 'local']], 'nothing was created for the refused one');
  const cap = (await s.work()).capacity!;
  assert.equal(cap.route, 'hybrid', 'a new project is hybrid');
  assert.deepEqual(cap.workers.map(x => [x.name, x.location]), [['cloud-runner-1', 'cloud'], ['office-mac-1', 'local'], ['office-mac-2', 'local']]);

  // A database from before this change: the columns do not exist. Running the schema adds them, and every row reads as before.
  await w.db.query('ALTER TABLE hosted_workers DROP COLUMN location; ALTER TABLE hosted_task_projects DROP COLUMN route');
  await w.db.query(taskSchema);
  assert.deepEqual((await w.db.query('SELECT DISTINCT location FROM hosted_workers')).rows, [{ location: 'local' }], 'every existing worker is an office computer');
  assert.deepEqual((await w.db.query('SELECT DISTINCT route FROM hosted_task_projects')).rows, [{ route: 'hybrid' }], 'every existing project is hybrid');
  await w.db.query(taskSchema);
  await assert.rejects(w.db.query("UPDATE hosted_workers SET location='moon'"), /check/i, 'the location check is in place after the migration');
  await assert.rejects(w.db.query("UPDATE hosted_task_projects SET route='anywhere'"), /check/i, 'and the route check');
});

// Spec: MUS-SPEC-13-1450B (docs/spec/clauses/13-muster-server.md#mus-spec-13-1450b)
test('A local-only project never goes to a cloud computer: while no office computer is online its tickets wait and the dashboard says why, and an office computer then runs them all', async t => {
  if (skip(t)) return;
  const s = await setup(t, 'local-only');
  const mine = await s.add('Reconcile the bank account', s.office), theirs = await s.add('Match supplier invoices 50/46', s.cloud);
  assert.equal((await s.claimNext(s.cloud)).phase, 'idle', 'a cloud computer may not claim here, even its own ticket');
  assert.equal((await s.run(s.cloud, scratch(t, 'cloud'))).size, 0, 'the cloud process ran nothing');
  assert.equal(await s.held(s.cloud), 0, 'and never held a lease');
  const cap = (await s.work()).capacity!;
  assert.equal(cap.route, 'local-only');
  assert.equal(cap.waiting, 2);
  assert.equal(cap.waitingFor, 'local-machine', 'the dashboard says it waits for an office computer');
  const ran = await s.run(s.office, scratch(t, 'office'));
  assert.deepEqual([...ran.keys()].sort(), [mine.id, theirs.id].sort(), 'the office computer ran both, the cloud computer\'s one too');
  for (const id of [mine.id, theirs.id]) assert.equal((await s.state(id)).state, 'review');
  assert.equal(await s.held(s.cloud), 0);
  const lines = await s.lines();
  assert.ok(lines.includes('office-mac-1 claimed Match supplier invoices 50/46: moved to an office computer: this project stays on local machines'), JSON.stringify(lines));
  assert.ok(!lines.some(l => l.includes('claimed Reconcile the bank account')), 'its own ticket is no move');
  assert.equal((await s.work()).capacity!.waitingFor, null);
});

// Spec: MUS-SPEC-13-1450C (docs/spec/clauses/13-muster-server.md#mus-spec-13-1450c)
test("A cloud-only project never goes to an office computer: the office computer claims nothing and a cloud computer runs every ticket, its own and the office computer's", async t => {
  if (skip(t)) return;
  const s = await setup(t, 'cloud-only');
  const officeOwned = await s.add('Post accruals', s.office), cloudOwned = await s.add('Export general ledger', s.cloud);
  assert.equal((await s.claimNext(s.office)).phase, 'idle', 'an office computer may not claim here, even its own ticket');
  assert.equal((await s.run(s.office, scratch(t, 'office'))).size, 0, 'the office process ran nothing');
  assert.equal(await s.held(s.office), 0);
  // With its only cloud computer paused, the dashboard says the tickets wait for a cloud computer, not just "no worker".
  await s.w.call('server.workers.pause', { id: s.cloud.worker.id }, s.w.adminSession);
  assert.equal((await s.work()).capacity!.waitingFor, 'cloud-machine');
  await s.w.call('server.workers.resume', { id: s.cloud.worker.id }, s.w.adminSession);
  const ran = await s.run(s.cloud, scratch(t, 'cloud'));
  assert.deepEqual([...ran.keys()].sort(), [officeOwned.id, cloudOwned.id].sort());
  const lines = await s.lines();
  assert.ok(lines.includes('cloud-runner-1 claimed Post accruals: moved to the cloud: this project runs on cloud computers only'), JSON.stringify(lines));
  assert.equal(lines.filter(l => / claimed .*: moved to /.test(l)).length, 1, 'only the moved ticket has a move line');
});

// Spec: MUS-SPEC-13-1450D (docs/spec/clauses/13-muster-server.md#mus-spec-13-1450d)
test('A hybrid project prefers office computers: while one is online the cloud computer claims nothing, and once it stops the cloud computer takes over with a receipt that says it moved to the cloud because no office computer was online', async t => {
  if (skip(t)) return;
  const s = await setup(t);
  const first = await s.add('Collect bank statements', s.office), second = await s.add('Reconcile the bank account', s.office);
  const officeDir = scratch(t, 'office'), cloudDir = scratch(t, 'cloud');
  // Both computers run at once. The office computer is online as soon as it first calls in, so the cloud computer finds nothing it may take.
  const officeRun = startWorker(t, s.w.gateway, s.office.token, { stateDir: officeDir, effectsFile: join(officeDir, 'effects.log'), maxIdleMs: 400, heartbeatMs: 500 });
  await until(async () => (await s.w.db.query('SELECT last_seen FROM hosted_workers WHERE id=$1', [s.office.worker.id])).rows[0].last_seen !== null, 20_000, 'the office computer to call in');
  assert.equal((await s.run(s.cloud, cloudDir)).size, 0, 'the cloud computer ran nothing while the office computer was online');
  assert.equal((await officeRun.exited).code, 0, officeRun.output());
  assert.deepEqual([...effects(join(officeDir, 'effects.log')).keys()].sort(), [first.id, second.id].sort(), 'the office computer ran both');
  assert.equal(await s.held(s.cloud), 0);

  // The office computer has stopped. Within the liveness window it still counts as online: the ticket waits for it.
  const late = await s.add('Send the close pack [cost:0.25]', s.office);
  assert.equal((await s.run(s.cloud, cloudDir)).size, 0, 'just after it stopped, the cloud computer still waits');
  assert.equal((await s.state(late.id)).state, 'todo');
  await until(async () => (await s.w.db.query("SELECT last_seen<clock_timestamp()-interval '30 seconds' AS gone FROM hosted_workers WHERE id=$1", [s.office.worker.id])).rows[0].gone, 45_000, 'the office computer to be unseen for 30 seconds');
  const ran = await s.run(s.cloud, cloudDir);
  assert.deepEqual([...ran.keys()], [late.id], 'the cloud computer took over the ticket');
  const after = await s.state(late.id);
  assert.equal(after.state, 'review');
  assert.equal(after.owner.kind === 'user' ? after.owner.id : null, s.office.worker.serviceUserId, 'the ticket keeps its owner');
  const lines = await s.lines();
  assert.ok(lines.includes('cloud-runner-1 claimed Send the close pack [cost:0.25]: moved to the cloud: no office computer online'), JSON.stringify(lines));
  assert.ok(lines.includes('Completed by cloud-runner-1: Send the close pack [cost:0.25] · cost $0.2500'), JSON.stringify(lines));
  assert.equal(lines.filter(l => /moved to/.test(l)).length, 1, 'the office computer\'s own runs are no move');
});

// Spec: MUS-SPEC-13-1450E (docs/spec/clauses/13-muster-server.md#mus-spec-13-1450e)
test("Only the project owner or an administrator sets where a project runs, from a person's session; the change is audited, shown once in the activity and the same request is not applied twice", async t => {
  if (skip(t)) return;
  const s = await setup(t);
  const { w, projectId } = s;
  const editor = await w.person('erin', 'member'), viewer = await w.person('vic', 'viewer'), lead = await w.person('lena', 'member'); await w.person('sam', 'member');
  await w.grant(projectId, editor, 'editor');
  await w.grant(projectId, viewer, 'viewer');
  await w.store.setProjectAccess({ projectId, userId: lead.id, role: 'owner', memberId: null, createdAt: '', grantedBy: w.admin.id });
  for (const who of ['erin', 'vic', 'sam']) await refused(s.setRoute('local-only', await w.session(who)));
  const byWorker = await w.worker(s.office.token, 'project.tasks.route', { projectId, route: 'local-only', requestId: uuid() });
  assert.notEqual(byWorker.status, 200, 'a worker credential cannot do it');
  assert.equal((await s.work()).capacity!.route, 'hybrid', 'nothing changed');
  await refused(s.setRoute('anywhere'), 400);

  const lena = await w.session('lena'), requestId = uuid();
  const r = await s.setRoute('local-only', lena, requestId);
  assert.equal(r.changed, true, 'a project owner (not an administrator) may');
  assert.equal(r.route, 'local-only');
  assert.equal((await s.setRoute('local-only', lena, requestId)).changed, false, 'the same request id changes nothing');
  await refused(s.setRoute('cloud-only', lena, requestId), 409);
  assert.equal((await s.setRoute('local-only', lena)).changed, false, 'setting the route it already has changes nothing');
  assert.equal((await s.work()).capacity!.route, 'local-only');
  assert.equal((await s.setRoute('cloud-only')).changed, true, 'an administrator may');
  assert.equal((await s.work()).capacity!.route, 'cloud-only');
  const lines = (await s.lines()).filter(l => l.startsWith('Where work runs'));
  assert.deepEqual(lines, ['Where work runs set by admin: cloud computers only', 'Where work runs set by lena: office computers only'], 'one line per change, newest first');
  const audit = (await w.call('server.audit.list', { limit: 100 }, w.adminSession) as { action: string; detail?: Record<string, unknown> }[]).filter(e => e.action === 'project.work.route');
  assert.deepEqual(audit.map(e => e.detail?.route).sort(), ['cloud-only', 'local-only']);
});

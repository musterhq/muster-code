import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { Client } from 'pg';
import { Accounts, type Principal } from '../src/auth/accounts.ts';
import { AuditLog } from '../src/audit.ts';
import { dispatch, type RpcContext } from '../src/rpc.ts';
import { openServerStore } from '../src/store/sqlite.ts';
import type { ProjectTaskView } from '../../agent-app/src/shared/domains/projects-protocol.ts';

// Item 1c follow-up: a person on the phone reviews a PostgreSQL ticket through the same governance commands the desktop uses.
// These tests drive the hosted (PostgreSQL) task chain as every client does: through the server's
// command dispatcher, with real sessions, API tokens and project grants on a real temporary
// database. The agent runtime is a stub, so nothing real is sent and no model runs.
// What is NOT covered here: untagged-message routing to the lead and the lead's choice of
// specialists (desktop SQLite runtime; see group-delegation.test.ts).

function cluster(t: TestContext) {
  const dir = mkdtempSync('/tmp/muster-pg-review-');
  const run = (cmd: string, ...args: string[]) => execFileSync(cmd, ['-D', join(dir, 'data'), ...args],
    { env: { PATH: process.env.PATH, LC_ALL: 'C', HOME: dir } });
  run('initdb', '-A', 'trust', '-U', 'fixture', '-E', 'UTF8', '--no-sync');
  run('pg_ctl', '-l', join(dir, 'log'), '-o', `-h '' -k ${dir}`, '-w', 'start');
  t.after(() => { run('pg_ctl', '-m', 'fast', '-w', 'stop'); rmSync(dir, { recursive: true, force: true }); });
  return `postgresql://fixture@localhost/postgres?host=${encodeURIComponent(dir)}`;
}

async function workspace(t: TestContext) {
  const url = cluster(t);
  const store = await openServerStore(url);
  const db = new Client({ connectionString: url });
  await db.connect();
  t.after(async () => { await db.end().catch(() => undefined); await store.close(); });
  const projects: { id: string; folderIds: string[] }[] = [];
  const snapshot = () => ({ projects, folders: [], chats: [], version: 1 });
  const runtime = { running: true, snapshot, cachedSnapshot: snapshot,
    async createReservedProject(id: string) { projects.push({ id, folderIds: [] }); return { id }; },
    async invoke(name: string) {
      if (name === 'project.members.add') return { id: randomUUID() };
      if (name === 'project.work') return { tasks: { items: [] }, activity: { items: [] } };
      throw Error(`runtime fallback: ${name}`);
    } };
  const accounts = new Accounts(store, new AuditLog(store));
  const password = randomUUID();
  const admin = await accounts.initOwner({ username: 'admin', password });
  const person = async (username: string, role: 'member' | 'viewer') => {
    const invite = await accounts.createInvite(admin, { role });
    return accounts.acceptInvite(invite.token, { username, password });
  };
  const session = async (username: string) => (await accounts.authenticateSession((await accounts.login(username, password)).sessionToken))!;
  const bearer = async (user: Awaited<ReturnType<typeof person>>) => (await accounts.authenticateToken((await accounts.createToken(user, { name: `${user.username}-agent` })).token))! as Principal;
  const call = (command: string, input: object, principal: Principal) =>
    dispatch({ store, runtime, audit: new AuditLog(store), bumpAccess() {} } as unknown as RpcContext, principal, command, input);
  const adminSession = await session('admin');
  const projectId = (await call('project.create', { name: 'Fixture', taskStorage: 'postgres', goal: '', folderIds: [] }, adminSession) as { id: string }).id;
  const grant = (user: { id: string }, role: 'editor' | 'viewer') => store.setProjectAccess({ projectId, userId: user.id, role, memberId: null, createdAt: '', grantedBy: admin.id });
  const task = (id: string, principal: Principal) => call('project.tasks.get', { projectId, id }, principal) as Promise<ProjectTaskView>;
  const add = (principal: Principal, title: string, owner: { id: string }, dependencies: string[] = [], acceptance = '') =>
    call('project.tasks.add', { projectId, title, acceptance, dependencies, owner: { kind: 'user', id: owner.id }, requestId: randomUUID() }, principal) as Promise<ProjectTaskView>;
  type Lease = { phase: string; leaseId: string; revision: number };
  /** claim, accept once, finish with evidence: what a worker does for one ticket. */
  const work = async (agent: Principal, ticket: ProjectTaskView, entries: string[]) => {
    const key = { projectId, id: ticket.id, revision: ticket.revision };
    const lease = await call('project.tasks.dispatch', { ...key, action: 'claim', requestId: randomUUID() }, agent) as Lease;
    await call('project.tasks.dispatch', { ...key, leaseId: lease.leaseId, action: 'ack', requestId: randomUUID() }, agent);
    return call('project.tasks.dispatch', { ...key, leaseId: lease.leaseId, action: 'complete', entries, requestId: randomUUID() }, agent) as Promise<{ phase: string; task: ProjectTaskView }>;
  };
  const decide = (principal: Principal, ticket: ProjectTaskView, notes: string, requestId: string = randomUUID()) =>
    call('project.tasks.verify', { projectId, id: ticket.id, revision: ticket.revision, kind: 'review', notes, requestId }, principal) as Promise<ProjectTaskView>;
  const changes = (principal: Principal, ticket: ProjectTaskView, reason: string, requestId: string = randomUUID()) =>
    call('project.tasks.setState', { projectId, id: ticket.id, revision: ticket.revision, state: 'todo', reason, requestId }, principal) as Promise<ProjectTaskView>;
  return { store, db, accounts, admin, adminSession, projectId, person, session, bearer, call, grant, task, add, work, decide, changes };
}

const skip = (t: TestContext) => spawnSync('initdb', ['--version']).error || process.getuid?.() === 0 ? (t.skip('requires non-root PostgreSQL'), true) : false;


type Seen = { ok: true; value: unknown } | { ok: false; status: number; code: string; message: string };
const outcome = (p: Promise<unknown>): Promise<Seen> => p.then(value => ({ ok: true as const, value }),
  (e: { status?: number; code?: string; message?: string }) => ({ ok: false as const, status: Number(e.status), code: String(e.code), message: String(e.message) }));

type Stage = { status: string; kind: string; approver: { kind: string }; round: number; reviewedRevision: number; updatedAt: string; history: { decision: string; note: string; by: string }[]; feedback: string | null } | null;
const gov = (w: Awaited<ReturnType<typeof workspace>>, principal: Principal, id: string, projectId = w.projectId) =>
  w.call('project.gov.task', { projectId, taskId: id }, principal) as Promise<{ stage: Stage; hidden: boolean; runs: unknown[] }>;

/** A ticket owned by `ann`, worked and handed in for review with real evidence, plus two reviewers and a viewer. */
async function reviewable(t: TestContext) {
  const w = await workspace(t);
  const ann = await w.person('ann', 'member'); await w.grant(ann, 'editor');
  const rev = await w.person('rev', 'member'); await w.grant(rev, 'editor');
  const vic = await w.person('vic', 'viewer'); await w.grant(vic, 'viewer');
  const asAnn = await w.bearer(ann), asRev = await w.session('rev'), asVic = await w.session('vic'), annSession = await w.session('ann');
  const ticket = await w.add(w.adminSession, 'Check receiving', ann, [], 'All four short deliveries are listed.');
  const done = await w.work(asAnn, ticket, ['Compared 50 ordered with 46 received: 4 outstanding.']);
  return { w, ann, rev, vic, asAnn, asRev, asVic, annSession, ticket, review: done.task };
}
const decide = (w: { call: Function; projectId: string }, principal: Principal, id: string, input: object) =>
  w.call('project.tasks.decide', { projectId: w.projectId, id, ...input }, principal) as Promise<Stage>;

// Spec: MUS-SPEC-12-1230A (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1230a)
test('a PostgreSQL ticket in review shows an independent editor a review stage at its exact revision, and nobody else', async t => {
  if (skip(t)) return;
  const x = await reviewable(t);
  const seen = await gov(x.w, x.asRev, x.ticket.id);
  assert.ok(seen.stage, 'the independent editor is asked to review');
  assert.deepEqual([seen.stage.status, seen.stage.kind, seen.stage.approver.kind, seen.stage.reviewedRevision], ['awaiting', 'review', 'user', x.review.revision]);
  assert.equal((await gov(x.w, x.w.adminSession, x.ticket.id)).stage?.status, 'awaiting', 'the creator did not do the work, so they may review it');
  assert.equal((await gov(x.w, x.annSession, x.ticket.id)).stage, null, 'the person who did the work is not asked to approve it');
  assert.equal((await gov(x.w, x.asVic, x.ticket.id)).stage, null, 'a viewer is not asked to decide');
  const summary = await x.w.call('project.gov.summary', { projectId: x.w.projectId }, x.asRev) as { items: { taskId: string; kind: string }[] };
  assert.deepEqual(summary.items.map(i => [i.taskId, i.kind]), [[x.ticket.id, 'review']], 'it appears in the reviewer\'s own list');
  assert.deepEqual(((await x.w.call('project.gov.summary', { projectId: x.w.projectId }, x.annSession)) as { items: unknown[] }).items, []);
  const detail = await x.w.call('paperclip.task', { id: x.ticket.id, projectId: x.w.projectId }, x.asRev) as { task: { id: string; projectId: string }; evidence: { revision: number; entries: string[] } };
  assert.deepEqual([detail.task.id, detail.task.projectId, detail.evidence.revision], [x.ticket.id, x.w.projectId, x.review.revision]);
  assert.deepEqual(detail.evidence.entries, ['Compared 50 ordered with 46 received: 4 outstanding.']);
});

// Spec: MUS-SPEC-12-1230B (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1230b)
test('approving from the phone verifies exactly the revision the person saw, and a revision that moved is refused untouched', async t => {
  if (skip(t)) return;
  const x = await reviewable(t);
  const stale = x.review.revision - 1;
  const refused = await outcome(decide(x.w, x.asRev, x.ticket.id, { decision: 'approve', revision: stale, note: '', requestId: randomUUID() }));
  assert.deepEqual([refused.ok, (refused as { status: number }).status], [false, 409], 'an older revision cannot be approved');
  assert.equal((await x.w.task(x.ticket.id, x.asRev)).state, 'review', 'nothing changed');
  const vague = await outcome(decide(x.w, x.asRev, x.ticket.id, { decision: 'approve', revision: x.review.revision, note: 'Looks right.', requestId: randomUUID() }));
  assert.deepEqual([vague.ok, (vague as { status: number }).status], [false, 400], 'an unconfirmed note is screened exactly as on the desktop path');
  assert.equal((await x.w.task(x.ticket.id, x.asRev)).state, 'review');
  const ok = await decide(x.w, x.asRev, x.ticket.id, { decision: 'approve', revision: x.review.revision, note: 'Matches the delivery notes.', requestId: randomUUID() });
  assert.equal(ok?.status, 'approved');
  const after = await x.w.task(x.ticket.id, x.asRev);
  assert.deepEqual([after.state, after.revision, after.verification?.notes, after.verification?.kind], ['verified', x.review.revision + 1, 'Matches the delivery notes.', 'review']);
  assert.equal((await gov(x.w, x.asRev, x.ticket.id)).stage, null, 'a closed ticket asks for nothing');
  const again = await outcome(decide(x.w, x.asRev, x.ticket.id, { decision: 'approve', revision: x.review.revision, note: 'Matches the delivery notes.', requestId: randomUUID() }));
  assert.equal(again.ok, true, 'the same decision again is the same decision');
  assert.equal((await x.w.task(x.ticket.id, x.asRev)).revision, x.review.revision + 1, 'and creates no second revision');
});

// Spec: MUS-SPEC-12-1230C (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1230c)
test('whoever did the work, a viewer and a worker credential cannot decide on the phone path either', async t => {
  if (skip(t)) return;
  const x = await reviewable(t);
  const attempts = [['the person who did the work', x.annSession], ['a viewer', x.asVic], ['an API token of the worker', x.asAnn]] as const;
  for (const [who, principal] of attempts) {
    const seen = await outcome(decide(x.w, principal, x.ticket.id, { decision: 'approve', revision: x.review.revision, note: '', requestId: randomUUID() }));
    assert.deepEqual([who, seen.ok, (seen as { status: number }).status], [who, false, 403]);
  }
  const sentBack = await outcome(decide(x.w, x.annSession, x.ticket.id, { decision: 'request_changes', revision: x.review.revision, note: 'My own work is fine.', requestId: randomUUID() }));
  assert.deepEqual([sentBack.ok, (sentBack as { status: number }).status], [false, 403]);
  const after = await x.w.task(x.ticket.id, x.asRev);
  assert.deepEqual([after.state, after.revision], ['review', x.review.revision], 'no attempt changed the ticket');
});

// Spec: MUS-SPEC-12-1230D (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1230d)
test('requesting changes needs a note, returns the ticket to the same assignee with the note, and repeats safely', async t => {
  if (skip(t)) return;
  const x = await reviewable(t);
  const noNote = await outcome(decide(x.w, x.asRev, x.ticket.id, { decision: 'request_changes', revision: x.review.revision, note: '  ', requestId: randomUUID() }));
  assert.deepEqual([noNote.ok, (noNote as { status: number }).status], [false, 400]);
  const requestId = randomUUID(), input = { decision: 'request_changes', revision: x.review.revision, note: 'List the four items by number.', requestId };
  const first = await decide(x.w, x.asRev, x.ticket.id, input);
  const second = await decide(x.w, x.asRev, x.ticket.id, input);
  assert.equal(first?.status, 'changes_requested'); assert.deepEqual(second, first, 'a repeat returns the same answer');
  const back = await x.w.task(x.ticket.id, x.asRev);
  assert.deepEqual([back.state, back.revision, back.owner], ['todo', x.review.revision + 1, { kind: 'user', id: x.ann.id }], 'one new revision, same assignee');
  assert.equal(back.evidence.at(-1), 'Changes requested: List the four items by number.');
  const again = await x.w.work(x.asAnn, back, ['Items 7, 19, 31 and 44 are the four outstanding.']);
  assert.equal(again.task.state, 'review', 'the assignee can pick it up again');
  const view = await gov(x.w, x.asRev, x.ticket.id);
  assert.deepEqual([view.stage?.status, view.stage?.round, view.stage?.reviewedRevision, view.stage?.history.map(h => h.decision)], ['awaiting', 1, again.task.revision, ['changes_requested']]);
  const detail = await x.w.call('paperclip.task', { id: x.ticket.id, projectId: x.w.projectId }, x.asRev) as { evidence: { entries: string[] } };
  assert.deepEqual(detail.evidence.entries, ['Items 7, 19, 31 and 44 are the four outstanding.'], 'only the current generation is the evidence to approve');
});

// Spec: MUS-SPEC-12-1230E (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1230e)
test('review reads answer the same for a made-up ticket and another workspace\'s ticket, show no one else\'s data, and never reach the desktop runtime for PostgreSQL projects', async t => {
  if (skip(t)) return;
  const x = await reviewable(t);
  const other = (await x.w.call('project.create', { name: 'Other', taskStorage: 'postgres', goal: '', folderIds: [] }, x.w.adminSession) as { id: string }).id;
  const secret = await x.w.call('project.tasks.add', { projectId: other, title: 'SECRET-TITLE-7731', acceptance: '', dependencies: [], requestId: randomUUID() }, x.w.adminSession) as { id: string };
  const reads = [
    () => gov(x.w, x.asRev, randomUUID()), () => gov(x.w, x.asRev, secret.id),
    () => x.w.call('paperclip.task', { id: secret.id, projectId: x.w.projectId }, x.asRev),
    () => x.w.call('paperclip.task', { id: randomUUID(), projectId: x.w.projectId }, x.asRev),
    () => decide(x.w, x.asRev, secret.id, { decision: 'approve', revision: 0, note: '', requestId: randomUUID() }),
  ];
  const seen = []; for (const read of reads) seen.push(await outcome(read()));
  for (const s of seen) assert.deepEqual([s.ok, (s as { status: number }).status], [false, 404], 'a foreign or made-up id is a missing ticket');
  assert.ok(!JSON.stringify(seen).includes('SECRET-TITLE-7731'));
  const outside = await outcome(gov(x.w, x.asRev, secret.id, other));
  assert.deepEqual([outside.ok, (outside as { status: number }).status], [false, 403], 'a project the person was not given');
  // A project the server does not own is still the desktop runtime's: the stub answers as the runtime would.
  const runtime = await outcome(x.w.call('project.gov.task', { projectId: 'sqlite-project', taskId: randomUUID() }, x.w.adminSession));
  assert.match((runtime as { message: string }).message, /runtime fallback: project\.gov\.task|not found|access/i);
});

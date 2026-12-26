/**
 * The phone app on a hosted project: the real phone client (packages/mobile/src/hostedClient.ts) signed in over HTTP to a real MusterServer on a real temporary
 * PostgreSQL cluster, with workers on the real gateway. SIMULATED: the lead's replies and the workers' results. No screen here; the screen has its own tests.
 */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { Client } from 'pg';
import { openServerStore } from '../src/store/sqlite.ts';
import { block, leadServer, PASSWORD, until, uuid, type LeadServer } from './lead-harness.ts';
import { phone } from './phone-client.ts';
import { cluster } from './worker-harness.ts';

const QUESTION = 'Can we pay invoice INV-900 for the chairs?';
const PLAN = [
  { op: 'create', title: 'Read the purchase order', acceptance: 'Source PO-118.' },
  { op: 'create', title: 'Read the goods receipt', acceptance: 'Source GRN-77.' },
  { op: 'create', title: 'Check the quantities', acceptance: 'Say what to pay.', assignee: 'checker', review: true },
];
const FOUND: Record<string, string> = { 'PO-118': 'Finding: PO-118 | ordered quantity = 50', 'GRN-77': 'Finding: GRN-77 | received quantity = 46' };
type Phone = Awaited<ReturnType<typeof phone>>;
/** Approves a ticket the way the screen does: read the review, then decide on exactly that. */
const approve = async (p: Phone, projectId: string, id: string, note = 'Checked.') => p.decideWorkspaceReview(projectId, id, { decision: 'approve', note, freshness: (await p.workspaceReview(projectId, id)).review!.freshness });
const refused = (status: number, message: RegExp) => (error: { status?: number; message: string }) => { assert.equal(error.status, status, error.message); assert.match(error.message, message); return true; };
const two = async (b: LeadServer) => { const projectId = await b.project('Close'); return { projectId, one: await b.worker(projectId, 'one'), two: await b.worker(projectId, 'two') }; };

// Spec: MUS-SPEC-13-1311C (docs/spec/clauses/13-muster-server.md#mus-spec-13-1311c)
test('from a phone a person asks the lead, applies its plan, approves every ticket and reads the result', async t => {
  const b = await leadServer(t), projectId = await b.project('Quarterly close');
  const parts = [await b.worker(projectId, 'reader-a'), await b.worker(projectId, 'reader-b')], checker = await b.worker(projectId, 'checker');
  const p = await phone(b.url, 'owner', PASSWORD);
  assert.deepEqual({ ...(await p.workspaceLead(projectId))!, canApply: null }, { canApply: null, ask: null, reply: null, answering: false, problem: null, plan: null, morePlans: 0, held: null });

  // While the lead is still writing the phone says so; then the reply comes without the plan's own code, and the plan as rows.
  let write = (_: string) => undefined as void;
  b.answer(() => new Promise<string>(ok => { write = ok; }));
  await p.createWorkspaceRequest(projectId, QUESTION);
  await until(() => b.told.length === 1, 10_000, 'the lead to start');
  const during = (await p.workspaceLead(projectId))!;
  assert.deepEqual([during.ask, during.reply, during.answering, during.plan], [QUESTION, null, true, null]);
  write(`Two readings and one check.\n${block(PLAN)}`);
  await until(async () => !!(await p.workspaceLead(projectId))!.plan, 10_000, 'the plan');
  const asked = (await p.workspaceLead(projectId))!;
  assert.deepEqual([asked.reply, asked.answering, asked.canApply, asked.plan!.request], ['Two readings and one check.', false, true, QUESTION]);
  assert.equal(asked.plan!.summary, '3 tickets, 2 can start at the same time, 1 independent check');
  assert.deepEqual(asked.plan!.rows.map(r => r.title), PLAN.map(o => o.title));
  assert.equal((await b.tickets(projectId)).length, 0, 'nothing exists before the person applies it');

  await p.decideLeadPlan(projectId, asked.plan!.key, 'apply');
  assert.equal((await p.workspaceLead(projectId))!.plan, null);
  for (const w of parts) await b.runWorker(w, job => ({ ok: true, entries: [FOUND[Object.keys(FOUND).find(s => job.acceptance.includes(s))!]!] }));
  const [po, grn, last] = await b.tickets(projectId);
  assert.equal((await p.workspaces()).find(w => w.id === projectId)!.waiting, 2);
  assert.deepEqual((await p.workspaceTickets(projectId)).filter(x => x.needsYou).map(x => x.id).sort(), [po!.id, grn!.id].sort());
  const shown = await p.workspaceReview(projectId, grn!.id);
  assert.deepEqual([shown.review!.approver, shown.evidence.summary], ['You', ['GRN-77: received quantity 46']]);
  await approve(p, projectId, po!.id); await approve(p, projectId, grn!.id);

  // The check got what was approved, and nothing else.
  await b.runWorker(checker, job => { const text = JSON.stringify(job.context); return { ok: /= 50/.test(text) && /= 46/.test(text), entries: ['Update: pay for 46, 4 outstanding.'] }; });
  assert.deepEqual((await p.workspaceReview(projectId, last!.id)).evidence.summary, ['Update: pay for 46, 4 outstanding.']);
  await approve(p, projectId, last!.id, 'Pay for 46.');
  assert.deepEqual((await b.tickets(projectId)).map(x => x.state), ['verified', 'verified', 'verified']);
  assert.equal((await p.workspaces()).find(w => w.id === projectId)!.waiting, 0);
  const who = (await b.tickets(projectId)).map(x => x.verification!.reviewer);
  assert.ok(who.every(r => JSON.stringify(r).includes(b.ownerUser.id)), JSON.stringify(who));

  b.answer(told => told.split('\n').filter(l => /outstanding/.test(l)).at(-1)!.trim());
  await p.createWorkspaceRequest(projectId, 'What is the result?');
  await until(async () => !!(await p.workspaceLead(projectId))!.reply, 10_000, 'the answer');
  assert.match((await p.workspaceLead(projectId))!.reply!, /pay for 46, 4 outstanding/);
});

// Spec: MUS-SPEC-13-1311D (docs/spec/clauses/13-muster-server.md#mus-spec-13-1311d)
test('a phone sign-in decides as its person, and every other token, a viewer and the one who did the work are refused', async t => {
  const b = await leadServer(t), f = await two(b);
  await b.person('erin', f.projectId, 'editor'); await b.person('vic', f.projectId, 'viewer');
  const [owner, erin, vic] = [await phone(b.url, 'owner', PASSWORD), await phone(b.url, 'erin', PASSWORD), await phone(b.url, 'vic', PASSWORD)];
  b.answer(() => block([PLAN[0]]));
  await erin.createWorkspaceRequest(f.projectId, QUESTION);
  await until(async () => !!(await erin.workspaceLead(f.projectId))!.plan, 10_000, 'the plan');
  const { key } = (await owner.workspaceLead(f.projectId))!.plan!;
  assert.deepEqual([(await owner.workspaceLead(f.projectId))!.canApply, (await erin.workspaceLead(f.projectId))!.canApply, (await vic.workspaceLead(f.projectId))!.canApply], [true, false, false]);
  for (const p of [erin, vic]) await assert.rejects(p.decideLeadPlan(f.projectId, key, 'apply'), refused(403, /./));
  await assert.rejects(vic.decideLeadPlan(f.projectId, key, 'dismiss'), refused(403, /./));
  await assert.rejects(vic.createWorkspaceRequest(f.projectId, 'Do it'), refused(403, /access changed/));
  await owner.decideLeadPlan(f.projectId, key, 'apply');
  for (const w of [f.one, f.two]) await b.runWorker(w, () => ({ ok: true, entries: [FOUND['PO-118']!] }));
  const [ticket] = await b.tickets(f.projectId); assert.equal(ticket!.state, 'review');
  const decide = { projectId: f.projectId, id: ticket!.id, revision: ticket!.revision, decision: 'approve', note: 'Checked.', requestId: uuid() };

  // The same password without the phone's own sign-in, and a token made in Settings (also one that calls itself a phone), stay refused.
  const bearer = async (token: string, command: string, input: unknown) => { const r = await fetch(`${b.url}/rpc`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ command, input }) }); return { status: r.status, body: await r.json() as any }; };
  const cli = await (await fetch(`${b.url}/api/auth/token`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'owner', password: PASSWORD, name: 'cli', device: 'tablet' }) })).json() as any;
  const settings = await b.ok(b.owner, 'server.tokens.create', { name: 'phone', device: 'phone' });
  for (const token of [cli.token, settings.token]) {
    assert.equal((await bearer(token, 'server.me', {})).body.value.person, false);
    assert.equal((await bearer(token, 'project.tasks.decide', decide)).status, 403);
  }
  await assert.rejects(b.server.accounts.createToken(b.ownerUser, { userId: (await b.server.store.userByName('erin'))!.id, device: 'phone' }), refused(403, /Only the person/));
  assert.equal((await vic.workspaceReview(f.projectId, ticket!.id)).review, undefined);
  await assert.rejects(vic.decideWorkspaceReview(f.projectId, ticket!.id, { decision: 'approve', note: 'x', freshness: 'x' }), refused(403, /access changed/));

  // Erin does a ticket of her own: her phone is not asked to approve it, and the server refuses it. The owner's phone may.
  const web = await b.login('erin'), own = await b.ok(web, 'project.tasks.add', { projectId: f.projectId, title: 'Call the supplier', acceptance: 'Say what they said.', dependencies: [], owner: { kind: 'user', id: (await b.server.store.userByName('erin'))!.id }, requestId: uuid() });
  let at = { projectId: f.projectId, id: own.id, revision: own.revision };
  const lease = await b.ok(web, 'project.tasks.dispatch', { ...at, action: 'claim', requestId: uuid() }); at = { ...at, revision: lease.task?.revision ?? lease.revision ?? at.revision };
  const ack = await b.ok(web, 'project.tasks.dispatch', { ...at, leaseId: lease.leaseId, action: 'ack', requestId: uuid() }); at = { ...at, revision: ack.task?.revision ?? ack.revision ?? at.revision };
  await b.ok(web, 'project.tasks.dispatch', { ...at, leaseId: lease.leaseId, action: 'complete', entries: ['They will send four more.'], requestId: uuid() });
  assert.equal((await erin.workspaceReview(f.projectId, own.id)).review, undefined);
  const now = (await b.tickets(f.projectId)).find(x => x.id === own.id)!; assert.equal(now.state, 'review');
  await b.refused(web, 'project.tasks.decide', { ...decide, id: own.id, revision: now.revision, requestId: uuid() }, 403);
  await approve(owner, f.projectId, own.id); await approve(erin, f.projectId, ticket!.id);
  assert.deepEqual((await b.tickets(f.projectId)).map(x => x.state), ['verified', 'verified']);
  // Signing out on the phone ends that sign-in on the server.
  await erin.signOut(); await assert.rejects(erin.workspaceTickets(f.projectId));
});

// Spec: MUS-SPEC-13-1311E (docs/spec/clauses/13-muster-server.md#mus-spec-13-1311e)
test('where tickets disagree the phone shows both values, needs a reason, and never signs for a disagreement the person did not see', async t => {
  const b = await leadServer(t), f = await two(b), p = await phone(b.url, 'owner', PASSWORD);
  const add = (title: string, who: { id: string }) => b.ok(b.owner, 'project.tasks.add', { projectId: f.projectId, title, acceptance: 'Count them.', dependencies: [], owner: { kind: 'user', id: who.id }, requestId: uuid() });
  const first = await add('Count the chairs', f.one), second = await add('Count the chairs again', f.two);
  await b.runWorker(f.one, () => ({ ok: true, entries: ['Finding: DN-7 | received = 46'] }));
  const before = (await p.workspaceReview(f.projectId, first.id)).review!; assert.equal(before.conflicts, undefined);
  await b.runWorker(f.two, () => ({ ok: true, entries: ['Finding: DN-7 | received = 50'] }));
  await assert.rejects(p.decideWorkspaceReview(f.projectId, first.id, { decision: 'approve', note: 'Looks right.', freshness: before.freshness }), (e: { code?: string }) => e.code === 'stale');
  const { review } = await p.workspaceReview(f.projectId, first.id);
  assert.deepEqual(review!.conflicts, [{ source: 'DN-7', key: 'received', value: '46', others: [{ value: '50', tickets: ['Count the chairs again'] }] }]);
  await assert.rejects(approve(p, f.projectId, first.id, ''), refused(409, /need a human decision/));
  await approve(p, f.projectId, first.id, 'the driver\nsigned for 46');
  const done = (await b.tickets(f.projectId)).find(x => x.id === first.id)!;
  assert.equal(done.state, 'verified'); assert.equal(done.verification!.notes, 'Resolution: DN-7 | received = 46 because the driver signed for 46');
  assert.equal((await b.tickets(f.projectId)).find(x => x.id === second.id)!.state, 'review');
});

// Spec: MUS-SPEC-13-1311F (docs/spec/clauses/13-muster-server.md#mus-spec-13-1311f)
test('a lead without credit is said on the phone, and sending the same words after a lost answer asks the lead once', async t => {
  const b = await leadServer(t), f = await two(b), p = await phone(b.url, 'owner', PASSWORD), real = globalThis.fetch;
  b.answer(() => { throw new Error('Your credit balance is too low.'); });
  await p.createWorkspaceRequest(f.projectId, QUESTION);
  await until(async () => !!(await p.workspaceLead(f.projectId))!.problem, 10_000, 'the failure');
  const failed = (await p.workspaceLead(f.projectId))!;
  assert.match(failed.problem!, /credit balance is too low/); assert.deepEqual([failed.reply, failed.answering, failed.plan], [null, false, null]);

  // The server took the message, but its answer never reached the phone.
  b.answer(() => 'Understood.'); t.after(() => { globalThis.fetch = real; });
  globalThis.fetch = async (url, init) => { const res = await real(url, init); if (String(init?.body).includes('"chat.send"')) { globalThis.fetch = real; throw new TypeError('connection lost'); } return res; };
  await assert.rejects(p.createWorkspaceRequest(f.projectId, 'Try again'), (e: { code?: string }) => e.code === 'network');
  await p.createWorkspaceRequest(f.projectId, 'Try again');
  await until(async () => (await p.workspaceLead(f.projectId))!.reply === 'Understood.', 10_000, 'the answer');
  assert.equal((await p.workspaceLead(f.projectId))!.problem, null);
  const said = async () => (await b.ok(b.owner, 'chat.timeline', { id: await b.lead(f.projectId) })).items.filter((i: any) => i.kind === 'user' && i.text === 'Try again').length;
  assert.equal(await said(), 1); assert.equal(b.told.length, 2);
  // Once confirmed, the same words are a new message.
  await p.createWorkspaceRequest(f.projectId, 'Try again');
  await until(() => b.told.length === 3, 10_000, 'the lead to be asked again'); assert.equal(await said(), 2);
});

// Spec: MUS-SPEC-13-1311G (docs/spec/clauses/13-muster-server.md#mus-spec-13-1311g)
test('an existing database learns about phone sign-ins on start, keeps its tokens, and still opens on the version before', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'muster-device-')), file = join(dir, 'old.db'), pg = cluster(t).url(); t.after(() => rmSync(dir, { recursive: true, force: true }));
  const both: [string, (sql: string) => Promise<Record<string, unknown>[]>][] = [
    [`sqlite:${file}`, async sql => { const db = new DatabaseSync(file); try { return db.prepare(sql).all() as Record<string, unknown>[]; } finally { db.close(); } }],
    [pg, async sql => { const db = new Client({ connectionString: pg }); await db.connect(); try { return (await db.query(sql)).rows; } finally { await db.end(); } }],
  ];
  const token = { userId: 'u', name: 'old', prefix: 'p', createdAt: '2026-01-01', expiresAt: null, lastUsedAt: null, revokedAt: null };
  for (const [location, sql] of both) {
    let store = await openServerStore(location);
    await store.createUser({ id: 'u', username: 'alex', displayName: 'Alex', email: null, passwordHash: null, role: 'owner', status: 'active', authProvider: 'local', createdAt: '2026-01-01', updatedAt: '2026-01-01', lastLoginAt: null });
    await store.createToken({ ...token, id: 't1', tokenHash: 'h1' }); await store.close();
    const version = "SELECT value FROM server_meta WHERE key='schema_version'", was = await sql(version);
    await sql('ALTER TABLE api_tokens DROP COLUMN device');
    for (let start = 0; start < 2; start++) { store = await openServerStore(location); if (!start) await store.close(); }
    assert.equal((await store.tokenByHash('h1'))!.device, null);
    await store.createToken({ ...token, id: 't2', tokenHash: 'h2', device: 'phone' }); assert.equal((await store.tokenByHash('h2'))!.device, 'phone');
    await store.close(); assert.deepEqual(await sql(version), was);
    // What the version before writes: every column it knows, and not this one.
    await sql("INSERT INTO api_tokens (id,user_id,name,token_hash,prefix,created_at,expires_at,last_used_at,revoked_at) VALUES ('t3','u','n','h3','q','2026-01-01',NULL,NULL,NULL)");
  }
});

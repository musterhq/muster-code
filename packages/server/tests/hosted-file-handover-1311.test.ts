import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID as uuid } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { CommandExecutor, type Job, type Outcome } from '../src/worker/executor.ts';
import { resolveSandbox } from '../src/worker/sandbox.ts';
import type { TicketContext } from '../src/store/ticket-context.ts';
import { HttpTransport, WorkerNetworkError, type Transport } from '../src/worker/transport.ts';
import { block, leadServer, type LeadServer } from './lead-harness.ts';
import { inProcess, scratch, skip } from './worker-harness.ts';

// What one agent hands in as a file reaches the agent that needs it next: a patch is applied by another agent, not described to it. Everything is real (the
// server, PostgreSQL, the worker gateway, git, the code and its test) except the model: what the lead says and what an agent decides to write is SIMULATED.

const sha = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
const cost = (costUsd: number) => ({ provider: 'fake', model: 'fake-model', inputTokens: 1000, outputTokens: 100, costUsd, durationMs: 900, synthetic: true });
const done = (...entries: string[]): Outcome => ({ ok: true, entries, usage: cost(0.02) });
const told = (job: Job) => job.context as unknown as TicketContext;
const output = (job: Job, name: string, text: string) => { mkdirSync(join(job.workDir, 'outputs'), { recursive: true }); writeFileSync(join(job.workDir, 'outputs', name), text); };

const BROKEN = 'export const refund = (ordered, received, price) => ordered * price;\n';
const FIXED = 'export const refund = (ordered, received, price) => (ordered - received) * price;\n';
const TEST = "import assert from 'node:assert/strict';\nimport { refund } from './refund.mjs';\nassert.equal(refund(50, 46, 10), 40);\nconsole.log('refund ok');\n";
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@localhost', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
/** A clean checkout of the source inside the run's own directory. */
const checkout = (job: Job, source: string) => { const dir = join(job.workDir, 'code'); cpSync(source, dir, { recursive: true }); return dir; };
const passes = (dir: string) => { try { execFileSync(process.execPath, ['refund.test.mjs'], { cwd: dir, stdio: 'ignore' }); return true; } catch { return false; } };

const PLAN = [
  { op: 'create', ref: 'fix', title: 'Correct the refund amount', acceptance: 'Hand in fix.patch.', assignee: 'coder', stage: 'Build' },
  { op: 'create', ref: 'test', title: 'Cover a partial delivery with a test', acceptance: 'Hand in test.patch.', assignee: 'tester', stage: 'Build' },
  { op: 'create', title: 'Apply both patches and run the test', acceptance: 'Say whether the test catches the old code and accepts the new.', assignee: 'checker', review: true },
];
async function coding(b: LeadServer, t: Parameters<typeof scratch>[0]) {
  const source = join(scratch(t), 'source'); mkdirSync(source);
  writeFileSync(join(source, 'refund.mjs'), BROKEN); git(source, 'init', '-q'); git(source, 'add', '.'); git(source, 'commit', '-qm', 'Start');
  const projectId = await b.project('Shop'), chatId = await b.lead(projectId);
  const [coder, tester, checker] = [await b.worker(projectId, 'coder'), await b.worker(projectId, 'tester'), await b.worker(projectId, 'checker')];
  await b.ask(b.owner, chatId, 'Customers get the whole order refunded when only part of it is missing. Fix it.', () => `Two parts at once, then an independent check.\n${block(PLAN)}`);
  await b.ok(b.owner, 'project.coordinator.apply', { projectId, key: (await b.pending(projectId)).key });
  const write = (file: string, text: string, name: string) => (job: Job) => { const dir = checkout(job, source); writeFileSync(join(dir, file), text); git(dir, 'add', '-N', '.'); output(job, name, git(dir, 'diff')); return done(`Update: ${name} is ready.`); };
  return { projectId, chatId, source, coder, tester, checker, fix: write('refund.mjs', FIXED, 'fix.patch'), cover: write('refund.test.mjs', TEST, 'test.patch') };
}

// Spec: MUS-SPEC-13-1311Q (docs/spec/clauses/13-muster-server.md#mus-spec-13-1311q)
test('Two agents hand in patches at the same time and a third applies both, runs the test and reports it for a person to approve', async t => {
  if (skip(t)) return;
  const b = await leadServer(t), f = await coding(b, t);
  await Promise.all([b.runWorker(f.coder, f.fix), b.runWorker(f.tester, f.cover)]);
  const [fix, cover] = await b.tickets(f.projectId);
  assert.deepEqual((await b.tickets(f.projectId)).map(x => x.state), ['review', 'review', 'todo']);
  await b.approve(b.owner, fix!, 'The change is right.'); await b.approve(b.owner, cover!, 'Covers the case.');

  let seen: TicketContext | undefined;
  await b.runWorker(f.checker, async job => {
    seen = told(job);
    const files = seen.results.flatMap(r => r.files ?? []), path = (name: string) => join(job.workDir, files.find(x => x.name === name)!.path!);
    const dir = checkout(job, f.source);
    // A command in this machine's own sandbox can read what was fetched for it.
    const shown = await new CommandExecutor({ show: { file: '/bin/cat', args: ['inputs/1/fix.patch'] } }, 'show', 64_000, resolveSandbox('auto')).run(job);
    assert.match(shown.entries.join('\n'), /\+export const refund = \(ordered, received, price\) => \(ordered - received\)/);
    git(dir, 'apply', path('test.patch')); const before = passes(dir);
    git(dir, 'apply', path('fix.patch')); const after = passes(dir);
    return done(`Update: the new test ${before ? 'accepts' : 'catches'} the old code and ${after ? 'accepts' : 'catches'} the corrected code.`);
  });
  assert.deepEqual(seen!.results.map(r => [r.ticket, r.by, r.files?.map(x => x.path)]), [['#1', 'coder', ['inputs/1/fix.patch']], ['#2', 'tester', ['inputs/2/test.patch']]]);
  const check = (await b.tickets(f.projectId))[2]!, evidence = check.evidence.join('\n');
  assert.equal(check.state, 'review');
  assert.match(evidence, /the new test catches the old code and accepts the corrected code/);
  // The reviewer sees which bytes were checked: the same checksum the first agent's file was handed in with.
  const stored = (await b.db.query("SELECT sha256 FROM hosted_task_outputs WHERE name='fix.patch'")).rows[0].sha256 as string;
  assert.match(evidence, new RegExp(`Files received: #1 fix\\.patch \\(1 KB, sha256 ${stored.slice(0, 12)}\\), #2 test\\.patch`));
  await b.approve(b.owner, check, 'Agreed.');
  assert.deepEqual((await b.tickets(f.projectId)).map(x => x.state), ['verified', 'verified', 'verified']);
  // Each file that reached the checker is in the audit log, under the checker's own account.
  const trail = (await b.db.query("SELECT actor,detail FROM audit WHERE action='output.delivered' ORDER BY seq")).rows.map(r => [r.actor, (typeof r.detail === 'string' ? JSON.parse(r.detail) : r.detail).name]);
  assert.deepEqual(trail, [[`user:${f.checker.id}`, 'fix.patch'], [`user:${f.checker.id}`, 'test.patch']]);
});

// Spec: MUS-SPEC-13-1311R (docs/spec/clauses/13-muster-server.md#mus-spec-13-1311r)
test('A ticket that was sent back gets its own earlier file again, and only the files of the approved attempt go on to the next agent', async t => {
  if (skip(t)) return;
  const b = await leadServer(t), f = await coding(b, t);
  await b.runWorker(f.tester, f.cover);
  await b.runWorker(f.coder, job => { output(job, 'notes.md', 'First idea.\n'); output(job, 'plan.md', 'Kept as it is.\n'); return f.fix(job); });
  const [fix, cover] = await b.tickets(f.projectId);
  await b.sendBack(b.owner, fix!, 'Leave the notes out.');
  let again: TicketContext | undefined, reread = '';
  await b.runWorker(f.coder, job => {
    again = told(job); reread = readFileSync(join(job.workDir, 'inputs/previous/fix.patch'), 'utf8');
    output(job, 'fix.patch', reread); output(job, 'plan.md', 'Kept as it is.\n'); return done('Update: only the patch and the plan now.');
  });
  assert.deepEqual(again!.changes!.files?.map(x => x.path), ['inputs/previous/fix.patch', 'inputs/previous/notes.md', 'inputs/previous/plan.md']);
  assert.match(reread, /\(ordered - received\) \* price/);
  await b.approve(b.owner, fix!, 'Good.'); await b.approve(b.owner, cover!, 'Good.');
  let next: TicketContext | undefined;
  await b.runWorker(f.checker, job => { next = told(job); return done(`Update: ${existsSync(join(job.workDir, 'inputs/1/notes.md')) ? 'the dropped notes came too' : 'only what was approved came'}.`); });
  // The unchanged files belong to the attempt that was approved, because it handed them in again; the notes it dropped do not.
  assert.deepEqual(next!.results[0]!.files?.map(x => x.name), ['fix.patch', 'plan.md']);
  assert.match((await b.tickets(f.projectId))[2]!.evidence.join('\n'), /only what was approved came/);
});

// Spec: MUS-SPEC-13-1311S (docs/spec/clauses/13-muster-server.md#mus-spec-13-1311s)
test('An agent can fetch only the files its running ticket was handed, and only while it holds the ticket', async t => {
  if (skip(t)) return;
  const b = await leadServer(t), f = await coding(b, t);
  await Promise.all([b.runWorker(f.coder, f.fix), b.runWorker(f.tester, f.cover)]);
  const [fix, cover, last] = await b.tickets(f.projectId);
  const id = async (name: string) => (await b.db.query('SELECT id FROM hosted_task_outputs WHERE name=$1', [name])).rows[0].id as string;
  const [patch, tests] = [await id('fix.patch'), await id('test.patch')];
  type Held = { task: { id: string }; revision: number; leaseId: string };
  const rpc = async (token: string, command: string, input: object) => (await (await fetch(`${b.url}/worker/v1/rpc`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ command, input }) })).json() as { value: any }).value;
  const hold = async (token: string, accept = true): Promise<Held> => {
    const got = await rpc(token, 'worker.claimNext', { requestId: uuid() }); assert.equal(got.phase, 'claimed');
    if (accept) await rpc(token, 'worker.ack', { projectId: f.projectId, id: got.task.id, revision: got.revision, leaseId: got.leaseId, requestId: uuid() });
    return got;
  };
  const get = async (token: string | null, held: Held, fileId: string, over: Record<string, string> = {}, method = 'POST') => {
    const q = new URLSearchParams({ projectId: f.projectId, taskId: held.task.id, revision: String(held.revision), leaseId: held.leaseId, fileId, ...over });
    const r = await fetch(`${b.url}/worker/v1/input?${q}`, { method, headers: token ? { authorization: `Bearer ${token}` } : {} });
    return { status: r.status, body: Buffer.from(await r.arrayBuffer()), sha: r.headers.get('x-muster-sha256') };
  };
  // A ticket with nothing before it cannot read a neighbour's file, approved or not.
  const extra = await b.ok(b.owner, 'project.tasks.add', { projectId: f.projectId, title: 'Something else', acceptance: 'Any.', dependencies: [], owner: { kind: 'user', id: f.checker.id }, requestId: uuid() });
  const other = await hold(f.checker.token); assert.equal(other.task.id, extra.id);
  assert.equal((await get(f.checker.token, other, patch)).status, 404, 'a result nobody approved');
  await b.approve(b.owner, fix!, 'Good.'); await b.approve(b.owner, cover!, 'Good.');
  assert.equal((await get(f.checker.token, other, patch)).status, 404, 'approved, but this ticket does not wait for it');
  await rpc(f.checker.token, 'worker.complete', { projectId: f.projectId, id: extra.id, revision: other.revision, leaseId: other.leaseId, requestId: uuid(), entries: ['Update: done.'] });

  const early = await hold(f.checker.token, false); assert.equal(early.task.id, last!.id);
  assert.equal((await get(f.checker.token, early, patch)).status, 403, 'claimed but not accepted');
  await rpc(f.checker.token, 'worker.ack', { projectId: f.projectId, id: early.task.id, revision: early.revision, leaseId: early.leaseId, requestId: uuid() });
  const good = await get(f.checker.token, early, patch);
  assert.equal(good.status, 200); assert.equal(good.sha, sha(good.body)); assert.match(good.body.toString(), /refund\.mjs/);

  assert.equal((await get(null, early, patch)).status, 401, 'no credential');
  assert.equal((await get(f.coder.token, early, patch)).status, 403, 'another agent with this lease');
  assert.equal((await get(f.checker.token, early, patch, {}, 'GET')).status, 404, 'only POST');
  assert.equal((await get(f.checker.token, early, patch, { leaseId: uuid() })).status, 403, 'a lease the server never issued');
  assert.equal((await get(f.checker.token, early, patch, { revision: String(early.revision + 1) })).status, 403, 'a revision the ticket is not at');
  assert.equal((await get(f.checker.token, early, patch, { projectId: await b.project('Elsewhere') })).status, 403, 'a project it is not scoped to');
  assert.equal((await get(f.checker.token, early, uuid())).status, 404, 'a file that does not exist');
  assert.equal((await get(f.checker.token, early, 'x')).status, 404, 'not an id');
  // The approval is what lets a file through, and only for the attempt that was approved.
  await b.db.query("UPDATE hosted_task_latest SET state='review' WHERE task_id=$1", [cover!.id]);
  assert.equal((await get(f.checker.token, early, tests)).status, 404, 'a result that is no longer approved');
  await b.db.query("UPDATE hosted_task_latest SET state='verified' WHERE task_id=$1", [cover!.id]);
  assert.equal((await get(f.checker.token, early, tests)).status, 200);
  await b.db.query('UPDATE hosted_task_outputs SET lease_id=$2 WHERE id=$1', [tests, uuid()]);
  assert.equal((await get(f.checker.token, early, tests)).status, 404, 'an attempt nobody approved');
  await b.ok(b.owner, 'server.output.remove', { id: patch });
  assert.equal((await get(f.checker.token, early, patch)).status, 410, 'removed by a person');
  await b.db.query("UPDATE hosted_task_leases SET expires_at=clock_timestamp()-interval '1 second' WHERE task_id=$1", [last!.id]);
  assert.equal((await get(f.checker.token, early, patch)).status, 403, 'an expired lease');
});

// Spec: MUS-SPEC-13-1311T (docs/spec/clauses/13-muster-server.md#mus-spec-13-1311t)
test('Work goes on without a file that cannot be fetched and says so; a restart or a lost lease during the fetch never runs the work twice', async t => {
  if (skip(t)) return;
  const b = await leadServer(t), f = await coding(b, t);
  await Promise.all([b.runWorker(f.coder, job => { output(job, 'big.csv', 'x'.repeat(600_000)); output(job, 'gone.md', 'later removed'); return f.fix(job); }), b.runWorker(f.tester, f.cover)]);
  const [fix, cover, last] = await b.tickets(f.projectId);
  await b.approve(b.owner, fix!, 'Good.'); await b.approve(b.owner, cover!, 'Good.');
  await b.ok(b.owner, 'server.output.remove', { id: (await b.db.query("SELECT id FROM hosted_task_outputs WHERE name='gone.md'")).rows[0].id });

  const dir = scratch(t), http = new HttpTransport(b.url, f.checker.token);
  let runs = 0, asked = 0, mode: 'stop' | 'lose' | 'damage' = 'stop', seen: Job | undefined;
  const transport: Transport = { call: http.call.bind(http), upload: http.upload.bind(http), download: async (request, options) => {
    asked++;
    if (mode === 'stop' && asked === 2) { first.runtime.stop(); throw new WorkerNetworkError('The connection dropped.'); }
    if (mode === 'lose') { await b.db.query("UPDATE hosted_task_leases SET expires_at=clock_timestamp()-interval '1 second' WHERE task_id=$1", [last!.id]); return http.download(request, options); }
    const bytes = await http.download(request, options);
    return bytes.toString().includes('refund.test.mjs') ? Buffer.concat([bytes, Buffer.from('!')]) : bytes;
  } };
  const executor = { run: async (job: Job) => { runs++; seen = job; return done('Update: looked at what arrived.'); } };
  const start = () => inProcess({ gateway: b.url }, f.checker.token, dir, { transport, executor, taskBytes: 1_000_000 });

  // The program stops in the middle of the fetch. Nothing has run, so the next start fetches again and runs it once.
  const first = start(); await first.runtime.run();
  assert.equal(runs, 0); assert.equal((await first.journal.list()).records[0]!.phase, 'acked');
  mode = 'damage'; await start().runtime.run();
  assert.equal(runs, 1);
  const results = told(seen!).results, byName = Object.fromEntries(results.flatMap(r => r.files ?? []).map(x => [x.name, x.path ?? x.missing]));
  assert.equal(byName['fix.patch'], 'inputs/1/fix.patch'); assert.equal(byName['gone.md'], 'removed by a person');
  assert.match(byName['big.csv']!, /room/); assert.match(byName['test.patch']!, /intact/);
  assert.equal(existsSync(join(seen!.workDir, 'inputs/2/test.patch')), false);
  const evidence = (await b.tickets(f.projectId))[2]!.evidence.join('\n');
  assert.match(evidence, /Files received: #1 fix\.patch/);
  assert.match(evidence, /Files not received: .*#1 big\.csv .*#1 gone\.md \(removed by a person\).*#2 test\.patch/);

  // Sent back and claimed again; this time the lease ends while a file is on its way. The work never starts.
  await b.sendBack(b.owner, last!, 'Look again.');
  mode = 'lose'; await start().runtime.run();
  assert.equal(runs, 1);
  const kept = (await b.tickets(f.projectId))[2]!;
  assert.equal(kept.state, 'needs-input'); assert.ok(kept.evidence.at(-1)!.startsWith('Changes requested:'), 'nothing was handed in');
});

// Spec: MUS-SPEC-13-1312B (docs/spec/clauses/13-muster-server.md#mus-spec-13-1312b)
test('Two files with the same contents under different names are both kept', async t => {
  if (skip(t)) return;
  const b = await leadServer(t), f = await coding(b, t);
  await b.runWorker(f.coder, job => { output(job, 'march.csv', 'line,amount\n1,50\n'); output(job, 'april.csv', 'line,amount\n1,50\n'); return done('Update: nothing changed between the months.'); });
  const [fix] = await b.tickets(f.projectId);
  assert.equal(fix!.state, 'review');
  const kept = (await b.db.query('SELECT name,sha256,state FROM hosted_task_outputs WHERE task_id=$1 ORDER BY name', [fix!.id])).rows;
  assert.deepEqual(kept.map(r => [r.name, r.state]), [['april.csv', 'stored'], ['march.csv', 'stored']]);
  assert.equal(kept[0].sha256, kept[1].sha256);
  assert.match(fix!.evidence.join('\n'), /Files attached: april\.csv .*march\.csv/);
});

// Spec: MUS-SPEC-13-1312C (docs/spec/clauses/13-muster-server.md#mus-spec-13-1312c)
test('The evidence names only the files the server took, says why another was refused, and a restart sends the same result', async t => {
  if (skip(t)) return;
  const b = await leadServer(t), f = await coding(b, t);
  await b.runWorker(f.coder, job => { output(job, 'draft.md', 'Not wanted.\n'); return f.fix(job); });
  const [fix] = await b.tickets(f.projectId);
  await b.ok(b.owner, 'server.output.remove', { id: (await b.db.query("SELECT id FROM hosted_task_outputs WHERE name='draft.md'")).rows[0].id });
  await b.sendBack(b.owner, fix!, 'Leave the draft out.');

  // The agent hands the removed file in again. The program dies after the server has the result but before it has the answer, and the folder changes meanwhile.
  const dir = scratch(t), http = new HttpTransport(b.url, f.coder.token);
  let runs = 0, uploads = 0, workDir = '', dying = true;
  const sent: unknown[] = [];
  const transport: Transport = { download: http.download.bind(http), upload: (...args) => { uploads++; return http.upload(...args); }, call: async (command, input, options) => {
    if (command !== 'worker.complete') return http.call(command, input, options);
    sent.push(input);
    const answer = await http.call(command, input, options);
    if (!dying) return answer;
    dying = false; writeFileSync(join(workDir, 'outputs', 'late.md'), 'Written afterwards.\n'); first.runtime.stop();
    throw new WorkerNetworkError('The connection dropped.');
  } };
  const executor = { run: async (job: Job) => { runs++; workDir = job.workDir; output(job, 'draft.md', 'Still here.\n'); output(job, 'fix.patch', readFileSync(join(job.workDir, 'inputs/previous/fix.patch'), 'utf8')); return done('Update: handed in again.'); } };
  const start = () => inProcess({ gateway: b.url }, f.coder.token, dir, { transport, executor });
  const first = start(); await first.runtime.run();
  assert.equal((await first.journal.list()).records.length, 1, 'the result is still in the journal');
  await start().runtime.run();

  assert.equal(runs, 1); assert.equal(uploads, 2, 'nothing was offered to the server twice');
  assert.equal(sent.length, 2); assert.deepEqual(sent[1], sent[0]);
  const now = (await b.tickets(f.projectId))[0]!;
  assert.equal(now.state, 'review');
  const again = now.evidence.slice(now.evidence.findLastIndex(e => e.startsWith('Changes requested:')) + 1);
  const attached = again.filter(e => e.startsWith('Files attached:')), not = again.filter(e => e.startsWith('Files not attached:'));
  assert.equal(attached.length, 1); assert.match(attached[0]!, /fix\.patch/); assert.doesNotMatch(attached[0]!, /draft\.md/);
  assert.deepEqual(not, ['Files not attached: draft.md (the server refused it: This file was removed by a person and cannot be attached again.)']);
});

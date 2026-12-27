import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import type { TaskStageState } from '../../agent-app/src/shared/domains/project-governance-protocol.ts';
import type { ThreadCard, WorkspaceTaskDetail } from '../../agent-app/src/shared/domains/paperclip-protocol.ts';
import type { ProjectTaskView } from '../../agent-app/src/shared/domains/projects-protocol.ts';
import type { Job, Outcome } from '../src/worker/executor.ts';
import { leadServer, uuid, type LeadServer, type Who } from './lead-harness.ts';
import { skip } from './worker-harness.ts';

// The page of a ticket a Muster Server keeps: what was handed in, by whom, and the decision a person takes from it. Read and decided over HTTP with the
// same two commands the web page sends (`paperclip.task` with an id alone, `project.tasks.decide` with the revision the page showed).

const cost = (costUsd: number) => ({ provider: 'fake', model: 'fake-model', inputTokens: 1000, outputTokens: 100, costUsd, durationMs: 900, synthetic: true });
const open = (b: LeadServer, who: Who, id: string) => b.ok<WorkspaceTaskDetail>(who, 'paperclip.task', { id });
const stage = (d: WorkspaceTaskDetail): TaskStageState | null => (d.cards.find((c): c is Extract<ThreadCard, { kind: 'stage' }> => c.kind === 'stage'))?.stage ?? null;
const turns = (d: WorkspaceTaskDetail) => d.comments.filter(c => c.id.startsWith('handin:') || c.id.startsWith('files:'));
const decide = (b: LeadServer, who: Who, d: WorkspaceTaskDetail, decision: 'approve' | 'request_changes', note?: string) =>
  b.rpc(who, 'project.tasks.decide', { projectId: d.task.projectId, id: d.task.id, decision, ...(note ? { note } : {}), revision: stage(d)?.reviewedRevision ?? 0 });
const add = (b: LeadServer, projectId: string, title: string, owner: string, acceptance = 'Hand in the quantity.') =>
  b.ok<ProjectTaskView>(b.owner, 'project.tasks.add', { projectId, title, acceptance, dependencies: [], owner: { kind: 'user', id: owner }, requestId: uuid() });

// Spec: MUS-SPEC-13-1310R (docs/spec/clauses/13-muster-server.md#mus-spec-13-1310r)
test('The page of a hosted ticket shows what each attempt handed in, its files and its cost, and the decision goes through with the revision that was shown', async t => {
  if (skip(t)) return;
  const b = await leadServer(t), projectId = await b.project('Goods in'), counter = await b.worker(projectId, 'counter');
  const editor = await b.person('erin', projectId, 'editor'), viewer = await b.person('vic', projectId, 'viewer'), outsider = await b.person('olly');
  const ticket = await add(b, projectId, 'Count the chairs received', counter.id);
  assert.equal(stage(await open(b, b.owner, ticket.id)), null, 'nothing is handed in, so there is nothing to decide');

  // The first attempt ends in an error the provider reported.
  await b.runWorker(counter, async (): Promise<Outcome> => ({ ok: false, entries: ['Execution failed: 429 rate_limit_error'], usage: cost(0.01) }));
  let page = await open(b, editor, ticket.id);
  assert.match(stage(page)!.problem!, /429 rate_limit_error/); assert.equal((await decide(b, editor, page, 'approve')).body.code, 'run-failed');
  assert.equal((await decide(b, editor, page, 'request_changes', 'Try again after the limit resets.')).status, 200);
  assert.equal(stage(await open(b, editor, ticket.id)), null, 'sent back: it waits for the worker, not for a person');

  // The second attempt hands in a value, a sentence and a file.
  await b.runWorker(counter, async (job: Job): Promise<Outcome> => {
    await mkdir(join(job.workDir, 'outputs'), { recursive: true }); await writeFile(join(job.workDir, 'outputs', 'count.csv'), 'line,qty\n1,46\n');
    return { ok: true, entries: ['Update: counted the pallet twice.', 'Finding: GRN-77 | received quantity = 46', 'The command exited normally.'], usage: cost(0.02) };
  });
  page = await open(b, editor, ticket.id);
  const [failed, done] = turns(page); assert.equal(turns(page).length, 2);
  assert.match(failed!.body, /429 rate_limit_error/); assert.equal(done!.author.label, 'counter'); assert.notEqual(done!.runId, failed!.runId, 'two attempts');
  assert.match(done!.body, /counted the pallet twice/); assert.doesNotMatch(done!.body, /Finding:|exited normally/);
  assert.deepEqual(done!.findings, [{ source: 'GRN-77', key: 'received quantity', value: '46' }]);
  assert.deepEqual([failed!.files, done!.files!.map(f => [f.name, f.state])], [undefined, [['count.csv', 'stored']]]);
  assert.deepEqual(page.receipts.map(r => [r.runId, r.costUsd]).sort(), [[failed!.runId, 0.01], [done!.runId, 0.02]].sort(), 'both attempts keep their cost, each on its own turn');

  // Who may decide, and what the others are told.
  assert.deepEqual([stage(page)!.locked, stage(page)!.problem, stage(page)!.approverName], [undefined, undefined, 'You']);
  assert.deepEqual(stage(page)!.history.map(h => [h.by, h.note]), [['erin', 'Try again after the limit resets.']]);
  const read = await open(b, viewer, ticket.id);
  assert.match(stage(read)!.locked!, /view-only access/); assert.deepEqual(turns(read), turns(page), 'a viewer reads the same evidence');
  assert.equal((await decide(b, viewer, read, 'approve')).status, 403, 'the server refuses what the page does not offer');
  const none = await b.rpc(outsider, 'paperclip.task', { id: ticket.id }); assert.notEqual(none.status, 200); assert.doesNotMatch(JSON.stringify(none.body), /GRN-77|chairs/);

  // A decision needs the revision the person was looking at, and one that has moved on is refused.
  assert.equal((await b.rpc(editor, 'project.tasks.decide', { projectId, id: ticket.id, decision: 'approve' })).status, 400);
  assert.equal((await b.rpc(editor, 'project.tasks.decide', { projectId, id: ticket.id, decision: 'approve', revision: stage(page)!.reviewedRevision! - 1 })).status, 409);
  assert.equal((await decide(b, editor, page, 'approve', 'The count matches the slip.')).status, 200);
  const after = stage(await open(b, b.owner, ticket.id))!;
  assert.deepEqual([after.status, after.approverName, after.feedback], ['approved', 'erin', 'The count matches the slip.']);
  assert.equal((await b.tickets(projectId))[0]!.state, 'verified');
});

// Spec: MUS-SPEC-13-1310S (docs/spec/clauses/13-muster-server.md#mus-spec-13-1310s)
test('A person’s own hand-in is decided by someone else, and evidence carried over from another storage names nobody as its author', async t => {
  if (skip(t)) return;
  const b = await leadServer(t), projectId = await b.project('Goods in'), erin = await b.person('erin', projectId, 'editor');
  const ticket = await add(b, projectId, 'Read the delivery slip', erin.id), key = { projectId, id: ticket.id, revision: ticket.revision };
  const { leaseId } = await b.ok(erin, 'project.tasks.dispatch', { ...key, action: 'claim', requestId: uuid() });
  await b.ok(erin, 'project.tasks.dispatch', { ...key, leaseId, action: 'ack', requestId: uuid() });
  await b.ok(erin, 'project.tasks.dispatch', { ...key, leaseId, action: 'complete', entries: ['Finding: slip 9 | boxes = 12'], requestId: uuid() });
  const mine = await open(b, erin, ticket.id), theirs = await open(b, b.owner, ticket.id);
  assert.match(stage(mine)!.locked!, /someone else has to check it/); assert.equal((await decide(b, erin, mine, 'approve')).status, 403);
  assert.deepEqual([turns(mine)[0]!.author.label, turns(theirs)[0]!.author.label, turns(theirs)[0]!.author.kind], ['You', 'erin', 'user']);
  assert.equal((await decide(b, b.owner, theirs, 'approve')).status, 200);

  // A ticket that was moved here with its evidence: the row's actor moved it and wrote none of it.
  const moved = await add(b, projectId, 'Older count', erin.id);
  await b.db.query(`UPDATE hosted_task_history SET operation='project.tasks.migrate', record=jsonb_set(record,'{evidence}','["Counted by hand last month."]') WHERE task_id=$1`, [moved.id]);
  const turn = turns(await open(b, b.owner, moved.id))[0]!;
  assert.deepEqual([turn.author.id, turn.author.label, turn.body, turn.runId], [null, 'Before the move to this server', 'Counted by hand last month.', null]);
});

// Spec: MUS-SPEC-13-1310T (docs/spec/clauses/13-muster-server.md#mus-spec-13-1310t)
test('Tickets that disagree say so on each page with the other ticket’s value, and only a recorded reason lets one of them through', async t => {
  if (skip(t)) return;
  const b = await leadServer(t), projectId = await b.project('Goods in'), first = await b.worker(projectId, 'counter'), second = await b.worker(projectId, 'recounter');
  const one = await add(b, projectId, 'Count the chairs', first.id), two = await add(b, projectId, 'Count the chairs again', second.id);
  await b.runWorker(first, () => ({ ok: true, entries: ['Finding: GRN-77 | received quantity = 46'] })); await b.runWorker(second, () => ({ ok: true, entries: ['Finding: grn-77 | Received quantity = 50'] }));
  let a = await open(b, b.owner, one.id), z = await open(b, b.owner, two.id);
  assert.deepEqual(stage(a)!.conflicts!.map(c => [c.value, c.others]), [['46', [{ value: '50', tickets: ['Count the chairs again'] }]]]);
  assert.deepEqual(stage(z)!.conflicts!.map(c => [c.value, c.others]), [['50', [{ value: '46', tickets: ['Count the chairs'] }]]]);
  const vague = await decide(b, b.owner, a, 'approve', 'Looks right.'); assert.equal(vague.status, 400); assert.match(String(vague.body.error), /Your note does not confirm the result/);
  const plain = await decide(b, b.owner, a, 'approve', 'Matches the slip.'); assert.deepEqual([plain.status, plain.body.code], [409, 'conflicted'], String(plain.body.error));
  const c = stage(a)!.conflicts![0]!;
  assert.equal((await decide(b, b.owner, a, 'approve', `Resolution: ${c.source} | ${c.key} = ${c.value} because the slip was signed for 46`)).status, 200);
  a = await open(b, b.owner, one.id); assert.match(stage(a)!.feedback!, /signed for 46/); assert.equal(stage(a)!.conflicts, undefined);
  z = await open(b, b.owner, two.id); assert.equal(stage(z)!.conflicts!.length, 1, 'the other one still disagrees with what was approved');
  assert.equal((await decide(b, b.owner, z, 'request_changes', 'Count again: the slip says 46.')).status, 200);
});

// Spec: MUS-SPEC-13-1310U (docs/spec/clauses/13-muster-server.md#mus-spec-13-1310u)
test('Evidence that counts goods that failed to arrive can be approved, evidence of a broken check cannot, and the refusal names the line', async t => {
  if (skip(t)) return;
  const b = await leadServer(t), projectId = await b.project('Goods in'), counter = await b.worker(projectId, 'counter');
  const honest = await add(b, projectId, 'Compare the order and the receipt', counter.id);
  await b.runWorker(counter, () => ({ ok: true, entries: ['Update: billed 50, received 46; 4 failed to arrive.'] }));
  assert.equal((await decide(b, b.owner, await open(b, b.owner, honest.id), 'approve')).status, 200);
  const broken = await add(b, projectId, 'Build the importer', counter.id);
  await b.runWorker(counter, () => ({ ok: true, entries: ['Update: wrote the importer.', 'Update: 2 failed to compile.'] }));
  const page = await open(b, b.owner, broken.id), no = await decide(b, b.owner, page, 'approve');
  assert.equal(no.status, 400); assert.match(no.body.error!, /The evidence says "Update: 2 failed to compile\."/);
  assert.equal((await decide(b, b.owner, page, 'request_changes', 'Fix the two files that do not compile.')).status, 200);
});

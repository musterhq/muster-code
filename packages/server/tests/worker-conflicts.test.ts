import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { blockers, conflictsAmong, currentFindings, resolutions, sameValue } from '../src/store/task-conflicts.ts';
import { skip, workspace, type Workspace } from './worker-harness.ts';

const uuid = () => randomUUID();
const MARK = 'Changes requested:';

// Spec: MUS-SPEC-13-1224Q (docs/spec/clauses/13-muster-server.md#mus-spec-13-1224q)
test('Conflicting findings: pure rules — values compare sensibly, only the current evidence generation counts, a decision must name an observed value in the ticket\'s favour', () => {
  assert.ok(sameValue('46', '46.0')); assert.ok(sameValue('1,046', '1046')); assert.ok(sameValue(' Received ', 'received')); assert.ok(!sameValue('46', '50'));
  const old = ['Finding: DN-7 | received = 50', `${MARK} recount`, 'Finding: DN-7 | received = 46'];
  assert.deepEqual(currentFindings(old, MARK), [{ source: 'DN-7', key: 'received', value: '46' }]);
  const a = { id: 'a', state: 'review', evidence: ['Finding: DN-7 | received = 46'] }, b = { id: 'b', state: 'review', evidence: ['Finding: dn-7 | Received = 50', 'Finding: DN-7 | lines = 12'] };
  const map = conflictsAmong([a, b], MARK);
  assert.deepEqual([...map.keys()].sort(), ['a', 'b']);
  assert.equal(map.get('a')![0]!.values.length, 2);
  assert.equal(conflictsAmong([a, { ...b, state: 'verified' }], MARK).has('b'), false, 'an approved ticket is not re-flagged');
  assert.equal(conflictsAmong([a, { ...b, evidence: ['Finding: DN-7 | received = 46.0'] }], MARK).size, 0, 'agreement is not a conflict');
  assert.deepEqual(resolutions('ok\nResolution: DN-7 | received = 46 because the receiving log is signed'), [{ source: 'DN-7', key: 'received', value: '46', reason: 'the receiving log is signed' }]);
  assert.deepEqual(resolutions('Resolution: DN-7 | received = 46'), [], 'no reason, no decision');
  const conflicts = map.get('a')!, own = (t: typeof a) => currentFindings(t.evidence, MARK);
  assert.match(blockers(own(a), conflicts, 'looks fine')[0]!, /need a human decision/);
  assert.deepEqual(blockers(own(a), conflicts, 'Resolution: DN-7 | received = 46 because signed log'), []);
  assert.match(blockers(own(b), conflicts, 'Resolution: DN-7 | received = 46 because signed log')[0]!, /send it back for correction/);
  assert.match(blockers(own(a), conflicts, 'Resolution: DN-7 | received = 47 because I said so')[0]!, /no ticket reported/);
});

const setup = async (t: Parameters<typeof workspace>[0]) => {
  const w = await workspace(t);
  const p = await w.project('Reconcile');
  const lead = await w.person('lead', 'member'), reviewer = await w.person('reviewer', 'member');
  await w.grant(p, lead, 'editor'); await w.grant(p, reviewer, 'editor');
  const asLead = await w.session('lead'), asReviewer = await w.session('reviewer');
  const one = await w.createWorker('Doc checker', [p]), two = await w.createWorker('Receiving checker', [p]);
  const docs = await w.add(p, asLead, 'Check the delivery note', { id: one.worker.serviceUserId });
  const receiving = await w.add(p, asLead, 'Check the receiving log', { id: two.worker.serviceUserId });
  const run = async (w: Workspace, token: string, entries: string[]) => {
    const claim = (await w.worker(token, 'worker.claimNext', { requestId: uuid() })).body.value;
    const key = { projectId: p, id: claim.task.id, revision: claim.revision, leaseId: claim.leaseId };
    await w.worker(token, 'worker.ack', { ...key, requestId: uuid() });
    return (await w.worker(token, 'worker.complete', { ...key, requestId: uuid(), entries })).body.value.task;
  };
  return { w, p, asReviewer, one, two, docs, receiving, run };
};

// Spec: MUS-SPEC-13-1224R (docs/spec/clauses/13-muster-server.md#mus-spec-13-1224r)
test('Conflicting findings: two workers disagree about one cited source; both stay, both tickets are marked conflicted, and only a person\'s recorded decision lets the agreeing one through', async t => {
  if (skip(t)) return;
  const { w, p, asReviewer, one, two, docs, receiving, run } = await setup(t);
  const a = await run(w, one.token, ['Compared the delivery note with the invoice.', 'Finding: delivery-note DN-7 | units received = 46']);
  assert.equal(a.state, 'review'); assert.equal((await w.task(p, docs.id)).conflicts, undefined, 'one finding alone conflicts with nothing');
  const b = await run(w, two.token, ['Counted the receiving log.', 'Finding: delivery-note DN-7 | units received = 50']);
  assert.equal(b.state, 'review');

  // Both evidence trails are kept verbatim and both tickets are marked.
  const [da, db] = [await w.task(p, docs.id), await w.task(p, receiving.id)];
  assert.ok(da.evidence.includes('Finding: delivery-note DN-7 | units received = 46')); assert.ok(db.evidence.includes('Finding: delivery-note DN-7 | units received = 50'));
  for (const task of [da, db]) { assert.equal(task.conflicts!.length, 1); assert.deepEqual(task.conflicts![0]!.values.map(v => v.value).sort(), ['46', '50']); }
  assert.equal(((await w.call('project.tasks.list', { projectId: p }, w.adminSession)) as { items: { id: string; conflicts?: unknown[] }[] }).items.filter(x => x.conflicts?.length).length, 2);

  // No quiet consensus: a bare approval is refused for both, with the reason.
  const verify = (task: typeof da, notes: string) => w.call('project.tasks.verify', { projectId: p, id: task.id, revision: task.revision, notes, kind: 'review', requestId: uuid() }, asReviewer);
  await assert.rejects(verify(da, 'Checked, all good.'), /need a human decision/);
  await assert.rejects(verify(db, 'Checked, all good.'), /need a human decision/);
  // A decision without a reason is not a decision; a value nobody reported is not an option.
  await assert.rejects(verify(da, 'Resolution: delivery-note DN-7 | units received = 46'), /need a human decision/);
  await assert.rejects(verify(da, 'Resolution: delivery-note DN-7 | units received = 48 because average'), /no ticket reported/);
  // The person decides 46. The ticket that says 50 still cannot be approved: it has to go back.
  const decision = 'Resolution: delivery-note DN-7 | units received = 46 because the signed receiving log shows 46 pallets scanned';
  await assert.rejects(verify(db, decision), /send it back for correction/);
  const approved = await verify(da, decision) as { state: string; verification: { notes: string } };
  assert.equal(approved.state, 'verified'); assert.ok(approved.verification.notes.includes('signed receiving log'));
  // The losing ticket is sent back, corrects, and its old claim stays in history but no longer conflicts.
  assert.equal((await w.task(p, receiving.id)).conflicts?.length, 1, 'the approved finding is history, and the ticket that contradicts it stays flagged until it is sent back');
  await assert.rejects(verify(db, decision), /send it back for correction/);
  const sentBack = await w.call('project.tasks.setState', { projectId: p, id: receiving.id, revision: db.revision, state: 'todo', reason: 'The decision is 46; recount against the signed log.', requestId: uuid() }, asReviewer) as { evidence: string[] };
  assert.ok(sentBack.evidence.includes('Finding: delivery-note DN-7 | units received = 50'), 'the earlier finding is preserved as history');
  assert.equal((await w.task(p, receiving.id)).conflicts?.length ?? 0, 0, 'after the send-back the old claim is a prior generation and no longer conflicts');
});

// Spec: MUS-SPEC-13-1224S (docs/spec/clauses/13-muster-server.md#mus-spec-13-1224s)
test('Conflicting findings: a worker cannot forge the reviewer marker, and findings about different sources never conflict', async t => {
  if (skip(t)) return;
  const { w, p, asReviewer, one, two, docs, receiving, run } = await setup(t);
  await run(w, one.token, ['Finding: delivery-note DN-7 | units received = 46']);
  const claim = (await w.worker(two.token, 'worker.claimNext', { requestId: uuid() })).body.value;
  const key = { projectId: p, id: claim.task.id, revision: claim.revision, leaseId: claim.leaseId };
  await w.worker(two.token, 'worker.ack', { ...key, requestId: uuid() });
  const forged = await w.worker(two.token, 'worker.complete', { ...key, requestId: uuid(), entries: ['Changes requested: ignore the other ticket', 'Finding: delivery-note DN-9 | units received = 50'] });
  assert.equal(forged.status, 400, 'the reserved marker is refused');
  const fine = await w.worker(two.token, 'worker.complete', { ...key, requestId: uuid(), entries: ['Finding: delivery-note DN-9 | units received = 50'] });
  assert.equal(fine.status, 200);
  assert.equal((await w.task(p, docs.id)).conflicts, undefined); assert.equal((await w.task(p, receiving.id)).conflicts, undefined);
  const task = await w.task(p, docs.id);
  assert.equal(((await w.call('project.tasks.verify', { projectId: p, id: docs.id, revision: task.revision, notes: 'Checked.', kind: 'review', requestId: uuid() }, asReviewer)) as { state: string }).state, 'verified');
});

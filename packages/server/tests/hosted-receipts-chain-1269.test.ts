import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import type { LedgerView } from '../../agent-app/src/shared/domains/paperclip-protocol.ts';
import { GENESIS, deriveChainKey } from '../src/audit.ts';
import { skip, workspace } from './worker-harness.ts';

// The receipts behind the Ledger, the cost report and Outputs are usage reports workers send. The server's audit log was hash-chained but these were
// plain rows, so someone with database access could change a cost or add a receipt and nothing would show. Each receipt is now a link in a chain.

const uuid = () => randomUUID();
const usage = (costUsd: number) => ({ provider: 'fake', model: 'fake-model-1', inputTokens: 1000, outputTokens: 200, costUsd, durationMs: 1500, synthetic: true });

async function recorded(t: Parameters<typeof skip>[0], costs: number[]) {
  const known: { id: string; name: string }[] = [];
  const w = await workspace(t, undefined, 'postgres', { 'project.list': () => known.map(p => ({ id: p.id, name: p.name, goal: '', archived: false, primaryFolderId: null, folderIds: [] })), 'project.members.list': () => ({ members: [], settings: undefined }), 'paperclip.ledger': () => ({ entries: [], chain: { ok: true, entries: 0, head: GENESIS, brokenAt: null } }) });
  const projectId = await w.project('Receipts');
  known.push({ id: projectId, name: 'Receipts' });
  const { token, worker } = await w.createWorker('receipts-runner', [projectId], { maxActive: costs.length, synthetic: true });
  const tasks = [];
  for (const [i] of costs.entries()) tasks.push(await w.add(projectId, w.adminSession, `Ticket ${i + 1}`, { id: worker.serviceUserId }));
  const call = (command: string, input: object) => w.worker(token, command, { projectId, ...input });
  const report = async (cost: number) => {
    const got = await w.worker(token, 'worker.claimNext', { requestId: uuid() }); assert.ok((got.body.value as any)?.task, JSON.stringify(got.body));
    const claim = got.body.value as { leaseId: string; revision: number; task: { id: string } };
    const held = { id: claim.task.id, revision: claim.revision, leaseId: claim.leaseId };
    assert.equal((await call('worker.ack', { ...held, requestId: uuid() })).status, 200);
    const r = await call('worker.usage', { ...held, requestId: uuid(), usage: usage(cost) });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const done = await call('worker.complete', { ...held, requestId: uuid(), entries: ['Update: finished'] });
    assert.equal(done.status, 200, JSON.stringify(done.body));
    return held;
  };
  const held = [];
  for (const cost of costs) held.push(await report(cost));
  const tasksApi = w.store.hostedTasks!;
  const usageTable = (on: boolean) => w.db.query(`ALTER TABLE hosted_task_usage ${on ? 'ENABLE' : 'DISABLE'} TRIGGER hosted_task_usage_frozen`);
  const chainTable = (on: boolean) => w.db.query(`ALTER TABLE hosted_receipt_chain ${on ? 'ENABLE' : 'DISABLE'} TRIGGER hosted_receipt_chain_frozen`);
  return { w, tasksApi, held, usageTable, chainTable, tasks, projectId, call };
}

// Spec: MUS-SPEC-13-1269A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1269a)
test('every worker usage report is a link in a chain, and an edited, removed or injected receipt breaks it', async t => {
  if (skip(t)) return;
  const x = await recorded(t, [0.01, 0.013866, 0.2]);
  const ok = await x.tasksApi.verifyReceipts();
  assert.deepEqual({ ok: ok.ok, entries: ok.entries, keyed: ok.keyed, legacy: ok.legacy }, { ok: true, entries: 3, keyed: 0, legacy: 0 });

  const ledger = await x.w.call('paperclip.ledger', {}, x.w.adminSession) as LedgerView;
  const mine = ledger.entries.filter(e => e.projectId === x.projectId);
  assert.equal(mine.length, 3);
  assert.ok(mine.every(e => /^[0-9a-f]{64}$/.test(e.hash ?? '') && /^[0-9a-f]{64}$/.test(e.prevHash ?? '')), 'each ledger entry shows its link');
  const byPrev = new Map(mine.map(e => [e.prevHash, e]));
  let link = byPrev.get(GENESIS)!, walked = 1;
  assert.ok(link, 'the first receipt follows the genesis link');
  while (byPrev.has(link.hash)) { link = byPrev.get(link.hash)!; walked++; }
  assert.equal(walked, 3, 'the entries form one chain');
  assert.equal(link.hash, ok.head, 'the newest entry is the chain head');

  // A changed cost.
  await x.usageTable(false);
  await x.w.db.query(`UPDATE hosted_task_usage SET cost_micro=cost_micro+1 WHERE request_id=(SELECT request_id FROM hosted_task_usage ORDER BY reported_at LIMIT 1)`);
  const edited = await x.tasksApi.verifyReceipts();
  assert.equal(edited.ok, false);
  assert.match(edited.reason ?? '', /changed after it was recorded/);
  assert.ok(edited.brokenAt !== null);
  await x.w.db.query(`UPDATE hosted_task_usage SET cost_micro=cost_micro-1 WHERE request_id=(SELECT request_id FROM hosted_task_usage ORDER BY reported_at LIMIT 1)`);
  assert.equal((await x.tasksApi.verifyReceipts()).ok, true, 'putting the value back makes it verify again');

  // A receipt that never went through the server.

  const copy = (await x.w.db.query(`SELECT * FROM hosted_task_usage ORDER BY reported_at LIMIT 1`)).rows[0];
  await x.w.db.query(`INSERT INTO hosted_task_usage(org_id,project_id,task_id,revision,lease_id,request_id,actor,provider,model,input_tokens,output_tokens,cost_micro,duration_ms,synthetic,payload)
    VALUES($1,$2,$3,$4,$5,$6,$7,'fake','fake-model-1',1,1,1,1,true,'{}'::jsonb)`, [copy.org_id, copy.project_id, copy.task_id, copy.revision, copy.lease_id, uuid(), copy.actor]);
  const stray = await x.tasksApi.verifyReceipts();
  assert.equal(stray.ok, false);
  assert.match(stray.reason ?? '', /without going through the server/);
  await x.w.db.query(`DELETE FROM hosted_task_usage WHERE request_id NOT IN (SELECT request_id FROM hosted_receipt_chain)`);
  assert.equal((await x.tasksApi.verifyReceipts()).ok, true);
  await x.usageTable(true);

  // A receipt removed from the middle of the chain.
  const middle = (await x.w.db.query(`SELECT * FROM hosted_receipt_chain ORDER BY seq OFFSET 1 LIMIT 1`)).rows[0];
  await x.chainTable(false);
  await x.w.db.query('DELETE FROM hosted_receipt_chain WHERE seq=$1', [middle.seq]);
  const removed = await x.tasksApi.verifyReceipts();
  assert.equal(removed.ok, false);
  assert.match(removed.reason ?? '', /removed|does not follow/);
  await x.chainTable(true);
});

// Spec: MUS-SPEC-13-1269B (docs/spec/clauses/13-muster-server.md#mus-spec-13-1269b)
test('a signed receipt chain cannot be recomputed without the server key', async t => {
  if (skip(t)) return;
  const x = await recorded(t, [0.05]);
  const key = deriveChainKey(Buffer.alloc(32, 7), 'muster-receipt-chain-v1');
  let at: number | null = null;
  x.tasksApi.setReceiptSigner({ key, anchor: { get: () => at, set: n => { at = n; } } });
  const fresh = await x.w.createWorker('second-runner', [x.projectId], { maxActive: 1, synthetic: true });
  await x.w.add(x.projectId, x.w.adminSession, 'Signed ticket', { id: fresh.worker.serviceUserId });
  const claim = (await x.w.worker(fresh.token, 'worker.claimNext', { requestId: uuid() })).body.value as { leaseId: string; revision: number; task: { id: string } };
  const held = { projectId: x.projectId, id: claim.task.id, revision: claim.revision, leaseId: claim.leaseId };
  assert.equal((await x.w.worker(fresh.token, 'worker.ack', { ...held, requestId: uuid() })).status, 200);
  assert.equal((await x.w.worker(fresh.token, 'worker.usage', { ...held, requestId: uuid(), usage: usage(0.02) })).status, 200);

  const ok = await x.tasksApi.verifyReceipts();
  assert.deepEqual({ ok: ok.ok, entries: ok.entries, keyed: ok.keyed, legacy: ok.legacy }, { ok: true, entries: 2, keyed: 1, legacy: 0 }, 'the old plain receipt still verifies; the new one is signed');
  assert.equal(at, 2, 'the server remembers where signing started');

  x.tasksApi.setReceiptSigner({ key: null, anchor: null });
  const unkeyed = await x.tasksApi.verifyReceipts();
  assert.equal(unkeyed.ok, false);
  assert.match(unkeyed.reason ?? '', /cannot be checked/);
  x.tasksApi.setReceiptSigner({ key: deriveChainKey(Buffer.alloc(32, 9), 'muster-receipt-chain-v1'), anchor: null });
  assert.equal((await x.tasksApi.verifyReceipts()).ok, false, 'another key does not verify it');

  // Someone with database access edits the signed receipt and recomputes the plain digest: the key is what they lack.
  x.tasksApi.setReceiptSigner({ key, anchor: { get: () => at, set: () => undefined } });
  await x.usageTable(false);
  await x.w.db.query(`UPDATE hosted_task_usage SET cost_micro=1 WHERE request_id=(SELECT request_id FROM hosted_receipt_chain ORDER BY seq DESC LIMIT 1)`);
  assert.equal((await x.tasksApi.verifyReceipts()).ok, false);
  assert.equal((await x.w.db.query(`SELECT count(*)::int AS n FROM hosted_receipt_chain WHERE hash LIKE 'hmac1:%'`)).rows[0].n, 1);
});

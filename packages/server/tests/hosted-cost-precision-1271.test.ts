import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import type { LedgerView } from '../../agent-app/src/shared/domains/paperclip-protocol.ts';
import { skip, workspace } from './worker-harness.ts';

// A worker reports $0.013866. The server keeps whole millionths of a dollar, so nothing between the report and the page may round it to cents.
// Spec: MUS-SPEC-13-1271B (docs/spec/clauses/13-muster-server.md#mus-spec-13-1271b)
test('a sub-cent cost survives the receipt, the Ledger entry, the project cost report and the spend total', async t => {
  if (skip(t)) return;
  const known: { id: string; name: string }[] = [];
  const zero = { inputTokens: 0, cachedInputTokens: 0, cacheWriteTokens: 0, outputTokens: 0, reasoningOutputTokens: 0, requests: 0 };
  const w = await workspace(t, undefined, 'postgres', {
    'project.list': () => known.map(p => ({ id: p.id, name: p.name, goal: '', archived: false, primaryFolderId: null, folderIds: [] })),
    'project.members.list': () => ({ members: [], settings: undefined }),
    'paperclip.ledger': () => ({ entries: [], chain: { ok: true, entries: 0, head: '0'.repeat(64), brokenAt: null } }),
    'models.usage.project': (input: { projectId: string }) => ({ scope: 'project', id: input.projectId, rows: [], totals: zero, costUsd: null, unpricedTokens: 0, incrementalInput: false, updatedAt: null, tasks: [], chats: 0 }),
    'paperclip.dashboard': () => ({ days: [], runs: [], tasksByDay: [], activity: [], spend: { usd: null, pricedTurns: 0, unpricedTurns: 0, since: new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1)).toISOString(), source: 'ledger', tokens: 0 }, generatedAt: new Date().toISOString() }),
  });
  const projectId = await w.project('Precision');
  known.push({ id: projectId, name: 'Precision' });
  const { token, worker } = await w.createWorker('precise-runner', [projectId], { maxActive: 1, synthetic: true });
  const ticket = await w.add(projectId, w.adminSession, 'Tiny job', { id: worker.serviceUserId });
  const claim = (await w.worker(token, 'worker.claimNext', { requestId: randomUUID() })).body.value as { leaseId: string; revision: number; task: { id: string } };
  const held = { projectId, id: claim.task.id, revision: claim.revision, leaseId: claim.leaseId };
  assert.equal(ticket.id, claim.task.id);
  assert.equal((await w.worker(token, 'worker.ack', { ...held, requestId: randomUUID() })).status, 200);
  const sent = await w.worker(token, 'worker.usage', { ...held, requestId: randomUUID(), usage: { provider: 'fake', model: 'fake-model-1', inputTokens: 1000, outputTokens: 200, costUsd: 0.013866, durationMs: 1500, synthetic: true } });
  assert.equal(sent.status, 200, JSON.stringify(sent.body));

  assert.equal((await w.db.query(`SELECT cost_micro::int AS c FROM hosted_task_usage`)).rows[0].c, 13866, 'stored as whole millionths');
  const ledger = await w.call('paperclip.ledger', {}, w.adminSession) as LedgerView;
  assert.equal(ledger.entries.find(e => e.projectId === projectId)!.costUsd, 0.013866, 'the Ledger entry');
  const report = await w.call('models.usage.project', { projectId }, w.adminSession) as { costUsd: number | null; tasks: { costUsd: number | null }[] };
  assert.equal(report.costUsd, 0.013866, 'the project cost report');
  assert.equal(report.tasks[0]!.costUsd, 0.013866, 'and the ticket line in it');
  const spend = await w.call('paperclip.dashboard', { projectId, utcOffsetMinutes: 0 }, w.adminSession) as { spend: { usd: number | null } };
  assert.equal(spend.spend.usd, 0.013866, 'the Budget spend');
});

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { TurnLedger } from '../../agent-app/src/runtime/turn-ledger.ts';
import { costReport, ownCostReport } from '../src/cost.ts';
import { SqliteServerStore } from '../src/store/sqlite.ts';

const body = (id: string, chatId: string, startedAt: string, cost: number, projectId: string) => ({ id, chatId, runId: `run-${id}`, taskId: null, projectId, trigger: 'user', agent: 'agent',
  provider: 'custom', model: 'mock-1', tokens: { input: 1000, cached: 0, output: 100, reasoning: 0 }, costUsd: cost, tools: [], approvals: 0, tests: 0, files: null, startedAt, endedAt: startedAt.replace('00Z', '30Z'), durationMs: 30_000, outcome: 'completed' });

// Spec: MUS-SPEC-13-1280A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1280a)
test('A person who is not an administrator sees only their own spend: no other person, no unattributed count, no ledger size', async () => {
  const runtime = mkdtempSync(join(tmpdir(), 'ledger-'));
  try {
    const db = new DatabaseSync(join(runtime, 'muster-agent.sqlite'));
    const ledger = new TurnLedger(db);
    ledger.append(body('t1', 'chat-a', '2026-09-20T10:00:00Z', 0.25, 'p1'));
    ledger.append(body('t2', 'chat-b', '2026-09-20T11:00:00Z', 4, 'p-secret'));
    ledger.append(body('t3', 'chat-c', '2026-09-20T12:00:00Z', 9, 'p-secret'));
    db.close();
    const store = new SqliteServerStore(':memory:');
    const at = '2026-01-01T00:00:00Z';
    for (const id of ['ana', 'ben']) await store.createUser({ id, username: id, displayName: id.toUpperCase(), email: null, passwordHash: null, role: 'member', status: 'active', authProvider: 'local', createdAt: at, updatedAt: at, lastLoginAt: null });
    await store.addTurnActor({ chatId: 'chat-a', userId: 'ana', source: 'web', requestId: 'r1', at: '2026-09-20T09:59:59Z' });
    await store.addTurnActor({ chatId: 'chat-b', userId: 'ben', source: 'web', requestId: 'r2', at: '2026-09-20T10:59:59Z' });
    const full = await costReport({ runtimeDir: runtime, store, by: 'user' });
    assert.equal(full.totals.costUsd, 13.25, 'an administrator sees everyone');
    assert.equal(full.unattributed, 1);

    const mine = ownCostReport(full, 'ana');
    assert.deepEqual(mine.lines.map(l => l.key), ['ana']);
    assert.equal(mine.totals.costUsd, 0.25, 'the total is the person’s own spend, not the whole server’s');
    assert.equal(mine.totals.turns, 1);
    assert.equal(mine.unattributed, 0, 'the number of turns nobody owns is not theirs to know');
    assert.equal(mine.ledger.entries, 1, 'the size of the whole ledger is not theirs to know');
    assert.equal(mine.ledger.brokenAt, null);
    assert.ok(!JSON.stringify(mine).includes('BEN') && !JSON.stringify(mine).includes('p-secret'), 'nothing of another person or project');

    const nobody = ownCostReport(full, 'someone-with-no-turns');
    assert.equal(nobody.totals.costUsd, 0);
    assert.deepEqual(nobody.lines, []);
  } finally { rmSync(runtime, { recursive: true, force: true }); }
});

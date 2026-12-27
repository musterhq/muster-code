import assert from 'node:assert/strict';
import { test } from 'node:test';
import { skip, workspace } from './worker-harness.ts';

// A worker is a person's persistent computer. Two live computers with one name cannot be told apart on a phone or in a list.
// Spec: MUS-SPEC-13-1268A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1268a)
test('a computer name is unique among live computers, also under concurrent creates, and is free again after revoke', async t => {
  if (skip(t)) return;
  const w = await workspace(t);
  const p = await w.project('Names');
  const first = await w.createWorker('Studio Mac', [p]);

  for (const name of ['Studio Mac', '  studio mac ', 'STUDIO MAC']) {
    await assert.rejects(() => w.createWorker(name, [p]), (e: any) => e.status === 409 && e.code === 'duplicate-name' && /already (has|exists)|in use/i.test(e.message) && e.message.includes('Studio Mac'),
      `"${name}" is the same computer name`);
  }
  assert.equal((await w.call('server.workers.list', {}, w.adminSession) as unknown[]).length, 1, 'a refused name creates nothing, not even a service user');
  assert.equal((await w.db.query(`SELECT count(*)::int AS n FROM users WHERE auth_provider='worker'`)).rows[0].n, 1);

  const racers = await Promise.allSettled(Array.from({ length: 6 }, () => w.createWorker('Build box', [p])));
  assert.equal(racers.filter(r => r.status === 'fulfilled').length, 1, 'exactly one of six simultaneous creates wins the name');

  await w.call('server.workers.revoke', { id: first.worker.id }, w.adminSession);
  const again = await w.createWorker('Studio Mac', [p]);
  assert.notEqual(again.worker.id, first.worker.id, 'a revoked computer frees its name');
  await w.createWorker('Studio Mac 2', [p]);
});

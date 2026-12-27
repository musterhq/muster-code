/**
 * Security review follow-up (finding F5): when a step of the removal cascade fails, the removal is remembered and run again, so a person
 * who was removed never keeps a connector, worker or lease because one step failed once. Local fakes only (in-memory SQLite, a hook that fails).
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AuditLog } from '../src/audit.ts';
import { Accounts } from '../src/auth/accounts.ts';
import { SqliteServerStore } from '../src/store/sqlite.ts';
import type { UserRecord } from '../src/store/types.ts';

const at = '2026-01-01T00:00:00.000Z';
const person = (id: string, role: UserRecord['role']): UserRecord => ({ id, username: id, displayName: id, email: null, passwordHash: null, role, status: 'active', authProvider: 'local', createdAt: at, updatedAt: at, lastLoginAt: null });

async function world() {
  const store = new SqliteServerStore(':memory:'), audit = new AuditLog(store), accounts = new Accounts(store, audit);
  const owner = person('owner', 'owner'), a = person('a', 'member'), b = person('b', 'member');
  for (const u of [owner, a, b]) await store.createUser(u);
  return { store, audit, accounts, owner, a, b };
}
const revoked = async (w: Awaited<ReturnType<typeof world>>) => (await w.store.iterateAudit()).filter(r => r.action === 'auth.access.revoked' || r.action === 'auth.access.removal.completed');

// Spec: MUS-SPEC-13-1242D (docs/spec/clauses/13-muster-server.md#mus-spec-13-1242d)
test('a removal whose cascade step failed is remembered and finished by the next revoke, restart or sweep, once, without a second removal notice', async () => {
  const w = await world();
  const ran: string[] = [];
  let fail = true;
  w.accounts.onRemoval(async id => { ran.push(`steps:${id}`); if (fail) throw new Error('database busy'); return { connectorsSuspended: ['c1'] }; });
  w.accounts.onRemoval(async id => { ran.push(`other:${id}`); return { workersRevoked: ['w1'] }; });
  await w.accounts.revokeUser(w.owner, 'a');
  assert.deepEqual((await revoked(w)).map(r => [r.action, r.detail.cascadeErrors]), [['auth.access.revoked', ['database busy']]], 'the failure is on the record');
  assert.deepEqual(await w.accounts.pendingRemovals(), ['a'], 'and the removal is remembered');

  // The next revoke of anyone finishes it: the hooks run again for the first person, and the one that failed now succeeds.
  fail = false;
  await w.accounts.revokeUser(w.owner, 'b');
  assert.deepEqual(await w.accounts.pendingRemovals(), [], 'nothing is left pending once every step succeeded');
  const done = (await revoked(w)).filter(r => r.action === 'auth.access.removal.completed');
  assert.deepEqual(done.map(r => [r.target, r.detail.connectorsSuspended]), [['user:a', ['c1']]], 'finishing it is one audit entry of its own');
  const before = ran.length;
  await w.accounts.revokeUser(w.owner, 'a');
  assert.equal(ran.length, before, 'a repeat revoke of a finished removal runs nothing and writes nothing');
  assert.equal((await revoked(w)).filter(r => r.action === 'auth.access.revoked').length, 2, 'one removal notice per person');

  // A restart: a marker left in the store is picked up by resumePendingRemovals.
  const c = person('c', 'member'); await w.store.createUser(c);
  fail = true; await w.accounts.revokeUser(w.owner, 'c');
  assert.deepEqual(await w.accounts.pendingRemovals(), ['c']);
  const again = new Accounts(w.store, w.audit); again.onRemoval(async () => ({ resumed: true }));
  assert.deepEqual(await again.resumePendingRemovals(), { finished: ['c'], stillPending: [] });
  assert.deepEqual(await again.pendingRemovals(), []);
  // A step that keeps failing stays pending and is counted, never silently dropped.
  const d = person('d', 'member'); await w.store.createUser(d);
  const stuck = new Accounts(w.store, w.audit); stuck.onRemoval(async () => { throw new Error('still broken'); });
  await stuck.revokeUser(w.owner, 'd');
  assert.deepEqual(await stuck.resumePendingRemovals(), { finished: [], stillPending: ['d'] });
  assert.equal((await w.store.userById('d'))!.status, 'revoked', 'the person is out whatever happens to the cascade');
  // Letting the person back in drops the marker: the cascade never runs on someone who is active again.
  await w.accounts.restoreUser(w.owner, 'd');
  let ranOnRestored = false; stuck.onRemoval(async () => { ranOnRestored = true; });
  assert.deepEqual(await stuck.resumePendingRemovals(), { finished: [], stillPending: [] });
  assert.equal(ranOnRestored, false);
  assert.deepEqual(await stuck.pendingRemovals(), []);
});

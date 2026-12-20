import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RuntimeHost } from '../src/runtime-host.ts';
import { dispatch, type RpcContext } from '../src/rpc.ts';
import { SqliteServerStore } from '../src/store/sqlite.ts';
import { AuditLog } from '../src/audit.ts';
import type { UserRecord } from '../src/store/types.ts';

async function seedUsers(store: SqliteServerStore) {
  for (const id of ['a', 'b', 'admin']) await store.createUser({
    id, username:id, displayName:id, role:id === 'admin' ? 'admin' : 'member', status:'active',
    email:null, passwordHash:null, authProvider:'local', createdAt:'', updatedAt:'', lastLoginAt:null,
  });
}

// Spec: MUS-SPEC-11-117A (docs/spec/clauses/11-memory.md#mus-spec-11-117a)
test('account memory follows organisation defaults and enforced choices', async t => {
  const store = new SqliteServerStore(':memory:');
  t.after(() => store.close());
  await seedUsers(store);
  const snapshot = { folders: [], projects: [], chats: [] };
  const ctx = { store, audit: new AuditLog(store), runtime: { running: true, snapshot: () => snapshot, cachedSnapshot: () => snapshot, invoke: async () => 'invoked' } } as unknown as RpcContext;
  const call = (id: string, cmd = 'server.memory.get', input = {}) => dispatch(ctx, { user: { id, role: id === 'admin' ? 'admin' : 'member' } as UserRecord, via: 'token' }, cmd, input) as Promise<{ effective: string; account: string | null }>;
  const set = (id: string, engine: string, locked = false) => call(id, 'server.memory.policy', { engine, locked });
  assert.equal((await call('a')).effective, 'auto');
  await assert.rejects(set('a', 'off'), /admin/i);
  await assert.rejects(set('admin', 'bogus'), /engine/i);
  await set('admin', 'local');
  await call('a', 'server.memory.account', { engine: 'hindsight', userId: 'b' });
  assert.equal((await call('a')).effective, 'hindsight');
  assert.equal((await call('b')).effective, 'local');
  await set('admin', 'local', true);
  await assert.rejects(call('a', 'server.memory.account', { engine: 'auto' }), /locked/i);
  await assert.rejects(call('a', 'hindsight.recall'), /local/i);
  assert.equal(await call('a', 'memory.list'), 'invoked');
  await set('admin', 'off', true);
  for (const cmd of ['memory.rememberText', 'memory.browse', 'memory.add', 'memory.list', 'hindsight.retain']) await assert.rejects(call('a', cmd), /disabled/i);
  await set('admin', 'auto');
  assert.equal((await call('a')).effective, 'hindsight');
  assert.equal((await call('a', 'server.memory.account', { engine: null })).effective, 'auto');
  assert.equal((await ctx.audit.verify()).ok, true);
});

// Spec: MUS-SPEC-11-117E (docs/spec/clauses/11-memory.md#mus-spec-11-117e)
test('runtime host carries each memory decision through asynchronous work', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'muster-memory-host-'));
  const store = new SqliteServerStore(':memory:');
  const runtime = new RuntimeHost({dataDir: dir, runtimeDir: dir, box: {
    isEncryptionAvailable: () => false, getSelectedStorageBackend: () => 'none',
    encryptString() { throw new Error('No keys in fixture'); }, decryptString() { throw new Error('No keys in fixture'); },
  }});
  t.after(async () => { await runtime.dispose(); await store.close(); rmSync(dir, {recursive: true, force: true}); });
  writeFileSync(join(dir, 'service.cjs'), `exports.createAgentService = ({memoryAccess}) => ({
    async invoke(command) {
      if (command === 'app.snapshot') return {folders: [], projects: [], chats: []};
      await new Promise(resolve => setImmediate(resolve));
      return memoryAccess?.();
    }, async dispose() {}
  });`);
  runtime.start();
  await seedUsers(store);
  const ctx = {store, runtime, audit: new AuditLog(store)} as unknown as RpcContext;
  const read = (id: string) => dispatch(ctx, {user: {id, role: 'member'} as UserRecord, via: 'token'}, 'memory.status', {account: 'other'});
  await store.setMeta('memory.account:a', 'local');
  assert.deepEqual(await Promise.all([read('a'), read('b')]), [{account: 'a', engine: 'local'}, {account: 'b', engine: 'auto'}]);
  assert.deepEqual(await runtime.invoke('memory.status', {}), {account: '', engine: 'off'});
});

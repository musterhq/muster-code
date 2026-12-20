import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { RuntimeHost } from '../src/runtime-host.ts';
import { memoryAccess } from '../src/memory-policy.ts';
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

// Spec: MUS-SPEC-11-1088A (docs/spec/clauses/11-memory.md#mus-spec-11-1088a)
test('workspace memory follows live grants and private scopes', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'workspace-memory-'));
  const path = join(dir, 'store.db');
  let store = new SqliteServerStore(path);
  t.after(async () => { await store.close(); rmSync(dir, {recursive:true, force:true}); });
  await seedUsers(store);
  const projects = ['one','two'].map(id => ({id, name:id, folderIds:['same']}));
  for (const {id:projectId} of projects) for (const userId of ['a','b'])
    await store.setProjectAccess({userId, projectId, role:userId === 'a' ? 'owner' : 'editor', grantedBy:'admin', memberId:null, createdAt:''});
  const snapshot = {projects, folders:[{id:'same'}], chats:[{id:'thread', projectId:'one', folderId:'same'}]};
  const runtime = {running:true, snapshot:()=>snapshot, cachedSnapshot:()=>snapshot, invoke:async () => memoryAccess.getStore()};
  const call = (id:string, command:string, input = {}) => dispatch({store, runtime, audit:new AuditLog(store)} as unknown as RpcContext,
    {user:{id} as UserRecord, via:'token'}, command, input) as Promise<any>;
  const read = (actor:string, projectId:string) => call(actor,'memory.status',{projectId,folderId:'same',account:'fake'});
  const limit = (actor:string, engine:string|null) => call(actor,'server.memory.workspace',{projectId:'one',engine});
  await assert.rejects(call('a','memory.status',{folderId:'same'}), /workspace/i);
  const scopes = await Promise.all(['a','b'].flatMap(id => projects.map(p => read(id,p.id))));
  assert.equal(new Set(scopes.map(s => s.account)).size,4);
  await store.close();
  store = new SqliteServerStore(path);
  assert.equal((await read('a','one')).account, scopes[0].account);
  await assert.rejects(limit('b','off'), /owner/i);
  await assert.rejects(limit('a','hindsight'), /restrict/i);
  await limit('a','local');
  assert.equal((await read('b','one')).engine,'local');
  await assert.rejects(call('b','hindsight.recall',{projectId:'one',folderId:'same'}), /local/i);
  await assert.rejects(call('b','memory.status',{chatId:'thread',projectId:'two'}), /workspace/i);
  await assert.rejects(call('b','memory.config.get'), /admin/i);
  const deferred = await call('b','memory.status',{chatId:'thread'});
  assert.equal(await deferred.valid('thread','one'),true);
  assert.equal(await deferred.valid('thread','two'),false);
  await store.addTurnActor({chatId:'thread', userId:'a', source:'web', requestId:null, at:new Date().toISOString()});
  assert.equal(await deferred.valid('thread','one'),false);
  await store.addTurnActor({chatId:'thread', userId:'b', source:'web', requestId:null, at:new Date().toISOString()});
  assert.equal(await deferred.valid('thread','one'),true);
  const published = await call('a','memory.share',{projectId:'one',text:'Release Friday'});
  assert.equal((await call('b','memory.browse',{folderId:'project:one'})).team,published.team);
  assert.notEqual(published.team,(await read('a','two')).team);
  await assert.rejects(call('b','memory.browse',{folderId:'project:one',projectId:'two'}));
  await store.removeProjectAccess('one','b');
  await assert.rejects(call('b','memory.browse',{folderId:'project:one'}));
  assert.equal(await deferred.valid('thread','one'),false);
  await assert.rejects(read('b','one'));
  await call('admin','server.memory.policy',{engine:'hindsight',locked:true});
  await assert.rejects(limit('a',null), /locked/i);
  await call('a','server.memory.account',{engine:'off'});
  await assert.rejects(read('a','two'), /disabled/i);
});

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
  const scopeOf = (id: string) => createHash('sha256').update(JSON.stringify([tenant, null, id])).digest('hex');
  const tenant = await store.memoryTenant();
  const read = (id: string) => dispatch(ctx, {user: {id, role: 'member'} as UserRecord, via: 'token'}, 'memory.status', {account: 'other'});
  await store.setMeta('memory.account:a', 'local');
  const scopes = await Promise.all([read('a'), read('b')]) as {account:string; engine:string}[];
  assert.deepEqual(scopes.map(({account,engine}) => ({account,engine})), [{account: scopeOf('a'), engine: 'local'}, {account: scopeOf('b'), engine: 'auto'}]);
  assert.deepEqual(await runtime.invoke('memory.status', {}), {account: '', engine: 'off'});
});

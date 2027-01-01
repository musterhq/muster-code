import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { RuntimeHost } from '../src/runtime-host.ts';
import { checkMemoryCommand, memoryAccess, privateAccount } from '../src/memory-policy.ts';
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
  assert.equal((await call('b','memory.counts',{folderIds:['','project:one']})).team,published.team,'counts over Personal and a shared bank pass the workspace check');
  await assert.rejects(call('b','memory.counts',{folderIds:['','project:one'],projectId:'two'}), /workspace/i);
  await assert.rejects(call('b','memory.counts',{folderIds:'project:one'}), /workspace/i);
  await store.removeProjectAccess('one','b');
  await assert.rejects(call('b','memory.browse',{folderId:'project:one'}));
  await assert.rejects(call('b','memory.counts',{folderIds:['project:one']}), /access to this project/);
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

// Spec: MUS-SPEC-11-1225F (docs/spec/clauses/11-memory.md#mus-spec-11-1225f)
test('publishing and withdrawing workspace memory is audited without the memory text', async t => {
  const store = new SqliteServerStore(':memory:');
  t.after(() => store.close());
  await seedUsers(store);
  await store.setProjectAccess({userId:'a', projectId:'one', role:'editor', grantedBy:'admin', memberId:null, createdAt:''});
  const snapshot = {projects:[{id:'one', name:'one', folderIds:['same']}], folders:[{id:'same'}], chats:[]};
  const secretText = 'Quarterly budget is 4.2M SECRET-NOTE-TEXT';
  const runtime = {running:true, snapshot:()=>snapshot, cachedSnapshot:()=>snapshot, invoke: async (command:string) => command === 'memory.share' ? {local:{id:'note-1', text:secretText}, hindsight:'skipped'} : {withdrawn:true}};
  const ctx = {store, runtime, audit:new AuditLog(store)} as unknown as RpcContext;
  const call = (command:string, input:object) => dispatch(ctx, {user:{id:'a'} as UserRecord, via:'token'}, command, input) as Promise<any>;
  await call('memory.share', {projectId:'one', text:secretText});
  await call('memory.unshare', {projectId:'one', id:'note-1'});
  const entries = await store.iterateAudit();
  const memory = entries.filter(row => /^memory\./.test(row.action));
  assert.deepEqual(memory.map(row => [row.action, row.actor, row.target, row.detail]), [
    ['memory.published', 'user:a', 'project:one', {noteId:'note-1'}],
    ['memory.withdrawn', 'user:a', 'project:one', {noteId:'note-1'}],
  ]);
  assert.doesNotMatch(JSON.stringify(entries), /4\.2M|SECRET-NOTE-TEXT/);
  assert.equal((await ctx.audit.verify()).ok, true);
});

// Spec: MUS-SPEC-11-1225G (docs/spec/clauses/11-memory.md#mus-spec-11-1225g)
test('desktop-only memory stores stay closed to hosted people and each person, project and tenant has its own account', async t => {
  for (const engine of ['auto', 'hindsight', 'local'] as const)
    for (const command of ['memory.export', 'memory.archives', 'memory.import.preview', 'memory.import.apply', 'memory.offers', 'memory.offer.dismiss', 'memory.bank.preview', 'memory.bank.delete'])
      assert.throws(() => checkMemoryCommand(command, engine), /desktop memory store/i, `${command} (${engine})`);
  const accounts = new Set([
    privateAccount('t1', 'p1', 'alice'), privateAccount('t1', 'p1', 'bob'), privateAccount('t1', 'p2', 'alice'), privateAccount('t2', 'p1', 'alice'), privateAccount('t1', undefined, 'alice'),
  ]);
  assert.equal(accounts.size, 5);
  assert.equal(privateAccount('t1', 'p1', 'alice'), privateAccount('t1', 'p1', 'alice'));
  // An administrator is a person like any other here: the same derivation, so an administrator's account is never someone else's.
  assert.notEqual(privateAccount('t1', 'p1', 'admin'), privateAccount('t1', 'p1', 'alice'));
  // A workspace limit on one project leaves the other project and every person's own choice alone.
  const store = new SqliteServerStore(':memory:');
  t.after(() => store.close());
  await seedUsers(store);
  for (const projectId of ['one', 'two']) for (const userId of ['a', 'b']) await store.setProjectAccess({userId, projectId, role:userId === 'a' ? 'owner' : 'editor', grantedBy:'admin', memberId:null, createdAt:''});
  const snapshot = {projects:['one','two'].map(id => ({id, name:id, folderIds:['same']})), folders:[{id:'same'}], chats:[]};
  const runtime = {running:true, snapshot:()=>snapshot, cachedSnapshot:()=>snapshot, invoke:async () => memoryAccess.getStore()};
  const ctx = {store, runtime, audit:new AuditLog(store)} as unknown as RpcContext;
  const call = (id:string, command:string, input = {}) => dispatch(ctx, {user:{id} as UserRecord, via:'token'}, command, input) as Promise<any>;
  await call('a', 'server.memory.workspace', {projectId:'one', engine:'local'});
  assert.equal((await call('b', 'memory.status', {projectId:'one', folderId:'same'})).engine, 'local');
  assert.equal((await call('b', 'memory.status', {projectId:'two', folderId:'same'})).engine, 'auto');
  // The organisation switch beats every narrower choice, a person's own and a workspace's.
  await call('admin', 'server.memory.policy', {engine:'off', locked:true});
  for (const projectId of ['one', 'two']) await assert.rejects(call('b', 'memory.status', {projectId, folderId:'same'}), /disabled/i);
});

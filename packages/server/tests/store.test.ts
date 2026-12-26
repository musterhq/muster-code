import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { AuditLog } from '../src/audit.ts';
import { dispatch, type RpcContext } from '../src/rpc.ts';
import { openServerStore } from '../src/store/sqlite.ts';

const at = '2026-01-01', later = '2027-01-01';
async function workflow(location: string, kind: 'postgres' | 'sqlite') {
  let store = await openServerStore(location);
  try {
    assert.equal(store.kind, kind);
    const user = { id: 'u', username: 'Alex', displayName: 'Alex', email: null, passwordHash: null, role: 'owner' as const, status: 'active' as const, authProvider: 'local', createdAt: at, updatedAt: at, lastLoginAt: null };
    await store.createUser(user);
    const call = (command: string, input = {}) => dispatch({store, audit: new AuditLog(store), bumpAccess() {}} as RpcContext, {user, via: 'session'}, command, input);
    assert.deepEqual(await call('server.teamPolicy.get'), {personalAgents:false, showModelControls:false, canManage:true});
    await call('server.teamPolicy.set', {personalAgents:true, showModelControls:false});
    await assert.rejects(store.createUser({ ...user, id: 'v', username: 'alex' }));
    assert.deepEqual(await store.userByName('ALEX'), user);
    await store.createSession({ idHash: 's', userId: 'u', csrf: 'test', createdAt: at, expiresAt: later, lastSeenAt: at, ip: null, userAgent: null, revokedAt: null });
    assert.equal((await store.listSessions(at)).length, 1);
    assert.equal(await store.revokeUserSessions('u', at), 1);
    assert.deepEqual(await store.listSessions(at), []);
    await store.createToken({ id: 't', userId: 'u', name: 'test', tokenHash: 'th', prefix: 'pre', createdAt: at, expiresAt: null, lastUsedAt: null, revokedAt: null });
    assert.equal(await store.revokeToken('pre', at), true);
    assert.equal((await store.tokenByHash('th'))?.revokedAt, at);
    await store.createInvite({ id: 'i', tokenHash: 'h', role: 'member', createdBy: 'u', createdAt: at, expiresAt: later, usedAt: null, usedBy: null, revokedAt: null, note: null, projectId: 'p', projectRole: 'editor' });
    assert.equal((await store.inviteByHash('h'))?.projectRole, 'editor');
    assert.equal((await Promise.all(['a', 'b'].map(id => store.consumeInvite('i', id, at)))).filter(Boolean).length, 1);
    await store.setChatOwner('chat', 'u', at);
    await store.setChatOwner('chat', 'other', at);
    await store.addTurnActor({ chatId: 'chat', userId: 'u', at, source: 'web', requestId: null });
    await store.putSecret('key', 'opaque', at);
    const audit = new AuditLog(store);
    await Promise.all(['start', 'end'].map(action => audit.append({ actor: 'u', action, detail: { a: 1 } })));
    await store.createConnector({ id: 'c', type: 'test', name: 'Inbox', ownerUserId: 'u', scope: 'org', projectId: null, enabled: true, mode: 'test', secretRefs: { key: 'key' }, config: { test: true }, webhookPublicId: 'public', createdAt: at, updatedAt: at });
    await store.setThread({ connectorId: 'c', conversationKey: 'k', chatId: 'chat', taskId: null, createdAt: at });
    await store.close();
    store = await openServerStore(location);
    await store.updateUser('u', {role:'member'});
    assert.deepEqual(await call('server.teamPolicy.get'), {personalAgents:true, showModelControls:false, canManage:false});
    assert.equal(await store.countUsers(), 1);
    assert.equal((await store.chatOwners()).get('chat'), 'u');
    assert.equal((await store.turnActors(at))[0]?.id, 1);
    assert.equal(await store.secret('key'), 'opaque');
    assert.equal((await new AuditLog(store).verify()).ok, true);
    assert.equal((await store.listAudit(1))[0]?.seq, 3);
    assert.equal((await store.connectorByWebhook('public'))?.config.test, true);
    assert.equal((await store.thread('c', 'k'))?.chatId, 'chat');
    await store.deleteConnector('c');
    assert.equal(await store.thread('c', 'k'), null);
  } finally { await store.close(); }
}

test('SQLite server store conformance', async () => {
  const dir = mkdtempSync('store-');
  try { await workflow(`sqlite:${join(dir, 'db')}`, 'sqlite'); } finally { rmSync(dir, { recursive: true }); }
});

// Spec: MUS-SPEC-13-1079A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1079a)
test('hosted team settings survive restart', async () => {
  const dir = mkdtempSync('store-');
  const path = join(dir, 'db');
  try {
    await workflow(`sqlite:${path}`, 'sqlite');
    const fresh = await openServerStore(`${path}-new`);
    try {
      const {Accounts} = await import('../src/auth/accounts.ts');
      const owner = await new Accounts(fresh, new AuditLog(fresh)).initOwner({username:'owner', password:'long-enough-password'});
      assert.deepEqual(await dispatch({store:fresh} as RpcContext, {user:owner, via:'session'}, 'server.teamPolicy.get', {}), {personalAgents:false, showModelControls:false, canManage:true});
    } finally { await fresh.close(); }
    const legacy = new DatabaseSync(path);
    legacy.exec("DELETE FROM server_meta WHERE key='team.policy'");
    legacy.close();
    const store = await openServerStore(path);
    try {
      const user = await store.userById('u');
      assert.ok(user);
      assert.deepEqual(await dispatch({store} as RpcContext, {user, via:'session'}, 'server.teamPolicy.get', {}),
        {personalAgents:true, showModelControls:true, canManage:false});
    } finally { await store.close(); }
  } finally { rmSync(dir, { recursive: true }); }
});

// Spec: MUS-SPEC-13-117A (docs/spec/clauses/13-muster-server.md#mus-spec-13-117a)
test('PostgreSQL serves the same account and connector workflows as SQLite', async t => {
  if (spawnSync('initdb', ['--version']).error || process.getuid?.() === 0) return t.skip('initdb requires a non-root PostgreSQL installation');
  const dir = mkdtempSync('/tmp/muster-pg-'), data = join(dir, 'data');
  const run = (name: string, ...args: string[]) => execFileSync(name, ['-D', data, ...args], { env: { PATH: process.env.PATH, LC_ALL: 'C', HOME: dir } });
  try {
    run('initdb', '-A', 'trust', '-U', 'fixture', '-E', 'UTF8', '--no-sync');
    run('pg_ctl', '-l', join(dir, 'log'), '-o', `-h '' -k ${dir} -F`, '-w', 'start');
    try { await workflow(`postgresql://fixture@localhost/postgres?host=${encodeURIComponent(dir)}`, 'postgres'); }
    finally { run('pg_ctl', '-m', 'fast', '-w', 'stop'); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// Spec: MUS-SPEC-13-117B (docs/spec/clauses/13-muster-server.md#mus-spec-13-117b)
test('an older SQLite store upgrades without losing invites or accepting a future schema', async () => {
  const dir = mkdtempSync('store-'), path = join(dir, 'old.db');
  try {
    const db = new DatabaseSync(path);
    db.exec(`CREATE TABLE invites (id TEXT PRIMARY KEY, token_hash TEXT UNIQUE, role TEXT, created_by TEXT, created_at TEXT, expires_at TEXT, used_at TEXT, used_by TEXT, revoked_at TEXT, note TEXT);
      INSERT INTO invites VALUES ('i','h','member','u','2025','2027',NULL,NULL,NULL,'keep');`);
    db.close();
    for (let i = 0; i < 2; i++) {
      const store = await openServerStore(path);
      const invite = await store.inviteByHash('h');
      assert.equal(invite?.note, 'keep');
      assert.equal(invite.projectId, null);
      if (i) await store.setMeta('schema_version', '999');
      await store.close();
    }
    await assert.rejects(async () => (await openServerStore(path)).close(), /schema/i);
  } finally { rmSync(dir, { recursive: true }); }
});

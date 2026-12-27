import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { defaultConfig, paths, writeConfig } from '../src/config.ts';
import { connectWebSocket, type WsConnection } from '../src/net/ws.ts';
import { MusterServer } from '../src/server.ts';
import type { UserRecord } from '../src/store/types.ts';

// The removal and revocation cascade on a real server: every way a removed or narrowed person could still reach something stops at once.
// The agent runtime is a stub that echoes events the test emits; nothing external is contacted and no model runs.

const at = '2026-01-01T00:00:00.000Z';
const person = (id: string, role: UserRecord['role']): UserRecord => ({ id, username: id, displayName: id, email: null, passwordHash: null, role, status: 'active', authProvider: 'local', createdAt: at, updatedAt: at, lastLoginAt: null });
const chat = (id: string, extra: object = {}) => ({ id, title: id, pinned: false, archived: false, draft: '', status: 'idle', updatedAt: at, model: 'm', mode: 'agent', ...extra });
const g = globalThis as Record<string, any>;

async function live(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'muster-cascade-'));
  const runtimeDir = join(dir, 'bundle'), rendererDir = join(dir, 'renderer');
  mkdirSync(runtimeDir); mkdirSync(rendererDir);
  writeFileSync(join(rendererDir, 'index.html'), '<html><title>Muster Agent</title><script type="module"></script></html>');
  writeFileSync(join(runtimeDir, 'service.cjs'), `exports.createAgentService = ({ onEvent }) => {
    globalThis.__emit = onEvent;
    return { async invoke(command, input) {
      if (command === 'app.snapshot') return globalThis.__snap;
      if (command === 'chat.timeline') return { items: [{ kind: 'assistant', text: 'team reply' }] };
      return null;
    }, async dispose() {} };
  };`);
  process.env.MUSTER_SERVER_RENDERER_DIR = rendererDir; process.env.MUSTER_SERVER_WEB_DIR = join(import.meta.dirname, '..', 'web');
  g.__snap = { version: 1, folders: [], projects: [{ id: 'p', name: 'Team', goal: '', folderIds: [] }, { id: 'q', name: 'Other', goal: '', folderIds: [] }],
    chats: [chat('team', { projectId: 'p' }), chat('other', { projectId: 'q' })] };
  const port = await new Promise<number>(r => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as { port: number }).port; s.close(() => r(p)); }); });
  const config = { ...defaultConfig(), port };
  const seed = new MusterServer({ dataDir: dir, config, noRuntime: true, log: () => undefined });
  writeConfig(paths(dir), config);
  await seed.open(true);
  const users = { owner: person('owner', 'owner'), adm: person('adm', 'admin'), a: person('a', 'member'), b: person('b', 'member') };
  for (const u of Object.values(users)) await seed.store.createUser(u);
  for (const id of ['a', 'b']) for (const projectId of ['p', 'q']) await seed.store.setProjectAccess({ projectId, userId: id, role: 'editor', memberId: null, grantedBy: 'owner', createdAt: at });
  const sessions = Object.fromEntries(await Promise.all(Object.entries(users).map(async ([k, u]) => [k, await seed.accounts.issueSession(u)]))) as Record<string, Awaited<ReturnType<typeof seed.accounts.issueSession>>>;
  const aToken = (await seed.accounts.createToken(users.a, { name: 'a-agent' })).token;
  await seed.store.close();

  const server = new MusterServer({ dataDir: dir, config, runtimeDir, log: () => undefined });
  const open: WsConnection[] = [];
  t.after(async () => { for (const c of open) c.close(); await server.stop(); rmSync(dir, { recursive: true, force: true }); delete process.env.MUSTER_SERVER_RENDERER_DIR; delete process.env.MUSTER_SERVER_WEB_DIR; });
  const url = await server.start();
  const listen = async (who: string) => {
    const got: Array<Record<string, any>> = [];
    const closed = { value: false };
    const ws = await connectWebSocket(`${url.replace('http', 'ws')}/events`, { headers: { Cookie: `muster_session=${sessions[who]!.sessionToken}`, Origin: url } });
    ws.on('message', (m: string) => got.push(JSON.parse(m)));
    ws.on('close', () => { closed.value = true; });
    open.push(ws);
    return { got, closed };
  };
  const rpc = (who: string, command: string, input: unknown = {}) => fetch(`${url}/rpc`, { method: 'POST', headers: { cookie: `muster_session=${sessions[who]!.sessionToken}`, origin: url, 'x-muster-csrf': sessions[who]!.session.csrf, 'content-type': 'application/json' }, body: JSON.stringify({ command, input }) });
  const bearer = (token: string, command: string, input: unknown = {}) => fetch(`${url}/rpc`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ command, input }) });
  const until = async (fn: () => boolean, what: string) => { for (let i = 0; i < 150 && !fn(); i++) await new Promise(r => setTimeout(r, 20)); assert.ok(fn(), `timed out: ${what}`); };
  const quiet = (ms = 150) => new Promise(r => setTimeout(r, ms));
  const audit = async (action: string) => (await server.store.listAudit(500)).filter(e => e.action === action);
  return { server, users, sessions, aToken, listen, rpc, bearer, until, quiet, audit };
}

// Spec: MUS-SPEC-13-1238A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1238a)
test('removing a person from the server ends their session, API token and open stream at once, and the next request is refused', async t => {
  const x = await live(t);
  const a = await x.listen('a'), b = await x.listen('b');
  await x.quiet(100);
  assert.equal((await x.rpc('a', 'chat.timeline', { id: 'team' })).status, 200, 'before removal the person reads their team chat');
  assert.equal((await x.bearer(x.aToken, 'chat.timeline', { id: 'team' })).status, 200, 'and so does their API token');
  await x.server.accounts.revokeUser(x.users.owner, 'a');
  await x.until(() => a.got.some(m => m.type === 'server:revoked') && a.closed.value, 'the removed person\'s stream closed');
  a.got.length = 0;
  g.__emit({ type: 'timeline', chatId: 'team', items: [{ text: 'after removal' }] });
  await x.until(() => b.got.some(m => m.chatId === 'team'), 'a colleague still receives the event');
  assert.deepEqual(a.got, [], 'the removed person hears nothing further');
  assert.equal((await x.rpc('a', 'chat.timeline', { id: 'team' })).status, 401, 'the session is dead');
  assert.equal((await x.bearer(x.aToken, 'chat.timeline', { id: 'team' })).status, 401, 'the API token is dead');
  assert.equal((await x.server.store.userById('a'))!.status, 'revoked');
  assert.equal((await x.server.store.listSessions()).filter(s => s.userId === 'a' && !s.revokedAt).length, 0);
  assert.equal((await x.server.store.listTokens('a')).filter(k => !k.revokedAt).length, 0);
});

// Spec: MUS-SPEC-13-1238B (docs/spec/clauses/13-muster-server.md#mus-spec-13-1238b)
test('removing a person writes one audit entry and tells administrators once; removing them again changes nothing; the last owner cannot be removed', async t => {
  const x = await live(t);
  const adm = await x.listen('adm'), b = await x.listen('b'), a = await x.listen('a');
  await x.quiet(100);
  const first = await x.rpc('adm', 'server.users.revoke', { userId: 'a' });
  assert.equal(first.status, 200);
  await x.until(() => adm.got.some(m => m.type === 'server:member-removed'), 'an administrator is told');
  await x.until(() => a.closed.value, 'the removed person is disconnected');
  assert.deepEqual(adm.got.filter(m => m.type === 'server:member-removed').map(m => [m.userId, m.by]), [['a', 'adm']]);
  assert.ok(!b.got.some(m => m.type === 'server:member-removed'), 'a member is not told');
  assert.ok(!a.got.some(m => m.type === 'server:member-removed'), 'neither is the person who was removed');
  assert.equal((await x.audit('auth.access.revoked')).filter(e => e.target === 'user:a').length, 1);

  // Again: no new state, no second audit entry, no second notice.
  adm.got.length = 0;
  const again = await x.rpc('adm', 'server.users.revoke', { userId: 'a' });
  assert.equal(again.status, 200, 'removing someone already removed is not an error');
  await x.quiet();
  assert.equal((await x.audit('auth.access.revoked')).filter(e => e.target === 'user:a').length, 1, 'still exactly one entry');
  assert.ok(!adm.got.some(m => m.type === 'server:member-removed'), 'and no second notice');

  // The last owner stays; an administrator cannot remove an owner at all.
  assert.equal((await x.rpc('adm', 'server.users.revoke', { userId: 'owner' })).status >= 400, true);
  await assert.rejects(x.server.accounts.revokeUser(x.users.owner, 'owner'), /your own access/);
  assert.equal((await x.server.store.userById('owner'))!.status, 'active');
});

// Spec: MUS-SPEC-13-1238C (docs/spec/clauses/13-muster-server.md#mus-spec-13-1238c)
test('removing a person from one project stops that project on their open stream and their next request, and leaves their other project alone', async t => {
  const x = await live(t);
  const a = await x.listen('a');
  await x.quiet(100);
  const refusal = async (who: string, id: string) => { const r = await x.rpc(who, 'chat.timeline', { id }); return [r.status, await r.text()] as const; };
  assert.equal((await x.rpc('a', 'chat.timeline', { id: 'team' })).status, 200);
  assert.equal((await x.rpc('adm', 'server.access.remove', { projectId: 'p', userId: 'a' })).status, 200);
  await x.quiet(100);
  a.got.length = 0;
  g.__emit({ type: 'timeline', chatId: 'team', items: [{ text: 'secret after removal' }] });
  g.__emit({ type: 'projectChanged', projectId: 'p' });
  g.__emit({ type: 'timeline', chatId: 'other', items: [{ text: 'still theirs' }] });
  await x.until(() => a.got.some(m => m.chatId === 'other'), 'the project they still have keeps flowing');
  await x.quiet();
  assert.ok(!a.got.some(m => m.chatId === 'team' || m.projectId === 'p'), 'nothing from the removed project is delivered');
  const snapshots = a.got.filter(m => m.type === 'snapshot');
  for (const s of snapshots) assert.ok(!s.snapshot.chats.some((c: { id: string }) => c.id === 'team'), 'a refreshed snapshot no longer lists the project\'s chats');
  const [removedStatus, removedBody] = await refusal('a', 'team');
  assert.equal(removedStatus, 403);
  assert.ok(!removedBody.includes('team reply'));
  assert.equal((await x.rpc('a', 'chat.timeline', { id: 'other' })).status, 200, 'their other project still answers');
  // A person with no way in sees the same refusal for a chat that exists and one that never did.
  const [, never] = await refusal('a', 'no-such-chat');
  assert.equal(removedBody, never, 'no hint whether the id exists');
  assert.equal((await x.audit('access.project.revoked')).length, 1);
  // Doing it again changes nothing.
  const second = await x.rpc('adm', 'server.access.remove', { projectId: 'p', userId: 'a' });
  assert.equal(second.status, 404);
  assert.equal((await x.audit('access.project.revoked')).length, 1, 'no second audit entry');
});

// Spec: MUS-SPEC-13-1238D (docs/spec/clauses/13-muster-server.md#mus-spec-13-1238d)
test('lowering a person from editor to viewer on a project refuses their next write at once and keeps reading', async t => {
  const x = await live(t);
  const a = await x.listen('a');
  await x.quiet(100);
  assert.equal((await x.rpc('a', 'chat.update', { id: 'team', title: 'x' })).status, 200, 'an editor may write');
  assert.equal((await x.rpc('adm', 'server.access.set', { projectId: 'p', userId: 'a', role: 'viewer' })).status, 200);
  await x.quiet(100);
  const denied = await x.rpc('a', 'chat.update', { id: 'team', title: 'y' });
  assert.equal(denied.status, 403, 'the very next write is refused');
  assert.equal((await x.rpc('a', 'chat.timeline', { id: 'team' })).status, 200, 'reading continues');
  a.got.length = 0;
  g.__emit({ type: 'timeline', chatId: 'team', items: [{ text: 'read-only now' }] });
  await x.until(() => a.got.some(m => m.chatId === 'team'), 'the stream keeps delivering what a viewer may read');
  assert.equal((await x.rpc('a', 'chat.update', { id: 'other', title: 'z' })).status, 200, 'their other project is still writable');
});

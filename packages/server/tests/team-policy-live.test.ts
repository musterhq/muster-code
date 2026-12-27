import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { test } from 'node:test';
import { defaultConfig, writeConfig, paths } from '../src/config.ts';
import { connectWebSocket, type WsConnection } from '../src/net/ws.ts';
import { MusterServer } from '../src/server.ts';
import type { UserRecord } from '../src/store/types.ts';

const at = '2026-01-01T00:00:00.000Z';
const person = (id: string, role: UserRecord['role']): UserRecord => ({ id, username: id, displayName: id, email: null, passwordHash: null, role, status: 'active', authProvider: 'local', createdAt: at, updatedAt: at, lastLoginAt: null });
const chat = (id: string, extra: object = {}) => ({ id, title: id, pinned: false, archived: false, draft: '', status: 'idle', updatedAt: at, model: 'm', mode: 'agent', ...extra });

// Spec: MUS-SPEC-13-1079D (docs/spec/clauses/13-muster-server.md#mus-spec-13-1079d)
test('a team policy change reaches two open employee connections at once, and a revoked session hears nothing more', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'muster-policy-live-'));
  const runtimeDir = join(dir, 'bundle'), rendererDir = join(dir, 'renderer');
  mkdirSync(runtimeDir); mkdirSync(rendererDir);
  writeFileSync(join(rendererDir, 'index.html'), '<html><title>Muster Agent</title><script type="module"></script></html>');
  writeFileSync(join(runtimeDir, 'service.cjs'), `exports.createAgentService = ({ onEvent }) => {
    globalThis.__emit = onEvent;
    return { async invoke(command) { return command === 'app.snapshot' ? globalThis.__snap : null; }, async dispose() {} };
  };`);
  process.env.MUSTER_SERVER_RENDERER_DIR = rendererDir; process.env.MUSTER_SERVER_WEB_DIR = join(import.meta.dirname, '..', 'web');
  (globalThis as Record<string, unknown>).__snap = { version: 1, folders: [], projects: [{ id: 'p', name: 'Team', goal: '', folderIds: [] }],
    chats: [chat('public', { projectId: 'p' }), chat('mine', { assistant: true }), chat('theirs', { assistant: true })] };
  const port = await new Promise<number>(r => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as { port: number }).port; s.close(() => r(p)); }); });
  const config = { ...defaultConfig(), port };
  const seed = new MusterServer({ dataDir: dir, config, noRuntime: true, log: () => undefined });
  writeConfig(paths(dir), config);
  await seed.open(true);
  const users = { owner: person('owner', 'owner'), a: person('a', 'member'), b: person('b', 'member') };
  for (const u of Object.values(users)) await seed.store.createUser(u);
  for (const id of ['a', 'b']) await seed.store.setProjectAccess({ projectId: 'p', userId: id, role: 'editor', memberId: null, grantedBy: 'owner', createdAt: at });
  await seed.store.setChatOwner('mine', 'a', at); await seed.store.setChatOwner('theirs', 'b', at);
  const sessions = Object.fromEntries(await Promise.all(Object.entries(users).map(async ([k, u]) => [k, await seed.accounts.issueSession(u)]))) as Record<string, Awaited<ReturnType<typeof seed.accounts.issueSession>>>;
  const { token } = await seed.accounts.createToken(users.owner, { name: 'test' });
  await seed.store.setMeta('team.policy', JSON.stringify({ personalAgents: true, showModelControls: true }));
  await seed.store.close();

  const server = new MusterServer({ dataDir: dir, config, runtimeDir, log: () => undefined });
  const open: WsConnection[] = [];
  t.after(async () => { for (const c of open) c.close(); await server.stop(); rmSync(dir, { recursive: true, force: true }); delete process.env.MUSTER_SERVER_RENDERER_DIR; delete process.env.MUSTER_SERVER_WEB_DIR; });
  const url = await server.start();
  const listen = async (who: string) => {
    const got: Array<Record<string, any>> = [];
    const ws = await connectWebSocket(`${url.replace('http', 'ws')}/events`, { headers: { Cookie: `muster_session=${sessions[who]!.sessionToken}`, Origin: url } });
    ws.on('message', (m: string) => got.push(JSON.parse(m)));
    open.push(ws);
    return got;
  };
  const until = async (fn: () => boolean) => { for (let i = 0; i < 100 && !fn(); i++) await new Promise(r => setTimeout(r, 20)); assert.ok(fn(), 'timed out waiting for the push'); };
  const setPolicy = (personalAgents: boolean) => fetch(`${url}/rpc`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ command: 'server.teamPolicy.set', input: { personalAgents, showModelControls: true } }) });
  const ids = (m: Record<string, any>) => (m.snapshot.chats as Array<{ id: string }>).map(c => c.id);
  const lastSnap = (got: Array<Record<string, any>>) => [...got].reverse().find(m => m.type === 'snapshot')!;

  const a = await listen('a'), b = await listen('b');
  await new Promise(r => setTimeout(r, 100)); // both sockets are registered server-side
  (globalThis as any).__emit({ type: 'snapshot', snapshot: (globalThis as any).__snap });
  await until(() => !!lastSnap(a) && !!lastSnap(b));
  assert.deepEqual(ids(lastSnap(a)), ['public', 'mine']);
  assert.deepEqual(ids(lastSnap(b)), ['public', 'theirs']);

  assert.equal((await setPolicy(false)).status, 200);
  await until(() => a.some(m => m.type === 'server:policy') && b.some(m => m.type === 'server:policy'));
  for (const got of [a, b]) {
    const policy = got.find(m => m.type === 'server:policy')!;
    assert.deepEqual([policy.personalAgents, policy.showModelControls, policy.canManage, policy.role], [false, true, false, 'member']);
    await until(() => ids(lastSnap(got)).length === 1);
    assert.deepEqual(ids(lastSnap(got)), ['public'], 'the public chat stays, private assistants go, without signing out');
  }
  a.length = b.length = 0;
  (globalThis as any).__emit({ type: 'timeline', chatId: 'mine', items: [{ text: 'private reply' }] });
  (globalThis as any).__emit({ type: 'timeline', chatId: 'public', items: [{ text: 'team note' }] });
  await until(() => a.some(m => m.chatId === 'public') && b.some(m => m.chatId === 'public'));
  assert.ok(![...a, ...b].some(m => m.chatId === 'mine'), 'a hidden assistant is not streamed to anyone');

  await server.accounts.revokeSessionById(users.owner, sessions.b!.session.idHash);
  await until(() => b.some(m => m.type === 'server:revoked'));
  a.length = b.length = 0;
  assert.equal((await setPolicy(true)).status, 200);
  await until(() => a.some(m => m.type === 'server:policy'));
  assert.deepEqual(ids(lastSnap(a)), ['public', 'mine'], 'the other person gets their own assistant back, immediately');
  (globalThis as any).__emit({ type: 'timeline', chatId: 'public', items: [{ text: 'after revoke' }] });
  await new Promise(r => setTimeout(r, 150));
  assert.deepEqual(b, [], 'a revoked session receives no policy, snapshot or chat event');
  const stale = await fetch(`${url}/rpc`, { method: 'POST', headers: { cookie: `muster_session=${sessions.b!.sessionToken}`, origin: url, 'x-muster-csrf': sessions.b!.session.csrf, 'content-type': 'application/json' }, body: JSON.stringify({ command: 'app.snapshot' }) });
  assert.equal(stale.status, 401);
});

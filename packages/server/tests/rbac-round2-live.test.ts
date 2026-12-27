import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { test } from 'node:test';
import { personalPrefix } from '../src/access.ts';
import { defaultConfig, writeConfig, paths } from '../src/config.ts';
import { connectWebSocket, type WsConnection } from '../src/net/ws.ts';
import { MusterServer } from '../src/server.ts';
import type { UserRecord } from '../src/store/types.ts';

const at = '2026-01-01T00:00:00.000Z';
const person = (id: string, role: UserRecord['role']): UserRecord => ({ id, username: id, displayName: id, email: null, passwordHash: null, role, status: 'active', authProvider: 'local', createdAt: at, updatedAt: at, lastLoginAt: null });
const chat = (id: string, extra: object = {}) => ({ id, title: id, pinned: false, archived: false, draft: '', status: 'idle', updatedAt: at, model: 'm', mode: 'agent', ...extra });

// Spec: MUS-SPEC-13-1232H (docs/spec/clauses/13-muster-server.md#mus-spec-13-1232h)
test('on a real server, a revoke or downgrade ends the open stream and the request that is still running, and a second person on the same client inherits nothing', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'muster-round2-live-'));
  const runtimeDir = join(dir, 'bundle'), rendererDir = join(dir, 'renderer');
  mkdirSync(runtimeDir); mkdirSync(rendererDir);
  writeFileSync(join(rendererDir, 'index.html'), '<html><title>Muster Agent</title><script type="module"></script></html>');
  // The stub runtime answers chat.timeline only when the test lets it, so a request can be in flight while access changes.
  writeFileSync(join(runtimeDir, 'service.cjs'), `exports.createAgentService = ({ onEvent }) => {
    globalThis.__emit = onEvent;
    return { async invoke(command, input) {
      if (command === 'app.snapshot') return globalThis.__snap;
      if (command === 'chat.timeline') { globalThis.__inflight = (globalThis.__inflight || 0) + 1; await globalThis.__gate; return { items: [{ kind: 'assistant', text: 'secret reply' }] }; }
      if (command === 'office.live.pages') return { id: input.id, pages: ['page-of-' + input.id] };
      return null;
    }, async dispose() {} };
  };`);
  process.env.MUSTER_SERVER_RENDERER_DIR = rendererDir; process.env.MUSTER_SERVER_WEB_DIR = join(import.meta.dirname, '..', 'web');
  const g = globalThis as Record<string, any>;
  g.__snap = { version: 1, folders: [], projects: [{ id: 'p', name: 'Team', goal: '', folderIds: [] }], chats: [chat('team', { projectId: 'p' })] };
  g.__inflight = 0; g.__gate = undefined;
  const port = await new Promise<number>(r => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as { port: number }).port; s.close(() => r(p)); }); });
  const config = { ...defaultConfig(), port };
  const seed = new MusterServer({ dataDir: dir, config, noRuntime: true, log: () => undefined });
  writeConfig(paths(dir), config);
  await seed.open(true);
  const users = { owner: person('owner', 'owner'), adm: person('adm', 'admin'), a: person('a', 'member'), b: person('b', 'member'), c: person('c', 'member') };
  for (const u of Object.values(users)) await seed.store.createUser(u);
  for (const id of ['a', 'b', 'c']) await seed.store.setProjectAccess({ projectId: 'p', userId: id, role: 'editor', memberId: null, grantedBy: 'owner', createdAt: at });
  const sessions = Object.fromEntries(await Promise.all(Object.entries(users).map(async ([k, u]) => [k, await seed.accounts.issueSession(u)]))) as Record<string, Awaited<ReturnType<typeof seed.accounts.issueSession>>>;
  await seed.store.close();

  const server = new MusterServer({ dataDir: dir, config, runtimeDir, log: () => undefined });
  const open: WsConnection[] = [];
  t.after(async () => { g.__gate = undefined; for (const c of open) c.close(); await server.stop(); rmSync(dir, { recursive: true, force: true }); delete process.env.MUSTER_SERVER_RENDERER_DIR; delete process.env.MUSTER_SERVER_WEB_DIR; });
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
  const until = async (fn: () => boolean, what: string) => { for (let i = 0; i < 150 && !fn(); i++) await new Promise(r => setTimeout(r, 20)); assert.ok(fn(), `timed out: ${what}`); };
  const quiet = (ms = 150) => new Promise(r => setTimeout(r, ms));

  const adm = await listen('adm'), a = await listen('a'), b = await listen('b');
  await quiet(100);

  // 1. A request is running in the runtime when the person is revoked: they get 401 and none of the answer.
  let release!: () => void;
  g.__gate = new Promise<void>(r => { release = r; });
  g.__inflight = 0;
  const running = rpc('a', 'chat.timeline', { id: 'team' });
  await until(() => g.__inflight === 1, 'the request reached the runtime');
  await server.accounts.revokeUser(users.owner, 'a');
  release();
  const response = await running;
  const text = await response.text();
  assert.equal(response.status, 401, text);
  assert.ok(!text.includes('secret reply'), 'the answer of a request that outlived the person\'s access is never sent');
  // ...and their open stream was closed, with nothing further delivered.
  await until(() => a.got.some(m => m.type === 'server:revoked') && a.closed.value, 'the revoked stream closed');
  a.got.length = 0;
  g.__emit({ type: 'timeline', chatId: 'team', items: [{ text: 'after revoke' }] });
  await until(() => b.got.some(m => m.chatId === 'team'), 'b receives the team chat event');
  assert.deepEqual(a.got, []);

  // 2. An administrator is downgraded to member: administrator-only events stop at once, and the snapshot narrows, without signing in again.
  adm.got.length = 0;
  g.__emit({ type: 'providersChanged' });
  await until(() => adm.got.some(m => m.type === 'providersChanged'), 'an administrator receives provider events');
  await server.accounts.setRole(users.owner, 'adm', 'member');
  await until(() => adm.got.some(m => m.type === 'server:policy' && m.role === 'member'), 'the downgrade is pushed');
  adm.got.length = 0;
  g.__emit({ type: 'providersChanged' });
  g.__emit({ type: 'timeline', chatId: 'team', items: [{ text: 'still a team chat' }] });
  await until(() => b.got.filter(m => m.chatId === 'team').length >= 2, 'b still receives team events');
  await quiet();
  assert.ok(!adm.got.some(m => m.type === 'providersChanged'), 'the downgraded person gets no administrator events');
  const denied = await rpc('adm', 'providers.list');
  assert.equal(denied.status, 403, 'and no administrator commands');

  // 3. The same client signs in as one person and then another: the second gets only their own previews, events and answers.
  const prefixB = personalPrefix('b'), prefixC = personalPrefix('c');
  const c = await listen('c');
  await quiet(100);
  b.got.length = 0; c.got.length = 0;
  g.__emit({ type: 'officeLiveChanged', id: `${prefixB}view-1`, state: 'ready', pages: [] });
  await until(() => b.got.some(m => m.type === 'officeLiveChanged'), 'b receives their own preview change');
  assert.equal(b.got.find(m => m.type === 'officeLiveChanged')!.id, 'view-1');
  await quiet();
  assert.ok(!c.got.some(m => m.type === 'officeLiveChanged'), 'c, signed in on the same client, never hears b\'s preview');
  const pages = (await (await rpc('c', 'office.live.pages', { id: 'view-1' })).json() as { value: { id: string; pages: string[] } }).value;
  assert.equal(pages.id, 'view-1');
  assert.deepEqual(pages.pages, [`page-of-${prefixC}view-1`], 'the runtime was asked for c\'s own id, never b\'s');
  assert.ok(prefixB !== prefixC);
});

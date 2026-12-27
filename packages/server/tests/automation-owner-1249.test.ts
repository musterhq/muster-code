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

// An automation keeps the person who made it on record, and removing that person pauses it. Same harness as revocation-cascade-1238.test.ts.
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
      const list = globalThis.__automations;
      if (command === 'automations.list') return list.map(a => ({ ...a }));
      if (command === 'automations.create') { const made = { id: 'auto-' + (list.length + 1), name: input.name, paused: false }; list.push(made); return { ...made }; }
      if (command === 'automations.assistant.enable') { const made = { id: 'auto-' + (list.length + 1), name: 'inbox', paused: false }; list.push(made); return { automationId: made.id, url: 'u', secret: 's' }; }
      if (command === 'automations.pause') { const found = list.find(a => a.id === input.id); if (!found) throw new Error('Automation not found.'); if (globalThis.__pauseFails) throw new Error('database busy'); found.paused = true; return { ...found }; }
      return null;
    }, async dispose() {} };
  };`);
  process.env.MUSTER_SERVER_RENDERER_DIR = rendererDir; process.env.MUSTER_SERVER_WEB_DIR = join(import.meta.dirname, '..', 'web');
  g.__automations = []; g.__pauseFails = false;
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

const state = () => (g.__automations as Array<{ id: string; paused: boolean }>).map(a => [a.id, a.paused]);

// Spec: MUS-SPEC-13-1249E (docs/spec/clauses/13-muster-server.md#mus-spec-13-1249e)
test('removing a person pauses the automations they created, only theirs, says so in the audit entry, and leaves them for an administrator to resume or delete', async t => {
  const x = await live(t);
  for (const r of [await x.rpc('a', 'automations.create', { name: 'mine' }), await x.rpc('a', 'automations.assistant.enable', { chatId: 'team' }), await x.rpc('b', 'automations.create', { name: 'theirs' })]) assert.equal(r.status, 200);
  g.__automations.push({ id: 'old', name: 'made before owners were recorded', paused: false });
  assert.deepEqual((await x.server.store.automationsOwnedBy('a')).sort(), ['auto-1', 'auto-2'], 'the server records who made each one');
  assert.deepEqual(await x.server.store.automationsOwnedBy('b'), ['auto-3']);
  assert.deepEqual(state(), [['auto-1', false], ['auto-2', false], ['auto-3', false], ['old', false]]);
  await x.server.accounts.revokeUser(x.users.owner, 'a');
  assert.deepEqual(state(), [['auto-1', true], ['auto-2', true], ['auto-3', false], ['old', false]], 'theirs are paused; a colleague\'s and an unowned one keep running');
  const entry = (await x.audit('auth.access.revoked')).find(e => e.target === 'user:a')!;
  assert.deepEqual((entry.detail.automationsSuspended as string[]).sort(), ['auto-1', 'auto-2']);
  assert.equal(entry.detail.cascadeErrors, undefined);
  assert.deepEqual(await x.server.accounts.pendingRemovals(), []);
  // Removing them again changes nothing: the cascade is not repeated.
  await x.server.accounts.revokeUser(x.users.owner, 'a');
  assert.equal((await x.audit('auth.access.revoked')).filter(e => e.target === 'user:a').length, 1);
});

// Spec: MUS-SPEC-13-1249F (docs/spec/clauses/13-muster-server.md#mus-spec-13-1249f)
test('when an automation cannot be paused the removal stays pending, is on the record, and is finished by the next sweep without pausing twice', async t => {
  const x = await live(t);
  await x.rpc('a', 'automations.create', { name: 'one' });
  await x.rpc('a', 'automations.create', { name: 'two' });
  await x.rpc('a', 'automations.create', { name: 'gone soon' });
  g.__automations.pop(); // deleted from the runtime afterwards: the owner record outlives it and must not make the removal fail
  g.__pauseFails = true;
  await x.server.accounts.revokeUser(x.users.owner, 'a');
  assert.deepEqual(state(), [['auto-1', false], ['auto-2', false]]);
  const first = (await x.audit('auth.access.revoked')).find(e => e.target === 'user:a')!;
  assert.match(String((first.detail.cascadeErrors as string[])[0]), /automations: 2 automation\(s\) could not be paused/);
  assert.deepEqual(await x.server.accounts.pendingRemovals(), ['a'], 'remembered, so it is retried');
  assert.equal((await x.server.store.userById('a'))!.status, 'revoked', 'the person is out whatever happens to the cascade');
  g.__pauseFails = false;
  assert.deepEqual(await x.server.accounts.resumePendingRemovals(), { finished: ['a'], stillPending: [] });
  assert.deepEqual(state(), [['auto-1', true], ['auto-2', true]]);
  const done = (await x.audit('auth.access.removal.completed')).filter(e => e.target === 'user:a');
  assert.equal(done.length, 1);
  assert.deepEqual((done[0]!.detail.automationsSuspended as string[]).sort(), ['auto-1', 'auto-2']);
  assert.deepEqual(await x.server.accounts.resumePendingRemovals(), { finished: [], stillPending: [] }, 'nothing is paused a second time');
});

// Spec: MUS-SPEC-13-1249G (docs/spec/clauses/13-muster-server.md#mus-spec-13-1249g)
test('with the agent runtime down a removal is not lost: the automations are paused when the runtime is back', async t => {
  const x = await live(t);
  await x.rpc('a', 'automations.create', { name: 'one' });
  const runtime = x.server.runtime!;
  const real = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(runtime), 'running')!;
  Object.defineProperty(runtime, 'running', { get: () => false, configurable: true });
  await x.server.accounts.revokeUser(x.users.owner, 'a');
  assert.deepEqual(state(), [['auto-1', false]]);
  assert.match(String(((await x.audit('auth.access.revoked')).find(e => e.target === 'user:a')!.detail.cascadeErrors as string[])[0]), /runtime is not running/);
  assert.deepEqual(await x.server.accounts.pendingRemovals(), ['a']);
  Object.defineProperty(runtime, 'running', real.get ? { get: real.get.bind(runtime), configurable: true } : { value: true, configurable: true });
  assert.deepEqual(await x.server.accounts.resumePendingRemovals(), { finished: ['a'], stillPending: [] });
  assert.deepEqual(state(), [['auto-1', true]]);
});

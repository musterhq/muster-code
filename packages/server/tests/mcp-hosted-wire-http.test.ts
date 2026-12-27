import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { defaultConfig } from '../src/config.ts';
import { MusterServer } from '../src/server.ts';
import { fakeService } from './fake-mcp-service.ts';

/**
 * A real MusterServer with real sign-in, the real RPC dispatcher and the real wiring; the agent runtime is a stub that behaves like
 * the real one at the one point that matters here: when a send starts a run it asks the server for connected services.
 */
const freePort = () => new Promise<number>(ok => { const l = createServer(); l.listen(0, '127.0.0.1', () => { const { port } = l.address() as { port: number }; l.close(() => ok(port)); }); });
const STUB = `
const chats = []; let n = 0;
exports.createAgentService = o => {
  const snapshot = () => ({ folders: [], chats: chats.slice(), version: n, projects: [{ id: 'ops', name: 'Ops', goal: '', folderIds: [] }] });
  const emit = () => o.onEvent({ type: 'snapshot', snapshot: snapshot() });
  return { async invoke(c, input) {
    if (c === 'app.snapshot') return snapshot();
    if (c === 'chat.create') { const chat = { id: 'chat-' + (++n), title: 'Agent', pinned: false, archived: false, draft: '', status: 'idle', updatedAt: '', model: '', mode: 'agent', ...(input && input.projectId ? { projectId: input.projectId } : {}), ...(input && input.assistantName ? { assistant: true } : {}) }; chats.push(chat); emit(); return chat; }
    if (c === 'chat.send') {
      const session = await o.connectedServices({ chatId: input.id, requestId: input.requestId, scheduled: false });
      if (!session) return { runId: 'r', services: null };
      try { const items = await session.list(); const reply = await session.call({ connection: 'crm', tool: 'whoami' }); return { runId: 'r', services: items.map(i => i.connection), reply: JSON.stringify(reply) }; } finally { session.close(); }
    }
    return null;
  }, async dispose() {} };
};`;
async function boot(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'muster-mcp-wire-')), runtime = join(dir, 'rt'), web = join(dir, 'web'), renderer = join(dir, 'renderer');
  for (const d of [runtime, web, renderer]) mkdirSync(d, { recursive: true });
  writeFileSync(join(runtime, 'service.cjs'), STUB); writeFileSync(join(web, 'shim.js'), '');
  writeFileSync(join(renderer, 'index.html'), '<html><head><title>Muster Agent</title></head><body><script type="module"></script></body></html>');
  process.env.MUSTER_SERVER_WEB_DIR = web; process.env.MUSTER_SERVER_RENDERER_DIR = renderer; process.env.MUSTER_SERVER_SECRET_KEY = 'cd'.repeat(32);
  const service = await fakeService(t);
  const server = new MusterServer({ dataDir: dir, runtimeDir: runtime, log: () => undefined, config: { ...defaultConfig(), host: '127.0.0.1', port: await freePort() } });
  await server.open(true);
  const owner = await server.accounts.initOwner({ username: 'owner', password: 'correct horse battery' });
  const url = await server.start();
  t.after(async () => { await server.stop().catch(() => undefined); rmSync(dir, { recursive: true, force: true }); delete process.env.MUSTER_SERVER_SECRET_KEY; });
  const invite = async (name: string) => {
    const { token } = await server.accounts.createInvite(owner, { role: 'member' });
    const user = await server.accounts.acceptInvite(token, { username: name, password: 'correct horse battery' });
    await server.store.setProjectAccess({ projectId: 'ops', userId: user.id, role: 'editor', memberId: null, grantedBy: owner.id, createdAt: '' });
    return user;
  };
  type Who = { cookie: string; csrf: string };
  const login = async (name: string): Promise<Who> => {
    const res = await fetch(`${url}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json', origin: url }, body: JSON.stringify({ username: name, password: 'correct horse battery' }) });
    assert.equal(res.status, 200);
    return { cookie: (res.headers.get('set-cookie') ?? '').split(';')[0]!, csrf: (await res.json() as { csrf: string }).csrf };
  };
  const rpc = async (who: Who, command: string, input: Record<string, unknown> = {}) => {
    const res = await fetch(`${url}/rpc`, { method: 'POST', headers: { 'content-type': 'application/json', origin: url, cookie: who.cookie, 'x-muster-csrf': who.csrf }, body: JSON.stringify({ command, input }) });
    return { status: res.status, body: await res.json() as { ok: boolean; value?: any; error?: string } };
  };
  const connect = async (who: Who, name: string) => {
    const started = await rpc(who, 'server.mcp.connect', { workspace: 'ops', connection: 'crm' });
    assert.equal(started.body.ok, true, JSON.stringify(started.body));
    const q = new URL(started.body.value.url).searchParams;
    const res = await fetch(`${url}/api/mcp/callback?${new URLSearchParams({ state: q.get('state')!, code: `code-${name}` })}`, { redirect: 'manual', headers: { cookie: who.cookie } });
    assert.match(res.headers.get('location') ?? '', /mcp=/);
  };
  return { server, service, owner, invite, login, rpc, connect };
}

// Spec: MUS-SPEC-13-1226I (docs/spec/clauses/13-muster-server.md#mus-spec-13-1226i)
test('through the real server a send reaches only the sender\'s own connected services, and nobody else\'s chat gets them', async t => {
  const b = await boot(t);
  const anaUser = await b.invite('ana'); await b.invite('ben');
  const admin = await b.login('owner'), ana = await b.login('ana'), ben = await b.login('ben');
  assert.equal((await b.rpc(admin, 'server.mcp.enable', { enabled: true })).status, 200);
  assert.equal((await b.rpc(admin, 'server.mcp.define', { id: 'crm', name: 'CRM', url: b.service.url, workspaces: ['ops'] })).body.ok, true);
  await b.server.store.setMeta('team.policy', JSON.stringify({ personalAgents: true, showModelControls: false }));
  await b.connect(ana, 'ana'); await b.connect(ben, 'ben');
  const created = await b.rpc(ana, 'chat.create', { assistantName: 'Ana agent' }); assert.equal(created.body.ok, true, JSON.stringify(created.body));
  const anaChat = created.body.value.id as string;
  const benChat = (await b.rpc(ben, 'chat.create', { assistantName: 'Ben agent' })).body.value.id as string;
  // Each person's own send runs as that person.
  const mine = await b.rpc(ana, 'chat.send', { id: anaChat, text: 'who am I', requestId: 'r-a' });
  assert.equal(mine.body.ok, true, JSON.stringify(mine.body));
  assert.deepEqual(mine.body.value.services, ['crm']);
  assert.match(mine.body.value.reply, /private:ana/);
  assert.match(String((await b.rpc(ben, 'chat.send', { id: benChat, text: 'who am I', requestId: 'r-b' })).body.value.reply), /private:ben/);
  // Ben cannot send into Ana's chat at all, and a request id that looks like a scheduled run changes nothing.
  for (const requestId of ['r-x', 'auto-daily-1']) {
    const stolen = await b.rpc(ben, 'chat.send', { id: anaChat, text: 'who am I', requestId });
    assert.ok(!stolen.body.ok || stolen.body.value?.services === null, JSON.stringify(stolen.body));
    assert.doesNotMatch(JSON.stringify(stolen.body), /private:ana/);
  }
  assert.deepEqual(b.service.log.map(l => l.user).sort(), ['ana', 'ben'], 'only the two own calls ever reached the service');
  assert.equal(b.server.hostedRuns.debugHeld().length, 0, 'every run ended with its turn');
  // A person who is no longer active: the server refuses the turn before any service is asked.
  await b.server.store.updateUser(anaUser.id, { status: 'revoked' });
  const after = await b.rpc(ana, 'chat.send', { id: anaChat, text: 'who am I', requestId: 'r-a2' });
  assert.ok(!after.body.ok || after.body.value?.services === null, JSON.stringify(after.body));
  assert.equal(b.service.log.length, 2, 'no further call as Ana');
});

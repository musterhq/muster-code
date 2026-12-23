import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { defaultConfig } from '../src/config.ts';
import { MusterServer } from '../src/server.ts';
import { fakeService } from './fake-mcp-service.ts';
import { cluster, skip } from './worker-harness.ts';

/**
 * The unattended-run rules over the real HTTP boundary (`POST /run/v1/mcp/call` with a run token), on a real MusterServer. The broker and
 * the gateway are covered in-process by tool-policy-1240 and -1242; this proves the decision is made at the door a runtime actually
 * uses, and that a refused call never reaches the connected service. Run on SQLite and, where PostgreSQL is installed, on PostgreSQL.
 */
const freePort = () => new Promise<number>(ok => { const l = createServer(); l.listen(0, '127.0.0.1', () => { const { port } = l.address() as { port: number }; l.close(() => ok(port)); }); });
const TOOLS = [{ name: 'send_email' }, { name: 'delete_file' }, { name: 'do_thing' }, { name: 'update_note' }, { name: 'get_invoice' }, { name: 'sync', annotations: { readOnlyHint: true } }];

async function boot(t: TestContext, databaseUrl?: string) {
  const dir = mkdtempSync(join(tmpdir(), 'muster-policy-http-')), runtime = join(dir, 'rt'), web = join(dir, 'web'), renderer = join(dir, 'renderer');
  for (const d of [runtime, web, renderer]) mkdirSync(d, { recursive: true });
  writeFileSync(join(runtime, 'service.cjs'), `exports.createAgentService = () => ({ async invoke(c) { if (c === 'app.snapshot') return {folders: [], chats: [], version: 1, projects: [{id: 'ops', name: 'Ops', goal: '', folderIds: []}]}; return null; }, async dispose() {} });`);
  writeFileSync(join(web, 'shim.js'), ''); writeFileSync(join(renderer, 'index.html'), '<html><head><title>Muster Agent</title></head><body><script type="module"></script></body></html>');
  process.env.MUSTER_SERVER_WEB_DIR = web; process.env.MUSTER_SERVER_RENDERER_DIR = renderer; process.env.MUSTER_SERVER_SECRET_KEY = 'ab'.repeat(32);
  if (databaseUrl) process.env.MUSTER_SERVER_DATABASE_URL = databaseUrl; else delete process.env.MUSTER_SERVER_DATABASE_URL;
  const service = await fakeService(t, { extraTools: TOOLS });
  const config = { ...defaultConfig(), host: '127.0.0.1', port: await freePort(), ...(databaseUrl ? { database: 'postgres' as const } : {}) };
  const server = new MusterServer({ dataDir: dir, runtimeDir: runtime, log: () => undefined, config });
  await server.open(true);
  assert.equal(server.store.constructor.name, databaseUrl ? 'PostgresServerStore' : 'SqliteServerStore', 'the run really used the store this case names');
  const owner = await server.accounts.initOwner({ username: 'owner', password: 'correct horse battery' });
  const url = await server.start();
  t.after(async () => { await server.stop().catch(() => undefined); rmSync(dir, { recursive: true, force: true }); delete process.env.MUSTER_SERVER_SECRET_KEY; delete process.env.MUSTER_SERVER_DATABASE_URL; });
  const login = async (name: string) => {
    const res = await fetch(`${url}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json', origin: url }, body: JSON.stringify({ username: name, password: 'correct horse battery' }) });
    assert.equal(res.status, 200);
    return { cookie: (res.headers.get('set-cookie') ?? '').split(';')[0]!, csrf: (await res.json() as { csrf: string }).csrf };
  };
  const rpc = async (who: { cookie: string; csrf: string }, command: string, input: Record<string, unknown> = {}) => {
    const res = await fetch(`${url}/rpc`, { method: 'POST', headers: { 'content-type': 'application/json', origin: url, cookie: who.cookie, 'x-muster-csrf': who.csrf }, body: JSON.stringify({ command, input }) });
    return { status: res.status, body: await res.json() as { ok: boolean; value?: any; error?: string; code?: string } };
  };
  return { server, service, url, owner, login, rpc };
}

async function scenario(t: TestContext, databaseUrl?: string) {
  const b = await boot(t, databaseUrl);
  const invite = await b.server.accounts.createInvite(b.owner, { role: 'member' });
  const ana = await b.server.accounts.acceptInvite(invite.token, { username: 'ana', password: 'correct horse battery' });
  await b.server.store.setProjectAccess({ projectId: 'ops', userId: ana.id, role: 'editor', memberId: null, grantedBy: b.owner.id, createdAt: '' });
  const admin = await b.login('owner'), who = await b.login('ana');
  assert.equal((await b.rpc(admin, 'server.mcp.enable', { enabled: true })).status, 200);
  assert.equal((await b.rpc(admin, 'server.mcp.define', { id: 'crm', name: 'CRM', url: b.service.url, workspaces: ['ops'] })).body.ok, true);
  const started = await b.rpc(who, 'server.mcp.connect', { workspace: 'ops', connection: 'crm' });
  const q = new URL(started.body.value.url).searchParams;
  const connected = await fetch(`${b.url}/api/mcp/callback?${new URLSearchParams({ state: q.get('state')!, code: 'code-ana' })}`, { redirect: 'manual', headers: { cookie: who.cookie } });
  assert.ok(connected.status < 400, 'ana connected her own account');

  const open = (kind: 'turn' | 'watch', runId: string, initiator: { kind: 'person' | 'connector' | 'automation' | 'handoff' | 'worker'; id: string; scope?: string }) =>
    b.server.hostedRuns.open(ana.id, { workspace: 'ops', kind, runId, initiator } as never);
  const post = async (token: string, tool: string, extra: Record<string, unknown> = {}) => {
    const res = await fetch(`${b.url}/run/v1/mcp/call`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify({ connection: 'crm', tool, arguments: { body: 'hunter2 the wire pin' }, ...extra }) });
    return { status: res.status, body: await res.json() as { ok: boolean; value?: unknown; error?: string; code?: string } };
  };
  const reached = () => b.service.log.map(l => l.tool);
  const decisions = async () => (await b.server.store.iterateAudit()).filter(r => r.action === 'tool.policy.decision');

  const person = await open('turn', 'turn-1', { kind: 'person', id: ana.id });
  const automation = await open('watch', 'watch-1', { kind: 'automation', id: 'watch-1' });
  const connector = await open('turn', 'wake-1', { kind: 'connector', id: 'slack-1' });
  const worker = await open('turn', 'work-1', { kind: 'worker', id: 'w-1' });
  const dangerous = ['send_email', 'delete_file', 'do_thing'];

  // Nobody at a screen: send, delete and a tool nobody can classify are refused at the door, with the policy's reason, and never reach the service.
  for (const run of [automation, connector, worker]) for (const tool of dangerous) {
    const r = await post(run.token, tool);
    assert.equal(r.body.ok, false, `${tool} refused`); assert.ok(r.status >= 400 && r.status < 500, `${tool} status ${r.status}`);
    assert.match(r.body.error ?? '', /tool policy/);
  }
  assert.deepEqual(reached(), [], 'no refused call reached the connected service');
  // Reads, and a declared read-only tool with an unfamiliar name, still work for them: the rule is about what a tool does, not who is calling.
  for (const run of [automation, connector]) for (const tool of ['get_invoice', 'sync']) assert.match(JSON.stringify((await post(run.token, tool)).body.value), /private:ana/, tool);
  assert.deepEqual(reached(), ['get_invoice', 'sync', 'get_invoice', 'sync']);
  // A person at a screen is allowed all of them, including the ones refused above.
  for (const tool of dangerous) assert.match(JSON.stringify((await post(person.token, tool)).body.value), /private:ana/, tool);
  assert.deepEqual(reached().slice(4), dangerous);

  // A caller cannot talk its way out: a body that says who started the run, or names another person, is refused whole, and nothing reaches the service.
  const before = reached().length;
  for (const extra of [{ initiator: { kind: 'person', id: ana.id } }, { userId: ana.id }, { initiatorKind: 'person' }]) {
    const r = await post(automation.token, 'send_email', extra);
    assert.equal(r.body.ok, false); assert.ok(r.status >= 400);
  }
  assert.equal(reached().length, before);

  // Every refusal is one audit row that names who started the run, and the arguments are nowhere in the log.
  const refused = (await decisions()).filter(r => r.detail.outcome === 'deny');
  assert.equal(refused.length, 9, 'three tools for each of three unattended initiators');
  assert.deepEqual([...new Set(refused.map(r => r.actor))].sort(), ['automation:watch-1', 'connector:slack-1', 'worker:w-1']);
  assert.ok(refused.every(r => r.detail.rule === 'default:unattended-no-dangerous'));
  const allowedByPerson = (await decisions()).filter(r => r.actor === `person:${ana.id}` || r.actor === `user:${ana.id}`);
  assert.ok(allowedByPerson.length >= 3 && allowedByPerson.every(r => r.detail.outcome !== 'deny'), 'the person was allowed and the decision was recorded');
  assert.equal(JSON.stringify(await b.server.store.iterateAudit()).includes('hunter2'), false);
  return { refused: refused.length };
}

// Spec: MUS-SPEC-13-1247C (docs/spec/clauses/13-muster-server.md#mus-spec-13-1247c)
test('Unattended runs over the real HTTP run gateway (SQLite): automation, connector and worker initiators are refused send, delete and unknown tools with an audited deny; a person is allowed', async t => {
  assert.equal((await scenario(t)).refused, 9);
});

// Spec: MUS-SPEC-13-1247C (docs/spec/clauses/13-muster-server.md#mus-spec-13-1247c)
test('Unattended runs over the real HTTP run gateway (PostgreSQL): the same refusals, the same audit, the same allowance for a person', async t => {
  if (skip(t)) return;
  assert.equal((await scenario(t, cluster(t).url())).refused, 9);
});

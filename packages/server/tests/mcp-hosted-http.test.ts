import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { test, type TestContext } from 'node:test';
import { defaultConfig } from '../src/config.ts';
import { MusterServer } from '../src/server.ts';
import type { UserRecord } from '../src/store/types.ts';
import { fakeService } from './fake-mcp-service.ts';

/** A real MusterServer on an ephemeral loopback port, real login/cookies/CSRF, a stub agent runtime that only knows two projects, and a local fake service. */
const freePort = () => new Promise<number>(ok => { const l = createServer(); l.listen(0, '127.0.0.1', () => { const { port } = l.address() as { port: number }; l.close(() => ok(port)); }); });
const logs: string[] = [];
interface Booted { dir: string; service: Awaited<ReturnType<typeof fakeService>>; owner: UserRecord }
async function boot(t: TestContext, expiresIn = 600, reuse?: Booted) {
  const dir = reuse?.dir ?? mkdtempSync(join(tmpdir(), 'muster-mcp-http-')), runtime = join(dir, 'rt'), web = join(dir, 'web'), renderer = join(dir, 'renderer');
  for (const d of [runtime, web, renderer]) mkdirSync(d, { recursive: true });
  writeFileSync(join(runtime, 'service.cjs'), `exports.createAgentService = () => ({ async invoke(c) { if (c === 'app.snapshot') return {folders: [], chats: [], version: 1, projects: [{id: 'ops', name: 'Ops', goal: '', folderIds: []}, {id: 'finance', name: 'Finance', goal: '', folderIds: []}]}; return null; }, async dispose() {} });`);
  writeFileSync(join(web, 'shim.js'), ''); writeFileSync(join(renderer, 'index.html'), '<html><head><title>Muster Agent</title></head><body><script type="module"></script></body></html>');
  process.env.MUSTER_SERVER_WEB_DIR = web; process.env.MUSTER_SERVER_RENDERER_DIR = renderer;
  process.env.MUSTER_SERVER_SECRET_KEY = 'ab'.repeat(32);
  const service = reuse?.service ?? await fakeService(t, { expiresIn });
  const server = new MusterServer({ dataDir: dir, runtimeDir: runtime, log: line => logs.push(line), config: { ...defaultConfig(), host: '127.0.0.1', port: await freePort() } });
  await server.open(true);
  const owner = reuse?.owner ?? await server.accounts.initOwner({ username: 'owner', password: 'correct horse battery' });
  const url = await server.start();
  t.after(async () => { await server.stop().catch(() => undefined); if (!reuse) { rmSync(dir, { recursive: true, force: true }); delete process.env.MUSTER_SERVER_SECRET_KEY; } });
  const people: Record<string, { cookie: string; csrf: string }> = {};
  const invite = async (name: string, role: string, grants: Array<[string, string]>) => {
    const { token } = await server.accounts.createInvite(owner, { role });
    const user = await server.accounts.acceptInvite(token, { username: name, password: 'correct horse battery' });
    for (const [projectId, projectRole] of grants) await server.store.setProjectAccess({ projectId, userId: user.id, role: projectRole as never, memberId: null, grantedBy: owner.id, createdAt: '' });
    return user;
  };
  const login = async (name: string) => {
    const res = await fetch(`${url}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json', origin: url }, body: JSON.stringify({ username: name, password: 'correct horse battery' }) });
    assert.equal(res.status, 200);
    const cookie = (res.headers.get('set-cookie') ?? '').split(';')[0]!, { csrf } = await res.json() as { csrf: string };
    people[`${name}#${Object.keys(people).filter(k => k.startsWith(`${name}#`)).length}`] = { cookie, csrf };
    return { cookie, csrf };
  };
  type Who = { cookie: string; csrf: string };
  const rpc = async (who: Who | null, command: string, input: Record<string, unknown> = {}, extra: Record<string, string> = {}) => {
    const res = await fetch(`${url}/rpc`, { method: 'POST', headers: { 'content-type': 'application/json', origin: url, ...(who ? { cookie: who.cookie, 'x-muster-csrf': who.csrf } : {}), ...extra }, body: JSON.stringify({ command, input }) });
    return { status: res.status, body: await res.json() as { ok: boolean; value?: any; error?: string; code?: string } };
  };
  /** Plays the browser: opens the authorize URL (the fake issuer has none) and then lands on the callback with the given session. */
  const callback = async (who: Who | null, authorizeUrl: string, over: Record<string, string> = {}) => {
    const q = new URL(authorizeUrl).searchParams, params = new URLSearchParams({ state: q.get('state')!, code: `code-${over.as ?? 'x'}`, ...Object.fromEntries(Object.entries(over).filter(([k]) => k !== 'as')) });
    const res = await fetch(`${url}/api/mcp/callback?${params}`, { redirect: 'manual', headers: who ? { cookie: who.cookie } : {} });
    return { status: res.status, location: res.headers.get('location') ?? '' };
  };
  return { server, service, url, owner, invite, login, rpc, callback, dir, logs };
}
type B = Awaited<ReturnType<typeof boot>>;
const noSecretsIn = (lines: string[]) => assert.doesNotMatch(lines.join('\n'), /at-(manager|employee)|rt-(manager|employee)|code-(manager|employee)|private:|state=|Bearer /, 'no token, code or result in the server log');
const setup = async (b: B) => {
  const manager = await b.invite('manager', 'member', [['ops', 'editor'], ['finance', 'editor']]), employee = await b.invite('employee', 'member', [['ops', 'editor']]);
  const admin = await b.login('owner'), m = await b.login('manager'), e = await b.login('employee');
  assert.equal((await b.rpc(admin, 'server.mcp.enable', { enabled: true })).status, 200);
  assert.equal((await b.rpc(admin, 'server.mcp.define', { id: 'crm', name: 'CRM', url: b.service.url, workspaces: ['ops', 'finance'] })).body.ok, true);
  return { manager, employee, admin, m, e };
};
const connectAs = async (b: B, who: { cookie: string; csrf: string }, name: string, workspace = 'ops') => {
  const started = await b.rpc(who, 'server.mcp.connect', { workspace, connection: 'crm' });
  assert.equal(started.body.ok, true, JSON.stringify(started.body));
  return b.callback(who, started.body.value.url, { as: name });
};

// Spec: MUS-SPEC-19-1082G (docs/spec/clauses/19-security-and-redaction.md#mus-spec-19-1082g)
test('hosted MCP over the real HTTP boundary: two sign-ins, web permissions, callback binding', async t => {
  const b = await boot(t), { admin, m, e } = await setup(b);
  assert.deepEqual((await b.rpc(m, 'server.mcp.status')).body.value, { enabled: true, canManage: false });
  // Signed out and wrong-method requests never reach the broker.
  assert.equal((await b.rpc(null, 'server.mcp.connections', { workspace: 'ops' })).status, 401);
  assert.equal((await b.rpc(m, 'server.mcp.enable', { enabled: false })).body.ok, false, 'a member cannot switch it');
  assert.equal((await b.rpc(m, 'server.mcp.define', { id: 'x', name: 'x', url: b.service.url, workspaces: ['ops'] })).body.ok, false);
  assert.equal((await b.rpc(m, 'server.mcp.definitions')).body.ok, false, 'definitions with URLs are admin only');
  assert.equal((await b.rpc({ ...m, csrf: 'wrong' }, 'server.mcp.connections', { workspace: 'ops' })).status, 403, 'CSRF is enforced for session calls');
  // A token (no browser session) can read but cannot start a sign-in.
  const token = (await (await fetch(`${b.url}/api/auth/token`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'manager', password: 'correct horse battery' }) })).json() as { token: string }).token;
  const viaToken = await b.rpc(null, 'server.mcp.connect', { workspace: 'ops', connection: 'crm' }, { authorization: `Bearer ${token}` });
  assert.equal(viaToken.body.ok, false); assert.equal(viaToken.status, 403);
  assert.equal((await b.rpc(null, 'server.mcp.connections', { workspace: 'ops' }, { authorization: `Bearer ${token}` })).body.ok, true);
  // Identity in the request is refused, never trusted.
  assert.equal((await b.rpc(e, 'server.mcp.tools', { workspace: 'ops', connection: 'crm', userId: 'manager' })).body.ok, false);
  // Web permissions: the employee has no finance access.
  assert.equal((await b.rpc(e, 'server.mcp.connect', { workspace: 'finance', connection: 'crm' })).body.ok, false);
  assert.deepEqual((await b.rpc(e, 'server.mcp.connections', { workspace: 'finance' })).body.ok, false);
  // Two people sign in through the callback with their own sessions.
  const e2 = await b.login('employee');
  const started = await b.rpc(e, 'server.mcp.connect', { workspace: 'ops', connection: 'crm' });
  const authorize = started.body.value.url as string;
  assert.doesNotMatch(JSON.stringify(started.body), /code_verifier|client_secret/);
  assert.equal((await b.callback(null, authorize, { as: 'employee' })).location, '/?mcp=error', 'no session');
  assert.equal((await b.callback(m, authorize, { as: 'manager' })).location, '/?mcp=error', 'another person cannot finish it');
  const sameUserOtherSession = await b.callback(e2, authorize, { as: 'employee' });
  assert.equal(sameUserOtherSession.location, '/?mcp=error', 'nor can the same person from another session');
  const again = (await b.rpc(e, 'server.mcp.connect', { workspace: 'ops', connection: 'crm' })).body.value.url as string;
  assert.equal((await b.callback(e, again, { as: 'employee', iss: 'http://127.0.0.1:1' })).location, '/?mcp=error', 'wrong issuer');
  const third = (await b.rpc(e, 'server.mcp.connect', { workspace: 'ops', connection: 'crm' })).body.value.url as string;
  const done = await b.callback(e, third, { as: 'employee', iss: b.service.url.replace('/mcp', '') });
  assert.equal(done.status, 303); assert.equal(done.location, '/?mcp=connected&workspace=ops');
  assert.doesNotMatch(done.location, /code|token|state/);
  assert.equal((await b.callback(e, third, { as: 'employee' })).location, '/?mcp=error', 'a state works once');
  assert.equal((await connectAs(b, m, 'manager')).location, '/?mcp=connected&workspace=ops');
  // Same endpoint, two people, two accounts.
  const who = async (c: typeof m) => JSON.stringify((await b.rpc(c, 'server.mcp.call', { workspace: 'ops', connection: 'crm', tool: 'whoami' })).body.value);
  assert.match(await who(m), /private:manager/); assert.match(await who(e), /private:employee/);
  assert.deepEqual([...new Set(b.service.log.map(l => l.user))].sort(), ['employee', 'manager']);
  assert.deepEqual((await b.rpc(e, 'server.mcp.connections', { workspace: 'ops' })).body.value, [{ id: 'crm', name: 'CRM', connected: true }]);
  // Nothing private is in the audit chain, and no token is in the server's stored metadata.
  const stored = JSON.stringify([await b.server.store.iterateAudit(), await b.server.store.meta('mcp.hosted.grants'), await b.server.store.meta('mcp.hosted.connections')]);
  noSecretsIn(b.logs);
  assert.doesNotMatch(stored, /private:|at-manager|at-employee|rt-manager|rt-employee|code-manager|code-employee/);
  void admin;
});

// Spec: MUS-SPEC-19-1082H (docs/spec/clauses/19-security-and-redaction.md#mus-spec-19-1082h)
test('hosted MCP over HTTP: downgrade, revocation and refresh reach the next request', async t => {
  const b = await boot(t, 1), { admin, m, e, employee } = await setup(b);
  await connectAs(b, m, 'manager'); await connectAs(b, e, 'employee');
  const call = (c: typeof m) => b.rpc(c, 'server.mcp.call', { workspace: 'ops', connection: 'crm', tool: 'whoami' });
  // Refresh: tokens that expire at once are renewed on the next call, not reused.
  await new Promise<void>(r => setTimeout(r, 1200));
  assert.equal((await call(m)).body.ok, true); assert.ok(b.service.refreshes.some(r => r.startsWith('rt-manager')), 'a refresh happened');
  // Downgrade through the real access RPC, by the owner.
  assert.equal((await b.rpc(admin, 'server.access.set', { projectId: 'ops', userId: employee.id, role: 'viewer' })).body.ok, true);
  assert.equal((await call(e)).body.ok, false, 'a viewer is refused immediately');
  assert.equal((await b.rpc(admin, 'server.access.set', { projectId: 'ops', userId: employee.id, role: 'editor' })).body.ok, true);
  assert.equal((await call(e)).body.ok, false, 'the downgrade deleted the grant; access coming back does not revive it');
  assert.ok([...b.service.revoked].some(x => x.includes('employee')), 'the issuer was told to revoke');
  await connectAs(b, e, 'employee');
  assert.equal((await call(e)).body.ok, true);
  // Role change and account revocation.
  assert.equal((await b.rpc(admin, 'server.users.role', { userId: employee.id, role: 'viewer' })).body.ok, true);
  assert.equal((await call(e)).body.ok, false);
  await b.rpc(admin, 'server.users.role', { userId: employee.id, role: 'member' });
  assert.equal((await call(e)).body.ok, false, 'demotion also deleted the grant');
  await connectAs(b, m, 'manager');
  const manager = (await b.server.store.userByName('manager'))!;
  assert.equal((await b.rpc(admin, 'server.users.revoke', { userId: manager.id })).body.ok, true);
  assert.equal((await call(m)).status, 401, 'the revoked session is dead');
  await new Promise<void>(r => setTimeout(r, 100));
  assert.deepEqual(Object.keys(JSON.parse((await b.server.store.meta('mcp.hosted.grants')) ?? '{}')).length, 0, 'every grant of both people is gone');
  // Turning it off removes everything and refuses new sign-ins.
  const admin2 = await b.login('owner');
  assert.equal((await b.rpc(admin2, 'server.mcp.enable', { enabled: false })).body.value.enabled, false);
  assert.equal((await b.rpc(admin2, 'server.mcp.connect', { workspace: 'ops', connection: 'crm' })).body.ok, false);
});

// Spec: MUS-SPEC-19-1082I (docs/spec/clauses/19-security-and-redaction.md#mus-spec-19-1082i)
test('hosted MCP over HTTP: default off, a restart keeps grants, a removed project strands them, logging out drops pending sign-ins', async t => {
  const b = await boot(t);
  const manager = await b.invite('manager', 'member', [['ops', 'editor']]);
  const m = await b.login('manager'), admin = await b.login('owner');
  assert.deepEqual((await b.rpc(m, 'server.mcp.status')).body.value, { enabled: false, canManage: false });
  assert.equal((await b.rpc(m, 'server.mcp.connect', { workspace: 'ops', connection: 'crm' })).body.ok, false, 'off by default');
  assert.deepEqual((await b.rpc(m, 'server.mcp.connections', { workspace: 'ops' })).body.value, []);
  await b.rpc(admin, 'server.mcp.enable', { enabled: true });
  assert.equal((await b.rpc(admin, 'server.mcp.define', { id: 'crm', name: 'CRM', url: 'http://example.invalid/mcp', workspaces: ['ops'] })).body.ok, false, 'plain http to a non-local host');
  assert.equal((await b.rpc(admin, 'server.mcp.define', { id: 'crm', name: 'CRM', url: b.service.url, workspaces: ['ops'] })).body.ok, true);
  // Logging out takes an unfinished sign-in with it.
  const pending = (await b.rpc(m, 'server.mcp.connect', { workspace: 'ops', connection: 'crm' })).body.value.url as string;
  await fetch(`${b.url}/api/auth/logout`, { method: 'POST', headers: { cookie: m.cookie, origin: b.url, 'x-muster-csrf': m.csrf } });
  const m2 = await b.login('manager');
  assert.equal((await b.callback(m2, pending, { as: 'manager' })).location, '/?mcp=error');
  assert.equal((await connectAs(b, m2, 'manager')).location, '/?mcp=connected&workspace=ops');
  // Restart: the same data dir and key, a brand-new server process object; the old session cookie is also still valid.
  const before = await b.server.store.meta('mcp.hosted.grants');
  assert.ok(before && before.includes(manager.id));
  await b.server.stop();
  const b2 = await boot(t, 600, b);
  const m3 = await b2.login('manager');
  const call = () => b2.rpc(m3, 'server.mcp.call', { workspace: 'ops', connection: 'crm', tool: 'whoami' });
  assert.match(JSON.stringify((await call()).body.value), /private:manager/, 'the grant came back from encrypted storage after a restart');
  const pendingAfter = await b2.callback(m3, pending, { as: 'manager' });
  assert.equal(pendingAfter.location, '/?mcp=error', 'a sign-in started before the restart is gone');
  noSecretsIn([...b.logs, ...b2.logs]);
  // The workspace stops existing in the runtime: the grant is stranded, not usable.
  const realSnapshot = (b2.server as any).runtime.snapshot.bind((b2.server as any).runtime);
  (b2.server as any).runtime.snapshot = async () => ({ ...(await realSnapshot()), projects: [] });
  assert.equal((await call()).body.ok, false, 'a project that no longer exists is refused');
  const list = () => b2.rpc(m3, 'server.mcp.connections', { workspace: 'ops' });
  assert.equal((await list()).body.ok, false, 'removed workspace cannot list accounts');
  (b2.server as any).runtime.snapshot = realSnapshot;
  assert.equal((await call()).body.ok, false, 'a restored workspace requires a fresh sign-in');
  assert.equal((await list()).body.value[0].connected, false);
  assert.ok(b2.service.revoked.size > 0, 'the old grant was revoked upstream');
});

// Spec: MUS-SPEC-13-1224F (docs/spec/clauses/13-muster-server.md#mus-spec-13-1224f)
test('hosted MCP for runs over HTTP: a run token acts as its own person, never a cookie or an account token, and ends with the person', async t => {
  const b = await boot(t), { m, e, employee, manager } = await setup(b);
  await connectAs(b, m, 'manager'); await connectAs(b, e, 'employee');
  const turn = await b.server.hostedRuns.open(employee.id, { workspace: 'ops', kind: 'turn', runId: 'chat-e:1', initiator: { kind: 'person', id: employee.id } });
  const watch = await b.server.hostedRuns.open(manager.id, { workspace: 'ops', kind: 'watch', runId: 'watch-m:1', initiator: { kind: 'person', id: manager.id } });
  const post = (path: string, body: Record<string, unknown>, headers: Record<string, string>) => fetch(`${b.url}/run/v1/mcp/${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) }).then(async r => ({ status: r.status, body: await r.json() as { ok: boolean; value?: unknown; error?: string; code?: string } }));
  const as = (run: { token: string }) => ({ authorization: `Bearer ${run.token}` });
  assert.match(JSON.stringify((await post('call', { connection: 'crm', tool: 'whoami' }, as(turn))).body.value), /private:employee/);
  assert.match(JSON.stringify((await post('call', { connection: 'crm', tool: 'whoami' }, as(watch))).body.value), /private:manager/);
  assert.equal(((await post('tools', { connection: 'crm' }, as(turn))).body.value as unknown[]).length, 2);
  // A browser session, an account token, or no credential is not a run.
  assert.equal((await post('call', { connection: 'crm', tool: 'whoami' }, { cookie: m.cookie })).status, 401);
  const token = (await (await fetch(`${b.url}/api/auth/token`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'manager', password: 'correct horse battery' }) })).json() as { token: string }).token;
  assert.equal((await post('call', { connection: 'crm', tool: 'whoami' }, { authorization: `Bearer ${token}` })).status, 401);
  assert.equal((await post('call', { connection: 'crm', tool: 'whoami' }, {})).status, 401);
  // A run cannot pick another person, workspace or credential.
  for (const extra of [{ userId: manager.id }, { workspace: 'finance' }, { headers: { authorization: 'Bearer x' } }]) {
    const r = await post('call', { connection: 'crm', tool: 'whoami', ...extra }, as(turn));
    assert.equal(r.body.ok, false); assert.equal(r.status, 403);
  }
  assert.deepEqual(b.service.log.map(l => l.user), ['employee', 'manager']);
  // Ending the run, then removing the person.
  b.server.hostedRuns.close('chat-e:1');
  assert.equal((await post('call', { connection: 'crm', tool: 'whoami' }, as(turn))).status, 401);
  const admin = await b.login('owner');
  assert.equal((await b.rpc(admin, 'server.users.revoke', { userId: manager.id })).body.ok, true);
  assert.equal((await post('call', { connection: 'crm', tool: 'whoami' }, as(watch))).status, 401, 'a revoked person has no live runs');
  noSecretsIn(logs);
  assert.ok(!logs.join('\n').includes(turn.token) && !logs.join('\n').includes(watch.token), 'no run token in the server log');
  const stored = JSON.stringify(await b.server.store.iterateAudit());
  assert.doesNotMatch(stored, /private:|mrun_/);
});

import assert from 'node:assert/strict';
import { createHash, randomUUID as uuid } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { defaultConfig } from '../src/config.ts';
import { MusterServer } from '../src/server.ts';
import { cluster, skip } from './worker-harness.ts';

/**
 * The worker-file download over the REAL server door: a real MusterServer on PostgreSQL, a real worker credential on /worker/v1, a person signed in
 * with a real cookie and a phone using a single-use link with no sign-in at all. 13-1275 covers the same serve function through a test route;
 * this proves the route the server really mounts.
 */
const freePort = () => new Promise<number>(ok => { const l = createServer(); l.listen(0, '127.0.0.1', () => { const { port } = l.address() as { port: number }; l.close(() => ok(port)); }); });
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const PASSWORD = 'correct horse battery';

async function boot(t: TestContext) {
  const shared = cluster(t), dir = mkdtempSync(join(tmpdir(), 'muster-outputs-http-')), runtime = join(dir, 'rt'), web = join(dir, 'web'), renderer = join(dir, 'renderer');
  for (const d of [runtime, web, renderer]) mkdirSync(d, { recursive: true });
  writeFileSync(join(runtime, 'service.cjs'), `exports.createAgentService = () => { const projects = []; return { async createReservedProject(id) { projects.push({ id, name: id, goal: '', folderIds: [], archived: false, primaryFolderId: null }); return { id }; },
    async invoke(c) { if (c === 'app.snapshot') return { folders: [], chats: [], version: 1, projects }; if (c === 'project.list') return projects; if (c === 'project.members.list') return { members: [] }; return null; }, async dispose() {} }; };`);
  writeFileSync(join(web, 'shim.js'), ''); writeFileSync(join(renderer, 'index.html'), '<html><head><title>Muster Agent</title></head><body><script type="module"></script></body></html>');
  process.env.MUSTER_SERVER_WEB_DIR = web; process.env.MUSTER_SERVER_RENDERER_DIR = renderer; process.env.MUSTER_SERVER_SECRET_KEY = 'cd'.repeat(32); process.env.MUSTER_SERVER_DATABASE_URL = shared.url();
  const config = { ...defaultConfig(), host: '127.0.0.1', port: await freePort(), database: 'postgres' as const };
  const server = new MusterServer({ dataDir: dir, runtimeDir: runtime, log: () => undefined, config });
  await server.open(true);
  const owner = await server.accounts.initOwner({ username: 'owner', password: PASSWORD });
  const url = await server.start();
  t.after(async () => { await server.stop().catch(() => undefined); rmSync(dir, { recursive: true, force: true }); delete process.env.MUSTER_SERVER_SECRET_KEY; delete process.env.MUSTER_SERVER_DATABASE_URL; });
  const login = async (name: string) => {
    const res = await fetch(`${url}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json', origin: url }, body: JSON.stringify({ username: name, password: PASSWORD }) });
    assert.equal(res.status, 200);
    return { cookie: (res.headers.get('set-cookie') ?? '').split(';')[0]!, csrf: (await res.json() as { csrf: string }).csrf };
  };
  const rpc = async (who: { cookie: string; csrf: string }, command: string, input: Record<string, unknown> = {}) => {
    const res = await fetch(`${url}/rpc`, { method: 'POST', headers: { 'content-type': 'application/json', origin: url, cookie: who.cookie, 'x-muster-csrf': who.csrf }, body: JSON.stringify({ command, input }) });
    return { status: res.status, body: await res.json() as { ok: boolean; value?: any; error?: string; code?: string } };
  };
  const worker = async (token: string, command: string, input: object) => {
    const res = await fetch(`${url}/worker/v1/rpc`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ command, input }) });
    return { status: res.status, body: await res.json() as { ok: boolean; value?: any; error?: string } };
  };
  return { server, url, owner, login, rpc, worker };
}

// Spec: MUS-SPEC-13-1277A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1277a)
test('the real server door: a worker attaches a file, a signed-in person and a phone link download the same bytes, and a stranger gets nothing', async t => {
  if (skip(t)) return;
  const b = await boot(t);
  const admin = await b.login('owner');
  const invite = await b.server.accounts.createInvite(b.owner, { role: 'member' });
  await b.server.accounts.acceptInvite(invite.token, { username: 'stranger', password: PASSWORD });
  const stranger = await b.login('stranger');

  const project = await b.rpc(admin, 'project.create', { name: 'Quarterly close', taskStorage: 'postgres', goal: '', folderIds: [] });
  assert.equal(project.status, 200, JSON.stringify(project.body));
  const projectId = project.body.value.id as string;
  const made = await b.rpc(admin, 'server.workers.create', { name: 'door-runner', projectIds: [projectId], maxActive: 1, synthetic: true });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  const token = made.body.value.token as string, workerUser = made.body.value.worker.serviceUserId as string;
  const added = await b.rpc(admin, 'project.tasks.add', { projectId, title: 'Export variance report', acceptance: '', dependencies: [], owner: { kind: 'user', id: workerUser }, requestId: uuid() });
  assert.equal(added.status, 200, JSON.stringify(added.body));
  const claimed = await b.worker(token, 'worker.claimNext', { requestId: uuid() });
  const lease = claimed.body.value as { leaseId: string; revision: number; task: { id: string } };
  assert.equal(lease.task.id, added.body.value.id);
  assert.equal((await b.worker(token, 'worker.ack', { projectId, id: lease.task.id, revision: lease.revision, leaseId: lease.leaseId, requestId: uuid() })).status, 200);

  const bytes = Buffer.from('item,ordered,received\nchair,50,46\n');
  const query = new URLSearchParams({ projectId, taskId: lease.task.id, revision: String(lease.revision), leaseId: lease.leaseId, requestId: uuid(), name: 'variance.csv', sha256: sha(bytes) });
  const sent = await fetch(`${b.url}/worker/v1/output?${query}`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/octet-stream' }, body: new Uint8Array(bytes) });
  assert.equal(sent.status, 200, await sent.clone().text());
  const file = (await sent.json() as { value: { id: string; sha256: string } }).value;
  assert.equal(file.sha256, sha(bytes));

  const noSignIn = await fetch(`${b.url}/api/outputs/${file.id}`);
  assert.equal(noSignIn.status, 401, 'no sign-in, no file');
  const asStranger = await fetch(`${b.url}/api/outputs/${file.id}`, { headers: { cookie: stranger.cookie } });
  assert.ok(asStranger.status === 403 || asStranger.status === 404, `a person outside the project gets no file (${asStranger.status})`);
  assert.equal(Buffer.from(await asStranger.arrayBuffer()).includes(Buffer.from('chair')), false);

  const res = await fetch(`${b.url}/api/outputs/${file.id}`, { headers: { cookie: admin.cookie } });
  assert.equal(res.status, 200);
  assert.equal(sha(Buffer.from(await res.arrayBuffer())), sha(bytes), 'the attached bytes come back through the real route');
  assert.match(res.headers.get('content-disposition') ?? '', /^attachment; filename="variance\.csv"/);
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.match(res.headers.get('content-security-policy') ?? '', /sandbox/);

  // A phone: ask for a link with the session, open it with no cookie at all. It works once.
  const link = await b.rpc(admin, 'server.output.link', { id: file.id });
  assert.equal(link.status, 200, JSON.stringify(link.body));
  const viaLink = await fetch(`${b.url}${link.body.value.path}`);
  assert.equal(viaLink.status, 200);
  assert.equal(sha(Buffer.from(await viaLink.arrayBuffer())), sha(bytes));
  assert.equal((await fetch(`${b.url}${link.body.value.path}`)).status, 401, 'a spent link serves nothing');

  const audited = (await b.server.store.listAudit(100)).filter(a => a.action === 'output.downloaded' && a.target === `output:${file.id}`);
  assert.equal(audited.length, 2, 'the cookie download and the link download, each audited once');
  assert.equal(JSON.stringify(audited).includes('chair,50,46'), false);
});

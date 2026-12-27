import assert from 'node:assert/strict';
import { createHash, randomUUID as uuid } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { defaultConfig } from '../src/config.ts';
import { MusterServer } from '../src/server.ts';
import { connectWebSocket } from '../src/net/ws.ts';
import { cluster, skip } from './worker-harness.ts';

/**
 * Live events for work a WORKER does: a real MusterServer on PostgreSQL, a signed-in person with an open /events socket (single-use ticket, as the phone
 * does), and a worker credential on /worker/v1. When the worker claims, acknowledges, attaches a file to and completes a ticket, the person's socket
 * must hear a projectChanged for that ticket; before this, only a person's own change pushed one and the phone waited for its 30-second poll.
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


// Spec: MUS-SPEC-13-1278B (docs/spec/clauses/13-muster-server.md#mus-spec-13-1278b)
test('a worker claiming, acknowledging, attaching to and completing a ticket pushes a projectChanged to a person on the live socket', async t => {
  if (skip(t)) return;
  const b = await boot(t);
  const admin = await b.login('owner');
  const project = await b.rpc(admin, 'project.create', { name: 'Quarterly close', taskStorage: 'postgres', goal: '', folderIds: [] });
  assert.equal(project.status, 200, JSON.stringify(project.body));
  const projectId = project.body.value.id as string;
  const made = await b.rpc(admin, 'server.workers.create', { name: 'live-runner', projectIds: [projectId], maxActive: 1, synthetic: true });
  const token = made.body.value.token as string, workerUser = made.body.value.worker.serviceUserId as string;

  const ticket = await b.rpc(admin, 'server.events.ticket', {});
  assert.equal(ticket.status, 200, JSON.stringify(ticket.body));
  const got: Array<Record<string, any>> = [];
  const ws = await connectWebSocket(`${b.url.replace('http', 'ws')}/events?ticket=${encodeURIComponent(ticket.body.value.ticket)}`, {});
  ws.on('message', (m: string) => got.push(JSON.parse(m)));
  t.after(() => ws.close());
  const changes = () => got.filter(e => e.type === 'projectChanged');
  const until = async (fn: () => boolean, what: string) => { for (let i = 0; i < 100 && !fn(); i++) await new Promise(r => setTimeout(r, 20)); assert.ok(fn(), `timed out waiting for ${what}`); };

  const added = await b.rpc(admin, 'project.tasks.add', { projectId, title: 'Export variance report', acceptance: '', dependencies: [], owner: { kind: 'user', id: workerUser }, requestId: uuid() });
  assert.equal(added.status, 200, JSON.stringify(added.body));
  await until(() => changes().length >= 1, 'the change a person made (the control)');
  const taskId = added.body.value.id as string;

  const step = async (what: string, act: () => Promise<unknown>) => {
    const before = changes().length;
    await act();
    await until(() => changes().length > before, `a projectChanged after the worker ${what}`);
    const last = changes().at(-1)!;
    assert.equal(last.projectId, projectId); assert.equal(last.taskId, taskId);
  };
  let lease!: { leaseId: string; revision: number };
  await step('claimed', async () => { lease = (await b.worker(token, 'worker.claimNext', { requestId: uuid() })).body.value; assert.equal(lease.leaseId.length > 0, true); });
  await step('acknowledged', async () => assert.equal((await b.worker(token, 'worker.ack', { projectId, id: taskId, revision: lease.revision, leaseId: lease.leaseId, requestId: uuid() })).status, 200));
  const bytes = Buffer.from('item,ordered,received\nchair,50,46\n');
  await step('attached a file', async () => {
    const query = new URLSearchParams({ projectId, taskId, revision: String(lease.revision), leaseId: lease.leaseId, requestId: uuid(), name: 'variance.csv', sha256: sha(bytes) });
    const sent = await fetch(`${b.url}/worker/v1/output?${query}`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/octet-stream' }, body: new Uint8Array(bytes) });
    assert.equal(sent.status, 200, await sent.clone().text());
  });
  await step('completed', async () => {
    const done = await b.worker(token, 'worker.complete', { projectId, id: taskId, revision: lease.revision, leaseId: lease.leaseId, requestId: uuid(), entries: ['Update: Variance report attached.'] });
    assert.equal(done.status, 200, JSON.stringify(done.body));
  });
  // The event carries ids only: no title, file name or summary.
  assert.equal(JSON.stringify(got).includes('variance.csv'), false);
  assert.equal(JSON.stringify(got).includes('Variance report attached'), false);
});

import { execFileSync, spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { Client } from 'pg';
import { Accounts, type Principal } from '../src/auth/accounts.ts';
import { AuditLog } from '../src/audit.ts';
import { dispatch, type RpcContext } from '../src/rpc.ts';
import { OutputLinks } from '../src/net/output-link.ts';
import { openServerStore } from '../src/store/sqlite.ts';
import { workerGateway } from '../src/worker-gateway.ts';
import type { ProjectTaskView } from '../../agent-app/src/shared/domains/projects-protocol.ts';

// A real temporary PostgreSQL cluster, real sessions and grants, and the real worker gateway on a real HTTP port.
// The agent runtime is a stub: no model runs and nothing external is contacted.
export const skip = (t: TestContext) => spawnSync('initdb', ['--version']).error || process.getuid?.() === 0 ? (t.skip('requires non-root PostgreSQL'), true) : false;

export function cluster(t: Pick<TestContext, 'after'>) {
  const dir = mkdtempSync('/tmp/muster-worker-');
  const run = (cmd: string, ...args: string[]) => execFileSync(cmd, ['-D', join(dir, 'data'), ...args], { env: { PATH: process.env.PATH, LC_ALL: 'C', HOME: dir } });
  run('initdb', '-A', 'trust', '-U', 'fixture', '-E', 'UTF8', '--no-sync');
  run('pg_ctl', '-l', join(dir, 'log'), '-o', `-h '' -k ${dir} -c fsync=off -c max_connections=200`, '-w', 'start');
  t.after(() => { run('pg_ctl', '-m', 'fast', '-w', 'stop'); rmSync(dir, { recursive: true, force: true }); });
  return { dir, url: (database = 'postgres') => `postgresql://fixture@localhost/${database}?host=${encodeURIComponent(dir)}` };
}

/** `handlers` answer commands the stub runtime would otherwise refuse (what the desktop runtime returns for a project that has no desktop tickets). */
export async function workspace(t: TestContext, shared = cluster(t), database = 'postgres', handlers: Record<string, (input: any) => unknown> = {}) {
  if (database !== 'postgres') { const c = new Client({ connectionString: shared.url() }); await c.connect(); await c.query(`CREATE DATABASE ${database}`); await c.end(); }
  const url = shared.url(database);
  const store = await openServerStore(url);
  const db = new Client({ connectionString: url });
  await db.connect();
  const projects: { id: string; folderIds: string[] }[] = [];
  const snapshot = () => ({ projects, folders: [], chats: [], version: 1 });
  const runtime = { running: true, snapshot, cachedSnapshot: snapshot,
    async createReservedProject(id: string) { projects.push({ id, folderIds: [] }); return { id }; },
    async invoke(name: string, input?: { id?: string }) {
      if (handlers[name]) return handlers[name](input);
      if (name === 'project.preview') return { projectId: input?.id, chats: { total: 0, running: 0, items: [] }, tasks: { total: 0, running: 0, open: 0, items: [] } };
      if (name === 'project.archive' || name === 'project.restore') return { id: input?.id, archived: name === 'project.archive' };
      if (name === 'project.members.add') return { id: randomUUID() };
      if (name === 'project.members.update') return { ok: true };
      if (name === 'project.work') return { tasks: { items: [] }, activity: { items: [] } };
      throw Error(`runtime fallback: ${name}`);
    } };
  const audit = new AuditLog(store);
  const accounts = new Accounts(store, audit);
  const password = randomUUID();
  const admin = await accounts.initOwner({ username: 'admin', password });
  const person = async (username: string, role: 'member' | 'viewer' | 'admin') => {
    const invite = await accounts.createInvite(admin, { role });
    return accounts.acceptInvite(invite.token, { username, password });
  };
  const session = async (username: string) => (await accounts.authenticateSession((await accounts.login(username, password)).sessionToken))!;
  const outputLinks = new OutputLinks();
  /** Anything a test adds here is part of the context every `call` uses (for example `pgBackups`). */
  const extras: Partial<RpcContext> = {};
  const call = (command: string, input: object, principal: Principal) =>
    dispatch({ store, runtime, audit, accounts, outputLinks, ...extras, bumpAccess() {} } as unknown as RpcContext, principal, command, input);
  const adminSession = await session('admin');
  const project = async (name = 'Fixture') => (await call('project.create', { name, taskStorage: 'postgres', goal: '', folderIds: [] }, adminSession) as { id: string }).id;
  const grant = (projectId: string, user: { id: string }, role: 'editor' | 'viewer') => store.setProjectAccess({ projectId, userId: user.id, role, memberId: null, createdAt: '', grantedBy: admin.id });
  const add = (projectId: string, principal: Principal, title: string, owner: { id: string }, dependencies: string[] = [], extra: object = {}) =>
    call('project.tasks.add', { projectId, title, acceptance: '', dependencies, owner: { kind: 'user', id: owner.id }, requestId: randomUUID(), ...extra }, principal) as Promise<ProjectTaskView>;
  const task = (projectId: string, id: string, principal: Principal = adminSession) => call('project.tasks.get', { projectId, id }, principal) as Promise<ProjectTaskView>;
  const server = http.createServer((req, res) => { void workerGateway(store.hostedWorkers, req, res); });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const gateway = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  t.after(async () => { server.closeAllConnections(); await new Promise(r => server.close(r)); await db.end().catch(() => undefined); await store.close(); });
  /** What a worker sends: bearer token only. */
  const worker = async (token: string, command: string, input: object = {}) => {
    const r = await fetch(`${gateway}/worker/v1/rpc`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ command, input }) });
    return { status: r.status, body: await r.json() as { ok: boolean; value?: any; error?: string; code?: string } };
  };
  const createWorker = async (name: string, projectIds: string[], extra: object = {}) =>
    await call('server.workers.create', { name, projectIds, ...extra }, adminSession) as { token: string; worker: { id: string; serviceUserId: string; serviceUsername: string; projectIds: string[]; expiresAt: string } };
  return { extras, store, db, accounts, admin, adminSession, outputLinks, person, session, call, project, grant, add, task, worker, gateway, createWorker, audit, password, url };
}
export type Workspace = Awaited<ReturnType<typeof workspace>>;

/** Starts a real worker process (its own PID, journal and working directory). Resolves with its exit and output. */
export interface ChildRun { child: ChildProcess; output: () => string; exited: Promise<{ code: number | null; signal: NodeJS.Signals | null }> }
export function startWorker(t: TestContext, gateway: string, token: string, options: Record<string, unknown>): ChildRun {
  const child = spawn(process.execPath, ['--experimental-transform-types', '--disable-warning=ExperimentalWarning', '--disable-warning=MODULE_TYPELESS_PACKAGE_JSON',
    join(import.meta.dirname, 'fixtures', 'worker-child.ts'), JSON.stringify({ gateway, ...options })],
    { env: { PATH: process.env.PATH, MUSTER_WORKER_TOKEN: token }, stdio: ['ignore', 'pipe', 'pipe'] });
  let text = '';
  child.stdout.on('data', d => { text += d; }); child.stderr.on('data', d => { text += d; });
  t.after(() => { if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL'); });
  return { child, output: () => text, exited: new Promise(resolve => child.on('exit', (code, signal) => resolve({ code, signal }))) };
}
/** Number of times each task's side effect ran (one line per execution in the effects file). */
export function effects(file: string): Map<string, number> {
  const counts = new Map<string, number>();
  if (!existsSync(file)) return counts;
  for (const line of readFileSync(file, 'utf8').split('\n').filter(Boolean)) { const id = line.split(' ')[0]!; counts.set(id, (counts.get(id) ?? 0) + 1); }
  return counts;
}

import { mkdtempSync as makeTemp } from 'node:fs';
import { tmpdir } from 'node:os';
import { FakeExecutor } from '../src/worker/executor.ts';
import { ReceiptJournal } from '../src/worker/journal.ts';
import { WorkerRuntime, type WorkerConfig } from '../src/worker/runtime.ts';
import { HttpTransport } from '../src/worker/transport.ts';

/** A scratch directory whose name has a space and non-ASCII characters on purpose (upstream Agensh issue 61). */
export function scratch(t: TestContext, name = 'Prüfung ✓ worker') {
  const dir = makeTemp(join(tmpdir(), `${name} `));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
/** A worker running inside the test process (no crash is claimed for these; crash tests use startWorker). */
export function inProcess(w: { gateway: string }, token: string, dir: string, over: Partial<WorkerConfig> = {}) {
  const effectsFile = join(dir, 'effects.log');
  const journal = new ReceiptJournal(join(dir, 'journal'));
  const runtime = new WorkerRuntime({ transport: new HttpTransport(w.gateway, token), executor: new FakeExecutor(effectsFile), journal, workRoot: join(dir, 'work'),
    idleExit: true, maxIdleMs: 100, heartbeatMs: 300, abortGraceMs: 200,
    log: process.env.WORKER_LOG ? (event, detail) => console.log('worker', event, JSON.stringify(detail)) : undefined, ...over });
  return { runtime, journal, effectsFile };
}
export async function until(check: () => boolean | Promise<boolean>, ms = 20_000, what = 'condition') {
  const start = Date.now();
  while (!(await check())) { if (Date.now() - start > ms) throw new Error(`Timed out waiting for ${what}`); await new Promise(r => setTimeout(r, 50)); }
}

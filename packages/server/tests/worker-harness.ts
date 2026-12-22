import { execFileSync, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { Client } from 'pg';
import { Accounts, type Principal } from '../src/auth/accounts.ts';
import { AuditLog } from '../src/audit.ts';
import { dispatch, type RpcContext } from '../src/rpc.ts';
import { openServerStore } from '../src/store/sqlite.ts';
import { workerGateway } from '../src/worker-gateway.ts';
import type { ProjectTaskView } from '../../agent-app/src/shared/domains/projects-protocol.ts';

// A real temporary PostgreSQL cluster, real sessions and grants, and the real worker gateway on a real HTTP port.
// The agent runtime is a stub: no model runs and nothing external is contacted.
export const skip = (t: TestContext) => spawnSync('initdb', ['--version']).error || process.getuid?.() === 0 ? (t.skip('requires non-root PostgreSQL'), true) : false;

export function cluster(t: TestContext) {
  const dir = mkdtempSync('/tmp/muster-worker-');
  const run = (cmd: string, ...args: string[]) => execFileSync(cmd, ['-D', join(dir, 'data'), ...args], { env: { PATH: process.env.PATH, LC_ALL: 'C', HOME: dir } });
  run('initdb', '-A', 'trust', '-U', 'fixture', '-E', 'UTF8', '--no-sync');
  run('pg_ctl', '-l', join(dir, 'log'), '-o', `-h '' -k ${dir} -c fsync=off -c max_connections=200`, '-w', 'start');
  t.after(() => { run('pg_ctl', '-m', 'fast', '-w', 'stop'); rmSync(dir, { recursive: true, force: true }); });
  return { dir, url: (database = 'postgres') => `postgresql://fixture@localhost/${database}?host=${encodeURIComponent(dir)}` };
}

export async function workspace(t: TestContext, shared = cluster(t), database = 'postgres') {
  if (database !== 'postgres') { const c = new Client({ connectionString: shared.url() }); await c.connect(); await c.query(`CREATE DATABASE ${database}`); await c.end(); }
  const url = shared.url(database);
  const store = await openServerStore(url);
  const db = new Client({ connectionString: url });
  await db.connect();
  const projects: { id: string; folderIds: string[] }[] = [];
  const snapshot = () => ({ projects, folders: [], chats: [], version: 1 });
  const runtime = { running: true, snapshot, cachedSnapshot: snapshot,
    async createReservedProject(id: string) { projects.push({ id, folderIds: [] }); return { id }; },
    async invoke(name: string) {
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
  const call = (command: string, input: object, principal: Principal) =>
    dispatch({ store, runtime, audit, accounts, bumpAccess() {} } as unknown as RpcContext, principal, command, input);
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
  return { store, db, accounts, admin, adminSession, person, session, call, project, grant, add, task, worker, gateway, createWorker, audit, password, url };
}
export type Workspace = Awaited<ReturnType<typeof workspace>>;

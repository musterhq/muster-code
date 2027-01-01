import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { defaultConfig } from '../src/config.ts';
import { DATABASE_UNAVAILABLE_MESSAGE, isDatabaseUnavailable } from '../src/database-unavailable.ts';
import { MusterServer } from '../src/server.ts';
import { PostgresServerStore } from '../src/store/postgres.ts';
import type { Pool, PoolClient } from 'pg';
import { cluster, skip, until } from './worker-harness.ts';

// Found by the simulated soak (13-1287): a request that arrived while PostgreSQL restarted came back as `400 connect ENOENT /tmp/.../.s.PGSQL.5432`.
// A 400 reads as "your request was wrong" so a client does not retry it, and the message gave away where the database's socket lives.

const freePort = () => new Promise<number>(ok => { const l = createServer(); l.listen(0, '127.0.0.1', () => { const { port } = l.address() as { port: number }; l.close(() => ok(port)); }); });
const post = (base: string, path: string, body: object) => new Promise<{ status: number; headers: http.IncomingHttpHeaders; text: string }>((ok, no) => {
  const data = JSON.stringify(body), u = new URL(path, base);
  const req = http.request({ host: u.hostname, port: u.port, path: u.pathname, method: 'POST', headers: { 'content-type': 'application/json', origin: base, 'content-length': Buffer.byteLength(data) } }, res => { let text = ''; res.on('data', c => { text += c; }); res.on('end', () => ok({ status: res.statusCode ?? 0, headers: res.headers, text })); });
  req.on('error', no); req.end(data);
});

// Spec: MUS-SPEC-13-1287F (docs/spec/clauses/13-muster-server.md#mus-spec-13-1287f)
test('A request that fails because the database is unreachable is a retryable 503 that does not name the database socket', () => {
  const socketGone = Object.assign(new Error('connect ENOENT /tmp/muster-x/.s.PGSQL.5432'), { code: 'ENOENT', syscall: 'connect', address: '/tmp/muster-x/.s.PGSQL.5432' });
  for (const e of [socketGone, Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:5432'), { code: 'ECONNREFUSED' }), Object.assign(new Error('terminating connection due to administrator command'), { code: '57P01' }),
    Object.assign(new Error('the database system is starting up'), { code: '57P03' }), new Error('Connection terminated unexpectedly'), new Error('timeout exceeded when trying to connect'), new Error('Client has encountered a connection error and is not queryable'),
    new Error('wrapped', { cause: socketGone }), new Error('connect ENOENT /var/run/p/.s.PGSQL.5433')]) assert.equal(isDatabaseUnavailable(e), true, e.message);
  // A missing file, a refused request and an ordinary failure stay what they were.
  for (const e of [Object.assign(new Error("ENOENT: no such file or directory, open '/x/y'"), { code: 'ENOENT', syscall: 'open' }), new Error('Invalid JSON.'), Object.assign(new Error('duplicate key'), { code: '23505' }), null, 'text']) assert.equal(isDatabaseUnavailable(e), false, String(e));
  assert.doesNotMatch(DATABASE_UNAVAILABLE_MESSAGE, /ENOENT|PGSQL|\//);
});

// Spec: MUS-SPEC-13-1287G (docs/spec/clauses/13-muster-server.md#mus-spec-13-1287g)
test('A real server answers 503 with Retry-After, no socket path and code "unavailable" while PostgreSQL is stopped, and works again when it is back', async t => {
  if (skip(t)) return;
  const shared = cluster(t);
  const dir = mkdtempSync(join(tmpdir(), 'muster-dbdown-srv-')), runtime = join(dir, 'rt'), web = join(dir, 'web'), renderer = join(dir, 'renderer');
  for (const d of [runtime, web, renderer]) mkdirSync(d, { recursive: true });
  writeFileSync(join(runtime, 'service.cjs'), `exports.createAgentService = () => ({ async invoke(c) { if (c === 'app.snapshot') return {folders: [], chats: [], version: 1, projects: []}; return null; }, async dispose() {} });`);
  writeFileSync(join(web, 'shim.js'), ''); writeFileSync(join(renderer, 'index.html'), '<html><head><title>Muster Agent</title></head><body><script type="module"></script></body></html>');
  const saved = { ...process.env };
  Object.assign(process.env, { MUSTER_SERVER_WEB_DIR: web, MUSTER_SERVER_RENDERER_DIR: renderer, MUSTER_SERVER_SECRET_KEY: 'ef'.repeat(32), MUSTER_SERVER_DATABASE_URL: shared.url() });
  const port = await freePort(), server = new MusterServer({ dataDir: dir, runtimeDir: runtime, log: () => undefined, config: { ...defaultConfig(), host: '127.0.0.1', port } });
  const pg = (...args: string[]) => execFileSync('pg_ctl', ['-D', join(shared.dir, 'data'), ...args], { env: { PATH: process.env.PATH, LC_ALL: 'C', HOME: shared.dir }, stdio: 'ignore' });
  let running = true;
  t.after(async () => { await server.stop().catch(() => undefined); if (!running) pg('-l', join(shared.dir, 'log'), '-o', `-h '' -k ${shared.dir} -c fsync=off -c max_connections=200`, '-w', 'start'); rmSync(dir, { recursive: true, force: true }); for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k]; Object.assign(process.env, saved); });
  await server.open(true);
  await server.accounts.initOwner({ username: 'owner', password: 'correct horse battery' });
  await server.start();
  const base = `http://127.0.0.1:${port}`, login = () => post(base, '/api/auth/login', { username: 'owner', password: 'correct horse battery' });
  assert.equal((await login()).status, 200);

  pg('-m', 'immediate', '-w', 'stop'); running = false;
  const down = await login();
  assert.equal(down.status, 503, down.text);
  assert.equal(down.headers['retry-after'], '2');
  assert.deepEqual(JSON.parse(down.text), { ok: false, error: DATABASE_UNAVAILABLE_MESSAGE, code: 'unavailable' });
  assert.doesNotMatch(down.text, /PGSQL|ENOENT|\/tmp|muster-worker/);

  pg('-l', join(shared.dir, 'log'), '-o', `-h '' -k ${shared.dir} -c fsync=off -c max_connections=200`, '-w', 'start'); running = true;
  await until(async () => (await login()).status === 200, 30_000, 'sign-in after PostgreSQL is back');
});

// Found by the simulated recovery drill (13-1287B): a PostgreSQL crash while a request held a connection for a transaction ended the whole server
// process. pg-pool listens for errors only on idle connections, so pg's 'error' event on a checked-out one had no listener and was thrown.
// Spec: MUS-SPEC-13-1287H (docs/spec/clauses/13-muster-server.md#mus-spec-13-1287h)
test('PostgreSQL crashing while a transaction holds a connection fails that transaction, not the server process, and the store works again when it is back', async t => {
  if (skip(t)) return;
  const shared = cluster(t);
  const pg = (...args: string[]) => execFileSync('pg_ctl', ['-D', join(shared.dir, 'data'), ...args], { env: { PATH: process.env.PATH, LC_ALL: 'C', HOME: shared.dir }, stdio: 'ignore' });
  const startPg = () => pg('-l', join(shared.dir, 'log'), '-o', `-h '' -k ${shared.dir} -c fsync=off -c max_connections=200`, '-w', 'start');
  let running = true;
  const store = await PostgresServerStore.open(shared.url());
  t.after(async () => { if (!running) startPg(); await store.close().catch(() => undefined); });
  const pool = (store as unknown as { pool: Pool }).pool;
  // Two held connections: one mid-transaction between queries, one with a query running when PostgreSQL goes away.
  const idle: PoolClient = await pool.connect(), busy: PoolClient = await pool.connect();
  await idle.query('BEGIN'); await busy.query('BEGIN');
  const ended = Promise.all([idle, busy].map(c => new Promise(ok => c.once('end', ok))));
  const running$ = busy.query('SELECT pg_sleep(30)').then(() => 'finished', (error: Error) => error.message);
  await new Promise(ok => setTimeout(ok, 200));
  pg('-m', 'immediate', '-w', 'stop'); running = false;
  // Before the fix the process threw an unhandled 'error' event here, before either connection reported its end.
  await ended;
  assert.notEqual(await running$, 'finished', 'the query in flight is rejected');
  await assert.rejects(idle.query('SELECT 1'), 'the transaction that lost its connection fails');
  idle.release(true); busy.release(true);
  startPg(); running = true;
  await until(async () => { try { await store.listUsers(); return true; } catch { return false; } }, 30_000, 'a store read after PostgreSQL is back');
});

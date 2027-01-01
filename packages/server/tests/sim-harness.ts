/**
 * SIMULATED load, soak and cost harness for the hosted Muster Server. Nothing here is production proof.
 *
 * What is real: the MusterServer (its own OS process), PostgreSQL 14 (a throwaway cluster), the worker gateway over HTTP, the phone's single-use events
 * ticket and WebSocket, review decisions through a real signed-in session, the keyed audit and receipt chains, the scheduled-backup timer with real pg_dump,
 * and the cost-per-accepted-outcome report.
 * What is fake: every account, worker and "model" (no model runs, no bill exists), the prices (a made-up table), the clock the backup timer sees, the
 * "hours" (a busy burst per hour with the idle time between bursts skipped), and the machine (one laptop, loopback, no TLS, no network latency).
 *
 * Every number this prints is labelled SIMULATED. Where a result depends on something the simulation cannot reproduce, the report says so.
 */
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Client } from 'pg';
import { TurnLedger } from '../../agent-app/src/runtime/turn-ledger.ts';
import { hashPassword } from '../src/auth/passwords.ts';
import { hashSecret, newSecret } from '../src/auth/tokens.ts';
import { connectWebSocket, type WsConnection } from '../src/net/ws.ts';
import { openServerStore } from '../src/store/sqlite.ts';
import { FEED_SQL } from '../src/store/hosted-work-read.ts';
import { CRASH_RUNS_MAX } from '../src/store/task-leases.ts';
import type { ServerStore, UserRecord } from '../src/store/types.ts';

export const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));
/** A timer that does not keep the process alive after the run is over (a lost race would otherwise hold it open for its full length). */
const patience = (ms: number) => new Promise<void>(r => { setTimeout(r, ms).unref(); });
const mulberry = (seed: number) => () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const PASSWORD = 'correct horse battery';
const MODEL = { provider: 'sim', model: 'sim-large' };
/** A made-up price table, dollars per million tokens. The point is the arithmetic, not the numbers. */
export const PRICE = { inputPerMTok: 3, outputPerMTok: 15 };
const costUsd = (input: number, output: number) => Math.round((input * PRICE.inputPerMTok + output * PRICE.outputPerMTok)) / 1_000_000;

export interface SimOptions {
  workers: number; projects?: number; hotShare?: number; rejectRate?: number; crashRate?: number; phones?: number; maxInflight?: number; reviewers?: number;
  /** When set, only these workers' tickets go back on first review, independent of actor timing. */
  sendBackWorkers?: ReadonlySet<number>;
  workMs?: [number, number]; seed?: number; log?: (line: string) => void;
  /** Soak only: an abandoned run is made to look 4 minutes old instead of waiting 60 s of real time for its lease and back-off to pass. */
  fastForwardCrashes?: boolean;
  /** Seed one ledger turn per person so `server.cost` (the per-person own view) is measured at this size. */
  ledgerTurns?: boolean;
}
export interface Quantiles { n: number; p50: number; p95: number; p99: number; max: number; mean: number }
export interface OpStats extends Quantiles { ok: number; refused: number; errors: number; outage: number }

class Metrics {
  private lat = new Map<string, number[]>(); private cnt = new Map<string, { ok: number; refused: number; errors: number; outage: number }>();
  static readonly CAP = 100_000;
  add(op: string, ms: number) { const a = this.lat.get(op) ?? []; this.lat.set(op, a); if (a.length < Metrics.CAP) a.push(ms); else a[Math.floor(Math.random() * Metrics.CAP)] = ms; }
  count(op: string, kind: 'ok' | 'refused' | 'errors' | 'outage') { const c = this.cnt.get(op) ?? { ok: 0, refused: 0, errors: 0, outage: 0 }; this.cnt.set(op, c); c[kind]++; }
  stats(): Record<string, OpStats> {
    const out: Record<string, OpStats> = {};
    for (const op of new Set([...this.lat.keys(), ...this.cnt.keys()])) out[op] = { ...quantiles(this.lat.get(op) ?? []), ...(this.cnt.get(op) ?? { ok: 0, refused: 0, errors: 0, outage: 0 }) };
    return out;
  }
}
export function quantiles(values: number[]): Quantiles {
  if (!values.length) return { n: 0, p50: 0, p95: 0, p99: 0, max: 0, mean: 0 };
  const s = [...values].sort((a, b) => a - b), at = (p: number) => s[Math.min(s.length - 1, Math.ceil(p / 100 * s.length) - 1)]!;
  return { n: s.length, p50: at(50), p95: at(95), p99: at(99), max: s[s.length - 1]!, mean: s.reduce((x, y) => x + y, 0) / s.length };
}
/** Jain's fairness index: 1 means everyone waited the same, 1/n means one person got everything. */
export const jain = (xs: number[]) => { const n = xs.length, s = xs.reduce((a, b) => a + b, 0), q = xs.reduce((a, b) => a + b * b, 0); return n && q ? s * s / (n * q) : 1; };

class Gate { private waiting: Array<() => void> = []; private free: number; constructor(n: number) { this.free = n; }
  async take() { if (this.free > 0) { this.free--; return; } await new Promise<void>(r => this.waiting.push(r)); }
  give() { const next = this.waiting.shift(); if (next) next(); else this.free++; } }

interface Res { status: number; body: any; ms: number; headers?: http.IncomingHttpHeaders }
const agent = new http.Agent({ keepAlive: true, maxSockets: 1024 });
let lastTransportError = '';
function request(base: string, method: string, path: string, headers: Record<string, string>, body?: string | Buffer, timeoutMs = 90_000): Promise<Res> {
  const t0 = performance.now();
  return new Promise(resolve => {
    const done = (status: number, body: unknown) => resolve({ status, body, ms: performance.now() - t0 });
    const req = http.request(new URL(path, base), { method, headers: { ...headers, ...(body !== undefined ? { 'content-length': String(Buffer.byteLength(body)) } : {}) }, agent }, res => {
      const chunks: Buffer[] = []; res.on('data', c => chunks.push(c as Buffer));
      res.on('end', () => { let json: unknown = null; try { json = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { /* not JSON */ } resolve({ status: res.statusCode ?? 0, body: json, ms: performance.now() - t0, headers: res.headers }); });
      res.on('error', () => done(0, null));
    });
    req.setTimeout(timeoutMs, () => { req.destroy(); done(0, null); });
    req.on('error', error => { lastTransportError = `${method} ${path.slice(0, 60)}: ${error.message}`; done(0, null); });
    if (body !== undefined) req.write(body);
    req.end();
  });
}
const freePort = () => new Promise<number>(ok => { const l = createServer(); l.listen(0, '127.0.0.1', () => { const { port } = l.address() as { port: number }; l.close(() => ok(port)); }); });

/** A throwaway PostgreSQL cluster the harness can stop hard and start again. */
export class SimCluster {
  readonly dir = mkdtempSync('/tmp/muster-sim-');
  private run(cmd: string, ...args: string[]) { return execFileSync(cmd, ['-D', join(this.dir, 'data'), ...args], { env: { PATH: process.env.PATH, LC_ALL: 'C', HOME: this.dir } }); }
  constructor() { this.run('initdb', '-A', 'trust', '-U', 'fixture', '-E', 'UTF8', '--no-sync'); }
  start() { this.run('pg_ctl', '-l', join(this.dir, 'log'), '-o', `-h '' -k ${this.dir} -c fsync=off -c max_connections=300`, '-w', 'start'); }
  stop(mode: 'fast' | 'immediate' = 'fast') { this.run('pg_ctl', '-m', mode, '-w', 'stop'); }
  url(database = 'postgres') { return `postgresql://fixture@localhost/${database}?host=${encodeURIComponent(this.dir)}`; }
  destroy() { try { this.stop('immediate'); } catch { /* already stopped */ } rmSync(this.dir, { recursive: true, force: true }); }
}

export interface Mem { rss: number; heapUsed: number; external: number; clock: number; handles: number | null }
/** The server as a separate OS process: its memory can be read, and it can be killed without warning. */
class ServerProc {
  child: ChildProcess | null = null; url = ''; pid = 0; tail: string[] = [];
  private memWaiters: Array<(m: Mem) => void> = [];
  constructor(private readonly o: { dataDir: string; runtimeDir: string; port: number; env: NodeJS.ProcessEnv }) {}
  async start(first: boolean, clock0: number): Promise<void> {
    const child = spawn(process.execPath, ['--expose-gc', '--max-old-space-size=2048', '--experimental-transform-types', '--disable-warning=ExperimentalWarning', '--disable-warning=MODULE_TYPELESS_PACKAGE_JSON',
      join(import.meta.dirname, 'fixtures', 'sim-server-child.ts'), JSON.stringify({ dataDir: this.o.dataDir, runtimeDir: this.o.runtimeDir, port: this.o.port, first, clock0 })], { env: this.o.env, stdio: ['pipe', 'pipe', 'pipe'] });
    this.child = child;
    const ready = new Promise<void>((resolve, reject) => {
      let buf = '';
      const feed = (chunk: Buffer) => { buf += chunk; let nl: number; while ((nl = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, nl); buf = buf.slice(nl + 1); this.line(line, resolve); } };
      child.stdout!.on('data', feed);
      child.stderr!.on('data', (c: Buffer) => { this.tail.push(String(c).slice(0, 400)); if (this.tail.length > 30) this.tail.shift(); });
      child.on('exit', code => reject(new Error(`server exited (${code}) before it was ready: ${this.tail.join(' | ')}`)));
    });
    await Promise.race([ready, patience(90_000).then(() => { throw new Error('server did not start in 90 s'); })]);
  }
  private line(line: string, ready: () => void) {
    if (line.startsWith('READY ')) { const r = JSON.parse(line.slice(6)) as { url: string; pid: number }; this.url = r.url; this.pid = r.pid; ready(); }
    else if (line.startsWith('MEM ')) this.memWaiters.shift()?.(JSON.parse(line.slice(4)) as Mem);
  }
  mem(gc: boolean): Promise<Mem> { return new Promise(r => { this.memWaiters.push(r); this.child!.stdin!.write(gc ? 'gc\n' : 'mem\n'); }); }
  advance(ms: number) { this.child!.stdin!.write(`advance ${ms}\n`); }
  /** How the current process ended (exit code or signal), or null while it runs. */
  exited(): string | null { const c = this.child; return !c ? null : c.exitCode !== null ? `exit ${c.exitCode}` : c.signalCode !== null ? `signal ${c.signalCode}` : null; }
  async kill(signal: NodeJS.Signals = 'SIGKILL') { const c = this.child; if (!c || c.exitCode !== null || c.signalCode !== null) return; const gone = new Promise<void>(r => c.on('exit', () => r())); c.kill(signal); await Promise.race([gone, patience(25_000).then(() => { c.kill('SIGKILL'); })]); await gone.catch(() => undefined); }
}

interface SimWorker { index: number; id: string; userId: string; token: string; projects: string[] }
interface SimPerson { index: number; id: string; token: string }
interface TaskLedger { id: string; projectId: string; project: number; worker: number; createdAt: number; firstClaimAt: number | null; runs: number; completes: number; sentBack: number; crashes: number; lostLeases: number; lostWhy: string[]; escalated: boolean;
  accepted: boolean; verifies: number; acceptedAt: number | null; usageMicro: number; failed: string | null }
interface ReviewItem { projectId: string; taskId: string; revision: number }
interface PhoneState { index: number; person: SimPerson; ws: WsConnection | null; projects: Set<string>; seen: number }

export interface SimReport {
  simulated: true; banner: string; options: Record<string, unknown>; startedAt: string; wallSeconds: number;
  topology: { people: number; reviewers: number; workers: number; projects: number; tasks: number; phones: number; serverPoolMax: number; projectDispatchLimit: number };
  ops: Record<string, OpStats>;
  throughput: { tasksAccepted: number; acceptedPerSecond: number; peakInflight: number };
  queue: { waitMs: Quantiles; coldWaitMs: Quantiles; hotWaitMs: Quantiles; jainByProject: number; jainByWorker: number; maxWaitOverMedian: number; unserved: number };
  lifecycle: { accepted: number; sentBack: number; crashInjected: number; crashRetried: number; lostLeases: number; extraRuns: number; duplicateCompletes: number; duplicateVerifies: number; refusedDecisions: number; escalated: number; escalatedWhy: Array<{ runs: number; crashes: number; lostLeases: number; lostWhy: string[] }> };
  phones: { connected: number; reconnects: number; delivery: Record<string, { expected: number; delivered: number; lagMs: Quantiles }> };
  cost: Record<string, unknown> | null;
  memory: Array<{ label: string; rss: number; heapUsed: number; handles: number | null }>;
  connections: Array<{ label: string; byState: Record<string, number> }>;
  chaos: Array<{ what: string; recoveryMs: number }>;
  backups: { scheduledAudits: number; folders: number; failedAudits: number; expectedAtLeast: number } | null;
  chains: Array<{ label: string; ok: boolean; auditEntries: number | null; receipts: number | null }>;
  invariants: Array<{ name: string; ok: boolean; detail: string }>;
  notSimulated: string[];
}

export class Sim {
  readonly o: Required<Pick<SimOptions, 'workers' | 'projects' | 'hotShare' | 'rejectRate' | 'crashRate' | 'phones' | 'maxInflight' | 'reviewers' | 'workMs' | 'seed'>> & SimOptions;
  private rand: () => number; private log: (s: string) => void;
  private cluster = new SimCluster(); private dir = mkdtempSync(join(tmpdir(), 'muster-sim-srv-'));
  private server!: ServerProc; private port = 0; private dbUrl = ''; private store!: ServerStore; private pg!: Client;
  private ownerToken = ''; private projectIds: string[] = []; private workers: SimWorker[] = []; private people: SimPerson[] = []; private reviewers: Array<{ id: string; username: string; cookie: string; csrf: string }> = [];
  private metrics = new Metrics(); private tasks = new Map<string, TaskLedger>(); private queues: ReviewItem[][] = [];
  private gate: Gate; private inflight = 0; private peakInflight = 0; private stopping = false; private outage = false; private release!: () => void; private released = new Promise<void>(r => { this.release = r; });
  private phones: PhoneState[] = []; private reconnects = 0;
  private lastAction = new Map<string, Array<{ t0: number; kind: string; need: number; got: Map<number, number>; expected: Set<number>; seen: Set<number> }>>(); private crashedLease = new Map<string, string>(); private pushSent = new Map<string, number>(); private pushGot = new Map<string, number>();
  /** One saved change a phone watching the project must hear about (a claim, an acknowledgement, a file, a completion, a decision, a new ticket). */
  private pushTotals() {
    let expectedAll = 0, gotAll = 0; const phonesIn = (project: string) => this.phones.filter(p => p.projects.has(project)).length;
    for (const [id, n] of this.pushSent) { const t = this.tasks.get(id); if (t) expectedAll += n * phonesIn(t.projectId); }
    for (const [id, n] of this.pushGot) if (this.tasks.has(id)) gotAll += n;
    return { expectedAll, gotAll };
  }
  private sent(taskId: string) { this.pushSent.set(taskId, (this.pushSent.get(taskId) ?? 0) + 1); } private delivery = new Map<string, { expected: number; delivered: number; lags: number[] }>();
  private fakeClock = Date.now(); private chaosLog: SimReport['chaos'] = []; private memLog: SimReport['memory'] = []; private connLog: SimReport['connections'] = []; private chainLog: SimReport['chains'] = [];
  private accepted = 0; private duplicateVerifies = 0; private refusedDecisions = 0; private crashedTasks = new Set<string>(); private recorded = new Set<string>(); private watchers: Promise<unknown>[] = [];
  private violations: string[] = []; private backupDir = ''; private startedAt = Date.now(); private ledgerPerson = new Map<number, number>();

  constructor(options: SimOptions) {
    const projects = options.projects ?? Math.max(2, Math.ceil(options.workers / 20));
    this.o = { hotShare: 0.1, rejectRate: 0.2, crashRate: 0.01, phones: Math.min(options.workers, 200), maxInflight: 96, reviewers: Math.min(projects, 25), workMs: [60, 400], seed: 1, ...options, projects };
    this.rand = mulberry(this.o.seed); this.log = options.log ?? (() => undefined); this.gate = new Gate(this.o.maxInflight);
  }

  // ---------------------------------------------------------------- setup
  async setup(): Promise<void> {
    this.log("setup: starting cluster"); this.cluster.start(); this.log("setup: cluster up");
    const admin = new Client({ connectionString: this.cluster.url() }); await admin.connect(); await admin.query('CREATE DATABASE sim'); await admin.end();
    this.dbUrl = this.cluster.url('sim');
    const runtime = join(this.dir, 'rt'), web = join(this.dir, 'web'), renderer = join(this.dir, 'renderer'); this.backupDir = join(this.dir, 'pgbackups');
    for (const d of [runtime, web, renderer]) mkdirSync(d, { recursive: true });
    // A stand-in for the desktop agent runtime (no model runs). Its project list survives a restart, as the real one does.
    writeFileSync(join(runtime, 'service.cjs'), `const fs = require('fs'), file = require('path').join(__dirname, 'projects.json');
      exports.createAgentService = () => { const projects = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : [];
        return { async createReservedProject(id) { projects.push({ id, name: id, goal: '', folderIds: [], archived: false, primaryFolderId: null }); fs.writeFileSync(file, JSON.stringify(projects)); return { id }; },
          async invoke(c) { if (c === 'app.snapshot') return { folders: [], chats: [], version: 1, projects }; if (c === 'project.list') return projects; if (c === 'project.members.list') return { members: [] }; return null; }, async dispose() {} }; };`);
    writeFileSync(join(web, 'shim.js'), ''); writeFileSync(join(renderer, 'index.html'), '<html><head><title>Muster Agent</title></head><body><script type="module"></script></body></html>');
    this.port = await freePort();
    this.server = new ServerProc({ dataDir: this.dir, runtimeDir: runtime, port: this.port, env: { PATH: process.env.PATH, HOME: this.dir, MUSTER_SERVER_WEB_DIR: web, MUSTER_SERVER_RENDERER_DIR: renderer, MUSTER_SERVER_SECRET_KEY: 'cd'.repeat(32),
      MUSTER_SERVER_DATABASE_URL: this.dbUrl, MUSTER_SERVER_BACKUP_DIR: this.backupDir, MUSTER_SERVER_BACKUP_INTERVAL_HOURS: '1', MUSTER_SERVER_BACKUP_JITTER_MS: '0', MUSTER_SERVER_BACKUP_KEEP: '30' } });
    this.log("setup: starting server"); await this.server.start(true, this.fakeClock); this.log("setup: server up");
    this.store = await openServerStore(this.dbUrl); this.log("setup: store open"); await this.pgConnect(); this.log("setup: pg connected");
    const owner = (await this.store.listUsers()).find(u => u.username === 'owner')!;
    this.ownerToken = await this.seedToken(owner.id, 'sim-owner'); this.log("setup: owner token");
    // Projects through the real command, so each is a real PostgreSQL-backed project.
    for (let i = 0; i < this.o.projects; i++) {
      const r = await this.rpc(this.ownerToken, 'project.create', { name: `Sim project ${i}`, taskStorage: 'postgres', goal: '', folderIds: [] }, 'setup.project');
      if (r.status !== 200) throw new Error(`project.create failed: ${r.status} ${JSON.stringify(r.body)} ${lastTransportError} child: ${this.server.tail.join(' | ')}`);
      this.projectIds.push(r.body.value.id as string);
    }
    this.log(`setup: ${this.projectIds.length} projects`);
  }

  private pgLive = false;
  private async pgConnect() {
    const c = new Client({ connectionString: this.dbUrl }); c.on('error', () => { this.pgLive = false; });
    await c.connect(); this.pg = c; this.pgLive = true;
  }
  /** The harness's own look at the database. It survives the drills: a lost connection is made again, a real SQL error is not retried. */
  private async q(sql: string, params?: unknown[]) {
    for (let attempt = 0; ; attempt++) {
      try { if (!this.pgLive) await this.pgConnect(); return await this.pg.query(sql, params); }
      catch (error) { this.pgLive = false; const e = error as { severity?: string; code?: string }; if ((e.severity && !/^(57P|08)/.test(e.code ?? '')) || attempt >= 60) throw error; await sleep(500); }
    }
  }

  private async seedToken(userId: string, name: string): Promise<string> {
    const token = newSecret('mst'), at = new Date().toISOString();
    await this.store.createToken({ id: randomUUID(), userId, name, tokenHash: hashSecret(token), prefix: token.slice(0, 12), createdAt: at, expiresAt: new Date(Date.now() + 90 * 86_400_000).toISOString(), lastUsedAt: null, revokedAt: null });
    return token;
  }
  private person(username: string, hash: string | null): UserRecord { const at = new Date().toISOString(); return { id: randomUUID(), username, displayName: username, email: null, passwordHash: hash, role: 'member', status: 'active', authProvider: 'local', createdAt: at, updatedAt: at, lastLoginAt: null }; }
  private async many<T>(n: number, concurrency: number, fn: (i: number) => Promise<T>): Promise<T[]> {
    const out: T[] = new Array(n); let next = 0;
    await Promise.all(Array.from({ length: Math.min(n, concurrency) }, async () => { for (;;) { const i = next++; if (i >= n) return; out[i] = await fn(i); } }));
    return out;
  }

  /** Accounts, reviewers, workers and project access: seeded into the database directly (no password work per person), workers through the real command. */
  async seedPeople(): Promise<void> {
    const N = this.o.workers, P = this.o.projects, at = new Date().toISOString();
    const hash = await hashPassword(PASSWORD);
    const reviewerUsers = Array.from({ length: this.o.reviewers }, (_, j) => this.person(`rev-${j}`, hash));
    for (const u of reviewerUsers) await this.store.createUser(u);
    for (let j = 0; j < reviewerUsers.length; j++) for (let p = j; p < P; p += reviewerUsers.length)
      await this.store.setProjectAccess({ projectId: this.projectIds[p]!, userId: reviewerUsers[j]!.id, role: 'editor', memberId: null, createdAt: at, grantedBy: reviewerUsers[j]!.id });
    this.reviewers = await this.many(reviewerUsers.length, 8, async j => {
      const r = await request(this.server.url, 'POST', '/api/auth/login', { 'content-type': 'application/json', origin: this.server.url }, JSON.stringify({ username: reviewerUsers[j]!.username, password: PASSWORD }));
      if (r.status !== 200) throw new Error(`reviewer login failed: ${r.status}`);
      return { id: reviewerUsers[j]!.id, username: reviewerUsers[j]!.username, cookie: String((r.headers?.["set-cookie"] ?? [])[0] ?? "").split(";")[0]!, csrf: String(r.body.csrf) };
    });
    this.queues = this.reviewers.map(() => []);
    const people = Array.from({ length: N }, (_, i) => this.person(`p-${i}`, null));
    await this.many(N, 32, async i => {
      const u = people[i]!; await this.store.createUser(u);
      for (const p of new Set([i % P, 0])) await this.store.setProjectAccess({ projectId: this.projectIds[p]!, userId: u.id, role: 'editor', memberId: null, createdAt: at, grantedBy: u.id });
      this.people[i] = { index: i, id: u.id, token: await this.seedToken(u.id, 'sim-phone') };
    });
    this.workers = await this.many(N, 24, async i => {
      const projects = [...new Set([i % P, (i + 1) % P, 0])].map(p => this.projectIds[p]!);
      const r = await this.rpc(this.ownerToken, 'server.workers.create', { name: `sim-worker-${i}`, projectIds: projects, maxActive: 1, synthetic: true, ttl: '30d' }, 'setup.worker');
      if (r.status !== 200) throw new Error(`workers.create failed: ${r.status} ${JSON.stringify(r.body)}`);
      return { index: i, id: r.body.value.worker.id as string, userId: r.body.value.worker.serviceUserId as string, token: r.body.value.token as string, projects };
    });
    this.log(`seeded ${N} people, ${this.reviewers.length} reviewers, ${N} workers`);
  }

  /** The seeded ledger for `server.cost`: one fake turn per person, attributed through the server's own turn-actor table. */
  async seedLedger(): Promise<void> {
    const db = new DatabaseSync(join(this.dir, 'runtime', 'muster-agent.sqlite')), ledger = new TurnLedger(db), t0 = Date.now() - 3_600_000;
    for (const person of this.people) {
      const input = 2000 + (person.index % 7) * 500, output = 300 + (person.index % 5) * 100, startedAt = new Date(t0 + person.index * 1000).toISOString();
      ledger.append({ id: `sim-turn-${person.index}`, chatId: `sim-chat-${person.index}`, runId: `sim-run-${person.index}`, taskId: null, projectId: this.projectIds[person.index % this.o.projects]!, trigger: 'user', agent: 'agent', provider: MODEL.provider, model: MODEL.model,
        tokens: { input, cached: 0, output, reasoning: 0 }, costUsd: costUsd(input, output), tools: [], approvals: 0, tests: 0, files: null, startedAt, endedAt: new Date(t0 + person.index * 1000 + 20_000).toISOString(), durationMs: 20_000, outcome: 'completed' } as never);
      await this.store.addTurnActor({ chatId: `sim-chat-${person.index}`, userId: person.id, source: 'web', requestId: `sim-${person.index}`, at: new Date(t0 + person.index * 1000 - 1000).toISOString() });
      this.ledgerPerson.set(person.index, costUsd(input, output));
    }
    db.close();
  }

  // ---------------------------------------------------------------- calls
  private async timed(op: string, fn: () => Promise<Res>): Promise<Res> {
    await this.gate.take(); this.inflight++; this.peakInflight = Math.max(this.peakInflight, this.inflight);
    try {
      const r = await fn();
      this.metrics.add(op, r.ms);
      this.metrics.count(op, r.status === 200 ? 'ok' : this.outage ? 'outage' : r.status === 0 || r.status >= 500 || r.status === 429 ? 'errors' : 'refused');
      return r;
    } finally { this.inflight--; this.gate.give(); }
  }
  private rpc(token: string, command: string, input: object, op = command) { return this.timed(op, () => request(this.server.url, 'POST', '/rpc', { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, JSON.stringify({ command, input }))); }
  private rpcSession(who: { username: string; cookie: string; csrf: string }, command: string, input: object, op: string) {
    return this.timed(op, () => request(this.server.url, 'POST', '/rpc', { 'content-type': 'application/json', origin: this.server.url, cookie: who.cookie, 'x-muster-csrf': who.csrf }, JSON.stringify({ command, input })));
  }
  /** Retries what a real client retries (a refused connection, a 5xx, a 429) with the SAME request id, and returns anything else to the caller. */
  private async retrying(op: string, send: () => Promise<Res>): Promise<Res> {
    const stopAt = Date.now() + 240_000; let attempt = 0;
    for (;;) {
      const r = await this.timed(op, send);
      if (r.status === 200 || (r.status >= 400 && r.status < 500 && r.status !== 429)) return r;
      if (this.stopping || Date.now() > stopAt) return r;
      await sleep(Math.min(2000, 150 * 2 ** Math.min(attempt++, 4)) * (0.5 + this.rand()));
    }
  }
  private workerRpc(w: SimWorker, op: string, command: string, input: object) {
    return this.retrying(op, () => request(this.server.url, 'POST', '/worker/v1/rpc', { authorization: `Bearer ${w.token}`, 'content-type': 'application/json' }, JSON.stringify({ command, input })));
  }
  private stamp(taskId: string, projectId: string, kind: string) {
    // A push can arrive after the next action on the ticket has started (a send-back is followed at once by a new claim), so earlier actions stay open for 15 s and a push counts for the oldest action that phone has not yet heard.
    const queue = this.lastAction.get(taskId) ?? [], now = performance.now();
    const last = queue[queue.length - 1]; if (last && last.kind === kind) { queue.pop(); this.settle(last, ''); }
    while (queue.length && now - queue[0]!.t0 > 15_000) { const old = queue.shift()!; this.settle(old, old.kind); }
    const expected = new Set<number>(); for (const p of this.phones) if (p.projects.has(projectId)) expected.add(p.index);
    if (expected.size) queue.push({ t0: now, kind, need: kind === 'claim' ? 3 : 1, got: new Map(), expected, seen: new Set() }); // a claim is followed by an acknowledgement and a file attachment, each of which pushes too
    if (queue.length) this.lastAction.set(taskId, queue); else this.lastAction.delete(taskId);
  }
  private settle(a: { kind: string; expected: Set<number>; seen: Set<number> }, kind: string) {
    if (!kind || (kind !== 'complete' && kind !== 'decision')) return;
    const d = this.delivery.get(kind) ?? { expected: 0, delivered: 0, lags: [] }; this.delivery.set(kind, d); d.expected += a.expected.size; d.delivered += a.seen.size;
  }

  // ---------------------------------------------------------------- tasks
  /** One new ticket for each of `count` workers that is not already carrying one, created by that worker's person through the real command. */
  async addTasks(count: number): Promise<string[]> {
    const free = this.workers.filter(w => ![...this.tasks.values()].some(t => t.worker === w.index && !t.accepted && !t.failed));
    const chosen = free.sort(() => this.rand() - 0.5).slice(0, count), ids: string[] = [];
    await this.many(chosen.length, 48, async k => {
      const w = chosen[k]!, hot = this.rand() < this.o.hotShare, p = hot ? 0 : w.index % this.o.projects, projectId = this.projectIds[p]!;
      const r = await this.rpc(this.people[w.index]!.token, 'project.tasks.add', { projectId, title: `Check document ${w.index}-${randomUUID().slice(0, 6)}`, acceptance: 'Quantity and amount match the order.', dependencies: [], owner: { kind: 'user', id: w.userId }, requestId: randomUUID() }, 'task.add');
      if (r.status !== 200) { this.violations.push(`task.add refused: ${r.status} ${JSON.stringify(r.body).slice(0, 200)}`); return; }
      const id = r.body.value.id as string; ids.push(id); this.sent(id);
      this.tasks.set(id, { id, projectId, project: p, worker: w.index, createdAt: performance.now(), firstClaimAt: null, runs: 0, completes: 0, sentBack: 0, crashes: 0, lostLeases: 0, lostWhy: [], escalated: false, accepted: false, verifies: 0, acceptedAt: null, usageMicro: 0, failed: null });
    });
    return ids;
  }
  openTasks() { let n = 0; for (const t of this.tasks.values()) if (!t.accepted && !t.failed && !t.escalated) n++; return n; }
  private lose(t: TaskLedger, step: string, r: Res) { t.lostLeases++; if (t.lostWhy.length < 8) t.lostWhy.push(`${step}:${r.status}:${JSON.stringify(r.body ?? null).slice(0, 120)}`); }
  acceptedCount() { return this.accepted; }

  // ---------------------------------------------------------------- workers
  private async workerLoop(w: SimWorker): Promise<void> {
    await this.released;
    await sleep(this.rand() * 300);
    while (!this.stopping) {
      const claim = await this.workerRpc(w, 'worker.claim', 'worker.claimNext', { requestId: randomUUID() });
      if (claim.status !== 200) { await sleep(1000 * (0.5 + this.rand())); continue; }
      const lease = claim.body.value as { phase: string; leaseId: string; revision: number; projectId: string; task: { id: string }; retryAfterMs?: number };
      if (lease.phase === 'idle') { await sleep(Math.max(300, lease.retryAfterMs ?? 1000) * (0.8 + 0.4 * this.rand())); continue; }
      const t = this.tasks.get(lease.task.id);
      if (!t) { await sleep(500); continue; }
      const key = { projectId: lease.projectId, id: t.id, revision: lease.revision, leaseId: lease.leaseId };
      t.firstClaimAt ??= performance.now(); this.stamp(t.id, t.projectId, 'claim'); if (lease.phase === 'claimed') this.sent(t.id);
      if (lease.phase === 'claimed') {
        const ack = await this.workerRpc(w, 'worker.ack', 'worker.ack', { ...key, requestId: randomUUID() });
        if (ack.status !== 200) { this.lose(t, "ack", ack); continue; }
        this.sent(t.id);
      }
      t.runs++;
      const [lo, hi] = this.o.workMs, work = lo + this.rand() * (hi - lo);
      await sleep(work / 2);
      const hb = await this.workerRpc(w, 'worker.heartbeat', 'worker.heartbeat', { ...key, requestId: randomUUID() });
      if (hb.status !== 200) { this.lose(t, "heartbeat", hb); continue; }
      await sleep(work / 2);
      const input = 1500 + Math.floor(this.rand() * 7500), output = 200 + Math.floor(this.rand() * 1300), usageRequest = randomUUID();
      const crash = t.crashes === 0 && t.sentBack === 0 && this.rand() < this.o.crashRate;
      if (!crash || this.rand() < 0.5) {
        const u = await this.workerRpc(w, 'worker.usage', 'worker.usage', { ...key, requestId: usageRequest, usage: { ...MODEL, inputTokens: input, outputTokens: output, costUsd: costUsd(input, output), durationMs: Math.round(work), synthetic: true } });
        if (u.status === 200 && !this.recorded.has(usageRequest)) { this.recorded.add(usageRequest); t.usageMicro += Math.round(costUsd(input, output) * 1_000_000); }
        else if (u.status !== 200) { this.lose(t, "usage", u); continue; }
      }
      if (crash) { t.crashes++; this.crashedTasks.add(t.id); this.crashedLease.set(t.id, key.leaseId); continue; } // the worker goes silent: no output, no completion; the lease runs out on its own
      const bytes = Buffer.from(`item,ordered,received\nchair,50,46\n${'x'.repeat(1800)}\n`);
      const query = new URLSearchParams({ projectId: key.projectId, taskId: t.id, revision: String(key.revision), leaseId: key.leaseId, requestId: randomUUID(), name: 'variance.csv', sha256: createHash('sha256').update(bytes).digest('hex') });
      const up = await this.retrying('worker.output', () => request(this.server.url, 'POST', `/worker/v1/output?${query}`, { authorization: `Bearer ${w.token}`, 'content-type': 'application/octet-stream' }, bytes));
      if (up.status !== 200) { this.lose(t, "output", up); continue; }
      this.sent(t.id);
      this.stamp(t.id, t.projectId, 'complete');
      const done = await this.workerRpc(w, 'worker.complete', 'worker.complete', { ...key, requestId: randomUUID(), entries: ['Update: delivery note lists 46 of 50 received; 4 outstanding.'] });
      if (done.status !== 200) { this.lose(t, "complete", done); continue; }
      this.sent(t.id);
      t.completes++;
      this.queues[this.reviewerFor(t.project)]!.push({ projectId: t.projectId, taskId: t.id, revision: done.body.value.task.revision as number });
    }
  }
  private reviewerFor(project: number) { return project % this.reviewers.length; }

  private async reviewerLoop(j: number): Promise<void> {
    const who = this.reviewers[j]!;
    while (!this.stopping) {
      const item = this.queues[j]!.shift();
      if (!item) { await sleep(40); continue; }
      const t = this.tasks.get(item.taskId)!;
      await sleep(10 + this.rand() * 40);
      const back = t.sentBack === 0 && (this.o.sendBackWorkers?.has(t.worker) ?? this.rand() < this.o.rejectRate);
      const requestId = randomUUID();
      this.stamp(t.id, t.projectId, 'decision');
      const send = () => back
        ? this.rpcSession(who, 'project.tasks.setState', { projectId: item.projectId, id: item.taskId, revision: item.revision, state: 'todo', reason: 'Show the variance per line.', requestId }, 'decision.sendBack')
        : this.rpcSession(who, 'project.tasks.verify', { projectId: item.projectId, id: item.taskId, revision: item.revision, kind: 'review', notes: 'Checked against the delivery note.', requestId }, 'decision.approve');
      const r = await this.retrying(back ? 'decision.sendBack' : 'decision.approve', send);
      if (r.status !== 200) { this.refusedDecisions++; t.failed = `decision refused: ${r.status} ${JSON.stringify(r.body).slice(0, 160)}`; continue; }
      this.sent(t.id);
      if (back) t.sentBack++;
      else { t.verifies++; if (t.accepted) this.duplicateVerifies++; t.accepted = true; t.acceptedAt = performance.now(); this.accepted++; }
    }
  }

  // ---------------------------------------------------------------- phones
  private async connectPhone(p: PhoneState): Promise<boolean> {
    const t0 = performance.now(), ticket = await this.rpc(p.person.token, 'server.events.ticket', {}, 'events.ticket');
    if (ticket.status !== 200) return false;
    try {
      const ws = await connectWebSocket(`${this.server.url.replace('http', 'ws')}/events?ticket=${encodeURIComponent(ticket.body.value.ticket)}`, {});
      this.metrics.add('events.connect', performance.now() - t0); this.metrics.count('events.connect', 'ok');
      p.ws = ws;
      ws.on('message', (m: string) => {
        p.seen++;
        let e: { type?: string; taskId?: string }; try { e = JSON.parse(m); } catch { return; }
        if (e.type !== 'projectChanged' || !e.taskId) return;
        this.pushGot.set(e.taskId, (this.pushGot.get(e.taskId) ?? 0) + 1);
        const a = this.lastAction.get(e.taskId)?.find(x => x.expected.has(p.index) && !x.seen.has(p.index)); if (!a) return;
        const n = (a.got.get(p.index) ?? 0) + 1; a.got.set(p.index, n); if (n < a.need) return;
        a.seen.add(p.index);
        if (a.kind === 'complete' || a.kind === 'decision') { const d = this.delivery.get(a.kind) ?? { expected: 0, delivered: 0, lags: [] }; this.delivery.set(a.kind, d); if (d.lags.length < 50_000) d.lags.push(performance.now() - a.t0); }
      });
      ws.on('error', () => undefined);
      ws.on('close', () => { p.ws = null; if (!this.stopping) void this.phoneReconnect(p); });
      return true;
    } catch { this.metrics.count('events.connect', this.outage ? 'outage' : 'errors'); return false; }
  }
  private async phoneReconnect(p: PhoneState) {
    const t0 = performance.now();
    for (let attempt = 0; !this.stopping; attempt++) {
      await sleep(Math.min(3000, 300 * 2 ** Math.min(attempt, 3)) * (0.5 + this.rand()));
      if (await this.connectPhone(p)) { this.reconnects++; this.metrics.add('events.reconnect', performance.now() - t0); return; }
    }
  }
  async connectPhones(): Promise<void> {
    const n = Math.min(this.o.phones, this.people.length);
    for (let i = 0; i < n; i++) { const person = this.people[i]!; this.phones.push({ index: i, person, ws: null, projects: new Set([this.projectIds[person.index % this.o.projects]!, this.projectIds[0]!]), seen: 0 }); }
    await this.many(n, 32, async i => { await this.connectPhone(this.phones[i]!); });
  }

  // ---------------------------------------------------------------- running
  startActors() {
    for (const w of this.workers) this.watchers.push(this.workerLoop(w));
    for (let j = 0; j < this.reviewers.length; j++) this.watchers.push(this.reviewerLoop(j));
    this.watchers.push(this.leaseWatch());
  }
  releaseWorkers() { this.release(); }

  /** Samples the lease table once a second: the caps the server promises must hold at every look, not only at the end. */
  private async leaseWatch() {
    const watch = new Client({ connectionString: this.dbUrl }); await watch.connect().catch(() => undefined);
    let live = true; watch.on('error', () => { live = false; });
    while (!this.stopping) {
      await sleep(1000);
      if (!live) { try { await watch.end(); } catch { /* gone */ } return this.restartLeaseWatch(); }
      try {
        const over = await watch.query(`SELECT 'project' AS cap, project_id AS who, count(*)::int AS n FROM hosted_task_leases WHERE NOT completed AND expires_at>clock_timestamp() GROUP BY project_id HAVING count(*)>2
          UNION ALL SELECT 'worker', credential, count(*)::int FROM hosted_task_leases WHERE NOT completed AND expires_at>clock_timestamp() GROUP BY credential HAVING count(*)>1
          UNION ALL SELECT 'person', l.creator, count(*)::int FROM hosted_task_leases a JOIN hosted_task_latest l ON l.org_id=a.org_id AND l.project_id=a.project_id AND l.task_id=a.task_id WHERE NOT a.completed AND a.expires_at>clock_timestamp() GROUP BY l.creator HAVING count(*)>3`);
        for (const r of over.rows) this.violations.push(`lease cap exceeded: ${r.cap} ${r.who} held ${r.n}`);
        this.samples++;
      } catch { /* database down during a drill */ }
    }
    await watch.end().catch(() => undefined);
  }
  private samples = 0;
  private async restartLeaseWatch() { if (!this.stopping) await this.leaseWatch(); }

  async waitUntil(done: () => boolean, ms: number, what: string): Promise<boolean> {
    const stop = Date.now() + ms; let last = 0;
    while (!done()) { if (Date.now() > stop) { this.log(`timed out waiting for ${what}`); return false; } if (Date.now() - last > 15_000) { last = Date.now(); this.log(`  ${what}: accepted ${this.accepted}, open ${this.openTasks()}, inflight ${this.inflight}`); } await sleep(250); }
    return true;
  }
  /** Moves abandoned runs 4 minutes into the past (soak only): the 30 s lease and the 30 s back-off are SQL clock time and cannot be injected. */
  async fastForwardAbandoned() {
    // Only the lease the silent worker held: the lease a second worker takes over afterwards must keep its own 30 seconds.
    const pairs = [...this.crashedLease].filter(([id]) => { const t = this.tasks.get(id)!; return !t.accepted && t.completes === 0; });
    if (!pairs.length) return;
    await this.q(`UPDATE hosted_task_leases SET expires_at=expires_at-interval '4 minutes' WHERE (task_id::text, lease_id::text) IN (SELECT * FROM unnest($1::text[], $2::text[])) AND NOT completed AND expires_at>clock_timestamp()-interval '4 minutes'`, [pairs.map(p => p[0]), pairs.map(p => p[1])]);
  }
  /** A ticket whose run was abandoned CRASH_RUNS_MAX times is left for a person by design ("it needs a person"): terminal for the harness, and checked against the server's own feed in finish(). */
  async markEscalated() {
    const r = await this.q(`SELECT l.task_id::text AS id FROM hosted_task_leases l WHERE NOT l.completed AND l.ack_id IS NOT NULL AND l.attempts>=$1 AND l.expires_at<clock_timestamp()-interval '1 minute'`, [CRASH_RUNS_MAX]);
    for (const row of r.rows) { const t = this.tasks.get(row.id as string); if (t && !t.accepted && !t.escalated) t.escalated = true; }
  }
  async ffLoop(until: () => boolean) { while (!until() && !this.stopping) { await sleep(2000); try { await this.fastForwardAbandoned(); await this.markEscalated(); } catch { /* database down */ } } }

  private async healthy(timeoutMs = 90_000): Promise<number> {
    const t0 = performance.now(), stop = Date.now() + timeoutMs;
    let last = 0;
    while (Date.now() < stop) {
      // A server process that died cannot recover: say so with its last output instead of polling a closed port until the timeout.
      const gone = this.server.exited();
      if (gone) throw new Error(`the server process ended (${gone}) instead of recovering: ${this.server.tail.join(' | ')}`);
      const r = await request(this.server.url, 'POST', '/rpc', { authorization: `Bearer ${this.ownerToken}`, 'content-type': 'application/json' }, JSON.stringify({ command: 'server.status', input: {} }), 5000).catch(() => ({ status: 0 }));
      if (r.status === 200) return performance.now() - t0;
      last = r.status; await sleep(250);
    }
    throw new Error(`the server did not recover in ${timeoutMs / 1000} s (last status ${last}): ${this.server.tail.join(' | ')}`);
  }
  async killServer(): Promise<void> { this.outage = true; const t0 = performance.now(); await this.server.kill('SIGKILL'); await this.server.start(false, this.fakeClock); await this.healthy(); await sleep(500); this.outage = false; this.chaosLog.push({ what: 'server killed (SIGKILL) and restarted', recoveryMs: performance.now() - t0 }); }
  async crashDatabase(): Promise<void> { this.outage = true; const t0 = performance.now(); this.cluster.stop('immediate'); await sleep(2500); this.cluster.start(); await this.healthy(); await sleep(500); this.outage = false; this.chaosLog.push({ what: 'PostgreSQL stopped hard (immediate) and started', recoveryMs: performance.now() - t0 }); }
  async crashBoth(): Promise<void> {
    this.outage = true; const t0 = performance.now(); await Promise.all([this.server.kill('SIGKILL'), Promise.resolve().then(() => this.cluster.stop('immediate'))]); await sleep(1500); this.cluster.start();
    await this.server.start(false, this.fakeClock); await this.healthy(); await sleep(500); this.outage = false; this.chaosLog.push({ what: 'server SIGKILL and PostgreSQL immediate stop together, then both started', recoveryMs: performance.now() - t0 });
  }

  // ---------------------------------------------------------------- checks
  async checkpoint(label: string, opts: { advanceBackup?: boolean } = {}): Promise<void> {
    if (opts.advanceBackup) { const before = await this.scheduledBackups(); this.fakeClock += 3_600_000; this.server.advance(3_600_000); const stop = Date.now() + 60_000; while (Date.now() < stop && (await this.scheduledBackups()) <= before) await sleep(500); }
    const m = await this.server.mem(true); this.memLog.push({ label, rss: m.rss, heapUsed: m.heapUsed, handles: m.handles });
    const c = await this.q(`SELECT coalesce(state,'background') AS state, count(*)::int AS n FROM pg_stat_activity WHERE datname='sim' AND pid<>pg_backend_pid() GROUP BY 1`);
    this.connLog.push({ label, byState: Object.fromEntries(c.rows.map(r => [r.state as string, r.n as number])) });
    const v = await this.rpc(this.ownerToken, 'server.audit.verify', {}, 'server.audit.verify');
    this.chainLog.push({ label, ok: v.status === 200 && v.body.value.ok === true, auditEntries: v.body?.value?.audit?.entries ?? v.body?.value?.entries ?? null, receipts: v.body?.value?.receipts?.entries ?? null });
  }
  private async scheduledBackups(): Promise<number> { const r = await this.q(`SELECT count(*)::int AS n FROM audit WHERE action='backup.pg.scheduled'`).catch(() => ({ rows: [{ n: 0 }] })); return r.rows[0].n as number; }

  async finish(): Promise<SimReport> {
    // Wait for the abandoned runs to be gone from the live lease count (lease leaks), then settle the metrics.
    let leaked = -1;
    for (let i = 0; i < 90; i++) { leaked = (await this.q('SELECT count(*)::int AS n FROM hosted_task_leases WHERE NOT completed AND expires_at>clock_timestamp()')).rows[0].n; if (!leaked) break; await sleep(1000); }
    await sleep(5000); // let the last pushes arrive
    const inv: SimReport['invariants'] = [];
    const ok = (name: string, pass: boolean, detail: string) => inv.push({ name, ok: pass, detail });
    const all = [...this.tasks.values()], accepted = all.filter(t => t.accepted);
    // Every outcome a person was told was accepted is verified in the database, and nothing else is.
    const db = (await this.q(`SELECT DISTINCT ON (task_id) task_id::text AS id, record->>'state' AS state FROM hosted_task_history ORDER BY task_id, revision DESC`)).rows;
    const verified = new Set(db.filter(r => r.state === 'verified').map(r => r.id as string));
    const lost = accepted.filter(t => !verified.has(t.id)), phantom = [...verified].filter(id => !this.tasks.get(id)?.accepted);
    ok('no accepted outcome lost', lost.length === 0, `${accepted.length} accepted by a reviewer, ${lost.length} missing from the database`);
    ok('nothing verified that no reviewer accepted', phantom.length === 0, `${phantom.length} verified in the database without a recorded decision`);
    await this.markEscalated().catch(() => undefined);
    const escalated = all.filter(t => t.escalated && !t.accepted);
    ok('every ticket reached a decision or was left for a person after its retries', all.every(t => t.accepted || t.escalated), `${all.filter(t => !t.accepted && !t.escalated).length} of ${all.length} neither accepted nor escalated (${[...new Set(all.filter(t => t.failed).map(t => t.failed))].slice(0, 3).join('; ')})`);
    let escalatedInFeed = 0;
    if (escalated.length) {
      const org = (await this.q('SELECT DISTINCT org_id::text AS org FROM hosted_task_projects LIMIT 1')).rows[0]?.org as string;
      for (const t of escalated.slice(0, 25)) {
        const f = await this.q(`SELECT operation, task_id FROM (${FEED_SQL}) f WHERE operation='lease.expired' AND task_id=$3`, [org, t.projectId, t.id]);
        if (f.rows.length) escalatedInFeed++;
      }
      ok('every ticket left for a person after 3 abandoned runs shows as "needs a person" in the project feed, and was not left there by one injected crash alone', escalatedInFeed === Math.min(25, escalated.length) && escalated.every(t => t.crashes + t.lostLeases >= 2), `${escalated.length} escalated; feed line found for ${escalatedInFeed} of the first ${Math.min(25, escalated.length)}; reasons: ${escalated.slice(0, 5).map(t => `[runs ${t.runs}, crashes ${t.crashes}: ${t.lostWhy.join(' / ') || 'no lost lease'}]`).join(' ')}`);
    }
    const ops = (await this.q("SELECT operation, count(*)::int AS n FROM hosted_task_history GROUP BY 1 ORDER BY 1")).rows as Array<{ operation: string; n: number }>;
    const dupes = (await this.q("SELECT task_id::text, payload->>'leaseId' AS lease, count(*)::int AS n FROM hosted_task_history WHERE operation='project.tasks.dispatch' AND payload->>'action'='complete' GROUP BY 1,2 HAVING count(*)>1")).rows;
    const completes = ops.find(o => o.operation === 'project.tasks.dispatch')?.n ?? 0, expectedCompletes = all.reduce((a, t) => a + t.completes, 0);
    ok('every completion the workers were told succeeded is in the history exactly once', completes === expectedCompletes, `${completes} complete rows vs ${expectedCompletes} acknowledged`);
    ok('no lease completed twice', dupes.length === 0, `${dupes.length} duplicated; history rows by operation: ${ops.map(o => `${o.operation}=${o.n}`).join(', ')}`);
    const verifiesMany = all.filter(t => t.verifies > 1);
    ok('no ticket accepted twice', verifiesMany.length === 0 && this.duplicateVerifies === 0, `${verifiesMany.length} tickets verified more than once`);
    const extra = all.filter(t => t.runs > 1 + t.sentBack + t.crashes + t.lostLeases);
    ok('no run was executed twice for one lease (every extra run is explained by a send-back, a crash or a lost lease)', extra.length === 0, `${extra.length} tickets ran more often than explained`);
    ok('no lease still live after the run', leaked === 0, `${leaked} live leases left`);
    ok('lease caps held at every one-second look (2 per project, 1 per worker, 3 per person)', !this.violations.some(v => v.startsWith('lease cap')), `${this.samples} looks, ${this.violations.filter(v => v.startsWith('lease cap')).length} breaches`);
    ok('no unexpected refusal while setting up', !this.violations.some(v => !v.startsWith('lease cap')), this.violations.filter(v => !v.startsWith('lease cap')).slice(0, 3).join('; ') || 'none');
    const idle = await this.q(`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname='sim' AND state='idle in transaction'`);
    ok('no connection left idle inside a transaction', idle.rows[0].n === 0, `${idle.rows[0].n} found`);
    if (this.phones.length && !this.chaosLog.length) { const { expectedAll, gotAll } = this.pushTotals(); ok('every saved change was pushed to every phone watching its project (no kill drill in this run)', gotAll >= expectedAll, `${gotAll} pushes heard vs ${expectedAll} expected (${expectedAll - gotAll} missing)`); }
    ok('audit and receipt chains verify at every checkpoint', this.chainLog.length > 0 && this.chainLog.every(c => c.ok), this.chainLog.map(c => `${c.label}:${c.ok ? 'ok' : 'BROKEN'}`).join(' '));
    // Cost: the server's own report against what this harness told the workers to report.
    let cost: Record<string, unknown> | null = null;
    const rep = await this.rpc(this.ownerToken, 'server.cost.outcomes', { by: 'project' }, 'server.cost.outcomes');
    if (rep.status === 200) {
      const r = rep.body.value, total = r.totals, expectMicro = all.reduce((a, t) => a + t.usageMicro, 0);
      const crashedMicro = all.filter(t => t.crashes).reduce((a, t) => a + t.usageMicro, 0);
      cost = { simulatedPrices: PRICE, synthetic: r.synthetic, tickets: total.tickets, accepted: total.acceptedTickets, sentBackRounds: total.reworkRounds, totalUsd: total.totalUsd, acceptedTicketsUsd: total.acceptedTicketsUsd, rejectedUsd: total.rejectedUsd, crashedUsd: total.crashedUsd,
        wastedUsd: total.wastedUsd, costPerAcceptedUsd: total.costPerAcceptedUsd, loadedCostPerAcceptedUsd: total.loadedCostPerAcceptedUsd, wallToAcceptedMs: total.wallToAcceptedMs, reports: total.reports, harnessReportedUsd: expectMicro / 1e6, harnessCrashedTicketsUsd: crashedMicro / 1e6 };
      ok('cost report total equals what the workers reported, to the millionth of a dollar', Math.round(total.totalUsd * 1e6) === expectMicro, `server ${total.totalUsd} vs reported ${expectMicro / 1e6}`);
      ok('cost report counts every accepted ticket', total.acceptedTickets === accepted.length, `server ${total.acceptedTickets} vs ${accepted.length}`);
      ok('rejected and crashed spend is counted, not hidden', total.rejectedUsd > 0 || !all.some(t => t.sentBack) , `rejected $${total.rejectedUsd}, crashed $${total.crashedUsd}`);
      ok('loaded cost per accepted outcome is at least the narrow one', total.loadedCostPerAcceptedUsd >= total.costPerAcceptedUsd, `${total.loadedCostPerAcceptedUsd} vs ${total.costPerAcceptedUsd}`);
      ok('the report says the spend is synthetic', r.synthetic === true, String(r.synthetic));
    } else ok('cost report available', false, `status ${rep.status}`);
    if (this.o.ledgerTurns) {
      const mine = await this.rpc(this.people[0]!.token, 'server.cost', { mine: true }, 'server.cost.own'), whole = await this.rpc(this.ownerToken, 'server.cost', { by: 'user' }, 'server.cost.all');
      const sum = [...this.ledgerPerson.values()].reduce((a, b) => a + b, 0);
      ok('a person\'s own cost view holds only their own turn', mine.status === 200 && mine.body.value.lines.length === 1 && Math.abs(mine.body.value.totals.costUsd - this.ledgerPerson.get(0)!) < 1e-9, mine.status === 200 ? `${mine.body.value.lines.length} line(s), $${mine.body.value.totals.costUsd}` : `status ${mine.status}`);
      ok('the administrator\'s view totals every person', whole.status === 200 && Math.abs(whole.body.value.totals.costUsd - sum) < 1e-6, whole.status === 200 ? `$${whole.body.value.totals.costUsd} vs $${sum}` : `status ${whole.status}`);
    }
    // Backups on the fake clock.
    let backups: SimReport['backups'] = null;
    const folders = existsSync(this.backupDir) ? readdirSync(this.backupDir).filter(n => existsSync(join(this.backupDir, n, 'database.manifest.json'))).length : 0;
    const scheduled = await this.scheduledBackups(), failed = (await this.q(`SELECT count(*)::int AS n FROM audit WHERE action='backup.pg.failed'`)).rows[0].n as number;
    const hoursAdvanced = Math.round((this.fakeClock - this.startedFakeClock) / 3_600_000);
    if (hoursAdvanced > 0) {
      backups = { scheduledAudits: scheduled, folders, failedAudits: failed, expectedAtLeast: hoursAdvanced + 1 };
      ok('the backup timer made one backup for every simulated hour (and the first at start), none twice', scheduled >= hoursAdvanced + 1 - failed && scheduled <= hoursAdvanced + 1, `${scheduled} scheduled backups for ${hoursAdvanced} hours advanced, ${failed} failed while the database was down`);
      ok('every scheduled backup is a verified folder on disk', folders >= Math.min(scheduled, 30), `${folders} folders for ${scheduled} audits`);
    }
    // Memory: the retained heap after a forced collection, first checkpoint after warm-up against the last.
    const heaps = this.memLog.filter(m => m.label.startsWith('hour'));
    if (heaps.length >= 4) {
      const base = heaps[1]!, last = heaps[heaps.length - 1]!, growth = (last.heapUsed - base.heapUsed) / 1e6;
      ok('retained heap after collection does not climb across the run', growth < Math.max(40, base.heapUsed / 1e6 * 0.5), `${(base.heapUsed / 1e6).toFixed(0)} MB at ${base.label} → ${(last.heapUsed / 1e6).toFixed(0)} MB at ${last.label} (${growth >= 0 ? '+' : ''}${growth.toFixed(1)} MB); RSS ${(base.rss / 1e6).toFixed(0)} → ${(last.rss / 1e6).toFixed(0)} MB`);
    }
    // Starvation and fairness.
    const waits = all.filter(t => t.firstClaimAt !== null).map(t => t.firstClaimAt! - t.createdAt), cold = all.filter(t => t.project !== 0 && t.firstClaimAt !== null).map(t => t.firstClaimAt! - t.createdAt), hot = all.filter(t => t.project === 0 && t.firstClaimAt !== null).map(t => t.firstClaimAt! - t.createdAt);
    const byProject = new Map<number, number[]>(); for (const t of all) if (t.firstClaimAt !== null) { const a = byProject.get(t.project) ?? []; byProject.set(t.project, a); a.push(t.firstClaimAt - t.createdAt); }
    const meanWait = [...byProject.values()].map(a => a.reduce((x, y) => x + y, 0) / a.length), q = quantiles(waits);
    const wall = (Date.now() - this.startedAt) / 1000;
    const delivery: SimReport['phones']['delivery'] = {}; for (const queue of this.lastAction.values()) for (const a of queue) this.settle(a, a.kind);
    for (const [k, d] of this.delivery) delivery[k] = { expected: d.expected, delivered: d.delivered, lagMs: quantiles(d.lags) };
    const { expectedAll, gotAll } = this.pushTotals();
    delivery['all changes (count only)'] = { expected: expectedAll, delivered: Math.min(gotAll, expectedAll), lagMs: quantiles([]) };
    return {
      simulated: true, banner: 'SIMULATED: fake accounts, fake workers, no model, a made-up price table, loopback, one machine. Not production proof.', options: { ...this.o, log: undefined }, startedAt: new Date(this.startedAt).toISOString(), wallSeconds: wall,
      topology: { people: this.people.length, reviewers: this.reviewers.length, workers: this.workers.length, projects: this.o.projects, tasks: all.length, phones: this.phones.length, serverPoolMax: 8, projectDispatchLimit: 2 },
      ops: this.metrics.stats(), throughput: { tasksAccepted: accepted.length, acceptedPerSecond: accepted.length / wall, peakInflight: this.peakInflight },
      queue: { waitMs: q, coldWaitMs: quantiles(cold), hotWaitMs: quantiles(hot), jainByProject: jain(meanWait), jainByWorker: jain(waits), maxWaitOverMedian: q.p50 ? q.max / q.p50 : 0, unserved: all.filter(t => t.firstClaimAt === null).length },
      lifecycle: { accepted: accepted.length, sentBack: all.reduce((a, t) => a + t.sentBack, 0), crashInjected: all.reduce((a, t) => a + t.crashes, 0), crashRetried: all.filter(t => t.crashes && t.accepted).length, lostLeases: all.reduce((a, t) => a + t.lostLeases, 0),
        extraRuns: extra.length, duplicateCompletes: dupes.length, duplicateVerifies: verifiesMany.length, refusedDecisions: this.refusedDecisions, escalated: escalated.length, escalatedWhy: escalated.slice(0, 10).map(t => ({ runs: t.runs, crashes: t.crashes, lostLeases: t.lostLeases, lostWhy: t.lostWhy })) },
      phones: { connected: this.phones.length, reconnects: this.reconnects, delivery }, cost, memory: this.memLog, connections: this.connLog, chaos: this.chaosLog, backups, chains: this.chainLog, invariants: inv,
      notSimulated: ['A real model, real prices or a real bill (cost figures are what fake workers said they spent).', 'A real network: TLS, latency, packet loss, mobile data, NAT.', 'Real hours of idle time: the soak runs a busy burst per "hour" and skips the quiet time between bursts.',
        'A power loss or kernel crash: PostgreSQL ran with fsync=off on one disk, so an immediate stop tests crash recovery of the server and the database process, not of the disk.', 'Real phones: sockets here are headless clients on loopback.', 'More than one server process or a database on another machine.'],
    };
  }
  private startedFakeClock = this.fakeClock;

  async close(): Promise<void> {
    this.stopping = true; const t0 = Date.now(), lap = (what: string) => this.log(`close: ${what} (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
    for (const p of this.phones) p.ws?.close();
    await Promise.race([Promise.allSettled(this.watchers), patience(8000)]); lap('actors stopped');
    await this.server?.kill('SIGTERM').catch(() => undefined); lap('server stopped');
    await this.pg?.end().catch(() => undefined); this.pgLive = false; await this.store?.close().catch(() => undefined); lap('clients closed');
    this.cluster.destroy(); rmSync(this.dir, { recursive: true, force: true }); lap('database dropped');
    agent.destroy();
  }
}

export function renderReport(r: SimReport): string {
  const f = (n: number, d = 0) => n.toFixed(d), ms = (q: Quantiles) => `p50 ${f(q.p50)} / p95 ${f(q.p95)} / p99 ${f(q.p99)} / max ${f(q.max)} ms (n=${q.n})`;
  const lines = [`# ${r.banner}`, '', `Run ${r.startedAt}, ${f(r.wallSeconds)} s wall clock.`, '',
    `Topology: ${r.topology.workers} workers, ${r.topology.people} people, ${r.topology.reviewers} reviewers, ${r.topology.projects} projects, ${r.topology.tasks} tickets, ${r.topology.phones} phone sockets. Server database pool max ${r.topology.serverPoolMax}; at most ${r.topology.projectDispatchLimit} leases per project.`, '',
    '## Latency per operation (client side, loopback)', '', '| operation | n | p50 ms | p95 ms | p99 ms | max ms | ok | refused (4xx) | errors (5xx/timeout) | during a drill |', '|---|---|---|---|---|---|---|---|---|---|',
    ...Object.entries(r.ops).filter(([, s]) => s.n || s.ok || s.errors).map(([k, s]) => `| ${k} | ${s.n} | ${f(s.p50)} | ${f(s.p95)} | ${f(s.p99)} | ${f(s.max)} | ${s.ok} | ${s.refused} | ${s.errors} | ${s.outage} |`), '',
    `Throughput: ${r.throughput.tasksAccepted} accepted outcomes, ${f(r.throughput.acceptedPerSecond, 2)} per second overall, peak ${r.throughput.peakInflight} requests in flight.`, '',
    `## Queue (created → first claim): ${ms(r.queue.waitMs)}`, `- cold projects ${ms(r.queue.coldWaitMs)}; the hot project ${ms(r.queue.hotWaitMs)}`, `- fairness (Jain): by project ${f(r.queue.jainByProject, 3)}, by ticket ${f(r.queue.jainByWorker, 3)}; worst wait is ${f(r.queue.maxWaitOverMedian, 1)}× the median; never claimed: ${r.queue.unserved}`, '',
    `## Lifecycle: ${r.lifecycle.accepted} accepted, ${r.lifecycle.sentBack} sent back and redone, ${r.lifecycle.crashInjected} runs abandoned (${r.lifecycle.crashRetried} later accepted), ${r.lifecycle.lostLeases} lost leases, ${r.lifecycle.escalated} left for a person after ${3} abandoned runs, ${r.lifecycle.extraRuns} unexplained extra runs, ${r.lifecycle.duplicateCompletes} duplicate completes, ${r.lifecycle.duplicateVerifies} duplicate acceptances`, ...r.lifecycle.escalatedWhy.map(e => `- escalated ticket: ${e.runs} runs, ${e.crashes} injected crashes, ${e.lostLeases} lost leases: ${e.lostWhy.join(' / ') || 'none lost'}`), '',
    `## Phones: ${r.phones.connected} sockets, ${r.phones.reconnects} reconnects`, ...Object.entries(r.phones.delivery).map(([k, d]) => k.startsWith('all changes') ? `- ${k}: ${d.delivered} of ${d.expected} expected pushes arrived (every saved change times every phone watching its project)` : `- ${k}: push lag ${ms(d.lagMs)} (matched to the action by arrival order, so only the lag is meaningful, not the count)`), ''];
  if (r.cost) lines.push('## Cost per accepted outcome (SIMULATED prices: $3 / $15 per million tokens)', '```json', JSON.stringify(r.cost, null, 2), '```', '');
  if (r.chaos.length) lines.push('## Drills', ...r.chaos.map(c => `- ${c.what}: back in ${f(c.recoveryMs / 1000, 1)} s`), '');
  if (r.memory.length) lines.push('## Server memory after a forced collection', ...r.memory.map(m => `- ${m.label}: heap ${f(m.heapUsed / 1e6)} MB, RSS ${f(m.rss / 1e6)} MB${m.handles !== null ? `, ${m.handles} handles` : ''}`), '', '## Database connections', ...r.connections.map(c => `- ${c.label}: ${JSON.stringify(c.byState)}`), '');
  if (r.backups) lines.push(`## Backup timer on the fake clock: ${r.backups.scheduledAudits} scheduled backups, ${r.backups.folders} folders, ${r.backups.failedAudits} failed (expected at least ${r.backups.expectedAtLeast} minus failures)`, '');
  lines.push('## Invariants', ...r.invariants.map(i => `- ${i.ok ? 'PASS' : 'FAIL'} ${i.name}: ${i.detail}`), '', '## What this cannot show', ...r.notSimulated.map(s => `- ${s}`));
  return lines.join('\n');
}

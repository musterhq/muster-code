import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { defaultConfig } from '../src/config.ts';
import { buildReadiness, type ReadinessInput } from '../src/readiness.ts';
import { MusterServer } from '../src/server.ts';

/** The administrator's readiness check (13-1258): the builder on its own, and the real command over HTTP. */
const freePort = () => new Promise<number>(ok => { const l = createServer(); l.listen(0, '127.0.0.1', () => { const { port } = l.address() as { port: number }; l.close(() => ok(port)); }); });
const SECRET = 'ab'.repeat(32);
const BACKUP_ERROR = 'EACCES: cannot write /srv/muster/private-data/backups/2026-12-23';

async function boot(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'muster-readiness-')), runtime = join(dir, 'rt'), web = join(dir, 'web'), renderer = join(dir, 'renderer');
  for (const d of [runtime, web, renderer]) mkdirSync(d, { recursive: true });
  writeFileSync(join(runtime, 'backup-error.json'), JSON.stringify(BACKUP_ERROR));
  writeFileSync(join(runtime, 'service.cjs'), `exports.createAgentService = () => ({ async invoke(c) { if (c === 'app.snapshot') return {folders: [], chats: [], version: 1, projects: []}; if (c === 'backups.status') return {settings: {enabled: true, intervalHours: 24, keep: 7}, backups: [], nextAt: null, lastAt: null, lastError: require('./backup-error.json'), running: false, pendingRestore: null, lastRestore: null, dir: '/srv/muster/private-data'}; return null; }, async dispose() {} });`);
  writeFileSync(join(web, 'shim.js'), ''); writeFileSync(join(renderer, 'index.html'), '<html><head><title>Muster Agent</title></head><body><script type="module"></script></body></html>');
  process.env.MUSTER_SERVER_WEB_DIR = web; process.env.MUSTER_SERVER_RENDERER_DIR = renderer; process.env.MUSTER_SERVER_SECRET_KEY = SECRET; delete process.env.MUSTER_SERVER_DATABASE_URL;
  const server = new MusterServer({ dataDir: dir, runtimeDir: runtime, log: () => undefined, config: { ...defaultConfig(), host: '127.0.0.1', port: await freePort() } });
  await server.open(true);
  const owner = await server.accounts.initOwner({ username: 'owner', password: 'correct horse battery' });
  const url = await server.start();
  t.after(async () => { await server.stop().catch(() => undefined); rmSync(dir, { recursive: true, force: true }); delete process.env.MUSTER_SERVER_SECRET_KEY; });
  const login = async (name: string) => {
    const res = await fetch(`${url}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json', origin: url }, body: JSON.stringify({ username: name, password: 'correct horse battery' }) });
    assert.equal(res.status, 200);
    return { cookie: (res.headers.get('set-cookie') ?? '').split(';')[0]!, csrf: (await res.json() as { csrf: string }).csrf };
  };
  const rpc = async (who: { cookie: string; csrf: string }, command: string, input: Record<string, unknown> = {}) => {
    const res = await fetch(`${url}/rpc`, { method: 'POST', headers: { 'content-type': 'application/json', origin: url, cookie: who.cookie, 'x-muster-csrf': who.csrf }, body: JSON.stringify({ command, input }) });
    return { status: res.status, text: await res.text() };
  };
  return { server, owner, dir, login, rpc };
}

const NOW = Date.parse('2026-12-23T12:00:00Z');
const FINE: ReadinessInput = {
  store: 'postgres', runtimeRunning: true, tls: true, host: '0.0.0.0', publicUrl: 'https://muster.example.com', activeOwners: 1, audit: { ok: true, entries: 12, brokenAt: null },
  policy: { status: 'ok', mode: 'enforce', rules: 2 }, connectors: [{ name: 'Slack', enabled: true, state: 'ok', lastError: null }],
  workers: [{ name: 'w1', status: 'active', revokedAt: null, expiresAt: '2027-01-01T00:00:00Z', lastSeen: '2026-12-23T11:58:00Z', sandbox: 'macos' }],
  backups: { enabled: true, intervalHours: 24, lastAt: '2026-12-23T03:00:00Z', lastError: null, running: false }, now: NOW,
};
const statusOf = (input: ReadinessInput, id: string) => buildReadiness(input).checks.find(c => c.id === id)?.status;

// Spec: MUS-SPEC-13-1258A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1258a)
test('Readiness: an administrator gets one ok, warn or fail line for runtime, storage, owner, HTTPS, audit log, tool rules, channels, workers and backups', async t => {
  const b = await boot(t);
  const admin = await b.login('owner');
  const r = await b.rpc(admin, 'server.readiness');
  assert.equal(r.status, 200, r.text);
  const report = (JSON.parse(r.text) as { value: { ok: boolean; checkedAt: string; checks: Array<{ id: string; name: string; status: string; detail: string }> } }).value;
  assert.ok(!Number.isNaN(Date.parse(report.checkedAt)));
  assert.deepEqual(report.checks.map(c => c.id), ['runtime', 'storage', 'owner', 'https', 'audit', 'policy', 'channels', 'backups']);
  for (const c of report.checks) { assert.ok(['ok', 'warn', 'fail'].includes(c.status), c.id); assert.ok(c.name && c.detail, `${c.id} has a name and a sentence`); }
  const by = (id: string) => report.checks.find(c => c.id === id)!;
  assert.equal(by('storage').status, 'warn', 'SQLite is not enough for hosted tickets');
  assert.equal(by('https').status, 'warn', 'a loopback server with no https public address is not ready for other people');
  assert.equal(by('owner').status, 'ok'); assert.equal(by('audit').status, 'ok'); assert.equal(by('runtime').status, 'ok');
  assert.equal(report.ok, by('backups').status !== 'fail' ? true : false, 'ok means no check failed');
  // The full twelve-check shape on a healthy PostgreSQL server.
  const healthy = buildReadiness(FINE);
  assert.deepEqual(healthy.checks.map(c => c.id), ['runtime', 'storage', 'owner', 'https', 'audit', 'policy', 'channels', 'workers', 'worker-sandbox', 'backups', 'database-backup', 'backup-keys']);
  assert.equal(healthy.ok, true);
  assert.equal(healthy.checks.find(c => c.id === 'workers')!.status, 'ok');
});

// Spec: MUS-SPEC-13-1258B (docs/spec/clauses/13-muster-server.md#mus-spec-13-1258b)
test('Readiness: members and viewers are refused', async t => {
  const b = await boot(t);
  for (const role of ['member', 'viewer'] as const) {
    const invite = await b.server.accounts.createInvite(b.owner, { role });
    await b.server.accounts.acceptInvite(invite.token, { username: `u-${role}`, password: 'correct horse battery' });
    const who = await b.login(`u-${role}`);
    const r = await b.rpc(who, 'server.readiness');
    assert.equal(r.status, 403, `${role}: ${r.text}`);
    assert.equal(r.text.includes('"checks"'), false, `${role} gets no check list`);
  }
});

// Spec: MUS-SPEC-13-1258C (docs/spec/clauses/13-muster-server.md#mus-spec-13-1258c)
test('Readiness: the answer carries no file path, key, token or secret', async t => {
  const b = await boot(t);
  const admin = await b.login('owner');
  const made = await b.rpc(admin, 'server.tokens.create', { name: 'ci-bot' });
  const token = (JSON.parse(made.text) as { value: { token: string } }).value.token;
  const r = await b.rpc(admin, 'server.readiness');
  assert.equal(r.status, 200, r.text);
  for (const secret of [b.dir, token, SECRET, '/srv/muster/private-data', 'private-data']) assert.equal(r.text.includes(secret), false, `the answer never contains ${secret.slice(0, 12)}…`);
  const backups = (JSON.parse(r.text) as { value: { checks: Array<{ id: string; status: string; detail: string }> } }).value.checks.find(c => c.id === 'backups')!;
  assert.equal(backups.status, 'fail', 'a failed backup is shown as a failure');
  assert.match(backups.detail, /The last backup failed: EACCES: cannot write …/, 'the failure reads, with the folder replaced by an ellipsis');
});

// Spec: MUS-SPEC-13-1258D (docs/spec/clauses/13-muster-server.md#mus-spec-13-1258d)
test('Readiness: a broken state is a fail and a stale one is a warn, never ok', () => {
  assert.equal(statusOf({ ...FINE, policy: { status: 'unloadable', mode: 'enforce', rules: 0, reason: 'the rule table is not valid' } }, 'policy'), 'fail');
  assert.equal(statusOf({ ...FINE, policy: { status: 'missing', mode: 'enforce', rules: 0 } }, 'policy'), 'fail');
  assert.equal(statusOf({ ...FINE, policy: { status: 'ok', mode: 'dry-run', rules: 1 } }, 'policy'), 'warn');
  assert.equal(statusOf({ ...FINE, connectors: [{ name: 'Slack', enabled: true, state: 'unauth', lastError: 'invalid_auth' }] }, 'channels'), 'fail');
  assert.equal(statusOf({ ...FINE, connectors: [{ name: 'Slack', enabled: false, state: 'down', lastError: null }] }, 'channels'), 'ok', 'a switched-off channel is not a fault');
  assert.equal(statusOf({ ...FINE, backups: { ...FINE.backups!, lastError: 'disk full' } }, 'backups'), 'fail');
  assert.equal(statusOf({ ...FINE, backups: { ...FINE.backups!, lastAt: '2026-12-20T00:00:00Z' } }, 'backups'), 'warn');
  assert.equal(statusOf({ ...FINE, backups: { ...FINE.backups!, lastAt: null } }, 'backups'), 'warn');
  assert.equal(statusOf({ ...FINE, backups: { ...FINE.backups!, enabled: false } }, 'backups'), 'warn');
  assert.equal(statusOf({ ...FINE, backups: null }, 'backups'), 'warn');
  assert.equal(statusOf({ ...FINE, workers: [] }, 'workers'), 'warn');
  assert.equal(statusOf({ ...FINE, workers: [{ name: 'w', status: 'active', revokedAt: null, expiresAt: '2027-01-01T00:00:00Z', lastSeen: null }] }, 'workers'), 'warn');
  assert.equal(statusOf({ ...FINE, workers: [{ name: 'w', status: 'active', revokedAt: '2026-12-01T00:00:00Z', expiresAt: '2027-01-01T00:00:00Z', lastSeen: '2026-12-23T11:59:00Z' }] }, 'workers'), 'warn', 'a revoked worker does not count');
  assert.equal(statusOf({ ...FINE, audit: { ok: false, entries: 9, brokenAt: 4 } }, 'audit'), 'fail');
  assert.equal(statusOf({ ...FINE, activeOwners: 0 }, 'owner'), 'fail');
  assert.equal(statusOf({ ...FINE, runtimeRunning: false }, 'runtime'), 'fail');
  assert.equal(statusOf({ ...FINE, tls: false, publicUrl: null, host: '0.0.0.0' }, 'https'), 'fail');
  assert.equal(buildReadiness({ ...FINE, audit: { ok: false, entries: 9, brokenAt: 4 } }).ok, false, 'any fail makes the report not ok');
});

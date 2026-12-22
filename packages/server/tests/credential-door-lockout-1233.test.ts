import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { test, type TestContext } from 'node:test';
import { CredentialDoorGuard, FailureLock } from '../src/abuse-guard.ts';
import { workerGateway } from '../src/worker-gateway.ts';
import type { HostedWorkers } from '../src/store/hosted-workers.ts';

const GOOD = 'mw_' + 'g'.repeat(40);
/** A stand-in for HostedWorkers: one valid credential. The gateway, the guard and the HTTP exchange are the real ones. */
const fakeWorkers = { authenticate: async (token: unknown) => token === GOOD ? { via: 'worker', worker: { id: 'w1' }, user: { id: 'u1' } } : null, handle: async () => ({ pong: true }) } as unknown as HostedWorkers;

async function serve(t: TestContext, guard: CredentialDoorGuard | undefined) {
  const server = http.createServer((req, res) => { void workerGateway(fakeWorkers, req, res, guard ? { guard, source: () => String(req.headers['x-test-source'] ?? '10.0.0.1') } : undefined); });
  await new Promise<void>(ok => server.listen(0, '127.0.0.1', ok));
  t.after(() => new Promise<void>(ok => server.close(() => ok())));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/worker/v1/rpc`;
  return (token: string, source = '10.0.0.1') => fetch(url, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'x-test-source': source }, body: JSON.stringify({ command: 'worker.me', input: {} }) });
}

// Spec: MUS-SPEC-13-1233A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1233a)
test('worker door: repeated bad credentials get 429 with Retry-After, a valid worker is never locked out, another address is untouched', async t => {
  const guard = new CredentialDoorGuard(new FailureLock({ threshold: 3 }));
  const call = await serve(t, guard);
  const codes: number[] = [];
  for (let i = 0; i < 4; i++) codes.push((await call('mw_' + 'b'.repeat(30) + i)).status);
  assert.deepEqual(codes, [401, 401, 429, 429], 'the third failure from one address locks it');
  const locked = await call('mw_' + 'b'.repeat(31));
  assert.equal(locked.status, 429);
  assert.ok(Number(locked.headers.get('retry-after')) > 0, 'Retry-After tells the caller when to retry');
  assert.equal(((await locked.json()) as { code: string }).code, 'rate-limited');
  // The valid worker is on the same locked address and still works: authentication comes before the lock.
  const good = await call(GOOD);
  assert.equal(good.status, 200);
  assert.deepEqual(((await good.json()) as { value: unknown }).value, { pong: true });
  // Negative: another address still gets an ordinary 401, not a 429.
  assert.equal((await call('mw_' + 'c'.repeat(30), '10.0.0.9')).status, 401);
  // Spraying: guesses with a different prefix each time still hit the wider per-address lock.
  const spray: number[] = [];
  for (let i = 0; i < 10; i++) spray.push((await call(`mw_${String.fromCharCode(100 + i)}${'x'.repeat(30)}`, '10.0.0.5')).status);
  assert.equal(spray.at(-1), 429, `a sprayed address is locked (${spray.join(',')})`);
  assert.equal((await call(GOOD, '10.0.0.5')).status, 200, 'and its valid worker still works');
});

// Also covers MUS-SPEC-13-1233A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1233a)
test('worker door without a guard keeps its old behaviour (401 for a bad token, 200 for a good one)', async t => {
  const call = await serve(t, undefined);
  for (let i = 0; i < 5; i++) assert.equal((await call('mw_' + 'd'.repeat(30))).status, 401);
  assert.equal((await call(GOOD)).status, 200);
});

// Spec: MUS-SPEC-13-1233B (docs/spec/clauses/13-muster-server.md#mus-spec-13-1233b)
test('run-token and webhook doors on a real server: repeated bad credentials are shed with 429 and Retry-After, other traffic is unaffected', async t => {
  const { mkdirSync, mkdtempSync, rmSync, writeFileSync } = await import('node:fs');
  const { createServer } = await import('node:net');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { defaultConfig } = await import('../src/config.ts');
  const { MusterServer } = await import('../src/server.ts');
  const freePort = () => new Promise<number>(ok => { const l = createServer(); l.listen(0, '127.0.0.1', () => { const { port } = l.address() as { port: number }; l.close(() => ok(port)); }); });
  const dir = mkdtempSync(join(tmpdir(), 'muster-door-')), runtime = join(dir, 'rt'), web = join(dir, 'web'), renderer = join(dir, 'renderer');
  for (const d of [runtime, web, renderer]) mkdirSync(d, { recursive: true });
  writeFileSync(join(runtime, 'service.cjs'), 'exports.createAgentService = o => ({ async invoke() { return null; }, async dispose() {} });');
  writeFileSync(join(web, 'shim.js'), '');
  writeFileSync(join(renderer, 'index.html'), '<html><head><title>Muster Agent</title></head><body><script type="module"></script></body></html>');
  process.env.MUSTER_SERVER_WEB_DIR = web; process.env.MUSTER_SERVER_RENDERER_DIR = renderer; process.env.MUSTER_SERVER_SECRET_KEY = 'ef'.repeat(32);
  const server = new MusterServer({ dataDir: dir, runtimeDir: runtime, log: () => undefined, config: { ...defaultConfig(), host: '127.0.0.1', port: await freePort() } });
  await server.open(true);
  await server.accounts.initOwner({ username: 'owner', password: 'correct horse battery' });
  const url = await server.start();
  t.after(async () => { await server.stop().catch(() => undefined); rmSync(dir, { recursive: true, force: true }); delete process.env.MUSTER_SERVER_SECRET_KEY; });
  const run = (token: string) => fetch(`${url}/run/v1/mcp/tools`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: '{}' });
  const codes: number[] = [];
  for (let i = 0; i < 12; i++) codes.push((await run('run_' + 'x'.repeat(30) + i)).status);
  assert.equal(codes[0], 401, 'a bad run token is an ordinary 401 at first');
  const last = await run('run_' + 'x'.repeat(30) + 'z');
  assert.equal(last.status, 429, `then the address is shed (${codes.join(',')})`);
  assert.ok(Number(last.headers.get('retry-after')) > 0);
  // Webhooks: unknown connector ids from one address are shed the same way; other doors still answer.
  const hook = () => fetch(`${url}/hooks/slack/doesnotexist1234`, { method: 'POST', body: '{}' });
  const hooks: number[] = [];
  for (let i = 0; i < 12; i++) hooks.push((await hook()).status);
  assert.equal(hooks[0], 404);
  assert.equal(hooks.at(-1), 429, `webhook probes are shed (${hooks.join(',')})`);
  assert.equal((await fetch(`${url}/healthz`)).status, 200, 'health checks are never shed');
});

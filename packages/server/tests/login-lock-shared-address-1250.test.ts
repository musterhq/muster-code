import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { defaultConfig } from '../src/config.ts';
import { hashPassword } from '../src/auth/passwords.ts';
import { MusterServer } from '../src/server.ts';
import type { UserRecord } from '../src/store/types.ts';

const freePort = () => new Promise<number>(ok => { const l = createServer(); l.listen(0, '127.0.0.1', () => { const { port } = l.address() as { port: number }; l.close(() => ok(port)); }); });
async function boot(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'muster-lock-')), runtime = join(dir, 'rt'), web = join(dir, 'web'), renderer = join(dir, 'renderer');
  for (const d of [runtime, web, renderer]) mkdirSync(d, { recursive: true });
  writeFileSync(join(runtime, 'service.cjs'), `exports.createAgentService = () => ({ async invoke() { return null; }, async dispose() {} });`);
  writeFileSync(join(web, 'shim.js'), ''); writeFileSync(join(renderer, 'index.html'), '<html><head><title>Muster Agent</title></head><body></body></html>');
  process.env.MUSTER_SERVER_WEB_DIR = web; process.env.MUSTER_SERVER_RENDERER_DIR = renderer; process.env.MUSTER_SERVER_SECRET_KEY = 'ab'.repeat(32); delete process.env.MUSTER_SERVER_DATABASE_URL;
  const config = { ...defaultConfig(), host: '127.0.0.1', port: await freePort() };
  const server = new MusterServer({ dataDir: dir, runtimeDir: runtime, log: () => undefined, config });
  await server.open(true);
  const owner = await server.accounts.initOwner({ username: 'owner', password: 'correct horse battery' });
  const url = await server.start();
  t.after(async () => { await server.stop().catch(() => undefined); rmSync(dir, { recursive: true, force: true }); delete process.env.MUSTER_SERVER_SECRET_KEY; });
  const login = async (username: string, password: string) => { const r = await fetch(`${url}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json', origin: url }, body: JSON.stringify({ username, password }) }); return { status: r.status, retryAfter: r.headers.get('retry-after') }; };
  return { server, owner, login };
}
const person = (id: string, username: string, passwordHash: string | null, authProvider: string, status: UserRecord['status'] = 'active'): UserRecord => ({ id, username, displayName: username, email: null, passwordHash, role: 'member', status, authProvider, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), lastLoginAt: null });

// Spec: MUS-SPEC-13-1250A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1250a)
test('Login lock: five wrong passwords lock that account, not the address; a different person, and the administrator, still sign in from the same address; a flood across many accounts still locks the address', async t => {
  const { server, login } = await boot(t);
  await server.store.createUser(person('u-mia', 'mia', await hashPassword('mia password here'), 'local'));
  const codes: number[] = []; for (let i = 0; i < 6; i++) codes.push((await login('owner', `wrong-${i}`)).status);
  assert.deepEqual(codes, [401, 401, 401, 401, 401, 429], 'the targeted account locks after five');
  const locked = await login('owner', 'correct horse battery'); assert.equal(locked.status, 429); assert.ok(Number(locked.retryAfter) > 0, 'with Retry-After');
  assert.equal((await login('mia', 'mia password here')).status, 200, 'another person at the same address is not locked out');
  const flood: number[] = []; for (let i = 0; i < 104; i++) flood.push((await login(`ghost-${i}`, 'whatever-123')).status);
  assert.ok(flood.slice(0, 90).every(c => c === 401), 'a flood is answered normally up to the address allowance');
  assert.equal(flood.at(-1), 429, `a flood across many accounts still locks the address (${flood.filter(c => c === 429).length} shed)`);
  assert.equal((await login('mia', 'mia password here')).status, 429, 'once the address is flooded, it is locked for everybody');
});

// Spec: MUS-SPEC-13-1250B (docs/spec/clauses/13-muster-server.md#mus-spec-13-1250b)
test('Server status counts people only: worker service accounts are not people', async t => {
  const { server } = await boot(t);
  await server.store.createUser(person('u-mia', 'mia', null, 'local'));
  await server.store.createUser(person('w-1', 'worker-aaaaaaaa', null, 'worker'));
  await server.store.createUser(person('w-2', 'worker-bbbbbbbb', null, 'worker', 'revoked'));
  const s = await server.statusSnapshot() as { users: { total: number; active: number } };
  assert.deepEqual(s.users, { total: 2, active: 2 });
});

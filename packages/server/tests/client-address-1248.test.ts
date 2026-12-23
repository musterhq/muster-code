import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { clientAddress, defaultConfig, readConfig, paths, writeConfig } from '../src/config.ts';
import { MusterServer } from '../src/server.ts';

const on = (hops = 1) => ({ trustProxy: true, trustedProxyHops: hops }), off = { trustProxy: false, trustedProxyHops: 1 };

// Spec: MUS-SPEC-13-1248C (docs/spec/clauses/13-muster-server.md#mus-spec-13-1248c)
test('The client address: X-Forwarded-For counts only when trust-proxy is set and the peer is loopback, and only the entries our own proxies added', () => {
  // Not trusted: the header is ignored whatever it says.
  assert.equal(clientAddress('203.0.113.9', '1.2.3.4', off), '203.0.113.9');
  assert.equal(clientAddress('127.0.0.1', '1.2.3.4', off), '127.0.0.1', 'trust-proxy is explicit: a loopback peer alone is not enough');
  // Trusted but the peer is not our proxy: still ignored.
  assert.equal(clientAddress('203.0.113.9', '1.2.3.4', on()), '203.0.113.9');
  assert.equal(clientAddress('::ffff:198.51.100.2', '1.2.3.4', on()), '198.51.100.2');
  // Trusted and loopback: the entry our proxy appended (the right end), never the caller's own claim on the left.
  assert.equal(clientAddress('127.0.0.1', '198.51.100.7', on()), '198.51.100.7');
  assert.equal(clientAddress('127.0.0.1', '6.6.6.6, 198.51.100.7', on()), '198.51.100.7', 'a spoofed left entry is not believed');
  assert.equal(clientAddress('::1', ['6.6.6.6', '198.51.100.7'], on()), '198.51.100.7', 'repeated header lines are one list');
  assert.equal(clientAddress('127.0.0.1', '6.6.6.6, 198.51.100.7, 10.0.0.2', on(2)), '198.51.100.7', 'two proxies: the entry the outer one appended');
  assert.equal(clientAddress('127.0.0.1', '[2001:db8::5]', on()), '2001:db8::5');
  // Unusable headers fall back to the peer, never to attacker text.
  for (const bad of [undefined, '', ' , ', 'not-an-ip', '198.51.100.7, <script>', '999.1.1.1']) assert.equal(clientAddress('127.0.0.1', bad, on()), '127.0.0.1', JSON.stringify(bad));
  assert.equal(clientAddress('127.0.0.1', '198.51.100.7', on(2)), '127.0.0.1', 'fewer entries than proxies: not believed');
  assert.equal(clientAddress('127.0.0.1', '198.51.100.7', { trustProxy: true, trustedProxyHops: 99 }), '198.51.100.7', 'an out-of-range hop count means one');
  // Saved configuration keeps the setting and repairs a bad one.
  const dir = mkdtempSync(join(tmpdir(), 'muster-cfg-')); const p = paths(dir);
  try {
    writeConfig(p, { ...defaultConfig(), trustProxy: true, trustedProxyHops: 2 }); assert.equal(readConfig(p)!.trustedProxyHops, 2);
    writeConfig(p, { ...defaultConfig(), trustedProxyHops: 'x' as unknown as number }); assert.equal(readConfig(p)!.trustedProxyHops, 1);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

const freePort = () => new Promise<number>(ok => { const l = createServer(); l.listen(0, '127.0.0.1', () => { const { port } = l.address() as { port: number }; l.close(() => ok(port)); }); });
async function boot(t: TestContext, trustProxy: boolean) {
  const dir = mkdtempSync(join(tmpdir(), 'muster-addr-')), runtime = join(dir, 'rt'), web = join(dir, 'web'), renderer = join(dir, 'renderer');
  for (const d of [runtime, web, renderer]) mkdirSync(d, { recursive: true });
  writeFileSync(join(runtime, 'service.cjs'), `exports.createAgentService = () => ({ async invoke() { return null; }, async dispose() {} });`);
  writeFileSync(join(web, 'shim.js'), ''); writeFileSync(join(renderer, 'index.html'), '<html><head><title>Muster Agent</title></head><body></body></html>');
  process.env.MUSTER_SERVER_WEB_DIR = web; process.env.MUSTER_SERVER_RENDERER_DIR = renderer; process.env.MUSTER_SERVER_SECRET_KEY = 'ab'.repeat(32); delete process.env.MUSTER_SERVER_DATABASE_URL;
  const config = { ...defaultConfig(), host: '127.0.0.1', port: await freePort(), trustProxy };
  const server = new MusterServer({ dataDir: dir, runtimeDir: runtime, log: () => undefined, config });
  await server.open(true);
  await server.accounts.initOwner({ username: 'owner', password: 'correct horse battery' });
  const url = await server.start();
  t.after(async () => { await server.stop().catch(() => undefined); rmSync(dir, { recursive: true, force: true }); delete process.env.MUSTER_SERVER_SECRET_KEY; });
  // Every attempt names a different account, so only the address can lock them; each claims a different address on the left of the header.
  return async (n: number) => (await fetch(`${url}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json', origin: url, 'x-forwarded-for': `10.9.${n}.1, 198.51.100.7` }, body: JSON.stringify({ username: `nobody${n}`, password: 'wrong password here' }) })).status;
}

// Spec: MUS-SPEC-13-1248C (docs/spec/clauses/13-muster-server.md#mus-spec-13-1248c)
test('Behind a trusted proxy a caller cannot rotate a made-up X-Forwarded-For to escape the login lock; without trust-proxy the header changes nothing', async t => {
  const trusted = await boot(t, true), codes: number[] = [];
  for (let n = 0; n < 9; n++) codes.push(await trusted(n));
  assert.deepEqual(codes.slice(0, 5), [401, 401, 401, 401, 401]);
  assert.ok(codes.slice(5).every(c => c === 429), `the address the proxy saw is locked after five failures, whatever the caller wrote on the left: ${codes}`);
});

// Spec: MUS-SPEC-13-1248C (docs/spec/clauses/13-muster-server.md#mus-spec-13-1248c)
test('Without trust-proxy the same rotating header is ignored: the peer address is what locks', async t => {
  const plain = await boot(t, false), codes: number[] = [];
  for (let n = 0; n < 8; n++) codes.push(await plain(n));
  assert.deepEqual(codes, [401, 401, 401, 401, 401, 429, 429, 429]);
});

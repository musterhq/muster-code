import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { defaultConfig, paths, writeConfig, type ServerConfig } from '../src/config.ts';
import { connectWebSocket, type WsConnection } from '../src/net/ws.ts';
import { MusterServer } from '../src/server.ts';

/**
 * HTTPS dry run (13-1286), SIMULATED: a real MusterServer started with its own TLS support on a loopback port, with a throwaway self-signed
 * certificate made here by openssl and trusted only by this test's client. It proves what the server does when it terminates TLS itself
 * (readiness, HSTS, Secure cookies, wss, plain-http refusal) and when a reverse proxy terminates it. It is not a dry run on an operator's own
 * host with a public name and a real certificate authority.
 */
const OPENSSL = !spawnSync('openssl', ['version']).error;
const OWNER = { username: 'dry-run-owner', password: 'correct horse battery staple 42' };

async function fixture(t: TestContext, mode: 'tls' | 'plain' | 'proxy') {
  const dir = mkdtempSync(join(tmpdir(), 'muster-https-'));
  const runtimeDir = join(dir, 'bundle'), rendererDir = join(dir, 'renderer');
  mkdirSync(runtimeDir); mkdirSync(rendererDir);
  writeFileSync(join(rendererDir, 'index.html'), '<html><title>Muster Agent</title><script type="module"></script></html>');
  writeFileSync(join(runtimeDir, 'service.cjs'), `exports.createAgentService = () => ({ async invoke(command) { return command === 'app.snapshot' ? { version: 1, folders: [], projects: [], chats: [] } : null; }, async dispose() {} });`);
  process.env.MUSTER_SERVER_RENDERER_DIR = rendererDir; process.env.MUSTER_SERVER_WEB_DIR = join(import.meta.dirname, '..', 'web');
  const port = await new Promise<number>(r => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as { port: number }).port; s.close(() => r(p)); }); });
  const cert = join(dir, 'cert.pem'), key = join(dir, 'key.pem');
  if (mode === 'tls') execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-days', '1', '-subj', '/CN=localhost',
    '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1', '-keyout', key, '-out', cert], { stdio: 'ignore' });
  const config: ServerConfig = { ...defaultConfig(), port, ...(mode === 'tls' ? { tlsCert: cert, tlsKey: key, publicUrl: `https://127.0.0.1:${port}` } : {}), ...(mode === 'proxy' ? { trustProxy: true } : {}) };
  const seed = new MusterServer({ dataDir: dir, config, noRuntime: true, log: () => undefined });
  writeConfig(paths(dir), config);
  await seed.open(true);
  const owner = await seed.accounts.initOwner(OWNER);
  const token = (await seed.accounts.createToken(owner, { name: 'dry-run' })).token;
  await seed.store.close();
  const server = new MusterServer({ dataDir: dir, config, runtimeDir, log: () => undefined });
  const open: WsConnection[] = [];
  const ca = mode === 'tls' ? readFileSync(cert) : undefined;
  const previousCa = https.globalAgent.options.ca;
  if (ca) https.globalAgent.options.ca = ca; // this test's client trusts only the throwaway certificate
  t.after(async () => { for (const c of open) c.close(); await server.stop(); https.globalAgent.options.ca = previousCa; rmSync(dir, { recursive: true, force: true }); delete process.env.MUSTER_SERVER_RENDERER_DIR; delete process.env.MUSTER_SERVER_WEB_DIR; });
  const url = await server.start();
  type Reply = { status: number; headers: http.IncomingHttpHeaders; body: string };
  const request = (target: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}) => new Promise<Reply>((resolve, reject) => {
    const lib = target.startsWith('https:') ? https : http;
    const r = lib.request(target, { method: init.method ?? 'GET', headers: init.headers, timeout: 5000 }, res => {
      const chunks: Buffer[] = []; res.on('data', c => chunks.push(c)); res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
    });
    r.on('timeout', () => r.destroy(new Error('timed out'))); r.on('error', reject);
    r.end(init.body);
  });
  const readiness = async () => {
    const r = await request(`${url}/rpc`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify({ command: 'server.readiness', input: {} }) });
    assert.equal(r.status, 200, r.body);
    return (JSON.parse(r.body) as { value: { checks: { id: string; status: string; detail: string }[] } }).value.checks;
  };
  const login = (extraHeaders: Record<string, string> = {}) => request(`${url}/api/auth/login`, { method: 'POST',
    headers: { 'content-type': 'application/json', origin: url, ...extraHeaders }, body: JSON.stringify(OWNER) });
  const events = async (scheme: 'wss' | 'ws') => { const c = await connectWebSocket(`${url.replace(/^https?/, scheme)}/events`, { headers: { authorization: `Bearer ${token}` } }); open.push(c); return c; };
  return { url, port, request, readiness, login, events, token };
}
const SKIP = !OPENSSL && 'openssl is not installed';

// Spec: MUS-SPEC-13-1286A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1286a)
test('Simulated HTTPS dry run: a server that terminates TLS itself says so in readiness, sends HSTS, marks the session cookie Secure and serves wss', { skip: SKIP }, async t => {
  const f = await fixture(t, 'tls');
  assert.match(f.url, /^https:\/\//);
  const health = await f.request(`${f.url}/healthz`);
  assert.equal(health.status, 200);
  assert.match(String(health.headers['strict-transport-security']), /max-age=\d{7,}/, 'every response carries HSTS');
  const https1 = (await f.readiness()).find(c => c.id === 'https');
  assert.equal(https1?.status, 'ok'); assert.match(https1!.detail, /over HTTPS/);

  const signedIn = await f.login();
  assert.equal(signedIn.status, 200, signedIn.body);
  const cookie = String(signedIn.headers['set-cookie']);
  assert.match(cookie, /; Secure/); assert.match(cookie, /HttpOnly/); assert.match(cookie, /SameSite=Lax/);

  const ws = await f.events('wss');
  const hello = await new Promise<{ type: string }>(r => { ws.on('message', (m: string) => r(JSON.parse(m))); });
  assert.equal(hello.type, 'server:hello', 'the live stream opens over wss');

  // The certificate is only trusted because this test said so: a client that does not know it is refused.
  const stranger = await new Promise<string>(r => { const q = https.request(`${f.url}/healthz`, { ca: [], agent: new https.Agent({ ca: undefined }), timeout: 3000 }, () => r('connected')); q.on('error', e => r((e as NodeJS.ErrnoException).code ?? e.message)); q.end(); });
  assert.match(stranger, /DEPTH_ZERO_SELF_SIGNED_CERT|SELF_SIGNED|UNABLE_TO_VERIFY|CERT/, 'a client without the certificate does not connect');
});

// Spec: MUS-SPEC-13-1286B (docs/spec/clauses/13-muster-server.md#mus-spec-13-1286b)
test('Simulated HTTPS dry run: plain http to the TLS port is refused and leaks no session, and plain ws is refused too', { skip: SKIP }, async t => {
  const f = await fixture(t, 'tls');
  const plain = `http://127.0.0.1:${f.port}`;
  const outcome = await f.request(`${plain}/healthz`).then(r => `status ${r.status}`, e => `error ${(e as NodeJS.ErrnoException).code ?? (e as Error).message}`);
  assert.doesNotMatch(outcome, /status 2\d\d/, `a plain request is not served (${outcome})`);
  const signIn = await f.request(`${plain}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json', origin: plain }, body: JSON.stringify(OWNER) })
    .then(r => r, () => null);
  assert.ok(!signIn || (signIn.status >= 400 && !signIn.headers['set-cookie']), 'a password sent in clear text gets no session');
  await assert.rejects(f.events('ws'), 'plain ws to the TLS port never upgrades');
  assert.equal((await f.request(`${f.url}/healthz`)).status, 200, 'the server is still serving over HTTPS afterwards');
});

// Spec: MUS-SPEC-13-1286C (docs/spec/clauses/13-muster-server.md#mus-spec-13-1286c)
test('Simulated HTTPS dry run: without TLS there is no HSTS and no Secure cookie, readiness warns, and a proxy header is trusted only when the operator said so', { skip: SKIP }, async t => {
  const plain = await fixture(t, 'plain');
  assert.equal((await plain.request(`${plain.url}/healthz`)).headers['strict-transport-security'], undefined);
  const spoofed = await plain.request(`${plain.url}/healthz`, { headers: { 'x-forwarded-proto': 'https' } });
  assert.equal(spoofed.headers['strict-transport-security'], undefined, 'a forwarded-proto header nobody trusts changes nothing');
  const cookie = String((await plain.login({ 'x-forwarded-proto': 'https' })).headers['set-cookie']);
  assert.doesNotMatch(cookie, /Secure/, 'and the cookie is not marked Secure on a plain connection');
  const check = (await plain.readiness()).find(c => c.id === 'https');
  assert.equal(check?.status, 'warn'); assert.match(check!.detail, /No public HTTPS address/);

  const behind = await fixture(t, 'proxy');
  assert.equal((await behind.request(`${behind.url}/healthz`)).headers['strict-transport-security'], undefined, 'a direct plain request to a proxied server gets no HSTS');
  const viaProxy = await behind.request(`${behind.url}/healthz`, { headers: { 'x-forwarded-proto': 'https' } });
  assert.match(String(viaProxy.headers['strict-transport-security']), /max-age=/, 'a request the proxy says was HTTPS gets HSTS');
  const proxied = String((await behind.login({ 'x-forwarded-proto': 'https' })).headers['set-cookie']);
  assert.match(proxied, /; Secure/, 'and a Secure cookie');
});

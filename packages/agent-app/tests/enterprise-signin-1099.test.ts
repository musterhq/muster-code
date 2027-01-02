import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer, request as httpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  ManagedSession,
  SignInError,
  discoveryTimeout,
  listen,
  siteOrigin,
  type Transport,
} from '../src/main/enterprise/session.ts';

const discovered = { message: { version: 1, client_id: 'test-client', site_id: 'site-001' } };
const failure = (status: number) => Object.assign(new Error('upstream'), { status });
const timeout = () => Object.assign(new Error('slow'), { name: 'TimeoutError' });

function get(port: number, path: string) {
  return new Promise<number>((resolve, reject) => {
    const req = httpRequest({ host: '127.0.0.1', port, path, method: 'GET' }, (res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    });
    req.on('error', reject);
    req.end();
  });
}
async function freePort() {
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const { port } = probe.address() as AddressInfo;
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

// Spec: MUS-SPEC-13-1099E (docs/spec/clauses/13-muster-server.md#mus-spec-13-1099e)
test('discovery uses a short timeout, retries one transient read and names the selected origin', async () => {
  const seen: { url: string; init: RequestInit }[] = [];
  const replies: unknown[] = [failure(522), discovered];
  const flaky = new ManagedSession((async (url, init) => {
    seen.push({ url, init });
    const next = replies.shift();
    if (next instanceof Error) throw next;
    return next;
  }) as Transport);
  const start = await flaky.begin('north.example');
  assert.equal(start.origin, 'https://north.example');
  assert.equal(seen.length, 2);
  for (const { url, init } of seen) {
    assert.equal(url, 'https://north.example/api/method/muster_enterprise.api.discover');
    assert.equal(init.method, 'GET');
    assert.ok(init.signal instanceof AbortSignal);
  }
  assert.ok(discoveryTimeout > 0 && discoveryTimeout <= 10000);

  let attempts = 0;
  const down = new ManagedSession((async () => {
    attempts++;
    throw timeout();
  }) as Transport);
  const error = await down.begin('north.example').catch((e: unknown) => e);
  assert.ok(error instanceof SignInError);
  assert.equal(error.problem, 'unreachable');
  assert.match(error.message, /https:\/\/north\.example/);
  assert.equal(attempts, 2);

  let refused = 0;
  const missing = new ManagedSession((async () => {
    refused++;
    throw failure(404);
  }) as Transport);
  const absent = await missing.begin('north.example').catch((e: unknown) => e);
  assert.ok(absent instanceof SignInError);
  assert.equal(absent.problem, 'incompatible');
  assert.equal(refused, 1);

  const address = await missing.begin('http://north.example').catch((e: unknown) => e);
  assert.ok(address instanceof SignInError);
  assert.equal(address.problem, 'address');
  assert.equal(refused, 1);
  assert.equal(siteOrigin('http://127.0.0.1:8000'), 'http://127.0.0.1:8000');
  assert.throws(() => siteOrigin('https://north.example/?redirect_uri=https://evil.example'));
});

// Spec: MUS-SPEC-13-1099F (docs/spec/clauses/13-muster-server.md#mus-spec-13-1099f)
test('a busy callback port is reported and a pending sign-in can be reopened only while valid', async () => {
  const session = new ManagedSession((async (url) => {
    if (url.endsWith('discover')) return discovered;
    return {};
  }) as Transport);
  const start = await session.begin('north.example');
  assert.deepEqual(session.pendingSignIn(), { url: start.url, origin: 'https://north.example' });
  const authorize = new URL(start.url);
  assert.equal(authorize.searchParams.get('redirect_uri'), 'http://127.0.0.1:41879/muster/callback');
  assert.equal(authorize.searchParams.get('code_challenge_method'), 'S256');
  const state = authorize.searchParams.get('state')!;

  const blocker = createServer();
  await new Promise<void>((resolve) => blocker.listen(0, '127.0.0.1', resolve));
  const busy = (blocker.address() as AddressInfo).port;
  const error = await listen(session, start.url, new AbortController().signal, busy).catch((e: unknown) => e);
  await new Promise((resolve) => blocker.close(resolve));
  assert.ok(error instanceof SignInError);
  assert.equal(error.problem, 'port');
  assert.match(error.message, new RegExp(String(busy)));
  assert.doesNotMatch(error.message, /state|code_challenge|authorize|client_id/);
  assert.equal(session.pendingSignIn(), undefined);

  const again = await session.begin('north.example');
  const againState = new URL(again.url).searchParams.get('state')!;
  assert.notEqual(againState, state);
  const port = await freePort();
  const stop = new AbortController();
  const { done } = await listen(session, again.url, stop.signal, port);
  assert.equal(await get(port, '/muster/callback?state=wrong&code=x'), 400);
  assert.ok(session.pendingSignIn());
  stop.abort();
  const ended = await done.catch((e: unknown) => e);
  assert.ok(ended instanceof SignInError);
  assert.equal(session.pendingSignIn(), undefined);
});

// Spec: MUS-SPEC-13-1099G (docs/spec/clauses/13-muster-server.md#mus-spec-13-1099g)
test('the sign-in screen offers a user-initiated reopen, shows the origin and never logs sign-in URLs', () => {
  const main = readFileSync(new URL('../src/main/enterprise/entry.ts', import.meta.url), 'utf8');
  const session = readFileSync(new URL('../src/main/enterprise/session.ts', import.meta.url), 'utf8');
  const screen = readFileSync(new URL('../src/enterprise/entry.tsx', import.meta.url), 'utf8');
  for (const source of [main, session]) assert.doesNotMatch(source, /console\.|\blog\(/);
  assert.match(main, /op === 'reopen'/);
  assert.match(main, /pendingSignIn\(\)/);
  // Sign-in, connect, and a merge approval card's pull request link, which opens only a plain GitHub pull request URL.
  assert.equal(main.match(/shell\.openExternal\(/g)?.length, 3);
  assert.match(main, /op === 'openPullRequest'[\s\S]{0,260}github\\\.com[\s\S]{0,120}\\\/pull\\\/\\d\{1,9\}\$\/\.test\(url\)\) throw/);
  assert.doesNotMatch(main, /setInterval|setTimeout\([^)]*openExternal/);
  assert.match(screen, /Open sign-in page again/);
  assert.match(screen, /onClick=\{\(\) => void reopen\(\)\}/);
  assert.equal(screen.match(/run\('reopen'\)/g)?.length, 1);
  assert.match(screen, /<strong>\{origin\}<\/strong>/);
  assert.doesNotMatch(screen, /redirect_uri|code_challenge|start\.url/);
});

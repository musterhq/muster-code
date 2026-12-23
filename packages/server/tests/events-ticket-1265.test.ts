import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { test, type TestContext } from 'node:test';
import { defaultConfig, writeConfig, paths } from '../src/config.ts';
import { EventsTickets } from '../src/net/events-ticket.ts';
import { connectWebSocket, type WsConnection } from '../src/net/ws.ts';
import { MusterServer } from '../src/server.ts';
import type { UserRecord } from '../src/store/types.ts';

const at = '2026-01-01T00:00:00.000Z';
const person = (id: string, role: UserRecord['role']): UserRecord => ({ id, username: id, displayName: id, email: null, passwordHash: null, role, status: 'active', authProvider: 'local', createdAt: at, updatedAt: at, lastLoginAt: null });

/** A real server on a loopback port with the real upgrade handler; the ticket clock is injected. */
async function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'muster-ticket-'));
  const runtimeDir = join(dir, 'bundle'), rendererDir = join(dir, 'renderer');
  mkdirSync(runtimeDir); mkdirSync(rendererDir);
  writeFileSync(join(rendererDir, 'index.html'), '<html><title>Muster Agent</title><script type="module"></script></html>');
  writeFileSync(join(runtimeDir, 'service.cjs'), `exports.createAgentService = () => ({ async invoke(command) { return command === 'app.snapshot' ? { version: 1, folders: [], projects: [], chats: [] } : null; }, async dispose() {} });`);
  process.env.MUSTER_SERVER_RENDERER_DIR = rendererDir; process.env.MUSTER_SERVER_WEB_DIR = join(import.meta.dirname, '..', 'web');
  const port = await new Promise<number>(r => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as { port: number }).port; s.close(() => r(p)); }); });
  const config = { ...defaultConfig(), port };
  const seed = new MusterServer({ dataDir: dir, config, noRuntime: true, log: () => undefined });
  writeConfig(paths(dir), config);
  await seed.open(true);
  const owner = person('owner', 'owner'), phone = person('phone', 'member');
  await seed.store.createUser(owner); await seed.store.createUser(phone);
  const tokens = {
    phone: await seed.accounts.createToken(phone, { name: 'phone' }),
    doomed: await seed.accounts.createToken(phone, { name: 'doomed' }),
  };
  await seed.store.close();
  let now = 1_000_000;
  const server = new MusterServer({ dataDir: dir, config, runtimeDir, log: () => undefined, eventsTicketClock: () => now });
  const open: WsConnection[] = [];
  t.after(async () => { for (const c of open) c.close(); await server.stop(); rmSync(dir, { recursive: true, force: true }); delete process.env.MUSTER_SERVER_RENDERER_DIR; delete process.env.MUSTER_SERVER_WEB_DIR; });
  const url = await server.start();
  const rpc = (command: string, bearer: string | null, input: object = {}) => fetch(`${url}/rpc`, { method: 'POST', headers: { 'content-type': 'application/json', ...(bearer ? { authorization: `Bearer ${bearer}` } : {}) }, body: JSON.stringify({ command, input }) });
  const mint = async (bearer: string) => { const r = await rpc('server.events.ticket', bearer); const b = await r.json() as { ok: boolean; value?: { ticket: string; expiresInSeconds: number } }; assert.equal(r.status, 200); return b.value!; };
  const connect = async (query: string, headers: Record<string, string> = {}) => {
    const got: Array<Record<string, any>> = [];
    const ws = await connectWebSocket(`${url.replace('http', 'ws')}/events${query}`, { headers });
    ws.on('message', (m: string) => got.push(JSON.parse(m)));
    open.push(ws);
    return { ws, got };
  };
  const until = async (fn: () => boolean) => { for (let i = 0; i < 100 && !fn(); i++) await new Promise(r => setTimeout(r, 20)); assert.ok(fn(), 'timed out'); };
  return { server, url, tokens, phone, owner, rpc, mint, connect, until, advance: (ms: number) => { now += ms; } };
}

// Spec: MUS-SPEC-13-1265A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1265a)
test('a ticket opens exactly one events connection', async t => {
  const f = await fixture(t);
  const { ticket, expiresInSeconds } = await f.mint(f.tokens.phone.token);
  assert.ok(expiresInSeconds > 0 && expiresInSeconds <= 30, 'a ticket lasts seconds, not days');
  assert.ok(!ticket.includes(f.tokens.phone.token), 'the ticket is not the token');
  const { got } = await f.connect(`?ticket=${encodeURIComponent(ticket)}`);          // no Authorization header, no cookie
  await f.until(() => got.some(m => m.type === 'server:hello'));
  assert.equal(got.find(m => m.type === 'server:hello')!.user.id, 'phone');
  await assert.rejects(f.connect(`?ticket=${encodeURIComponent(ticket)}`), /HTTP 401/, 'the same ticket cannot be replayed');
  const second = await f.mint(f.tokens.phone.token);
  assert.notEqual(second.ticket, ticket, 'every request gets its own ticket');
});

// Spec: MUS-SPEC-13-1265B (docs/spec/clauses/13-muster-server.md#mus-spec-13-1265b)
test('an expired, revoked or foreign-origin ticket is refused and a ticket is no credential', async t => {
  const f = await fixture(t);
  const q = (ticket: string) => `?ticket=${encodeURIComponent(ticket)}`;
  // Expired: the clock moves past the 30 seconds.
  const stale = await f.mint(f.tokens.phone.token);
  f.advance(31_000);
  await assert.rejects(f.connect(q(stale.ticket)), /HTTP 401/);
  // Revoked: the token behind a ticket is gone before the ticket is used.
  const doomed = await f.mint(f.tokens.doomed.token);
  await f.server.accounts.revokeToken(f.owner, f.tokens.doomed.record.id);
  await assert.rejects(f.connect(q(doomed.ticket)), /HTTP 401/);
  // A foreign origin is refused, and the attempt spends the ticket.
  const foreign = await f.mint(f.tokens.phone.token);
  await assert.rejects(f.connect(q(foreign.ticket), { Origin: 'https://evil.example' }), /HTTP 403/);
  await assert.rejects(f.connect(q(foreign.ticket)), /HTTP 401/);
  // The server's own origin is fine.
  const home = await f.mint(f.tokens.phone.token);
  const { got } = await f.connect(q(home.ticket), { Origin: f.url });
  await f.until(() => got.length > 0);
  // A ticket is no credential anywhere else.
  const loose = await f.mint(f.tokens.phone.token);
  assert.equal((await f.rpc('server.me', loose.ticket)).status, 401);
  assert.equal((await fetch(`${f.url}/rpc?ticket=${encodeURIComponent(loose.ticket)}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ command: 'server.me', input: {} }) })).status, 401);
  await assert.rejects(f.connect(`?ticket=${encodeURIComponent(loose.ticket)}x`), /HTTP 401/);
  // A token in the address is not accepted either.
  await assert.rejects(f.connect(`?token=${encodeURIComponent(f.tokens.phone.token)}`), /HTTP 401/);
  // Nobody can mint without a credential, and a worker credential cannot mint (checked at the store, where the rule lives).
  assert.equal((await f.rpc('server.events.ticket', null)).status, 401);
  const store = new EventsTickets();
  assert.equal(store.mint({ user: f.phone, via: 'worker', worker: { id: 'w' } }), null);
  assert.equal(store.size, 0);
});

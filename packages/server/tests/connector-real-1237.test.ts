import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { AuditLog } from '../src/audit.ts';
import { Accounts } from '../src/auth/accounts.ts';
import { CONNECTOR_TYPES } from '../src/connectors/catalog.ts';
import { MattermostAdapter } from '../src/connectors/mattermost.ts';
import { ConnectorRegistry, type TurnRunner } from '../src/connectors/registry.ts';
import type { AdapterContext, InboundMessage, OutboundMessage } from '../src/connectors/types.ts';
import { acceptUpgrade, type WsConnection } from '../src/net/ws.ts';
import { createSecretBox, ServerSecrets } from '../src/secret-box.ts';
import { SqliteServerStore } from '../src/store/sqlite.ts';
import type { ConnectorRecord } from '../src/store/types.ts';

// These two cases come from driving the hosted wake path against a real Mattermost server (REPORT in the handoff evidence, 16-real-mm):
// the fakes in connector-hardening-1233 passed while the real platform showed both behaviours.

async function harness() {
  const store = new SqliteServerStore(':memory:'); const audit = new AuditLog(store);
  const owner = await new Accounts(store, audit).initOwner({ username: 'olivia', password: 'correct horse battery' });
  const secrets = new ServerSecrets(store, createSecretBox(randomBytes(32)));
  const sent: OutboundMessage[] = [];
  CONNECTOR_TYPES.fake = { type: 'fake', label: 'Fake', status: 'available', modes: ['socket'], secrets: () => ['botToken'], configKeys: ['defaultProjectId'],
    create: ctx => ({ start: async () => ctx.health('ok'), stop: async () => undefined, test: async () => ({ ok: true, detail: 'ok', latencyMs: 1 }), send: async m => { sent.push(m); } }) };
  const turns: string[] = []; let n = 0;
  const runner: TurnRunner = {
    reply: async i => { turns.push(i.text); return { chatId: i.chatId ?? `chat-${++n}`, runId: `run-${n}` }; },
    task: async i => { turns.push(i.text); return { chatId: `task-${++n}`, runId: `run-${n}`, taskId: `t-${n}` }; },
    wait: async () => ({ ok: true, text: 'Done.' }), projectExists: async () => true, chatProject: async () => 'p-general',
  };
  const registry = new ConnectorRegistry({ store, secrets, audit, runner, publicUrl: () => null, log: () => undefined });
  const c = await registry.add(owner, { type: 'fake', name: 'chat', secrets: { botToken: 'fixture' }, config: { defaultProjectId: 'p-general' } });
  await registry.link(owner, c.id, 'U1', owner.id);
  return { registry, c, sent, turns, store };
}

// Spec: MUS-SPEC-14-1237A (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1237a)
test('a flood spread over many threads gets one rate-limit notice for the sender, not one per thread', async t => {
  const h = await harness(); t.after(() => h.registry.stopAll());
  // On Mattermost every new top-level post is its own thread, so a flood is many conversations, not one.
  for (let i = 0; i < 20; i++) await h.registry.inbound(h.c.id, { connectorId: h.c.id, messageId: `p${i}`, externalUserId: 'U1', userName: 'Ana', text: `flood ${i}`,
    conversation: { kind: 'channel', id: 'C1', name: '~support', threadId: `p${i}` }, mentioned: true, guest: false, audience: { members: 6, guests: 0 } });
  assert.equal(h.turns.length, 8, 'the burst allowance is the only thing that ran');
  const notices = h.sent.filter(s => /too fast/.test(s.text));
  assert.equal(notices.length, 1, `one notice for one sender, got ${notices.length}`);
  const limited = (await h.store.connectorEvents(h.c.id, 200)).filter(e => e.status === 'rate-limited');
  assert.equal(limited.length, 1, 'and one event; the rest only add to the count');
  // Negative: a second sender flooding is told separately.
  await h.registry.link((await h.store.userById((await h.store.listUsers())[0]!.id))!, h.c.id, 'U2', (await h.store.listUsers())[0]!.id);
  for (let i = 0; i < 12; i++) await h.registry.inbound(h.c.id, { connectorId: h.c.id, messageId: `q${i}`, externalUserId: 'U2', userName: 'Ben', text: `flood ${i}`,
    conversation: { kind: 'channel', id: 'C1', name: '~support', threadId: `q${i}` }, mentioned: true, guest: false, audience: { members: 6, guests: 0 } });
  assert.equal(h.sent.filter(s => /too fast/.test(s.text)).length, 2, 'each sender gets their own notice');
});

/** A fake Mattermost with the shapes captured from the real server: a hello frame, `posted` frames with a JSON-string post, and REST reads. */
async function fakeMattermost() {
  const botId = 'botid'; const posts: Array<{ id: string; create_at: number; update_at: number; user_id: string; channel_id: string; root_id: string; message: string; type: string; props: Record<string, unknown> }> = [];
  const sockets = new Set<WsConnection>(); const counts = { upgrades: 0, since: 0 };
  const server = http.createServer((req, res) => {
    const url = new URL(req.url!, 'http://x'); const json = (b: unknown) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(b)); };
    if (url.pathname === '/api/v4/users/me') return json({ id: botId, username: 'muster-bot', is_bot: true });
    if (url.pathname === `/api/v4/users/${botId}/channels`) return json([{ id: 'C1', type: 'O', name: 'support' }]);
    if (url.pathname.startsWith('/api/v4/users/')) return json({ username: 'alice', roles: 'system_user', first_name: '', last_name: '' });
    if (url.pathname === '/api/v4/channels/C1') return json({ name: 'support', display_name: 'support' });
    if (url.pathname === '/api/v4/channels/C1/stats') return json({ member_count: 6, guest_count: 0 });
    if (url.pathname === '/api/v4/channels/C1/posts') {
      counts.since++; const since = Number(url.searchParams.get('since') ?? 0);
      const hit = posts.filter(p => p.update_at >= since);
      return json({ order: hit.map(p => p.id).reverse(), posts: Object.fromEntries(hit.map(p => [p.id, p])) });
    }
    res.statusCode = 404; res.end('{}');
  });
  server.on('upgrade', (req, socket, head) => {
    const ws = acceptUpgrade(req, socket, head); if (!ws) return; counts.upgrades++; sockets.add(ws); ws.on('close', () => sockets.delete(ws));
    ws.on('message', () => { ws.send(JSON.stringify({ status: 'OK', seq_reply: 1 })); ws.send(JSON.stringify({ event: 'hello', data: { connection_id: 'c', server_version: '12', server_hostname: 'h' } })); });
  });
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as AddressInfo).port;
  const add = (over: Partial<(typeof posts)[number]> & { message: string }) => { const at = over.create_at ?? Date.now(); const p = { id: `post${posts.length + 1}`, create_at: at, update_at: at, user_id: 'u-alice', channel_id: 'C1', root_id: '', type: '', props: {}, ...over }; posts.push(p); return p; };
  const frame = (p: (typeof posts)[number]) => JSON.stringify({ event: 'posted', data: { channel_type: 'O', channel_name: 'support', post: JSON.stringify(p), mentions: JSON.stringify([botId]) } });
  const deliver = (p: (typeof posts)[number]) => { for (const s of sockets) s.send(frame(p)); };
  const drop = () => { for (const s of [...sockets]) s.close(1006, 'test drop'); };
  return { url: `http://127.0.0.1:${port}`, add, deliver, drop, counts, close: () => { for (const s of sockets) s.close(1000, 'bye'); server.close(); } };
}

// Spec: MUS-SPEC-14-1237B (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1237b)
test('after a dropped connection the adapter fetches what was posted while it was down, once, newest window only, and not on first connect', async t => {
  const mm = await fakeMattermost(); t.after(() => mm.close());
  const got: InboundMessage[] = []; const health: string[] = [];
  const connector = { id: 'c1', type: 'mattermost', name: 'mm', config: { url: mm.url, pingIntervalMs: 60_000, pongTimeoutMs: 30_000 } } as unknown as ConnectorRecord;
  const ctx: AdapterContext = { connector, publicUrl: null, secret: async () => 'tok', onMessage: m => { got.push(m); }, health: s => { health.push(s); }, log: () => undefined };
  const adapter = new MattermostAdapter(ctx); t.after(() => adapter.stop());
  const until = async (f: () => boolean, ms = 8000) => { const t0 = Date.now(); while (!f() && Date.now() - t0 < ms) await new Promise(r => setTimeout(r, 25)); return f(); };
  mm.add({ message: '@muster-bot posted before this adapter ever connected', create_at: Date.now() - 5000 }); // never replayed: a connector that was off, or not yet on, does not answer old posts later
  await new Promise(r => setTimeout(r, 20));
  await adapter.start();
  assert.ok(await until(() => mm.counts.upgrades === 1 && health.includes('ok')), 'first connection');
  assert.equal(mm.counts.since, 0, 'nothing is fetched on the first connection');
  mm.drop(); // a drop before any frame was seen must still not reach back before the adapter first connected
  assert.ok(await until(() => mm.counts.upgrades === 2, 10_000), 'reconnects once with nothing seen');
  await new Promise(r => setTimeout(r, 400));
  assert.equal(got.length, 0, 'the post from before the first connection is not delivered');
  const live = mm.add({ message: '@muster-bot live message' }); mm.deliver(live);
  assert.ok(await until(() => got.length === 1), 'a live message arrives once');
  mm.drop();
  // Posted while the socket is down: a person, the bot itself, a bot-authored post, an old one, a system post and a message that does not mention the bot.
  const missed = mm.add({ message: '@muster-bot posted while you were away' });
  mm.add({ message: 'my own reply', user_id: 'botid' });
  mm.add({ message: 'joined the channel', type: 'system_join_channel' });
  mm.add({ message: '@muster-bot ancient', create_at: Date.now() - 11 * 60_000 });
  assert.ok(await until(() => mm.counts.upgrades === 3, 10_000), 'the adapter reconnects');
  assert.ok(await until(() => got.some(m => m.messageId === missed.id)), 'the missed message is delivered after the reconnect');
  await new Promise(r => setTimeout(r, 300));
  assert.deepEqual(got.map(m => m.messageId), [live.id, missed.id], 'each exactly once; own, system and too-old posts and the already-seen live post are skipped');
  assert.equal(got[1]!.mentioned, true); assert.equal(got[1]!.conversation.id, 'C1'); assert.equal(got[1]!.conversation.threadId, missed.id);
  // A second drop with nothing new delivers nothing again.
  mm.drop(); assert.ok(await until(() => mm.counts.upgrades === 4, 10_000));
  await new Promise(r => setTimeout(r, 400));
  assert.equal(got.length, 2, 'a reconnect with nothing new replays nothing');
});

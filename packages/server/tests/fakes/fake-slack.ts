/**
 * A fake Slack on a loopback port: the Web API methods the adapter uses, a Socket Mode WebSocket, and a signer for Events API requests.
 * SIMULATED: it speaks Slack's documented shapes and checks tokens and signatures the way Slack's clients expect, but it is not Slack.
 * Nothing here leaves the machine.
 */
import { createHmac, randomUUID } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { acceptUpgrade, type WsConnection } from '../../src/net/ws.ts';

export interface FakeSlackOptions {
  botToken: string; appToken: string; signingSecret: string;
  users?: Record<string, { name: string; guest?: boolean }>;
  channels?: Record<string, { name: string; members: number }>;
}
export interface PostedMessage { channel: string; text: string; thread_ts?: string }

export async function fakeSlack(o: FakeSlackOptions) {
  const users = o.users ?? {}, channels = o.channels ?? {};
  const posted: PostedMessage[] = [];
  /** Every Authorization header value and every request path the adapter sent: tests scan the server's own logs for these. */
  const seenTokens = new Set<string>();
  const calls: string[] = [];
  const sockets = new Set<WsConnection>();
  const acks: string[] = [];
  const counts = { upgrades: 0 };
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', c => { raw += c; });
    req.on('end', () => {
      const method = (req.url ?? '').replace(/^\/api\//, '').split('?')[0]!;
      const bearer = String(req.headers.authorization ?? '').replace(/^Bearer /, '');
      if (bearer) seenTokens.add(bearer);
      calls.push(method);
      const body = raw ? JSON.parse(raw) as Record<string, any> : {};
      const out = (b: unknown) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(b)); };
      if (method === 'apps.connections.open') return bearer === o.appToken ? out({ ok: true, url: `ws://127.0.0.1:${(server.address() as AddressInfo).port}/link` }) : out({ ok: false, error: 'invalid_auth' });
      if (bearer !== o.botToken) return out({ ok: false, error: 'invalid_auth' });
      if (method === 'auth.test') return out({ ok: true, user_id: 'UBOT', bot_id: 'BBOT', user: 'muster', team: 'Fake Team' });
      if (method === 'users.info') { const u = users[body.user]; return u ? out({ ok: true, user: { name: u.name, real_name: u.name, is_restricted: !!u.guest } }) : out({ ok: false, error: 'user_not_found' }); }
      if (method === 'conversations.info') { const c = channels[body.channel]; return c ? out({ ok: true, channel: { name: c.name, num_members: c.members } }) : out({ ok: false, error: 'channel_not_found' }); }
      if (method === 'chat.postMessage') { posted.push({ channel: body.channel, text: body.text, ...(body.thread_ts ? { thread_ts: body.thread_ts } : {}) }); return out({ ok: true, ts: String(Date.now() / 1000) }); }
      out({ ok: false, error: 'unknown_method' });
    });
  });
  server.on('upgrade', (req, socket, head) => {
    const ws = acceptUpgrade(req, socket, head); if (!ws) return;
    counts.upgrades++; sockets.add(ws); ws.on('close', () => sockets.delete(ws));
    ws.on('message', (m: string) => { try { const a = JSON.parse(m) as { envelope_id?: string }; if (a.envelope_id) acks.push(a.envelope_id); } catch { /* not an ack */ } });
    ws.send(JSON.stringify({ type: 'hello', num_connections: 1 }));
  });
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const message = (over: Record<string, unknown> = {}) => ({ type: 'message', channel: 'C1', channel_type: 'channel', user: 'U1', text: '<@UBOT> please fix the build', ts: `${Math.floor(Date.now() / 1000)}.${String(Math.floor(Math.random() * 1e6)).padStart(6, '0')}`, ...over });
  /** A signed Events API request, exactly as Slack signs it: v0=HMAC-SHA256(secret, `v0:<timestamp>:<body>`). */
  const signed = (payload: unknown, opts: { secret?: string; timestamp?: number } = {}) => {
    const body = JSON.stringify(payload), ts = String(opts.timestamp ?? Math.floor(Date.now() / 1000));
    const sig = `v0=${createHmac('sha256', opts.secret ?? o.signingSecret).update(`v0:${ts}:${body}`).digest('hex')}`;
    return { headers: { 'x-slack-request-timestamp': ts, 'x-slack-signature': sig, 'content-type': 'application/json' } as Record<string, string>, body };
  };
  const eventCallback = (event: Record<string, unknown>) => ({ type: 'event_callback', event_id: `Ev${randomUUID().slice(0, 8)}`, event });
  const push = (event: Record<string, unknown>) => { const id = randomUUID(); for (const s of sockets) s.send(JSON.stringify({ envelope_id: id, type: 'events_api', payload: { event } })); return id; };
  const disconnect = () => { for (const s of sockets) s.send(JSON.stringify({ type: 'disconnect', reason: 'refresh_requested' })); };
  return { base, posted, seenTokens, calls, acks, counts, message, signed, eventCallback, push, disconnect, connected: () => sockets.size,
    close: () => { for (const s of sockets) s.close(1000, 'bye'); server.closeAllConnections(); server.close(); } };
}
export type FakeSlack = Awaited<ReturnType<typeof fakeSlack>>;

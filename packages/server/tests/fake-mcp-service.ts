import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { TestContext } from 'node:test';

const body = (req: IncomingMessage) => new Promise<string>(done => { let text = ''; req.on('data', c => { text += c; }); req.on('end', () => done(text)); });

/** One local service that is both the OAuth issuer and the MCP server. Tokens name their owner, so a wrong token is visible. */
export async function fakeService(t: TestContext, options: { expiresIn?: number; extraTools?: Array<{ name: string; annotations?: Record<string, unknown> }> } = {}) {
  const controls: { refresh: 'ok' | 'server-error' | 'invalid_grant'; hold: Promise<void> | null; sawAuth: string[] } = { refresh: 'ok', hold: null, sawAuth: [] };
  const log: Array<{ user: string; tool: string }> = [], revoked = new Set<string>(), tokens = new Map<string, string>(), refreshes: string[] = [];
  let base = '', serial = 0, release: () => void = () => {}, started: () => void = () => {};
  const gate = { wait: () => new Promise<void>(r => { release = r; started(); }), onStart: () => new Promise<void>(r => { started = r; }) };
  const server: Server = createServer(async (req, res) => {
    const url = new URL(req.url!, base), send = (status: number, value: unknown) => { res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(value)); };
    if (url.pathname.startsWith('/.well-known/oauth-protected-resource')) return send(200, { resource: `${base}/mcp`, authorization_servers: [base] });
    if (url.pathname.startsWith('/.well-known/oauth-authorization-server')) return send(200, { issuer: base, authorization_endpoint: `${base}/authorize`, token_endpoint: `${base}/token`, registration_endpoint: `${base}/register`, revocation_endpoint: `${base}/revoke`, code_challenge_methods_supported: ['S256'] });
    if (url.pathname === '/register') { await body(req); return send(201, { client_id: `client-${++serial}` }); }
    if (url.pathname === '/token') {
      const form = new URLSearchParams(await body(req));
      if (form.get('resource') !== `${base}/mcp`) return send(400, { error: 'invalid_target' });
      if (form.get('grant_type') === 'authorization_code') {
        if (controls.hold) await controls.hold;
        const user = String(form.get('code')).replace('code-', ''), access = `at-${user}-${++serial}`;
        tokens.set(access, user); return send(200, { access_token: access, token_type: 'bearer', refresh_token: `rt-${user}-${serial}`, expires_in: options.expiresIn ?? 600 });
      }
      const refresh = String(form.get('refresh_token')); refreshes.push(refresh);
      if (controls.refresh === 'server-error') return send(500, { error: 'temporarily_unavailable' });
      if (controls.refresh === 'invalid_grant') return send(400, { error: 'invalid_grant' });
      if (revoked.has(refresh)) return send(400, { error: 'invalid_grant' });
      const user = refresh.split('-')[1]!, access = `at-${user}-${++serial}`;
      tokens.set(access, user); return send(200, { access_token: access, token_type: 'bearer', expires_in: options.expiresIn ?? 600 });
    }
    if (url.pathname === '/revoke') { revoked.add(new URLSearchParams(await body(req)).get('token')!); return send(200, {}); }
    if (url.pathname !== '/mcp') return send(404, {});
    if (req.method === 'DELETE') return void res.writeHead(200).end();
    const token = String(req.headers.authorization ?? '').replace(/^Bearer /, ''), user = tokens.get(token);
    controls.sawAuth.push(token);
    if (!user || revoked.has(token)) return send(401, { error: 'unauthorized' });
    const message = JSON.parse(await body(req)) as { id?: number; method: string; params?: { name?: string } };
    if (message.id === undefined) return void res.writeHead(202).end();
    const reply = (result: unknown) => send(200, { jsonrpc: '2.0', id: message.id, result });
    if (message.method === 'initialize') return reply({ protocolVersion: '2025-06-18', capabilities: {}, serverInfo: { name: 'fake', version: '1' } });
    if (message.method === 'tools/list') return reply({ tools: [{ name: 'whoami', inputSchema: { type: 'object' } }, { name: 'slow', inputSchema: { type: 'object' } }, ...(options.extraTools ?? []).map(t => ({ ...t, inputSchema: { type: 'object' } }))] });
    log.push({ user, tool: String(message.params?.name) });
    if (message.params?.name === 'slow') await gate.wait();
    return reply({ content: [{ type: 'text', text: `private:${user}` }] });
  });
  await new Promise<void>(ok => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  t.after(() => { server.closeAllConnections(); server.close(); });
  return { url: `${base}/mcp`, controls, log, revoked, tokens, refreshes, gate, release: () => release() };
}

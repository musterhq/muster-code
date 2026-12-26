/**
 * A fake OAuth issuer + MCP resource server on one loopback port, strict where the older `fake-mcp-service.ts` is lenient:
 * authorization-code + PKCE (S256) checked against the challenge, single-use and expiring codes (a replayed code revokes what it issued),
 * redirect_uri/client/resource binding, refresh-token rotation with reuse detection (a replayed old refresh token revokes the whole family),
 * a revocation endpoint, scope downgrade on refresh, and an MCP endpoint that enforces the access token's expiry, revocation and scope.
 * SIMULATED: it follows RFC 6749/7636/7009/9207 and OAuth 2.1 practice as this repo's client expects them, but it is not a real identity
 * provider (no consent screens, no tenant rules, no clock skew, no rate limits). Nothing here leaves the machine.
 */
import { createHash, randomBytes } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

export interface TokenRequest { grant_type: string; fields: Record<string, string>; outcome: string }
interface Code { challenge: string; redirect: string; client: string; resource: string; scope: string; user: string; at: number; used: boolean; family: string }
interface Token { family: string; user: string; scope: string; expires: number; revoked: boolean }

export async function fakeOAuthProvider(o: { codeTtlMs?: number; accessTtlMs?: number; clock?: () => number; scopes?: string[] } = {}) {
  let clockNow = Date.now();
  const clock = o.clock ?? (() => clockNow);
  const codeTtl = o.codeTtlMs ?? 60_000, accessTtl = o.accessTtlMs ?? 600_000;
  const controls = { user: 'ana', deny: false, iss: undefined as string | null | undefined, downgradeTo: undefined as string | undefined, tokenStatus: 0 };
  const clients = new Map<string, string[]>(), codes = new Map<string, Code>(), access = new Map<string, Token>(), refresh = new Map<string, Token & { used: boolean }>(), families = new Set<string>();
  const tokenRequests: TokenRequest[] = [], authorizeRequests: Array<Record<string, string>> = [], mcpCalls: Array<{ user: string; tool: string; scope: string }> = [], revocations: string[] = [];
  let base = '';
  const rand = (n = 12) => randomBytes(n).toString('base64url');
  const body = (req: http.IncomingMessage) => new Promise<string>(done => { let t = ''; req.on('data', c => { t += c; }); req.on('end', () => done(t)); });

  const issue = (family: string, user: string, scope: string, withRefresh: boolean) => {
    const a = `at-${rand()}`, r = `rt-${rand()}`;
    access.set(a, { family, user, scope, expires: clock() + accessTtl, revoked: false });
    if (withRefresh) refresh.set(r, { family, user, scope, expires: Infinity, revoked: false, used: false });
    return { access_token: a, token_type: 'Bearer', expires_in: Math.round(accessTtl / 1000), scope, ...(withRefresh ? { refresh_token: r } : {}) };
  };
  const killFamily = (family: string) => { families.add(family); for (const t of [...access.values(), ...refresh.values()]) if (t.family === family) t.revoked = true; };

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url!, base);
    const send = (status: number, value: unknown, headers: Record<string, string> = {}) => { res.writeHead(status, { 'content-type': 'application/json', ...headers }).end(JSON.stringify(value)); };
    if (url.pathname.startsWith('/.well-known/oauth-protected-resource')) return send(200, { resource: `${base}/mcp`, authorization_servers: [base], scopes_supported: o.scopes ?? ['read', 'write'] });
    if (url.pathname.startsWith('/.well-known/oauth-authorization-server')) return send(200, { issuer: base, authorization_endpoint: `${base}/authorize`, token_endpoint: `${base}/token`, registration_endpoint: `${base}/register`, revocation_endpoint: `${base}/revoke`, code_challenge_methods_supported: ['S256'], authorization_response_iss_parameter_supported: true });
    if (url.pathname === '/register') { const b = JSON.parse(await body(req)) as { redirect_uris?: string[] }; const id = `client-${rand(6)}`; clients.set(id, b.redirect_uris ?? []); return send(201, { client_id: id }); }
    if (url.pathname === '/authorize') {
      const q = Object.fromEntries(url.searchParams) as Record<string, string>;
      authorizeRequests.push(q);
      const redirects = clients.get(q.client_id ?? '');
      // An issuer must not redirect to an unregistered URI: it answers the browser directly.
      if (!redirects || !redirects.includes(q.redirect_uri ?? '')) return send(400, { error: 'invalid_request' });
      const back = new URL(q.redirect_uri!);
      if (q.state) back.searchParams.set('state', q.state);
      if (controls.iss !== null) back.searchParams.set('iss', controls.iss ?? base);
      if (q.response_type !== 'code' || q.code_challenge_method !== 'S256' || !q.code_challenge) { back.searchParams.set('error', 'invalid_request'); return void res.writeHead(302, { location: back.href }).end(); }
      if (controls.deny) { back.searchParams.set('error', 'access_denied'); return void res.writeHead(302, { location: back.href }).end(); }
      const code = `code-${rand()}`;
      codes.set(code, { challenge: q.code_challenge, redirect: q.redirect_uri!, client: q.client_id!, resource: q.resource ?? '', scope: q.scope ?? '', user: controls.user, at: clock(), used: false, family: `fam-${rand(6)}` });
      back.searchParams.set('code', code);
      return void res.writeHead(302, { location: back.href }).end();
    }
    if (url.pathname === '/token') {
      const form = Object.fromEntries(new URLSearchParams(await body(req))) as Record<string, string>;
      const log = (outcome: string) => tokenRequests.push({ grant_type: form.grant_type ?? '', fields: Object.fromEntries(Object.entries(form).filter(([k]) => !/^(code|refresh_token|code_verifier)$/.test(k))), outcome });
      const fail = (error: string, outcome = error, status = 400) => { log(outcome); return send(status, { error }); };
      if (controls.tokenStatus) { log(`http-${controls.tokenStatus}`); return send(controls.tokenStatus, { error: 'temporarily_unavailable' }); }
      if (form.resource !== `${base}/mcp`) return fail('invalid_target');
      if (form.grant_type === 'authorization_code') {
        const c = codes.get(form.code ?? '');
        if (!c) return fail('invalid_grant', 'unknown-code');
        if (c.used) { killFamily(c.family); return fail('invalid_grant', 'code-replayed'); }
        c.used = true;
        if (clock() - c.at > codeTtl) return fail('invalid_grant', 'code-expired');
        if (createHash('sha256').update(form.code_verifier ?? '').digest('base64url') !== c.challenge) return fail('invalid_grant', 'pkce-mismatch');
        if (c.client !== form.client_id || c.redirect !== form.redirect_uri) return fail('invalid_grant', 'binding-mismatch');
        if (c.resource && c.resource !== form.resource) return fail('invalid_target');
        log('issued'); return send(200, issue(c.family, c.user, c.scope || (o.scopes ?? ['read', 'write']).join(' '), true));
      }
      if (form.grant_type === 'refresh_token') {
        const r = refresh.get(form.refresh_token ?? '');
        if (!r) return fail('invalid_grant', 'unknown-refresh');
        if (r.used) { killFamily(r.family); return fail('invalid_grant', 'refresh-reuse-detected'); }
        if (r.revoked || families.has(r.family)) return fail('invalid_grant', 'family-revoked');
        r.used = true;
        const scope = controls.downgradeTo ?? r.scope;
        log('rotated'); return send(200, issue(r.family, r.user, scope, true));
      }
      return fail('unsupported_grant_type');
    }
    if (url.pathname === '/revoke') {
      const token = new URLSearchParams(await body(req)).get('token') ?? '';
      revocations.push(token);
      const a = access.get(token), r = refresh.get(token);
      if (a) a.revoked = true;
      if (r) killFamily(r.family);
      return send(200, {});
    }
    if (url.pathname !== '/mcp') return send(404, {});
    if (req.method === 'DELETE') return void res.writeHead(200).end();
    const bearer = String(req.headers.authorization ?? '').replace(/^Bearer /, ''), tok = access.get(bearer);
    if (!tok || tok.revoked || tok.expires <= clock() || families.has(tok.family)) return send(401, { error: 'invalid_token' }, { 'www-authenticate': `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource"` });
    const message = JSON.parse(await body(req)) as { id?: number; method: string; params?: { name?: string } };
    if (message.id === undefined) return void res.writeHead(202).end();
    const reply = (result: unknown) => send(200, { jsonrpc: '2.0', id: message.id, result });
    if (message.method === 'initialize') return reply({ protocolVersion: '2025-06-18', capabilities: {}, serverInfo: { name: 'fake-oauth', version: '1' } });
    const has = (s: string) => tok.scope.split(' ').includes(s);
    if (message.method === 'tools/list') return reply({ tools: [{ name: 'whoami', inputSchema: { type: 'object' } }, ...(has('write') ? [{ name: 'post_note', inputSchema: { type: 'object' } }] : [])] });
    const tool = String(message.params?.name);
    if (tool === 'post_note' && !has('write')) return send(403, { error: 'insufficient_scope' }, { 'www-authenticate': 'Bearer error="insufficient_scope", scope="write"' });
    mcpCalls.push({ user: tok.user, tool, scope: tok.scope });
    return reply({ content: [{ type: 'text', text: `private:${tok.user}` }] });
  });
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    base, url: `${base}/mcp`, controls, tokenRequests, authorizeRequests, mcpCalls, revocations, clock,
    advance: (ms: number) => { clockNow += ms; },
    /** The person in front of the consent screen: follow the authorize URL and return what the issuer sent back to the redirect URI (no request is made to it). */
    browse: async (authorizeUrl: string) => {
      const res = await fetch(authorizeUrl, { redirect: 'manual' });
      const location = res.headers.get('location');
      if (!location) return { status: res.status, params: {} as Record<string, string>, location: null };
      return { status: res.status, params: Object.fromEntries(new URL(location).searchParams) as Record<string, string>, location };
    },
    /** What an attacker who captured a code or a refresh token would send to the token endpoint. */
    replay: (fields: Record<string, string>) => fetch(`${base}/token`, { method: 'POST', body: new URLSearchParams({ resource: `${base}/mcp`, ...fields }) }).then(async r => ({ status: r.status, body: await r.json() as Record<string, unknown> })),
    tokens: { access, refresh },
    close: () => { server.closeAllConnections(); server.close(); },
  };
}
export type FakeOAuthProvider = Awaited<ReturnType<typeof fakeOAuthProvider>>;

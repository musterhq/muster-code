/** Native public-client OAuth for Streamable HTTP. Discovery and renewal adapted from
 * McpClientOAuth.ts v0.1.17 (MIT; copyright and terms in licenses/t3code-MIT.txt). */
import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import type { SecretStore } from './secret-store.ts';

export interface OAuthTarget { id: string; url: string; clientId?: string; issuer?: string }
export type Client = { clientId: string; secret?: string; basic: boolean };
export type Endpoints = { issuer: string; authorize: string; token: string; register?: string; revoke?: string; scopes: string[]; basic: boolean };
export type Grant = Client & { binding: string; token: string; revoke?: string; access: string; refresh?: string; expires?: number; due?: number };
type Json = Record<string, unknown>;
const random = () => randomBytes(32).toString('base64url');
export const binding = (t: OAuthTarget) => JSON.stringify([t.url, t.clientId, t.issuer]);
const key = (t: OAuthTarget) => `mcp-oauth-${t.id}`;
const signIn = () => new Error('Sign in to this MCP server again.');
const local = (url: URL) => ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
export function oauthUrl(raw: unknown, source?: URL): URL {
  let url: URL;
  try { url = new URL(String(raw)); } catch { throw new Error('Invalid OAuth endpoint.'); }
  if (url.hash || url.username || url.password || (url.protocol !== 'https:' && !(url.protocol === 'http:' && local(url))) || (source && !local(source) && local(url))) {
    throw new Error('OAuth requires HTTPS, except for local development.');
  }
  return url;
}
const same = (a: string, b: string) => a.replace(/\/$/, '') === b.replace(/\/$/, '');
const request = async (url: string, init: RequestInit = {}) => {
  try { return await fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(15_000) }); }
  catch { throw new Error('Could not reach the OAuth service.'); }
};
async function json(res: Response): Promise<Json> {
  if (!res.body) throw new Error('Empty OAuth response.');
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of res.body) {
    size += chunk.length;
    if (size > 256 * 1024) throw new Error('OAuth response exceeds 256 KiB.');
    chunks.push(chunk);
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch { /* never echo provider responses */ }
  throw new Error('Invalid OAuth response.');
}
async function metadata(...urls: string[]) {
  for (const url of new Set(urls)) {
    const response = await request(url);
    if (response.ok) return json(response);
    await response.body?.cancel();
  }
}
export async function discover(target: OAuthTarget): Promise<Endpoints> {
  const resource = oauthUrl(target.url), path = resource.pathname === '/' ? '' : resource.pathname;
  const base = `${resource.origin}/.well-known/oauth-protected-resource`;
  let doc = await metadata(base + path, base);
  if (!doc) {
    const response = await request(resource.href, { method: 'HEAD' });
    const advertised = /resource_metadata="([^"]+)"/i.exec(response.headers.get('www-authenticate') ?? '')?.[1];
    if (advertised) doc = await metadata(oauthUrl(advertised, resource).href);
  }
  if (doc?.resource !== undefined && !same(String(doc.resource), resource.href)) throw new Error('MCP resource metadata mismatch.');
  const advertised = Array.isArray(doc?.authorization_servers) ? doc.authorization_servers : [];
  const issuer = oauthUrl(target.issuer ?? advertised[0] ?? resource.origin, resource);
  if (issuer.search || (advertised.length && !advertised.some(v => typeof v === 'string' && same(v, issuer.href)))) throw new Error('Unexpected OAuth issuer.');
  const prefix = issuer.pathname === '/' ? '' : issuer.pathname.replace(/\/$/, '');
  const auth = await metadata(`${issuer.origin}/.well-known/oauth-authorization-server${prefix}`, `${issuer.origin}/.well-known/openid-configuration${prefix}`, `${issuer.origin}${prefix}/.well-known/openid-configuration`);
  if (!auth || !same(String(auth.issuer), issuer.href)) throw new Error('Missing or mismatched OAuth issuer.');
  if (Array.isArray(auth.code_challenge_methods_supported) && !auth.code_challenge_methods_supported.includes('S256')) throw new Error('This issuer does not support S256 PKCE.');
  const methods = auth.token_endpoint_auth_methods_supported;
  return {
    issuer: issuer.href, authorize: oauthUrl(auth.authorization_endpoint, resource).href, token: oauthUrl(auth.token_endpoint, resource).href,
    register: auth.registration_endpoint ? oauthUrl(auth.registration_endpoint, resource).href : undefined,
    revoke: auth.revocation_endpoint ? oauthUrl(auth.revocation_endpoint, resource).href : undefined,
    scopes: Array.isArray(doc?.scopes_supported) ? doc.scopes_supported.filter((s): s is string => typeof s === 'string') : [],
    basic: !Array.isArray(methods) || !methods.includes('client_secret_post'),
  };
}
export async function clientFor(target: OAuthTarget, endpoints: Endpoints, redirect: string): Promise<Client> {
  if (target.clientId) return { clientId: target.clientId, basic: endpoints.basic };
  if (!endpoints.register) throw new Error('Enter a registered public client ID. This issuer does not offer automatic registration.');
  const res = await request(endpoints.register, { method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({
    client_name: 'Muster Agent', redirect_uris: [redirect], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none',
  }) });
  if (!res.ok) { await res.body?.cancel(); throw new Error('OAuth client registration failed.'); }
  const data = await json(res);
  if (typeof data.client_id !== 'string' || !data.client_id) throw new Error('Missing OAuth client ID.');
  return { clientId: data.client_id, secret: typeof data.client_secret === 'string' ? data.client_secret : undefined, basic: endpoints.basic };
}
export function post(url: string, client: Client, fields: Record<string, string>) {
  const body = new URLSearchParams(fields), headers: Record<string, string> = {};
  if (client.secret && client.basic) {
    const encode = (s: string) => new URLSearchParams({s}).toString().slice(2);
    headers.authorization = `Basic ${Buffer.from(`${encode(client.clientId)}:${encode(client.secret)}`).toString('base64')}`;
  } else {
    body.set('client_id', client.clientId);
    if (client.secret) body.set('client_secret', client.secret);
  }
  return request(url, { method: 'POST', headers, body });
}
export class InvalidGrant extends Error {}
export async function exchange(target: OAuthTarget, client: Client, endpoints: Pick<Endpoints, 'token' | 'revoke'>, fields: Record<string, string>, now: () => number): Promise<Grant> {
  const response = await post(endpoints.token, client, { ...fields, resource: target.url });
  const data = await json(response);
  if (!response.ok || data.error) {
    if (data.error === 'invalid_grant' && response.status < 500) throw new InvalidGrant('Sign in to this MCP server again.');
    throw new Error(`OAuth token request failed (HTTP ${response.status}).`);
  }
  if (typeof data.access_token !== 'string' || !data.access_token || /\s/.test(data.access_token) || String(data.token_type).toLowerCase() !== 'bearer') throw new Error('Expected an OAuth bearer token.');
  const lifetime = data.expires_in === undefined ? undefined : Number(data.expires_in) * 1000;
  if (lifetime !== undefined && (!Number.isFinite(lifetime) || lifetime <= 0)) throw new Error('Invalid OAuth expiry.');
  const expires = lifetime ? now() + lifetime : undefined;
  return { clientId: client.clientId, secret: client.secret, basic: client.basic, token: endpoints.token, revoke: endpoints.revoke,
    binding: binding(target), access: data.access_token, refresh: typeof data.refresh_token === 'string' && data.refresh_token || fields.refresh_token,
    expires, due: expires && lifetime ? expires - Math.min(300_000, lifetime / 3) : undefined };
}

type Pending = { cancel(): void; done: Promise<void>; timer: NodeJS.Timeout };
export class McpOAuth {
  private pending = new Map<string, Pending>();
  private timers = new Map<string, NodeJS.Timeout>();
  private renewing = new Map<string, Promise<string>>();
  private generation = new Map<string, number>();
  private disposed = false;
  constructor(private readonly secrets: SecretStore | undefined, private readonly changed: (id: string) => void, private readonly now: () => number = Date.now) {}
  private current(target: OAuthTarget) { return this.generation.get(target.id) ?? 0; }
  private check(target: OAuthTarget, generation: number) {
    if (this.disposed || generation !== this.current(target)) throw new Error('MCP sign-in cancelled.');
  }
  private read(target: OAuthTarget): Grant | undefined {
    const stored = this.secrets?.get(key(target));
    if (!stored) return;
    const grant: Grant = JSON.parse(stored);
    return grant.binding === binding(target) ? grant : undefined;
  }
  stored(target: OAuthTarget) { return Boolean(this.read(target)); }
  private save(target: OAuthTarget, grant: Grant) {
    this.secrets!.setOAuthGrant(key(target), JSON.stringify(grant));
    this.changed(target.id);
    this.schedule(target);
  }
  schedule(target: OAuthTarget, retry = false) {
    clearTimeout(this.timers.get(target.id));
    const grant = this.read(target);
    if (this.disposed || !grant?.refresh || !grant.due) return;
    const delay = retry ? 60_000 : Math.min(2_147_000_000, Math.max(1000, grant.due - this.now()));
    this.timers.set(target.id, setTimeout(() => {
      if (this.now() < grant.due!) return this.schedule(target);
      void this.access(target).catch(() => {});
    }, delay).unref());
  }
  async access(target: OAuthTarget): Promise<string> {
    const grant = this.read(target);
    if (!grant || this.disposed) throw signIn();
    if (!grant.due || this.now() < grant.due) return grant.access;
    if (!grant.refresh) {
      if (grant.expires! > this.now()) return grant.access;
      this.forget(target); throw signIn();
    }
    const inflight = this.renewing.get(target.id);
    if (inflight) return inflight;
    const generation = this.current(target);
    const work = exchange(target, grant, grant, { grant_type: 'refresh_token', refresh_token: grant.refresh }, this.now).then(next => {
      this.check(target, generation);
      this.save(target, next);
      return next.access;
    }, error => {
      this.check(target, generation);
      if (error instanceof InvalidGrant) { this.forget(target); throw signIn(); }
      this.schedule(target, true);
      if (grant.expires! > this.now()) return grant.access;
      throw new Error('MCP sign-in could not be renewed. Try again later.');
    }).finally(() => { if (this.renewing.get(target.id) === work) this.renewing.delete(target.id); });
    this.renewing.set(target.id, work);
    return work;
  }
  async start(target: OAuthTarget) {
    if (!this.secrets?.secureStorage()) throw new Error('Unlock secure storage before signing in.');
    this.cancel(target.id);
    const generation = this.current(target);
    const endpoints = await discover(target);
    this.check(target, generation);
    const state = random(), verifier = random();
    const {promise, resolve, reject} = Promise.withResolvers<void>();
    void promise.catch(() => {}); // A denial can arrive before the renderer starts waiting.
    let used = false, redirect = '', client: Client | undefined;
    const listener = createServer(async (req, res) => {
      res.setHeader('cache-control', 'no-store');
      const callback = new URL(req.url ?? '/', 'http://127.0.0.1');
      if (used || !client || req.method !== 'GET' || req.headers.host !== new URL(redirect).host || callback.pathname !== '/oauth/callback' || callback.searchParams.get('state') !== state) {
        res.writeHead(400).end('Invalid callback.'); return;
      }
      used = true;
      try {
        const code = callback.searchParams.get('code'), issuer = callback.searchParams.get('iss');
        if (!code || callback.searchParams.has('error') || (issuer && !same(issuer, endpoints.issuer))) throw new Error('MCP sign-in was not authorized.');
        const grant = await exchange(target, client, endpoints, { grant_type: 'authorization_code', code, redirect_uri: redirect, code_verifier: verifier }, this.now);
        this.check(target, generation);
        this.save(target, grant);
        resolve(); res.end('Signed in to Muster. You can close this tab.');
      } catch (error) { reject(error); res.writeHead(400).end('Sign-in failed. Return to Muster.'); }
      finally { listener.close(); }
    });
    const cancel = () => { used = true; listener.close(); listener.closeAllConnections(); reject(new Error('MCP sign-in expired or cancelled.')); };
    const timer = setTimeout(() => this.cancel(target.id), 600_000).unref();
    this.pending.set(target.id, {cancel, done: promise, timer});
    try {
      await new Promise<void>((ok, fail) => { listener.once('error', fail); listener.listen(0, '127.0.0.1', ok); });
      const address = listener.address();
      if (!address || typeof address === 'string') throw new Error('Could not start sign-in callback.');
      redirect = `http://127.0.0.1:${address.port}/oauth/callback`;
      client = await clientFor(target, endpoints, redirect);
      this.check(target, generation);
      const auth = new URL(endpoints.authorize);
      const params = { response_type: 'code', client_id: client.clientId, redirect_uri: redirect, state, resource: target.url,
        code_challenge_method: 'S256', code_challenge: createHash('sha256').update(verifier).digest('base64url') };
      for (const [name, value] of Object.entries(params)) auth.searchParams.set(name, value);
      if (endpoints.scopes.length) auth.searchParams.set('scope', endpoints.scopes.join(' '));
      return { url: auth.href };
    } catch (error) { if (this.current(target) === generation) this.cancel(target.id); throw error; }
  }
  async wait(id: string) {
    const pending = this.pending.get(id);
    if (!pending) throw new Error('No pending MCP sign-in.');
    try { await pending.done; }
    finally { clearTimeout(pending.timer); if (this.pending.get(id) === pending) this.pending.delete(id); }
  }
  cancel(id: string) {
    this.generation.set(id, (this.generation.get(id) ?? 0) + 1);
    const pending = this.pending.get(id);
    if (pending) { clearTimeout(pending.timer); pending.cancel(); this.pending.delete(id); }
  }
  private forget(target: OAuthTarget) {
    this.cancel(target.id);
    clearTimeout(this.timers.get(target.id)); this.timers.delete(target.id);
    this.renewing.delete(target.id);
    this.secrets?.clear(key(target)); this.changed(target.id);
  }
  async revoke(target: OAuthTarget) {
    const grant = this.read(target);
    this.forget(target);
    if (!grant?.revoke) return;
    for (const token of [grant.refresh, grant.access]) {
      if (!token) continue;
      const res = await post(grant.revoke, grant, { token, token_type_hint: token === grant.access ? 'access_token' : 'refresh_token' });
      await res.body?.cancel();
      if (!res.ok) throw new Error('Signed out locally. The issuer could not confirm revocation.');
    }
  }
  dispose() {
    this.disposed = true;
    for (const id of this.pending.keys()) this.cancel(id);
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
  }
}

import { createHash, randomBytes } from 'node:crypto';

export const redirect = 'http://127.0.0.1:41879/muster/callback';
export type Transport = (url: string, init: RequestInit) => Promise<unknown>;
export type Space = { id: string; name: string; private: boolean; team: boolean; orders: boolean };
export type Home = { site_id: string; user: string; name: string; workspaces: Space[] };
export type Result = { site_id: string; rows: Record<string, string>[] };
export type Operation = 'home' | 'messages' | 'post' | 'orders';
type Target = { origin: string; id: string; client: string; mcp: boolean };
type Credentials = Target & { token: string; refresh?: string };
const oauth = '/api/method/frappe.integrations.oauth2.';
const api = '/api/method/muster_enterprise.api.';
const nonce = () => randomBytes(32).toString('base64url');
const invalid = () => new Error('Your organisation could not verify this request.');
const record = (v: unknown): Record<string, unknown> => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw invalid();
  return v as Record<string, unknown>;
};
function string(v: unknown, max = 256) {
  if (typeof v !== 'string' || !v.trim() || v.length > max) throw invalid();
  return v;
}
function form(fields: Record<string, string>): RequestInit {
  return {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(fields),
  };
}
export function siteOrigin(site: string) {
  const value = string(site, 512).trim();
  if (/[\\?#\s@]/.test(value) || !/^(?:https?:\/\/)?[^/]+\/?$/i.test(value)) throw invalid();
  const url = new URL(value.includes('://') ? value : 'https://' + value);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && url.hostname === '127.0.0.1'))
    throw invalid();
  return url.origin;
}
export function needsEntry(mode: string | null, existing: boolean) {
  return mode === 'enterprise' || (!existing && mode !== 'individual');
}

async function request(url: string, init: RequestInit) {
  const response = await fetch(url, {
    ...init,
    redirect: 'error',
    credentials: 'omit',
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok || !response.body) throw invalid();
  const reader = response.body.getReader();
  let size = 0;
  const chunks: Uint8Array[] = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if ((size += value.length) > 2_000_000) {
      await reader.cancel();
      throw invalid();
    }
    chunks.push(value);
  }
  const data = Buffer.concat(chunks).toString();
  return data ? JSON.parse(data) : {};
}

export class ManagedSession {
  private send: Transport;
  private generation = 0;
  private pending?: Target & { state: string; verifier: string };
  private auth?: Credentials;
  constructor(send: Transport = request) {
    this.send = send;
  }

  private async revoke(auth: Credentials) {
    const tokens = [auth.token, auth.refresh].filter((t): t is string => !!t);
    await Promise.allSettled(
      tokens.map((token) =>
        this.send(auth.origin + oauth + 'revoke_token', form({ client_id: auth.client, token }))
      )
    );
  }
  clear() {
    const old = this.auth;
    this.generation++;
    this.pending = undefined;
    this.auth = undefined;
    if (old) void this.revoke(old);
  }

  async begin(site: string) {
    this.clear();
    const generation = this.generation;
    const origin = siteOrigin(site);
    const res = record(record(await this.send(origin + api + 'discover', { method: 'GET' })).message);
    if (generation !== this.generation || res.version !== 1) throw invalid();
    const state = nonce(),
      verifier = nonce(),
      client = string(res.client_id);
    this.pending = { state, verifier, client, origin, id: string(res.site_id), mcp: res.mcp === true };
    const query = new URLSearchParams({
      client_id: client,
      redirect_uri: redirect,
      response_type: 'code',
      scope: 'openid',
      state,
      code_challenge_method: 'S256',
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    });
    return { url: origin + oauth + 'authorize?' + query };
  }

  async finish(state: string, code: string): Promise<Home> {
    const p = this.pending,
      generation = this.generation;
    if (!p || p.state !== state || !code) throw invalid();
    this.pending = undefined;
    const res = record(
      await this.send(
        p.origin + oauth + 'get_token',
        form({
          grant_type: 'authorization_code',
          client_id: p.client,
          code,
          code_verifier: p.verifier,
          redirect_uri: redirect,
        })
      )
    );
    const auth = {
      origin: p.origin,
      id: p.id,
      client: p.client,
      mcp: p.mcp,
      token: string(res.access_token, 8192),
      refresh: typeof res.refresh_token === 'string' ? res.refresh_token : undefined,
    };
    if (generation !== this.generation) {
      void this.revoke(auth);
      throw invalid();
    }
    this.auth = auth;
    try {
      if (auth.mcp) {
        const result = await this.rpc(auth, 'initialize', {
          protocolVersion: '2025-11-25',
          clientInfo: { name: 'Muster', version: '1' },
          capabilities: {},
        });
        if (result.protocolVersion !== '2025-11-25') throw invalid();
        await this.rpc(auth, 'notifications/initialized', {});
      }
      if (this.auth !== auth) throw invalid();
      return await this.call('home');
    } catch (error) {
      if (this.auth === auth) this.clear();
      throw error;
    }
  }

  private async rpc(auth: Credentials, method: string, params: object) {
    if (this.auth !== auth) throw invalid();
    const notify = method === 'notifications/initialized';
    const id = nonce();
    const res = record(
      await this.send(auth.origin + '/api/v2/mcp', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + auth.token,
          Accept: 'application/json, text/event-stream',
          'Content-Type': 'application/json',
          'MCP-Protocol-Version': '2025-11-25',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: notify ? undefined : id, method, params }),
      })
    );
    if (this.auth !== auth) throw invalid();
    if (notify) return {};
    if (res.id !== id || res.error) throw invalid();
    const result = record(res.result);
    if (result.isError) throw invalid();
    return result;
  }

  async call(method: 'home'): Promise<Home>;
  async call(method: Exclude<Operation, 'home'>, args: Record<string, string>): Promise<Result>;
  async call(method: Operation, args: Record<string, string> = {}): Promise<Home | Result> {
    const a = this.auth;
    if (!a || !['home', 'messages', 'post', 'orders'].includes(method)) throw invalid();
    const fields: Record<string, string> = {};
    if (method !== 'home') fields.workspace = string(args.workspace);
    if (method === 'post' || method === 'messages') {
      if (!['Private', 'Team'].includes(args.visibility)) throw invalid();
      fields.visibility = args.visibility;
    }
    if (method === 'post') fields.body = string(args.body, 4000);
    const data = a.mcp
      ? record(
          (
            await this.rpc(a, 'tools/call', {
              name: 'call_method',
              arguments: { method: 'muster_enterprise.api.' + method, args: fields },
            })
          ).structuredContent
        ).result
      : record(
          await this.send(a.origin + api + method, {
            method: 'POST',
            headers: { Authorization: 'Bearer ' + a.token, 'Content-Type': 'application/json' },
            body: JSON.stringify(fields),
          })
        ).message;
    const v = record(data);
    if (a !== this.auth || v.site_id !== a.id) throw invalid();
    if (method === 'home') {
      if (!Array.isArray(v.workspaces)) throw invalid();
      return {
        site_id: a.id,
        user: string(v.user),
        name: string(v.name ?? a.origin),
        workspaces: v.workspaces.map((row) => {
          const w = record(row);
          return {
            id: string(w.id),
            name: string(w.name),
            private: w.private === true,
            team: w.team === true,
            orders: w.orders === true,
          };
        }),
      };
    }
    if (!Array.isArray(v.rows)) throw invalid();
    const keys = method === 'orders' ? ['name', 'status', 'transaction_date'] : ['owner', 'body', 'creation'];
    return {
      site_id: a.id,
      rows: v.rows.map((row) => Object.fromEntries(keys.map((k) => [k, string(record(row)[k], 16000)]))),
    };
  }
}

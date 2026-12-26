import {getRandomBytes} from 'expo-crypto';
import {fetch} from 'expo/fetch';
import {openAuthSessionAsync} from 'expo-web-browser';
import {sha256} from '@noble/hashes/sha2.js';
import {toBase64Url} from '../shared';

const redirect = 'muster://enterprise/callback';
const oauth = '/api/method/frappe.integrations.oauth2.';
const api = '/api/method/muster_enterprise.api.';
const nonce = () => toBase64Url(getRandomBytes(32));
export type Space = {
  id: string;
  name: string;
  industry: string;
  gmail: boolean;
  drive: boolean;
  private: boolean;
  team: boolean;
  orders: boolean;
  documents: boolean;
  records: boolean;
  record_types: string[];
  agent: boolean;
  agent_name: string;
  model: string;
  learning: boolean;
  reviewer: boolean;
};
export type Home = {preferencesKey: string; user: string; name: string; workspaces: Space[]};
export type Service = 'gmail' | 'drive';
export type Tab = 'Records' | 'Connections' | 'Team' | 'Private' | 'Orders' | 'Agent' | 'Memory';
export type Row = Record<string, string>;
type Grant = {origin: string; site: string; client: string; token: string; refresh?: string; user?: string};
type Action =
  | 'records'
  | 'prepare'
  | 'connections'
  | 'order'
  | 'messages'
  | 'post'
  | 'orders'
  | 'lessons'
  | 'propose'
  | 'review';
const invalid = () => new Error('This site could not verify your access.');
function record(data: unknown): Record<string, unknown> {
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw invalid();
  return data as Record<string, unknown>;
}
function field(value: unknown, max = 512) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw invalid();
  return value;
}
function optional(value: unknown) {
  return typeof value === 'string' ? value.slice(0, 16000) : '';
}
function address(site: string) {
  const raw = field(site).trim();
  if (!/^(?:https:\/\/)?[^/?#@\\\s]+\/?$/i.test(raw)) throw invalid();
  const url = new URL(raw.includes('://') ? raw : 'https://' + raw);
  if (url.protocol !== 'https:' || url.username || url.password || !url.hostname) throw invalid();
  return url.origin;
}
// The service caps exports at 9 MiB before base64 encoding.
const exportLimit = 12 * 1024 * 1024;
// Native Expo fetch enforces redirect:error on both platforms. Never attach Desk cookies.
async function request(url: string, fields?: Row, token?: string) {
  const exporting = url.endsWith(api + 'document') && fields?.format !== 'preview';
  const controller = new AbortController(),
    timer = setTimeout(
      () => controller.abort(),
      exporting || (url.endsWith(api + 'post') && fields?.visibility === 'Agent') ? 70000 : 20000,
    );
  try {
    const res = await fetch(url, {
      method: fields ? 'POST' : 'GET',
      credentials: 'omit',
      redirect: 'error',
      signal: controller.signal,
      headers: token
        ? {Authorization: 'Bearer ' + token, 'Content-Type': 'application/json'}
        : {'Content-Type': 'application/x-www-form-urlencoded'},
      body: fields ? (token ? JSON.stringify(fields) : new URLSearchParams(fields).toString()) : undefined,
    });
    if (!res.ok || res.redirected) throw invalid();
    const text = await res.text();
    if (text.length > (exporting ? exportLimit + 4096 : 2_000_000)) throw invalid();
    return record(text ? JSON.parse(text) : {});
  } finally {
    clearTimeout(timer);
  }
}
function revoke(grant: Grant) {
  for (const token of [grant.token, grant.refresh]) {
    if (token)
      void request(grant.origin + oauth + 'revoke_token', {client_id: grant.client, token}).catch(() => {});
  }
}
export function tabs(w: Space): Tab[] {
  return (['Team', 'Private', 'Agent', 'Orders', 'Records', 'Memory', 'Connections'] as const).filter(
    (t) =>
      ({
        Team: w.team,
        Private: w.private,
        Agent: w.agent,
        Orders: w.orders,
        Records: w.records && w.record_types.length > 0,
        Memory: w.learning,
        Connections: w.gmail || w.drive,
      })[t],
  );
}

/** Credentials, browser state, and responses live only for this instance of the managed surface. */
export class EnterpriseSession {
  private generation = 0;
  private grant?: Grant;
  clear() {
    this.generation++;
    const old = this.grant;
    this.grant = undefined;
    if (old) revoke(old);
  }
  async login(site: string) {
    this.clear();
    const attempt = this.generation;
    const origin = address(site);
    const discovery = record((await request(origin + api + 'discover')).message);
    if (attempt !== this.generation || discovery.version !== 1) throw invalid();
    const client = field(discovery.mobile_client_id),
      id = field(discovery.site_id);
    const state = nonce(),
      verifier = nonce();
    const query = new URLSearchParams({
      client_id: client,
      redirect_uri: redirect,
      response_type: 'code',
      scope: 'openid',
      state,
      code_challenge_method: 'S256',
      code_challenge: toBase64Url(sha256(new TextEncoder().encode(verifier))),
    });
    const result = await openAuthSessionAsync(origin + oauth + 'authorize?' + query, redirect, {
      preferEphemeralSession: true,
    });
    if (
      attempt !== this.generation ||
      result.type !== 'success' ||
      !result.url.startsWith(redirect + '?') ||
      result.url.includes('#')
    )
      throw invalid();
    const params = new URL(result.url).searchParams;
    if (
      params.has('error') ||
      params.getAll('state').length !== 1 ||
      params.get('state') !== state ||
      params.getAll('code').length !== 1
    )
      throw invalid();
    const credentials = await request(origin + oauth + 'get_token', {
      grant_type: 'authorization_code',
      client_id: client,
      redirect_uri: redirect,
      code: field(params.get('code'), 4096),
      code_verifier: verifier,
    });
    const grant = {
      origin,
      client,
      site: id,
      token: field(credentials.access_token, 8192),
      refresh: optional(credentials.refresh_token),
    };
    if (attempt !== this.generation) {
      revoke(grant);
      throw invalid();
    }
    this.grant = grant;
    try {
      return await this.home();
    } catch (error) {
      if (this.grant === grant) this.clear();
      throw error;
    }
  }
  private async call(
    method: Action | 'document' | 'record' | 'home' | 'search' | 'connect' | 'disconnect',
    args: Row,
  ) {
    const grant = this.grant;
    if (!grant) throw invalid();
    const data = record((await request(grant.origin + api + method, args, grant.token)).message);
    if (this.grant !== grant || data.site_id !== grant.site) throw invalid();
    return data;
  }
  async home(): Promise<Home> {
    const grant = this.grant;
    const data = await this.call('home', {});
    const user = field(data.user);
    if (
      !grant ||
      grant !== this.grant ||
      (grant.user && grant.user !== user) ||
      !Array.isArray(data.workspaces)
    )
      throw invalid();
    grant.user = user;
    return {
      preferencesKey:
        'muster.enterprise.compact.' +
        toBase64Url(sha256(new TextEncoder().encode(JSON.stringify([grant.origin, grant.site, user])))),
      user,
      name: optional(data.name) || grant.origin,
      workspaces: data.workspaces.map((value) => {
        const w = record(value);
        return {
          id: field(w.id),
          name: field(w.name),
          industry: optional(w.industry),
          gmail: w.gmail === true,
          drive: w.drive === true,
          private: w.private === true,
          team: w.team === true,
          orders: w.orders === true,
          documents: w.documents === true,
          records: w.records === true,
          record_types:
            w.records === true && Array.isArray(w.record_types) ? w.record_types.map((t) => field(t)) : [],
          agent: w.agent === true,
          agent_name: optional(w.agent_name) || 'Agent',
          model: optional(w.model),
          learning: w.learning === true,
          reviewer: w.reviewer === true,
        };
      }),
    };
  }
  async consent(workspace: string, service: Service) {
    const grant = this.grant;
    const data = await this.call('connect', {workspace, service});
    const endpoint = new URL(field(data.url, 8192));
    if (
      !grant ||
      grant !== this.grant ||
      endpoint.origin !== 'https://accounts.google.com' ||
      endpoint.pathname !== '/o/oauth2/v2/auth' ||
      endpoint.username ||
      endpoint.password ||
      endpoint.hash ||
      endpoint.searchParams.getAll('redirect_uri').length !== 1 ||
      endpoint.searchParams.get('redirect_uri') !==
        grant.origin + '/api/method/muster_enterprise.google.callback'
    )
      throw invalid();
    return endpoint.href;
  }
  async disconnect(workspace: string, service: Service) {
    return (await this.call('disconnect', {workspace, service})).revoked === true;
  }
  async search(workspace: string, service: Service, query: string): Promise<Row[]> {
    const data = await this.call('search', {workspace, service, query: field(query.trim(), 200)});
    if (!Array.isArray(data.rows)) throw invalid();
    return data.rows.map((value) => {
      const row = record(value);
      return {
        title: optional(row.title),
        detail: optional(row.detail),
        url: source(service, optional(row.url)),
      };
    });
  }
  async preview(workspace: string, id: string, doctype?: string) {
    const data = doctype
      ? await this.call('record', {workspace, record: id, doctype})
      : await this.call('document', {workspace, document: id, format: 'preview'});
    if (!Array.isArray(data.rows) || data.rows.length !== 1) throw invalid();
    const row = record(data.rows[0]);
    if (!!doctype !== (row.kind === 'record')) throw invalid();
    const columns: unknown = JSON.parse(field(row.columns, 32000)),
      values: unknown = JSON.parse(field(row.values, 1500000));
    if (
      !Array.isArray(columns) ||
      !columns.length ||
      columns.length > 64 ||
      columns.some((c) => typeof c !== 'string') ||
      !Array.isArray(values) ||
      values.length > 2000 ||
      values.some(
        (r) => !Array.isArray(r) || r.length !== columns.length || r.some((v) => typeof v !== 'string'),
      )
    )
      throw invalid();
    return {
      title: field(row.title),
      subtitle: optional(row.subtitle),
      status: optional(row.status),
      updated: optional(row.updated),
      footer: optional(row.footer),
      columns: columns as string[],
      values: values as string[][],
    };
  }
  async exportFile(workspace: string, document: string, format: 'pdf' | 'docx' | 'xlsx') {
    const response = await this.call('document', {workspace, document, format});
    if (!Array.isArray(response.rows) || response.rows.length !== 1) throw invalid();
    const row = record(response.rows[0]),
      data = field(row.data, exportLimit),
      filename = field(row.filename);
    if (
      !/^[A-Za-z0-9+/]+={0,2}$/.test(data) ||
      data.length % 4 !== 0 ||
      !filename.toLowerCase().endsWith('.' + format)
    )
      throw invalid();
    return {
      data,
      filename:
        filename
          .slice(0, -format.length - 1)
          .replace(/[^a-z0-9_-]/gi, '_')
          .slice(0, 90) +
        '.' +
        format,
    };
  }
  async rows(method: Action, workspace: string, args: Row = {}): Promise<Row[]> {
    const data = await this.call(method, {...args, workspace});
    if (!Array.isArray(data.rows)) throw invalid();
    return data.rows.map((value) => {
      const row = record(value);
      const keys =
        method === 'prepare'
          ? ['document_id', 'document_title']
          : method === 'records'
            ? ['name', 'title', 'status', 'updated']
            : method === 'connections'
              ? ['service', 'connected']
              : method === 'order'
                ? ['name', 'transaction_date', 'status', 'supplier', 'currency', 'grand_total', 'project']
                : method === 'orders'
                  ? ['name', 'transaction_date', 'status']
                  : method === 'messages' || method === 'post'
                    ? [
                        'owner',
                        'author',
                        'creation',
                        'body',
                        'document_id',
                        'document_title',
                        'record_id',
                        'record_type',
                      ]
                    : ['id', 'title', 'body', 'reason', 'status', 'base', 'previous', 'owner', 'publication'];
      return Object.fromEntries(keys.map((key) => [key, optional(row[key])]));
    });
  }
}

// Frappe supplies canonical source links. Do not send arbitrary redirects to the browser.
function source(service: Service, raw: string) {
  if (service === 'gmail')
    return /^https:\/\/mail\.google\.com\/mail\/u\/0\/#all\/[a-zA-Z0-9_-]+$/.test(raw) ? raw : '';
  return /^https:\/\/drive\.google\.com\/open\?id=[a-zA-Z0-9_-]+$/.test(raw) ? raw : '';
}

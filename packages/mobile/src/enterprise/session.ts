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
  github: boolean;
  autodesk: boolean;
  private: boolean;
  team: boolean;
  orders: boolean;
  documents: boolean;
  inbox: boolean;
  drafts: boolean;
  drawings: boolean;
  records: boolean;
  record_types: string[];
  agent: boolean;
  agent_name: string;
  agent_avatar: string;
  agent_description: string;
  annotations: boolean;
  model: string;
  learning: boolean;
  reviewer: boolean;
};
export type Home = {preferencesKey: string; user: string; name: string; workspaces: Space[]};
export const services = ['gmail', 'drive', 'github', 'autodesk'] as const;
export type Service = (typeof services)[number];
const google = {authorize: 'https://accounts.google.com/o/oauth2/v2/auth', callback: 'google'};
const providers = {
  gmail: google,
  drive: google,
  github: {authorize: 'https://github.com/login/oauth/authorize', callback: 'providers'},
  autodesk: {
    authorize: 'https://developer.api.autodesk.com/authentication/v2/authorize',
    callback: 'providers',
  },
};
export type ExportFormat = 'pdf' | 'xlsx' | 'docx' | 'pptx';
export type Tab =
  | 'Inbox'
  | 'Drafts'
  | 'Records'
  | 'Connections'
  | 'Team'
  | 'Private'
  | 'Orders'
  | 'Agent'
  | 'Memory';
export type Row = Record<string, string>;
type Grant = {origin: string; site: string; client: string; token: string; refresh?: string; user?: string};
type Action =
  | 'inbox'
  | 'mark'
  | 'listDrafts'
  | 'saveDraft'
  | 'loadDraft'
  | 'draftHistory'
  | 'attachments'
  | 'annotations'
  | 'annotate'
  | 'deleteAnnotation'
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
  const exporting =
    (url.endsWith(api + 'document') && fields?.format !== 'preview') ||
    url.endsWith(api + 'exportDraft') ||
    url.endsWith(api + 'drawing');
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
  return (
    ['Team', 'Private', 'Agent', 'Orders', 'Records', 'Inbox', 'Drafts', 'Memory', 'Connections'] as const
  ).filter(
    (t) =>
      ({
        Team: w.team,
        Private: w.private,
        Agent: w.agent,
        Orders: w.orders,
        Inbox: w.inbox,
        Drafts: w.drafts,
        Records: w.records && w.record_types.length > 0,
        Memory: w.learning,
        Connections: services.some((service) => w[service]),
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
    method:
      | Action
      | 'exportDraft'
      | 'drawing'
      | 'document'
      | 'record'
      | 'home'
      | 'search'
      | 'connect'
      | 'disconnect',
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
          github: w.github === true,
          autodesk: w.autodesk === true,
          private: w.private === true,
          team: w.team === true,
          orders: w.orders === true,
          documents: w.documents === true,
          inbox: w.inbox === true,
          drafts: w.drafts === true,
          drawings: w.drawings === true && w.records === true,
          records: w.records === true,
          record_types:
            w.records === true && Array.isArray(w.record_types) ? w.record_types.map((t) => field(t)) : [],
          agent: w.agent === true,
          agent_name: optional(w.agent_name) || 'Agent',
          agent_avatar: optional(w.agent_avatar) || 'robot',
          agent_description: optional(w.agent_description).trim().slice(0, 256),
          annotations: w.documents === true && w.annotations === true,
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
    const raw = field(data.url, 8192);
    const provider = providers[service];
    const endpoint = new URL(raw);
    if (
      !grant ||
      grant !== this.grant ||
      !raw.startsWith(provider.authorize + '?') ||
      endpoint.username ||
      endpoint.password ||
      endpoint.hash ||
      endpoint.searchParams.getAll('redirect_uri').length !== 1 ||
      endpoint.searchParams.get('redirect_uri') !==
        grant.origin + '/api/method/muster_enterprise.' + provider.callback + '.callback'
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
    if (
      doctype
        ? row.kind !== (doctype === 'Daily brief' ? 'brief' : 'record')
        : row.kind === 'record' || row.kind === 'brief'
    )
      throw invalid();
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
  async exportFile(workspace: string, document: string, format: ExportFormat) {
    const response = await this.call('document', {workspace, document, format});
    return this.file(response, format);
  }
  async exportDraft(workspace: string, draft: string, revision: string, format: ExportFormat) {
    return this.file(await this.call('exportDraft', {workspace, draft, revision, format}), format);
  }
  async drawing(workspace: string, doctype: string, id: string, attachment: string) {
    const response = await this.call('drawing', {workspace, record: id, doctype, attachment, page: '1'});
    if (!Array.isArray(response.rows) || response.rows.length !== 1) throw invalid();
    const row = record(response.rows[0]);
    if (row.id !== attachment || typeof row.data !== 'string' || !row.data.startsWith('JVBERi0'))
      throw invalid();
    return this.file({rows: [{filename: row.title, data: row.data}]}, 'pdf');
  }
  private file(response: Record<string, unknown>, format: ExportFormat) {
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
    return data.rows.map((value): Row => {
      const row = record(value);
      if (method === 'inbox' || method === 'mark') {
        if (row.read !== '1' && row.read !== '0') throw invalid();
        return {
          id: field(row.id),
          read: row.read,
          title: field(row.title),
          detail: optional(row.detail),
          source: field(row.source),
          creation: field(row.creation),
          record_type: optional(row.record_type),
          record_id: optional(row.record_id),
        };
      }
      if (method === 'attachments')
        return {
          id: field(row.id),
          title: field(row.title),
          updated: optional(row.updated),
          size: optional(row.size),
        };
      if (
        method === 'listDrafts' ||
        method === 'loadDraft' ||
        method === 'saveDraft' ||
        method === 'draftHistory'
      ) {
        if (!['letter', 'report', 'minutes', 'email', 'sheet', 'slides'].includes(field(row.kind)))
          throw invalid();
        const body = method === 'saveDraft' || method === 'loadDraft' ? row.body : '';
        if (typeof body !== 'string' || body.length > 50000) throw invalid();
        return {
          id: field(row.id),
          base: field(row.base),
          kind: field(row.kind),
          title: field(row.title),
          body,
          recipient: optional(row.recipient),
          remarks: optional(row.remarks),
          updated: field(row.updated),
        };
      }
      if (method === 'annotations' || method === 'annotate' || method === 'deleteAnnotation') {
        return Object.fromEntries(
          ['id', 'anchor', 'body', 'format', 'creation'].map((key) => [key, field(row[key], 1000)]),
        );
      }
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
                        'document_format',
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
  if (service === 'github') {
    return /^https:\/\/github\.com\/[a-zA-Z0-9][a-zA-Z0-9-]{0,38}\/(?!\.{1,2}\/)[a-zA-Z0-9._-]{1,100}\/(?:issues|pull)\/[1-9]\d*$/.test(
      raw,
    )
      ? raw
      : '';
  }
  if (service === 'autodesk') {
    if (
      !/^https:\/\/acc\.autodesk\.com\/docs\/files\/projects\/[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}\?[^#\s]+$/.test(
        raw,
      )
    )
      return '';
    const params = new URL(raw).searchParams;
    if (
      raw.split('&').length !== 2 ||
      !/^urn:adsk\.wipprod:fs\.folder:co\.[A-Za-z0-9_-]{1,100}$/.test(params.get('folderUrn') ?? '') ||
      !/^urn:adsk\.wipprod:dm\.lineage:[A-Za-z0-9_-]{1,100}$/.test(params.get('entityId') ?? '')
    )
      return '';
    return raw;
  }
  if (service === 'gmail')
    return /^https:\/\/mail\.google\.com\/mail\/u\/0\/#all\/[a-zA-Z0-9_-]+$/.test(raw) ? raw : '';
  return /^https:\/\/drive\.google\.com\/open\?id=[a-zA-Z0-9_-]+$/.test(raw) ? raw : '';
}

import {getRandomBytes} from 'expo-crypto';
import {fetch} from 'expo/fetch';
import {openAuthSessionAsync} from 'expo-web-browser';
import {sha256} from '@noble/hashes/sha2.js';
import {toBase64Url} from '../shared';

const redirect = 'muster://enterprise/callback';
const oauth = '/api/method/frappe.integrations.oauth2.';
const api = '/api/method/muster_enterprise.api.';
const nonce = () => toBase64Url(getRandomBytes(32));
export type Resident = {
  id: string;
  name: string;
  avatar: string;
  task: string;
  paused: boolean;
  updated: string;
  /** Hours between checks, as the site scheduled it. Empty when the site did not say. */
  interval: string;
  /** The next check as `YYYY-MM-DD HH:MM` in the site's time. Empty when unknown. */
  next: string;
};
/** The display snapshot of today's model allowance that a managed chat read or send returns. */
export type Budget = {used: number; limit: number; day: string};
export type Space = {
  resident_limit: number;
  resident_remaining: number;
  residents: Resident[];
  id: string;
  name: string;
  industry: string;
  files?: boolean;
  chat_access?: string;
  whatsapp?: boolean;
  gmail: boolean;
  gchat?: boolean;
  drive: boolean;
  mattermost?: boolean;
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
  projects: boolean;
  learning: boolean;
  reviewer: boolean;
};
export type Home = {sync?: string; version?: string; preferencesKey: string; user: string; name: string; workspaces: Space[]};
export const services = ['whatsapp', 'gmail', 'gchat', 'drive', 'github', 'autodesk', 'mattermost'] as const;
export type Service = (typeof services)[number];
const google = {authorize: 'https://accounts.google.com/o/oauth2/v2/auth', callback: 'google'};
const chatScope = 'https://www.googleapis.com/auth/chat.messages.readonly';
const providers = {
  gmail: google,
  gchat: google,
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
  | 'Projects'
  | 'Memory';
export type Row = Record<string, string>;
type Grant = {
  mattermost?: Map<string, string>;
  origin: string;
  mcp: boolean;
  site: string;
  client: string;
  token: string;
  refresh?: string;
  user?: string;
};
type Action =
  | 'residentTurns'
  | 'residentSend'
  | 'chats'
  | 'mattermost_read'
  | 'mattermost_send'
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
  | 'project'
  | 'project_priority'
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
function label(value: unknown, max: number) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[\p{Cc}\p{Cf}]/gu, ' ')
    .replace(/\S*@\S*/g, ' ')
    .replace(/[<>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
    .trim();
}
function budget(raw: unknown): Budget | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const {used, limit, day} = raw as Record<string, unknown>;
  if (
    typeof used !== 'number' ||
    !Number.isSafeInteger(used) ||
    used < 0 ||
    typeof limit !== 'number' ||
    !Number.isSafeInteger(limit) ||
    limit <= 0 ||
    typeof day !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}$/.test(day)
  )
    return undefined;
  return {used, limit, day};
}
// Frappe sends a datetime as `YYYY-MM-DD HH:MM:SS.ffffff`. Show minutes only.
function minute(value: unknown) {
  const match = typeof value === 'string' ? /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})/.exec(value) : null;
  return match ? match[1] + ' ' + match[2] : '';
}
const chatId = /^(?:legacy|[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i;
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
async function request(url: string, fields?: Row, token?: string, rpc?: object) {
  const exporting =
    (url.endsWith(api + 'document') && fields?.format !== 'preview') ||
    url.endsWith(api + 'exportDraft') ||
    url.endsWith(api + 'drawing');
  const controller = new AbortController(),
    timer = setTimeout(
      () => controller.abort(),
      exporting ||
        url.endsWith(api + 'residentSend') ||
        (url.endsWith(api + 'post') && fields?.visibility === 'Agent')
        ? 70000
        : 20000,
    );
  try {
    const res = await fetch(url, {
      method: fields ? 'POST' : 'GET',
      credentials: 'omit',
      redirect: 'error',
      signal: controller.signal,
      headers: token
        ? {
            Authorization: 'Bearer ' + token,
            'Content-Type': 'application/json',
            ...(rpc ? {Accept: 'application/json', 'MCP-Protocol-Version': '2025-11-25'} : {}),
          }
        : {'Content-Type': 'application/x-www-form-urlencoded'},
      body: fields
        ? token
          ? JSON.stringify(rpc ?? fields)
          : new URLSearchParams(fields).toString()
        : undefined,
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
    ['Team', 'Private', 'Agent', 'Orders', 'Records', 'Inbox', 'Drafts', 'Projects', 'Memory', 'Connections'] as const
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
        Projects: w.projects,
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
      mcp: discovery.mcp === true,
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
      | 'createResident'
      | 'changeResident'
      | Action
      | 'exportDraft'
      | 'drawing'
      | 'document'
      | 'update_record'
      | 'record'
      | 'cad_versions'
      | 'access_version'
      | 'home'
      | 'search'
      | 'connect'
      | 'disconnect',
    args: Row,
  ) {
    const grant = this.grant;
    if (!grant) throw invalid();
    if ((method === 'update_record' || method === 'project_priority') && !grant.mcp) throw invalid();
    if (method === 'project') {
      const {start, task} = args;
      args = {
        ...(typeof start === 'string' && start ? {start: /^\d{1,6}$/.test(start) ? start : '0'} : {}),
        ...(typeof task === 'string' && task ? {task: task.slice(0, 140)} : {}),
      };
    }
    let data: Record<string, unknown>;
    if (
      grant.mcp &&
      [
        'cad_versions',
        'records',
        'record',
        'project',
        'project_priority',
        'update_record',
        'search',
        'connections',
        'post',
        'messages',
        'chats',
      ].includes(method)
    ) {
      const id = nonce();
      const envelope = await request(grant.origin + '/api/v2/mcp', args, grant.token, {
        jsonrpc: '2.0',
        id,
        method: 'tools/call',
        params: {name: 'call_method', arguments: {method: 'muster_enterprise.api.' + method, args}},
      });
      if (envelope.id !== id || envelope.error) throw invalid();
      const result = record(envelope.result);
      if (result.isError) throw invalid();
      data = record(record(result.structuredContent).result);
    } else {
      data = record((await request(grant.origin + api + method, args, grant.token)).message);
    }
    if (this.grant !== grant || data.site_id !== grant.site) throw invalid();
    return data;
  }
  async accessVersion() {
    const data = await this.call('access_version', {});
    if (!Array.isArray(data.rows)) throw invalid();
    const row = record(data.rows[0]);
    return {version: field(row.version), sync: optional(row.sync)};
  }
  async home(method: 'home' | 'createResident' | 'changeResident' = 'home', args: Row = {}): Promise<Home> {
    const grant = this.grant;
    const data = await this.call(method, args);
    const user = field(data.user);
    if (
      !grant ||
      grant !== this.grant ||
      (grant.user && grant.user !== user) ||
      !Array.isArray(data.workspaces)
    )
      throw invalid();
    grant.user = user;
    const origins = (grant.mattermost = new Map<string, string>());
    return {
      version: optional(data.version),
      sync: optional(data.sync),
      preferencesKey:
        'muster.enterprise.compact.' +
        toBase64Url(sha256(new TextEncoder().encode(JSON.stringify([grant.origin, grant.site, user])))),
      user,
      name: optional(data.name) || grant.origin,
      workspaces: data.workspaces.map((value) => {
        const w = record(value);
        if (w.mattermost === true) {
          const origin = field(w.mattermost_origin);
          if (!origin.startsWith('https://') || new URL(origin).origin !== origin) throw invalid();
          origins.set(field(w.id), origin);
        }
        const count = (v: unknown) => (typeof v === 'number' && Number.isSafeInteger(v) && v > 0 ? v : 0);
        const limit = count(w.resident_limit);
        const residents =
          limit && Array.isArray(w.residents)
            ? w.residents.map((item) => {
                const r = record(item);
                return {
                  id: field(r.id),
                  name: field(r.name),
                  task: optional(r.task),
                  avatar: optional(r.avatar) || 'robot',
                  paused: r.paused === true,
                  updated: optional(r.updated),
                  interval:
                    typeof r.interval === 'string' && /^[1-9]\d{0,2}$/.test(r.interval) && Number(r.interval) <= 168
                      ? r.interval
                      : '',
                  next: minute(r.next_check),
                };
              })
            : [];
        return {
          id: field(w.id),
          resident_limit: limit,
          resident_remaining: Math.min(limit, count(w.resident_remaining)),
          residents,
          name: field(w.name),
          industry: optional(w.industry),
          files: grant.mcp && w.files === true,
          chat_access: typeof w.chat_access === 'string' ? w.chat_access : 'workspace',
          whatsapp: w.whatsapp === true,
          gmail: w.gmail === true,
          gchat: w.gchat === true,
          drive: w.drive === true,
          mattermost: w.mattermost === true,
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
          projects: w.projects === true,
          learning: w.learning === true && w.memory_navigation === true,
          reviewer: w.memory_navigation === true && w.learning === true && w.reviewer === true,
        };
      }),
    };
  }
  async consent(workspace: string, service: Service, account?:string) {
    if (service === 'whatsapp') throw invalid();
    const grant = this.grant;
    const data = await this.call('connect', {workspace, service, ...(account && service==='gmail' ? {account} : {})});
    const raw = field(data.url, 8192);
    const provider = service === 'mattermost'
      ? {authorize: grant?.mattermost?.get(workspace) + '/oauth/authorize', callback: 'providers'}
      : providers[service];
    const endpoint = new URL(raw);
    if (
      !grant ||
      grant !== this.grant ||
      !raw.startsWith(provider.authorize + '?') ||
      endpoint.username ||
      endpoint.password ||
      endpoint.hash ||
      endpoint.searchParams.getAll('redirect_uri').length !== 1 ||
      (service === 'gchat'
        ? endpoint.searchParams.getAll('scope').join(' ') !== chatScope
        : endpoint.searchParams.getAll('scope').some((value) => value.includes('/auth/chat'))) ||
      endpoint.searchParams.get('redirect_uri') !==
        grant.origin + '/api/method/muster_enterprise.' + provider.callback + '.callback'
    )
      throw invalid();
    return endpoint.href;
  }
  async disconnect(workspace: string, service: Service, account?:string) {
    return (await this.call('disconnect', {workspace, service, ...(account && service==='gmail' ? {account} : {})})).revoked === true;
  }
  async search(workspace: string, service: Service, query: string, account?:string): Promise<Row[]> {
    if (service === 'gchat') throw invalid();
    const data = await this.call('search', {workspace, service, ...(account && service==='gmail' ? {account} : {}), query: field(query.trim(), 200)});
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
  async versions(workspace: string, url: string): Promise<Row[]> {
    const item = new URL(source('autodesk', url)).searchParams.get('entityId');
    if (!item) throw invalid();
    const result = await this.call('cad_versions', {workspace, item});
    if (!Array.isArray(result.rows) || result.rows.length > 20) throw invalid();
    return result.rows.map((v) => {
      const r = record(v);
      return {
        version: field(r.version),
        title: optional(r.title),
        updated: optional(r.updated),
        current: optional(r.current),
        image: r.image ? field(r.image, 700000) : '',
      };
    });
  }
  async updateRecord(workspace: string, doctype: string, id: string, base: string, changes: Row) {
    const data = await this.call('update_record', {
      workspace,
      doctype,
      record: id,
      base,
      edits: JSON.stringify(changes),
    });
    if (!Array.isArray(data.rows) || data.rows.length !== 1) throw invalid();
    const result = record(data.rows[0]);
    return {saved: result.outcome === 'saved', notice: field(result.notice)};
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
      editor: doctype && row.editor ? field(row.editor, 1500000) : undefined,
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
    return this.parse(method, await this.call(method, {...args, workspace}));
  }
  /** An agent chat read or send, with the allowance snapshot the site returns beside the rows. */
  async chat(method: 'messages' | 'post', workspace: string, args: Row): Promise<{rows: Row[]; budget?: Budget}> {
    const data = await this.call(method, {...args, workspace});
    return {rows: this.parse(method, data), budget: args.visibility === 'Agent' ? budget(data.budget) : undefined};
  }
  private parse(method: Action, data: Record<string, unknown>): Row[] {
    if (!Array.isArray(data.rows)) throw invalid();
    return data.rows.map((value): Row => {
      const row = record(value);
      if (method === 'mattermost_read' || method === 'mattermost_send') {
        return {id: field(row.id), title: optional(row.title), channel: optional(row.channel),
          root: optional(row.root), author: optional(row.author), body: optional(row.body),
          creation: optional(row.creation)};
      }
      if (method === 'chats') {
        const id = field(row.id);
        if (
          id !== 'legacy' &&
          !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)
        )
          throw invalid();
        return {id, title: field(row.title), updated: optional(row.updated), avatar: optional(row.avatar)};
      }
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
          origin: label(row.origin, 64),
          sender: label(row.sender, 80),
          // Only an agent reply that is not about a record links back to its private chat.
          conversation:
            row.source === 'Agent' && !row.record_id && typeof row.conversation === 'string' && chatId.test(row.conversation)
              ? row.conversation
              : '',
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
      const keys = method === 'project' || method === 'project_priority'
        ? ['id', 'title', 'status', 'priority', 'due', 'base', 'description', 'dependencies', 'owner', 'evidence', 'priorities', 'editable', 'truncated', 'notice', 'start', 'next', 'focus']
        :
        method === 'prepare'
          ? ['document_id', 'document_title']
          : method === 'records'
            ? ['name', 'title', 'status', 'updated']
            : method === 'connections'
              ? ['service', 'connected', 'account', 'address', 'primary']
              : method === 'order'
                ? ['name', 'transaction_date', 'status', 'supplier', 'currency', 'grand_total', 'project']
                : method === 'orders'
                  ? ['name', 'transaction_date', 'status']
                  : method === 'messages' ||
                      method === 'post' ||
                      method === 'residentTurns' ||
                      method === 'residentSend'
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
  if (service === 'whatsapp') return '';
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
    return /^https:\/\/mail\.google\.com\/mail\/u\/(?:0|[a-zA-Z0-9._%-]+%40[a-zA-Z0-9.-]+)\/#all\/[a-zA-Z0-9_-]+$/.test(raw) ? raw : '';
  return /^https:\/\/drive\.google\.com\/open\?id=[a-zA-Z0-9_-]+$/.test(raw) ? raw : '';
}

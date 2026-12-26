import { createHash, randomBytes } from 'node:crypto';

export const redirect = 'http://127.0.0.1:41879/muster/callback';
export type Transport = (url: string, init: RequestInit) => Promise<unknown>;
export type Space = {
  id: string;
  name: string;
  private: boolean;
  team: boolean;
  orders: boolean;
  mattermost?: boolean;
  github: boolean;
  autodesk: boolean;
  annotations: boolean;
  agent_avatar: string;
  agent_description: string;
  inbox: boolean;
  drafts: boolean;
  drawings: boolean;
  browser: boolean;
  browser_hosts: string[];
  browser_home?: string;
  files?: boolean;
  chat_access?: string;
  whatsapp?: boolean;
  gmail: boolean;
  drive: boolean;
  documents: boolean;
  records: boolean;
  record_types: string[];
  resident_limit?: number;
  industry: string;
  agent: boolean;
  agent_name: string;
  projects: boolean;
  learning: boolean;
  reviewer: boolean;
  model: string;
};
export type Home = { version?: string; site_id: string; user: string; name: string; workspaces: Space[] };
export type Result = { revoked?: boolean; site_id: string; rows: Record<string, string>[] };
export type Operation =
  | 'listDrafts'
  | 'draftHistory'
  | 'saveDraft'
  | 'loadDraft'
  | 'exportDraft'
  | 'attachments'
  | 'drawing'
  | 'mattermost_read'
  | 'mattermost_send'
  | 'inbox'
  | 'mark'
  | 'annotations'
  | 'annotate'
  | 'deleteAnnotation'
  | 'home'
  | 'cad_versions'
  | 'access_version'
  | 'chats'
  | 'messages'
  | 'post'
  | 'orders'
  | 'order'
  | 'project'
  | 'project_priority'
  | 'lessons'
  | 'propose'
  | 'review'
  | 'connections'
  | 'connect'
  | 'disconnect'
  | 'search'
  | 'document'
  | 'prepare'
  | 'record'
  | 'update_record'
  | 'records';
type Target = { origin: string; id: string; client: string; mcp: boolean };
type Credentials = Target & { mattermost?: Map<string, string>; token: string; refresh?: string };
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
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && url.hostname === '127.0.0.1')) throw invalid();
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
    signal: AbortSignal.timeout(48000),
  });
  if (!response.ok || !response.body) throw invalid();
  const reader = response.body.getReader();
  let size = 0;
  const chunks: Uint8Array[] = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (
      (size += value.length) >
      ((typeof init.body === 'string' &&
        /muster_enterprise\.api\.(document|drawing|exportDraft)/.test(init.body)) ||
      /api\.(document|drawing|exportDraft)$/.test(url)
        ? 27_000_000
        : 2_000_000)
    ) {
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

  async recordURL(args: Record<string, string>) {
    const a = this.auth;
    const result = await this.call('record', args);
    if (
      !a ||
      this.auth !== a ||
      result.rows[0]?.title !== args.record ||
      result.rows[0]?.subtitle !== args.doctype ||
      !/^[A-Za-z][A-Za-z ]+$/.test(args.doctype) ||
      /[\\/]/.test(args.record) ||
      /^\.{1,2}$/.test(args.record)
    )
      throw invalid();
    return (
      a.origin +
      '/desk/' +
      args.doctype.toLowerCase().replaceAll(' ', '-') +
      '/' +
      encodeURIComponent(args.record)
    );
  }
  async call(method: 'home'): Promise<Home>;
  async call(method: Exclude<Operation, 'home'>, args: Record<string, string>): Promise<Result>;
  async call(method: Operation, args: Record<string, string> = {}): Promise<Home | Result> {
    const a = this.auth;
    if (
      !a ||
      ![
        'listDrafts',
        'draftHistory',
        'saveDraft',
        'loadDraft',
        'exportDraft',
        'attachments',
        'drawing',
        'mattermost_read',
        'mattermost_send',
        'inbox',
        'mark',
        'home',
        'annotate',
        'annotations',
        'deleteAnnotation',
        'messages',
        'cad_versions',
        'access_version',
        'chats',
        'post',
        'project',
        'project_priority',
        'orders',
        'order',
        'lessons',
        'propose',
        'review',
        'connections',
        'connect',
        'disconnect',
        'search',
        'document',
        'prepare',
        'record',
        'records',
        'update_record',
      ].includes(method)
    )
      throw invalid();
    const fields: Record<string, string> = {};
    if (method !== 'home' && method !== 'access_version') fields.workspace = string(args.workspace);
    if (method === 'post' || method === 'messages') {
      if (!['Private', 'Team', 'Agent'].includes(args.visibility)) throw invalid();
      fields.visibility = args.visibility;
      if (args.conversation || args.avatar) {
        if (
          args.visibility !== 'Agent' ||
          !/^(legacy|[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12})$/.test(
            args.conversation
          )
        )
          throw invalid();
        fields.conversation = args.conversation;
        if (method === 'post' && args.avatar) fields.avatar = string(args.avatar, 20);
      }
    }
    if (method === 'mattermost_read' || method === 'mattermost_send') {
      for (const key of ['channel', 'root']) {
        if (!args[key]) continue;
        if (!/^[a-z0-9]{26}$/.test(args[key])) throw invalid();
        fields[key] = args[key];
      }
      if (method === 'mattermost_send') {
        if (!fields.channel) throw invalid();
        fields.body = string(args.body, 4000);
      }
    }
    if (method === 'mark') {
      fields.item = string(args.item, 128);
      if (!['1', '0'].includes(args.read)) throw invalid();
      fields.read = args.read;
    }
    if (method === 'attachments' || method === 'drawing') {
      fields.doctype = string(args.doctype, 100);
      fields.record = string(args.record, 140);
      if (method === 'drawing') {
        fields.attachment = string(args.attachment, 140);
        fields.page = string(args.page || '1', 5);
        if (args.geometry) fields.geometry = string(args.geometry, 200000);
      }
    }
    if (method === 'saveDraft') {
      fields.kind = string(args.kind, 20);
      fields.title = string(args.title, 140);
      for (const [k, max] of Object.entries({
        body: 50000,
        remarks: 4000,
        recipient: 500,
        draft: 140,
        base: 140,
      })) {
        const value = args[k] ?? '';
        if (typeof value !== 'string' || value.length > max) throw invalid();
        fields[k] = value;
      }
    }
    if (['loadDraft', 'draftHistory', 'exportDraft'].includes(method)) {
      fields.draft = string(args.draft, 140);
      if (method !== 'draftHistory' && args.revision) fields.revision = string(args.revision, 140);
      if (method === 'exportDraft') {
        if (!fields.revision || !['pdf', 'docx', 'xlsx', 'pptx'].includes(args.format)) throw invalid();
        fields.format = args.format;
      }
    }
    if (method === 'post') fields.body = string(args.body, 4000);
    if (method === 'post' && args.visibility === 'Agent') {
      if (args.files) fields.files = string(args.files, 7100000);
      if (args.access_mode) fields.access_mode = string(args.access_mode, 16);
      if (args.record_type) fields.record_type = string(args.record_type, 100);
      if (args.record) fields.record = string(args.record, 140);
    }
    if (method === 'post' && args.request_id) fields.request_id = string(args.request_id, 100);
    if (['connect', 'disconnect', 'search'].includes(method)) {
      if (
        !(method !== 'search' && args.service === 'mattermost') &&
        !(method === 'search' && args.service === 'whatsapp') &&
        !['gmail', 'drive', 'github', 'autodesk'].includes(args.service)
      )
        throw invalid();
      fields.service = args.service;
    }
    if (['annotations', 'annotate', 'deleteAnnotation'].includes(method))
      fields.document = string(args.document, 2048);
    if (method === 'deleteAnnotation') fields.note = string(args.note);
    if (method === 'annotate') {
      fields.body = string(args.body, 1000);
      fields.anchor = string(args.anchor, 80);
      if (!['pdf', 'docx', 'xlsx', 'pptx'].includes(args.format)) throw invalid();
      fields.format = args.format;
    }
    if (method === 'search') fields.query = string(args.query, 200);
    if (method === 'order' || method === 'prepare') fields.order = string(args.order, 140);
    if (method === 'prepare') {
      if (!['order', 'site', 'handover'].includes(args.kind)) throw invalid();
      fields.kind = args.kind;
    }
    if (method === 'document') {
      fields.document = string(args.document, 2048);
      if (args.edits) fields.edits = string(args.edits, 50000);
      if (!['preview', 'pdf', 'xlsx', 'docx', 'pptx', 'slides', 'word_preview'].includes(args.format))
        throw invalid();
      fields.format = args.format;
    }
    if (method === 'cad_versions') fields.item = string(args.item, 200);
    if (method === 'project') {
      if (args.start) fields.start = /^\d{1,6}$/.test(args.start) ? args.start : '0';
      if (args.task) fields.task = string(args.task, 140);
    }
    if (method === 'project_priority') {
      if (!a.mcp) throw invalid();
      fields.task = string(args.task, 140);
      fields.base = string(args.base, 64);
      fields.priority = string(args.priority, 140);
    }
    if (method === 'update_record') {
      if (!a.mcp) throw invalid();
      fields.doctype = string(args.doctype, 100);
      fields.record = string(args.record, 140);
      fields.base = string(args.base, 64);
      fields.edits = string(args.edits, 16000);
    }
    if (method === 'records' || method === 'record') {
      fields.doctype = string(args.doctype, 100);
      if (method === 'record') fields.record = string(args.record, 140);
      else fields.query = args.query ? string(args.query, 120) : '';
    }
    if (method === 'propose') {
      fields.body = string(args.body, 4000);
      fields.reason = string(args.reason, 1000);
    }
    if (method === 'review' || (method === 'propose' && (args.lesson || args.base))) {
      fields.lesson = string(args.lesson);
      fields.base = string(args.base);
    }
    if (method === 'review') {
      if (!['Approve', 'Reject', 'Withdraw'].includes(args.decision)) throw invalid();
      fields.decision = args.decision;
    }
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
      const origins = (a.mattermost = new Map<string, string>());
      return {
        site_id: a.id,
        version: typeof v.version === 'string' ? v.version : undefined,
        user: string(v.user),
        name: string(v.name ?? a.origin),
        workspaces: v.workspaces.map((row) => {
          const w = record(row);
          if (w.mattermost === true) {
            const origin = string(w.mattermost_origin);
            if (!origin.startsWith('https://') || new URL(origin).origin !== origin) throw invalid();
            origins.set(string(w.id), origin);
          }
          return {
            id: string(w.id),
            name: string(w.name),
            mattermost: w.mattermost === true,
            github: w.github === true,
            autodesk: w.autodesk === true,
            annotations: w.annotations === true && w.documents === true,
            agent_avatar: string(w.agent_avatar || 'spark'),
            agent_description: w.agent_description ? string(w.agent_description) : '',
            inbox: w.inbox === true,
            drafts: w.drafts === true,
            drawings: w.drawings === true,
            browser: w.browser === true,
            browser_hosts: Array.isArray(w.browser_hosts) ? w.browser_hosts.map((h) => string(h, 255)) : [],
            browser_home: w.browser_home ? string(w.browser_home, 512) : undefined,
            files: a.mcp && w.files === true,
            chat_access: typeof w.chat_access === 'string' ? w.chat_access : 'workspace',
            whatsapp: w.whatsapp === true,
            gmail: w.gmail === true,
            drive: w.drive === true,
            private: w.private === true,
            team: w.team === true,
            orders: w.orders === true,
            documents: w.documents === true && w.orders === true,
            resident_limit: typeof w.resident_limit === 'number' ? w.resident_limit : 0,
            records: w.records === true,
            record_types: Array.isArray(w.record_types) ? w.record_types.map((x) => string(x, 100)) : [],
            agent: w.agent === true,
            agent_name: string(w.agent_name || 'Agent'),
            industry: string(w.industry || 'General'),
            model: w.model ? string(w.model) : '',
            projects: w.projects === true,
            learning: w.learning === true && w.memory_navigation === true,
            reviewer: w.memory_navigation === true && w.learning === true && w.reviewer === true,
          };
        }),
      };
    }
    if (method === 'disconnect') return { site_id: a.id, rows: [], revoked: v.revoked === true };
    if (method === 'connect') {
      const endpoint = new URL(string(v.url, 8192));
      const redirectURI = new URL(string(endpoint.searchParams.get('redirect_uri'), 1024));
      const approved =
        fields.service === 'mattermost'
          ? a.mattermost?.get(fields.workspace) + '/oauth/authorize'
          : fields.service === 'github'
          ? 'https://github.com/login/oauth/authorize'
          : fields.service === 'autodesk'
            ? 'https://developer.api.autodesk.com/authentication/v2/authorize'
            : 'https://accounts.google.com/o/oauth2/v2/auth';
      const callback = ['github', 'autodesk', 'mattermost'].includes(fields.service) ? 'providers' : 'google';
      if (
        endpoint.searchParams.getAll('redirect_uri').length !== 1 ||
        endpoint.origin + endpoint.pathname !== approved ||
        endpoint.username ||
        endpoint.password ||
        endpoint.hash ||
        redirectURI.href !== a.origin + '/api/method/muster_enterprise.' + callback + '.callback'
      )
        throw invalid();
      return { site_id: a.id, rows: [{ url: endpoint.href }] };
    }
    if (!Array.isArray(v.rows)) throw invalid();
    const keys = method === 'project' || method === 'project_priority'
        ? ['id', 'title', 'status', 'priority', 'due', 'base', 'description', 'dependencies', 'owner', 'evidence', 'priorities', 'editable', 'truncated', 'notice', 'start', 'next', 'focus']
        :
      method === 'mattermost_read' || method === 'mattermost_send'
        ? ['id', 'title', 'channel', 'root', 'author', 'body', 'creation']
        : method === 'cad_versions'
        ? ['title', 'version', 'updated', 'image', 'current']
        : method === 'access_version'
          ? ['version']
          : method === 'chats'
            ? ['id', 'title', 'avatar', 'updated']
            : method === 'attachments'
              ? ['id', 'title', 'updated', 'size']
              : method === 'drawing'
                ? ['id', 'title', 'data', 'version', 'geometry']
                : method === 'inbox' || method === 'mark'
                  ? ['id', 'title', 'detail', 'creation', 'read', 'source', 'record_id', 'record_type']
                  : method === 'exportDraft'
                    ? ['data', 'filename']
                    : ['listDrafts', 'loadDraft', 'saveDraft', 'draftHistory'].includes(method)
                      ? ['id', 'base', 'kind', 'title', 'recipient', 'body', 'remarks', 'updated']
                      : ['annotations', 'annotate', 'deleteAnnotation'].includes(method)
                        ? ['id', 'anchor', 'body', 'format', 'creation']
                        : method === 'document' && fields.format !== 'preview'
                          ? ['data', 'filename']
                          : method === 'update_record'
                            ? ['outcome', 'notice', 'updated']
                            : method === 'document' || method === 'record'
                              ? [
                                  'title',
                                  'subtitle',
                                  'kind',
                                  'status',
                                  'editor',
                                  'columns',
                                  'values',
                                  'footer',
                                  'updated',
                                  'grand_total',
                                  'company',
                                  'project',
                                  'transaction_date',
                                  'currency',
                                  'order_status',
                                  'source_id',
                                  'source_type',
                                  'supplier',
                                ]
                              : method === 'records'
                                ? ['name', 'title', 'status', 'updated']
                                : method === 'prepare'
                                  ? ['document_id', 'document_title']
                                  : method === 'search'
                                    ? ['title', 'detail', 'url']
                                    : method === 'connections'
                                      ? ['service', 'connected']
                                      : method === 'orders' || method === 'order'
                                        ? [
                                            'name',
                                            'status',
                                            'transaction_date',
                                            'supplier',
                                            'currency',
                                            'grand_total',
                                            'project',
                                          ]
                                        : ['lessons', 'review', 'propose'].includes(method)
                                          ? [
                                              'id',
                                              'title',
                                              'body',
                                              'reason',
                                              'status',
                                              'base',
                                              'previous',
                                              'owner',
                                              'publication',
                                            ]
                                          : [
                                              'owner',
                                              'body',
                                              'creation',
                                              'author',
                                              'document_title',
                                              'document_id',
                                              'document_format',
                                              'record_type',
                                              'record_id',
                                            ];
    return {
      site_id: a.id,
      rows: v.rows.map((row) =>
        Object.fromEntries(
          keys.map((k) => [
            k,
            record(row)[k] == null || record(row)[k] === ''
              ? ''
              : string(
                  record(row)[k],
                  k === 'data'
                    ? 12 * 1024 * 1024
                    : k === 'values' || k === 'editor' || k === 'image'
                      ? 1_500_000
                      : k === 'geometry'
                        ? 200000
                        : k === 'body'
                          ? 50000
                          : 16000
                ),
          ])
        )
      ),
    };
  }
}

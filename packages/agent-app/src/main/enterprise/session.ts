import { nativeRequest, nativeResponse } from './native-flow.ts';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { isAgentAvatar } from '../../shared/agent-avatars.ts';

export const redirect = 'http://127.0.0.1:41879/muster/callback';
export const discoveryTimeout = 8000;
export type SignInProblem = 'unreachable' | 'incompatible' | 'address' | 'port' | 'browser' | 'ended';
export class SignInError extends Error {
  readonly problem: SignInProblem;
  constructor(problem: SignInProblem, message: string) {
    super(message);
    this.name = 'SignInError';
    this.problem = problem;
  }
}
const ended = (message = 'Sign-in ended. Start again when you are ready.') => new SignInError('ended', message);
function transient(error: unknown) {
  const status = (error as { status?: unknown } | null)?.status;
  if (typeof status === 'number') return status === 408 || status === 425 || status === 429 || status >= 500;
  const name = (error as { name?: unknown } | null)?.name;
  return name === 'TimeoutError' || name === 'AbortError' || error instanceof TypeError;
}
export type Transport = (url: string, init: RequestInit) => Promise<unknown>;
export type Resident = { id: string; name: string; avatar: string; task: string; interval: string; next_check: string; paused: boolean; updated: string };
export type Space = {
  nativeFlow?: boolean;
  id: string;
  name: string;
  private: boolean;
  team: boolean;
  orders: boolean;
  mattermost?: boolean;
  github: boolean;
  atlassian?:boolean;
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
  email?: boolean;
  outlook?: boolean;
  gmail: boolean;
  gchat?: boolean;
  drive: boolean;
  /** Connections the administrator granted that still wait on the provider's sign-in setup in Frappe. */
  needs_setup?: string[];
  /** Whether Flow tools can load here. Absent from older sites, which are asked anyway. */
  flow?: boolean;
  documents: boolean;
  records: boolean;
  record_types: string[];
  implementation_room?: boolean;
  resident_limit?: number;
  resident_remaining?: number;
  residents?: Resident[];
  industry: string;
  agent: boolean;
  agent_name: string;
  projects: boolean;
  project_catalog?: boolean;
  project_creation?: boolean;
  project_discussion?: boolean;
  project_orchestration?: boolean;
  document_assistance?: boolean;
  learning: boolean;
  reviewer: boolean;
  model: string;
};
const labelKeys = new Set('app inbox new_chat search projects discussion board team notes settings skills memory connections drafts records orders pinned chats workspace agent automations ledger access browser computer files message send sign_out appearance notifications account commands'.split(' '));
export function displayLabels(data:unknown):Record<string,string> {
  if(!data || typeof data!=='object' || Array.isArray(data))return {};
  return Object.fromEntries(Object.entries(data).filter(([key,v])=>labelKeys.has(key) && typeof v==='string' &&
    v.trim() && v===v.trim() && Array.from(v).length<=40 && !/[<>\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(v)));
}
export type Home = { sync?: string; frontend?:{name:string;digest:string};can_review_flow?:boolean;labels?:Record<string,string>; team_widgets?:string[]; version?: string; site_id: string; user: string; name: string; workspaces: Space[] };
type DailyBudget = { used: number; limit: number; day: string; spent?: number; allowance?: number; currency?: string };
function readBudget(raw: unknown): DailyBudget | undefined {
  if (!raw || typeof raw !== 'object') return;
  const {used, limit, day, spent, allowance, currency} = raw as DailyBudget;
  if (!Number.isSafeInteger(used) || used < 0 || !Number.isSafeInteger(limit) || limit <= 0 ||
      typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return;
  // Money only as a complete, finite pair in an ISO currency; otherwise the meter stays in tokens.
  const money = typeof spent === 'number' && Number.isFinite(spent) && spent >= 0 && spent < 1e12 &&
    typeof allowance === 'number' && Number.isFinite(allowance) && allowance > 0 && allowance < 1e12 &&
    typeof currency === 'string' && /^[A-Z]{3}$/.test(currency);
  return money ? {used, limit, day, spent, allowance, currency} : {used, limit, day};
}
/** The server's fixed allowance sentence, or undefined. Only its own shape crosses IPC, never a trace. */
function allowanceRefusal(text: string) {
  const found = /(You've used [^"\\\n]{1,32}? of your [^"\\\n]{1,32}? daily chat (?:allowance|tokens)\.|This workspace has used [^"\\\n]{1,32}? of its [^"\\\n]{1,32}? monthly allowance\.)/.exec(text);
  return found?.[1];
}
export class ManagedChatError extends Error {}
export type DeviceTool = {action: 'computer'|'search'|'read_page'|'open_url'; target:string; task:string};
function toolResult(value:unknown,mode:string):DeviceTool|undefined {
  if (!value || typeof value!=='object')return;
  const {action,target,task}=value as DeviceTool;
  if (typeof target!=='string'||target.length>2048||typeof task!=='string'||task.length>500||/[\x00-\x1f\x7f]/.test(target+task))return;
  if (mode==='computer' && action==='computer' && target.trim() && target.length<=100 && task.trim())return {action,target,task};
  if (mode==='browser' && ((action==='read_page'&&!target)||(action==='search'&&target.trim()&&target.length<=300)))return {action,target,task};
  if (mode==='browser'&&action==='open_url') {
    try{const u=new URL(target);if(u.protocol==='https:'&&!u.username&&!u.password)return {action,target:u.href,task};}catch{return;}
  }
}
export type Result = { device_tool?: DeviceTool; computer_use?: boolean; public_web?: boolean; personal_skills?: boolean; personal_plugins?: boolean; budget?: DailyBudget; revoked?: boolean; site_id: string; rows: Record<string, string>[] };
export type Operation =
  | 'fileReview'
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
  | 'inbox_task'
  | 'mark'
  | 'annotations'
  | 'annotate'
  | 'deleteAnnotation'
  | 'home'
  | 'cad_versions'
  | 'access_version'
  | 'chats'
  | 'chat_action'
  | 'messages'
  | 'post'
  | 'orders'
  | 'order'
  | 'project'
  | 'project_catalog' | 'project_create' | 'project_messages' | 'project_message'
  | 'project_priority'
  | 'project_run'
  | 'project_room'
  | 'project_direct'
  | 'implementationTasks'
  | 'skills'
  | 'flow_catalog'
  | 'flow_pending'
  | 'flow_decide'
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
  | 'records'
  | 'createResident'
  | 'changeResident'
  | 'residentTurns'
  | 'residentSend';
type Target = { origin: string; id: string; client: string; mcp: boolean };
type Credentials = Target & { mailSites?:Map<string,string>; residents?: Map<string, Set<string>>; mattermost?: Map<string, string>; runnable?: Set<string>; token: string; refresh?: string };
const oauth = '/api/method/frappe.integrations.oauth2.';
const api = '/api/method/muster_enterprise.api.';
const nonce = () => randomBytes(32).toString('base64url');
const invalid = () => new Error('Your organisation could not verify this request.');
const setupKeys = new Set(['atlassian', 'email', 'outlook', 'gmail', 'drive', 'gchat', 'github', 'autodesk', 'whatsapp', 'mattermost']);
const record = (v: unknown): Record<string, unknown> => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw invalid();
  return v as Record<string, unknown>;
};
function string(v: unknown, max = 256) {
  if (typeof v !== 'string' || !v.trim() || v.length > max) throw invalid();
  return v;
}
export function reviewScope(method: string, raw: unknown, row: Record<string, string>) {
  if (method === 'inbox' || method === 'mark') {
    const id = record(raw).conversation;
    return row.source === 'Agent' && !row.record_id && typeof id === 'string' &&
      /^(?:legacy|[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12})$/.test(id)
      ? { ...row, conversation: id } : row;
  }
  if (method !== 'messages') return row;
  const value = record(raw).review_workspace;
  const scoped =
    row.record_type === 'Task' &&
    /^TASK-[A-Za-z0-9-]{1,60}$/.test(row.record_id || '') &&
    typeof value === 'string' &&
    value === value.trim() &&
    /^[^\u0000-\u001f\u007f]{1,140}$/.test(value);
  return { ...row, review_workspace: scoped ? value : '' };
}
function label(v: unknown, max: number) {
  if (typeof v !== 'string') return '';
  return v
    .replace(/[\p{Cc}\p{Cf}]/gu, ' ')
    .replace(/\S*@\S*/g, ' ')
    .replace(/[<>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
    .trim();
}
const count = (v: unknown) => (Number.isSafeInteger(v) && (v as number) > 0 ? (v as number) : 0);
const stamp = (v: unknown) => (typeof v === 'string' && /^[0-9T:. +-]{0,40}$/.test(v) ? v : '');
function residentFields(w: Record<string, unknown>, ids: Map<string, Set<string>>) {
  const resident_limit = count(w.resident_limit);
  const residents: Resident[] = resident_limit && Array.isArray(w.residents)
    ? w.residents.slice(0, resident_limit).map((raw) => {
        const r = record(raw);
        const interval = typeof r.interval === 'number' ? String(r.interval) : r.interval;
        if (typeof interval !== 'string' || !/^[1-9]\d{0,2}$/.test(interval) || Number(interval) > 168) throw invalid();
        return {
          id: string(r.id, 140),
          name: label(r.name, 80) || 'Agent',
          avatar: isAgentAvatar(r.avatar) ? r.avatar : 'robot',
          task: label(r.task, 2000),
          interval,
          next_check: stamp(r.next_check),
          paused: r.paused === true,
          updated: stamp(r.updated),
        };
      })
    : [];
  ids.set(string(w.id), new Set(residents.map((r) => r.id)));
  return { resident_limit, resident_remaining: Math.min(resident_limit, count(w.resident_remaining)), residents };
}
const runStates = ['queued', 'running', 'review', 'blocked', 'failed'];
const roomKinds = ['member', 'task', 'event', 'capability'];
const roomFields = ['kind', 'id', 'name', 'role', 'manager', 'avatar', 'state', 'task', 'actor', 'recipient', 'phase', 'body', 'at', 'conversation'] as const;
const roomLimits: Record<(typeof roomFields)[number], number> = {
  kind: 10, id: 140, name: 140, role: 140, manager: 140, avatar: 32, state: 64, task: 140,
  actor: 140, recipient: 140, phase: 64, body: 4000, at: 64, conversation: 36,
};
export function projectRoomRows(rows: unknown[]) {
  if (rows.length > 2000) throw invalid();
  return rows.map((raw) => {
    const r = record(raw);
    const row = {} as Record<(typeof roomFields)[number], string>;
    for (const key of roomFields) {
      const value = r[key];
      if (value != null && (typeof value !== 'string' || value.length > roomLimits[key] || runUnsafe.test(value))) throw invalid();
      row[key] = (value as string | undefined) ?? '';
      if (key !== 'body' && /[\n\r<>]/.test(row[key])) throw invalid();
    }
    if (!roomKinds.includes(row.kind) || !row.id || (row.conversation && !runConversation.test(row.conversation)))
      throw invalid();
    if (/\S@\S/.test(row.name + ' ' + row.role)) throw invalid();
    return row;
  });
}
const flowUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const flowStatuses = ['pending', 'applied', 'denied', 'expired'];
const flowLimits = { request_id: 36, tool: 140, title: 200, details: 16384, created: 64, status: 16 } as const;
export type FlowRow = Record<keyof typeof flowLimits, string>;
export function flowRows(rows: unknown[]): FlowRow[] {
  if (rows.length > 200) throw invalid();
  return rows.map((raw) => {
    const r = record(raw);
    const row = {} as FlowRow;
    for (const key of Object.keys(flowLimits) as (keyof typeof flowLimits)[]) {
      const value = r[key];
      if (typeof value !== 'string' || value.length > flowLimits[key] || runUnsafe.test(value)) throw invalid();
      if (key !== 'details' && /[\n\r<>]/.test(value)) throw invalid();
      row[key] = value;
    }
    if (!flowUuid.test(row.request_id) || !flowStatuses.includes(row.status) || !row.tool || !row.title) throw invalid();
    return row;
  });
}
export function flowDecision(args: Record<string, string>) {
  if (typeof args.request_id !== 'string' || !flowUuid.test(args.request_id)) throw invalid();
  if (args.decision !== 'approve' && args.decision !== 'deny') throw invalid();
  return { request_id: args.request_id, decision: args.decision };
}
const runConversation = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const runUnsafe = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/;
export function projectRunRows(rows: unknown[], task: string) {
  if (rows.length > 1) throw invalid();
  return rows.map((raw) => {
    const r = record(raw);
    const text = (key: string, max: number) => {
      const value = r[key];
      if (value == null) return '';
      if (typeof value !== 'string' || value.length > max || runUnsafe.test(value)) throw invalid();
      return value;
    };
    const row = {
      state: text('state', 16),
      stage: text('stage', 140),
      result: text('result', 4000),
      task: text('task', 140),
      title: text('title', 140),
      origin: text('origin', 64),
      conversation: text('conversation', 36),
      updated: text('updated', 64),
      steps: text('steps', 64000),
    };
    if (!runStates.includes(row.state) || row.task !== task || (row.conversation && !runConversation.test(row.conversation)))
      throw invalid();
    let steps: unknown;
    try {
      steps = JSON.parse(row.steps || '[]');
    } catch {
      throw invalid();
    }
    if (!Array.isArray(steps) || steps.length > 200) throw invalid();
    row.steps = JSON.stringify(
      steps.map((step) => {
        const s = record(step);
        const field = (key: string, max: number) => {
          const value = s[key];
          if (typeof value !== 'string' || value.length > max || runUnsafe.test(value)) throw invalid();
          return value;
        };
        return { at: field('at', 64), actor: field('actor', 64), phase: field('phase', 64), detail: field('detail', 8000) };
      })
    );
    return row;
  });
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
    signal: init.signal ?? AbortSignal.timeout(48000),
  });
  if (!response.ok || !response.body) throw Object.assign(invalid(), { status: response.status });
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
  private pending?: Target & { state: string; verifier: string; url: string };
  private auth?: Credentials;
  isMailboxLink(url:URL) {
    return this.auth?.origin === url.origin && /^\/(?:desk|app)\/communication\/[a-zA-Z0-9_-]+$/.test(url.pathname) && !url.search && !url.hash;
  }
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
    let origin: string;
    try {
      origin = siteOrigin(site);
    } catch {
      throw new SignInError(
        'address',
        'Enter your organisation’s site address, such as erp.company.com. Only https:// addresses are supported.'
      );
    }
    const incompatible = () =>
      new SignInError(
        'incompatible',
        `${origin} answered, but Muster Enterprise is not available there. Check the address or ask your IT team to install Muster on this site.`
      );
    let reply: unknown;
    for (let attempt = 1; ; attempt++) {
      try {
        reply = await this.send(origin + api + 'discover', {
          method: 'GET',
          signal: AbortSignal.timeout(discoveryTimeout),
        });
        break;
      } catch (error) {
        if (generation !== this.generation) throw ended();
        if (!transient(error)) throw incompatible();
        if (attempt >= 2)
          throw new SignInError(
            'unreachable',
            `Muster couldn’t reach ${origin}. Check the address and your connection, or ask your IT team whether the site is online.`
          );
        await new Promise((resolve) => setTimeout(resolve, 250));
        if (generation !== this.generation) throw ended();
      }
    }
    if (generation !== this.generation) throw ended();
    let client: string, id: string, mcp: boolean;
    try {
      const res = record(record(reply).message);
      if (res.version !== 1) throw invalid();
      client = string(res.client_id);
      id = string(res.site_id);
      mcp = res.mcp === true;
    } catch {
      throw incompatible();
    }
    const state = nonce(),
      verifier = nonce();
    const query = new URLSearchParams({
      client_id: client,
      redirect_uri: redirect,
      response_type: 'code',
      scope: 'openid',
      state,
      code_challenge_method: 'S256',
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    });
    const url = origin + oauth + 'authorize?' + query;
    this.pending = { state, verifier, client, origin, id, mcp, url };
    return { url, origin };
  }

  pendingSignIn() {
    const p = this.pending;
    return p ? { url: p.url, origin: p.origin } : undefined;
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
    if (result.isError) {
      // Only a fixed local explanation can cross IPC. Never display provider traces or ERP records.
      if (method === 'tools/call' && (params as {arguments?: {method?: string}}).arguments?.method === 'muster_enterprise.api.post') {
        const message = JSON.stringify(result.content ?? '').slice(0, 20000);
        const refusal = allowanceRefusal(message);
        if (refusal) throw new ManagedChatError(refusal);
        if (message.includes('remaining daily model budget'))
          throw new ManagedChatError('This request exceeds your remaining daily model budget.');
        if (message.includes('model could not answer'))
          throw new ManagedChatError('The assigned model could not answer.');
      }
      throw invalid();
    }
    return result;
  }

  async planComputer(workspace:string,prompt:string,screen:string,requestId:string,conversation:string) {
    const a=this.auth;
    if(!a)throw invalid();
    const res=record(await this.send(a.origin+api+'computer_step',{
      method:'POST',headers:{Authorization:'Bearer '+a.token,'Content-Type':'application/json'},
      body:JSON.stringify({workspace:string(workspace,140),prompt:string(prompt,600),screen:string(screen,3000),request_id:string(requestId,36),conversation:string(conversation,36)})
    }));
    const result=record(res.message);
    const action=string(result.action,16),summary=string(result.summary,300);
    if(a!==this.auth||result.site_id!==a.id||!['click','set_value','done'].includes(action))throw invalid();
    const element=action==='done'?undefined:result.element;
    if(action!=='done'&&(typeof element!=='number'||!Number.isSafeInteger(element)||element<1))throw invalid();
    return {action,summary,element:element as number|undefined,value:action==='set_value'?string(result.value,500):undefined};
  }

  async nativeFlow(args: Record<string,string>) {
    const a = this.auth;
    if (!a) throw invalid();
    // Interactive decisions must never travel through the model's MCP session.
    const res = record(await this.send(a.origin + api + 'flow_interact', {
      method: 'POST', headers: {Authorization: 'Bearer ' + a.token, 'Content-Type': 'application/json'},
      body: JSON.stringify(nativeRequest(args)),
    }));
    if (this.auth !== a) throw invalid();
    return nativeResponse(res.message, a.id);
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
  async call(method: 'createResident' | 'changeResident', args: Record<string, string>): Promise<Home>;
  async call(method: Exclude<Operation, 'home' | 'createResident' | 'changeResident'>, args: Record<string, string>): Promise<Result>;
  async call(method: Operation, args: Record<string, string> = {}): Promise<Home | Result> {
    const a = this.auth;
    if (
      !a ||
      ![
        'fileReview',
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
        'inbox_task',
        'mark',
        'home',
        'annotate',
        'annotations',
        'deleteAnnotation',
        'messages',
        'cad_versions',
        'access_version',
        'chats',
        'chat_action',
        'post',
        'project',
        'project_catalog','project_create','project_messages','project_message',
        'project_priority',
        'project_run',
        'project_room',
        'project_direct',
        'skills',
        'flow_catalog',
        'implementationTasks',
        'flow_pending',
        'flow_decide',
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
        'createResident',
        'changeResident',
        'residentTurns',
        'residentSend',
      ].includes(method)
    )
      throw invalid();
    const fields: Record<string, string> = {};
    if (method !== 'home' && method !== 'access_version') fields.workspace = string(args.workspace);
    if (method === 'fileReview') {
      if (!['draft','upload','document','cad','plan'].includes(args.kind)) throw invalid();
      fields.kind=args.kind;
      fields.reference=string(args.reference,2048);
      if(args.revision) fields.revision=string(args.revision,140);
      if(args.pins!==undefined){
        fields.pins=string(args.pins,64000);
        if(args.base) fields.base=string(args.base,32);
      }
      const response=record(await this.send(a.origin+api+'fileReview',{
        method:'POST',headers:{Authorization:'Bearer '+a.token,'Content-Type':'application/json'},
        body:JSON.stringify(fields)
      }));
      const result=record(response.message);
      if(this.auth!==a||result.site_id!==a.id||!Array.isArray(result.rows)||result.rows.length!==1)throw invalid();
      const row=record(result.rows[0]);
      if(typeof row.base!=='string'||! /^(?:[a-f0-9]{32})?$/.test(row.base))throw invalid();
      return {site_id:a.id,rows:[{base:row.base,pins:string(row.pins,64000)}]};
    }
    if (method === 'createResident') {
      const name = string(args.name, 80).trim();
      const task = string(args.task, 2000).trim();
      if (/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(name) || /[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(task) ||
          !isAgentAvatar(args.avatar) || typeof args.interval !== 'string' || !/^[1-9]\d{0,2}$/.test(args.interval) || Number(args.interval) > 168)
        throw invalid();
      Object.assign(fields, { name, avatar: args.avatar, task, interval: args.interval });
    }
    if (method === 'changeResident' || method === 'residentTurns' || method === 'residentSend') {
      if (typeof args.agent !== 'string' || !a.residents?.get(fields.workspace)?.has(args.agent)) throw invalid();
      fields.agent = args.agent;
      if (method === 'changeResident') {
        if (!['pause', 'resume', 'delete'].includes(args.action)) throw invalid();
        fields.action = args.action;
      }
      if (method === 'residentSend') {
        fields.body = string(args.body, 4000);
        if (typeof args.request_id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(args.request_id))
          throw invalid();
        fields.request_id = args.request_id;
      }
    }
    if (method === 'chat_action') {
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(args.conversation)
          || !['rename','archive','restore'].includes(args.action)) throw invalid();
      fields.conversation=args.conversation;
      fields.action=args.action;
      if(args.action==='rename'){
        const title=string(args.title,140).trim();
        if(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(title))throw invalid();
        fields.title=title;
      }
    }
    if (method === 'post' || method === 'messages') {
      if (!['Private', 'Team', 'Agent'].includes(args.visibility)) throw invalid();
      fields.visibility = args.visibility;
      if (method === 'messages' && args.visibility === 'Team' && args.receipt)
        fields.receipt = string(args.receipt, 100);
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
    if (method === 'inbox_task') {
      fields.item = string(args.item, 128);
      fields.target = args.target ? string(args.target) : '';
      const title = args.title ?? '';
      if (typeof title !== 'string' || title.length > 115 || /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069<>]/.test(title))
        throw invalid();
      fields.title = title.trim();
      if (args.start !== '0' && args.start !== '1') throw invalid();
      if (args.start === '1' && (!fields.target || !fields.title)) throw invalid();
      fields.start = args.start;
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
      if (args.device_tools) {
        if (!['computer','browser'].includes(args.device_tools) || !args.conversation || args.files || args.record ||
            (args.device_tools==='computer' && args.access_mode!=='full')) throw invalid();
        fields.device_tools=args.device_tools;
      }
      if (args.access_mode) fields.access_mode = string(args.access_mode, 16);
      if (args.record_type) fields.record_type = string(args.record_type, 100);
      if (args.record) fields.record = string(args.record, 140);
    }
    if (method === 'post' && args.document_action==='draft' && args.visibility==='Agent') fields.document_action='draft';
    if (method === 'post' && args.request_id) fields.request_id = string(args.request_id, 100);
    if (['connect', 'disconnect', 'search'].includes(method)) {
      if (
        !(method !== 'search' && args.service === 'mattermost') &&
        !(method === 'search' && args.service === 'whatsapp') &&
        !(method !== 'search' && args.service === 'gchat') &&
        !['atlassian','email','outlook','gmail', 'drive', 'github', 'autodesk'].includes(args.service)
      )
        throw invalid();
      fields.service = args.service;
      if(args.account !== undefined){
        if(fields.service !== 'gmail' || typeof args.account!=='string' ||
           (method==='connect' ? args.account!=='new' : !/^[a-zA-Z0-9_-]{1,140}$/.test(args.account))) throw invalid();
        fields.account=args.account;
      }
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
    if (method === 'project_messages'||method==='project_message'){
      fields.project=string(args.project,140);
      const nonce = (value:string)=>{
        if(typeof value!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value))throw invalid();
        return value;
      };
      if(method==='project_message'){
        fields.body=string(args.body,4000).trim();
        if(!fields.body)throw invalid();
        fields.request_id=nonce(args.request_id);
      }else if(args.receipt)fields.receipt=nonce(args.receipt);
    }
    if (method === 'project_create'){
      if(!['workspace','private'].includes(args.audience)||!/^[a-f0-9-]{36}$/.test(args.request_id))throw invalid();
      fields.title=string(args.title,140);fields.audience=args.audience;fields.tasks=string(args.tasks,16000);fields.request_id=args.request_id;
    }
    if(['project','project_run','project_room','project_direct','listDrafts','saveDraft'].includes(method)&&args.project)fields.project=string(args.project,140);
    if (method === 'project') {
      if (args.start) fields.start = /^\d{1,6}$/.test(args.start) ? args.start : '0';
      if (args.task) fields.task = string(args.task, 140);
    }
    if (method === 'project_run') {
      if (typeof args.task !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,139}$/.test(args.task)) throw invalid();
      fields.task = args.task;
    }
    if (method === 'project_direct') {
      const task = args.task ?? '';
      if (typeof task !== 'string' || (task && !/^[A-Za-z0-9][A-Za-z0-9._-]{0,139}$/.test(task))) throw invalid();
      fields.task = task;
      fields.body = string(args.body, 1500);
      if (runUnsafe.test(fields.body)) throw invalid();
      if (typeof args.request_id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(args.request_id))
        throw invalid();
      fields.request_id = args.request_id;
      const recipient = args.recipient ?? '';
      if (typeof recipient !== 'string' || (recipient && !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(recipient))) throw invalid();
      if (recipient) fields.recipient = recipient;
    }
    if (method === 'project_priority') {
      if (!a.mcp) throw invalid();
      fields.task = string(args.task, 140);
      fields.base = string(args.base, 64);
      fields.priority = string(args.priority, 140);
    }
    if (method === 'flow_decide') Object.assign(fields, flowDecision(args));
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
    // The renderer never supplies a function name, project, or arguments for this read.
    if (method === 'implementationTasks') {
      const catalog = await this.call('flow_catalog', {workspace: fields.workspace});
      const tool = 'hybrowlabs_implementation__get_tasks';
      if (this.auth !== a || !catalog.rows.some(r => r.name === tool && r.confirmation === 'no')) throw invalid();
      const request_id = randomUUID();
      const input = {workspace:fields.workspace,tool,arguments:{},request_id};
      const result = a.mcp
        ? record((await this.rpc(a,'tools/call',{name:'call_method',arguments:{method:'muster_enterprise.api.flow_invoke',args:input}})).structuredContent).result
        : record(await this.send(a.origin+api+'flow_invoke',{method:'POST',headers:{Authorization:'Bearer '+a.token,'Content-Type':'application/json'},body:JSON.stringify(input)})).message;
      const envelope = record(result);
      if (this.auth !== a || envelope.site_id !== a.id || envelope.status !== 'success' || envelope.request_id !== request_id) throw invalid();
      const page = record(envelope.result);
      if (!Array.isArray(page.tasks) || page.tasks.length > 2000) throw invalid();
      const field = (v: unknown) => typeof v === 'string' ? v.slice(0,500) : '';
      const milestones = new Map<string,string>();
      if (Array.isArray(page.milestones)) for (const raw of page.milestones) {
        const m = record(raw);
        if (m.name && m.title) milestones.set(field(m.name),field(m.title));
      }
      const rows = page.tasks.map(raw => {
        const t = record(raw);
        return {id:string(t.name,140),title:field(t.title),status:field(t.status),owner:field(t.assigned_to),
          kind:field(t.kind),requirement:field(t.requirement),milestone:milestones.get(field(t.milestone)) || field(t.milestone),
          start:field(t.start_date),due:field(t.due_date),overdue:t.is_overdue === true || t.is_overdue === 1 ? '1' : '0'};
      });
      return {site_id:a.id,rows};
    }
    const data = a.mcp && !['project_catalog','project_create','project_messages','project_message'].includes(method) && method !== 'chat_action' && method !== 'flow_pending' && method !== 'flow_decide'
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
            ...(method === 'residentSend' || method==='project_message' ? { signal: AbortSignal.timeout(70000) } : {}),
          })
        ).message;
    const v = record(data);
    if (a !== this.auth || v.site_id !== a.id) throw invalid();
    if (method === 'home' || method === 'createResident' || method === 'changeResident') {
      if (!Array.isArray(v.workspaces)) throw invalid();
      const origins = (a.mattermost = new Map<string, string>());
      const residentIds = new Map<string, Set<string>>();
      const mailSites = new Map<string,string>();
      const home = {
        ...(v.frontend && typeof v.frontend==='object' && typeof record(v.frontend).digest==='string' &&
            /^[a-f0-9]{64}$/.test(String(record(v.frontend).digest)) ?
          {frontend:{digest:String(record(v.frontend).digest),name:label(record(v.frontend).name,40)}} : {}),
        ...(typeof v.can_review_flow==='boolean'?{can_review_flow:v.can_review_flow}:{}),
        ...(v.labels ? {labels:displayLabels(v.labels)} : {}),
        ...(Array.isArray(v.team_widgets)?{team_widgets:v.team_widgets.filter((x:unknown)=>x==='discussion'||x==='tasks')}:{}),
        site_id: a.id,
        version: typeof v.version === 'string' ? v.version : undefined,
        ...(typeof v.sync==='string' && /^[a-f0-9]{32}$/.test(v.sync) ? {sync:v.sync} : {}),
        user: string(v.user),
        name: string(v.name ?? a.origin),
        workspaces: v.workspaces.map((row) => {
          const w = record(row);
          if (w.email===true && typeof w.mail_origin==='string' && /^https:\/\/(?:[a-z0-9][a-z0-9-]{0,62}\.)+[a-z]{2,63}$/.test(w.mail_origin))
            mailSites.set(string(w.id),w.mail_origin);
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
            atlassian:w.atlassian===true,
            autodesk: w.autodesk === true,
            annotations: w.annotations === true && w.documents === true,
            agent_avatar: string(w.agent_avatar || 'robot'),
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
            email:w.email===true, outlook:w.outlook===true, gmail: w.gmail === true,
            gchat: w.gchat === true,
            drive: w.drive === true,
            needs_setup: Array.isArray(w.needs_setup) ? [...new Set(w.needs_setup.filter((key): key is string => typeof key === 'string' && setupKeys.has(key)))] : [],
            ...(typeof w.flow === 'boolean' ? { flow: w.flow } : {}),
            private: w.private === true,
            team: w.team === true,
            orders: w.orders === true,
            documents: w.documents === true && w.orders === true,
            implementation_room: w.implementation_room === true,
            ...residentFields(w, residentIds),
            records: w.records === true,
            record_types: Array.isArray(w.record_types) ? w.record_types.map((x) => string(x, 100)) : [],
            agent: w.agent === true,
            nativeFlow: w.native_flow === true,
            agent_name: string(w.agent_name || 'Agent'),
            industry: string(w.industry || 'General'),
            model: w.model ? string(w.model) : '',
            projects: w.projects === true,
            project_catalog:w.project_catalog===true,project_creation:w.project_creation===true,
            project_discussion:w.project_discussion!==false,project_orchestration:w.project_orchestration!==false,
            document_assistance:w.document_assistance!==false,
            learning: w.learning === true && w.memory_navigation === true,
            reviewer: w.memory_navigation === true && w.learning === true && w.reviewer === true,
          };
        }),
      };
      a.runnable = new Set(home.workspaces.filter((w) => w.projects && w.agent).map((w) => w.id));
      a.residents = residentIds;
      a.mailSites = mailSites;
      return home;
    }
    if (method === 'disconnect') return { site_id: a.id, rows: [], revoked: v.revoked === true };
    if (method === 'connect') {
      const endpoint = new URL(string(v.url, 8192));
      const redirectURI = new URL(string(endpoint.searchParams.get('redirect_uri'), 1024));
      if(fields.service==='outlook'||fields.service==='email'){
        const microsoft=endpoint.origin==='https://login.microsoftonline.com' && /^\/[a-z0-9.-]+\/oauth2\/(?:v2\.0\/)?authorize$/i.test(endpoint.pathname);
        const live=endpoint.origin==='https://login.live.com'&&endpoint.pathname==='/oauth20_authorize.srf';
        const google=endpoint.origin==='https://accounts.google.com'&&['/o/oauth2/v2/auth','/o/oauth2/auth'].includes(endpoint.pathname);
        const mailOrigin=a.mailSites?.get(fields.workspace);
        const workMail=mailOrigin ? endpoint.origin===mailOrigin && endpoint.pathname==='/api/method/frappe.integrations.oauth2.authorize' : google;
        if (!(fields.service==='outlook' ? (microsoft||live) : workMail) || endpoint.username || endpoint.password || endpoint.hash ||
            endpoint.searchParams.getAll('redirect_uri').length!==1 || !endpoint.searchParams.get('state') ||
            redirectURI.origin!==a.origin || redirectURI.username || redirectURI.password || redirectURI.hash || redirectURI.search ||
            !/^\/api\/method\/frappe\.integrations\.doctype\.connected_app\.connected_app\.callback\/[a-zA-Z0-9_.%-]+$/.test(redirectURI.pathname)) throw invalid();
        return {site_id:a.id,rows:[{url:endpoint.href}]};
      }
      const approved =
        fields.service === 'atlassian' ? 'https://auth.atlassian.com/authorize' :
        fields.service === 'mattermost'
          ? a.mattermost?.get(fields.workspace) + '/oauth/authorize'
          : fields.service === 'github'
          ? 'https://github.com/login/oauth/authorize'
          : fields.service === 'autodesk'
            ? 'https://developer.api.autodesk.com/authentication/v2/authorize'
            : 'https://accounts.google.com/o/oauth2/v2/auth';
      const callback = ['github', 'autodesk', 'atlassian', 'mattermost'].includes(fields.service) ? 'providers' : 'google';
      if (
        endpoint.searchParams.getAll('redirect_uri').length !== 1 ||
        (fields.service === 'gchat'
          ? endpoint.searchParams.getAll('scope').join(' ') !== 'https://www.googleapis.com/auth/chat.messages.readonly'
          : endpoint.searchParams.getAll('scope').some((value) => value.includes('/auth/chat'))) ||
        endpoint.origin + endpoint.pathname !== approved ||
        endpoint.username ||
        endpoint.password ||
        endpoint.hash ||
        redirectURI.href !== a.origin + '/api/method/muster_enterprise.' + callback + '.callback'
      )
        throw invalid();
      return { site_id: a.id, rows: [{ url: endpoint.href }] };
    }
    if (method === 'skills') {
      if (!Array.isArray(v.rows) || v.rows.length > 100) throw invalid();
      const rows = v.rows.map(value => {
        const item = record(value);
        return {id:string(item.id,140),name:string(item.name,140),description:label(item.description,500),
          instructions:string(item.instructions,3000)};
      });
      return {site_id:a.id,rows,computer_use:v.computer_use===true,public_web:v.public_web===true,personal_skills:v.personal_skills===true,personal_plugins:v.personal_plugins===true};
    }
    if (method === 'flow_catalog') {
      if (!Array.isArray(v.tools) || v.tools.length > 512) throw invalid();
      const rows = v.tools.map(raw=>{
        const t = record(raw);
        const name = string(t.name,64);
        if (!/^[a-z][a-z0-9_]{0,63}$/.test(name) || typeof t.requires_confirmation !== 'boolean') throw invalid();
        return {name,description:label(t.description,500),confirmation:t.requires_confirmation?'yes':'no'};
      });
      return {site_id:a.id,rows};
    }
    if (!Array.isArray(v.rows)) throw invalid();
    if (method === 'residentTurns' || method === 'residentSend') {
      if (v.rows.length > 200) throw invalid();
      const text = (x: unknown, max: number) => (typeof x === 'string' ? x.slice(0, max) : '');
      return { site_id: a.id, rows: v.rows.map((raw) => {
        const r = record(raw);
        return { owner: text(r.owner, 140), body: text(r.body, 20000), author: text(r.author, 140), creation: stamp(r.creation) };
      }) };
    }
    if (method === 'project_run') return { site_id: a.id, rows: projectRunRows(v.rows, fields.task) };
    if (method === 'project_room' || method === 'project_direct') return { site_id: a.id, rows: projectRoomRows(v.rows) };
    if (method === 'flow_pending' || method === 'flow_decide') return { site_id: a.id, rows: flowRows(v.rows) };
    if (method === 'inbox_task') {
      const text = (value: unknown, max: number) => {
        if (value == null || value === '') return '';
        if (typeof value !== 'string' || value.length > max) throw invalid();
        return value;
      };
      return {
        site_id: a.id,
        rows: v.rows.map((raw) => {
          const r = record(raw);
          const row = {
            state: text(r.state, 16),
            title: text(r.title, 115),
            target: text(r.target, 256),
            task: text(r.task, 140),
            conversation: text(r.conversation, 36),
            stage: text(r.stage, 140),
            result: text(r.result, 4000),
            updated: text(r.updated, 64),
            origin: text(r.origin, 64),
          };
          if (
            !['', 'proposal', 'queued', 'running', 'review', 'failed', 'blocked'].includes(row.state) ||
            (row.conversation && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(row.conversation)) ||
            (fields.target &&
              row.target &&
              row.target !== fields.target &&
              !(
                fields.start === '0' &&
                row.task &&
                row.state &&
                row.state !== 'proposal' &&
                a.runnable?.has(row.target)
              ))
          )
            throw invalid();
          return row;
        }),
      };
    }
    const keys = method==='project_message'||method==='project_messages'?['id','owner','body','creation','author','delivery']:method==='project_catalog'||method==='project_create'?['id','title','audience','workspace','linked','tasks']:method === 'project' || method === 'project_priority'
        ? ['id', 'title', 'status', 'priority', 'due', 'base', 'description', 'dependencies', 'owner', 'evidence', 'priorities', 'editable', 'truncated', 'notice', 'start', 'next', 'focus']
        :
      method === 'mattermost_read' || method === 'mattermost_send'
        ? ['id', 'title', 'channel', 'root', 'author', 'body', 'creation']
        : method === 'cad_versions'
        ? ['title', 'version', 'updated', 'image', 'current']
        : method === 'access_version'
          ? ['version', 'sync']
          : method === 'chats' || method === 'chat_action'
            ? ['id', 'title', 'avatar', 'updated','archived','editable']
            : method === 'attachments'
              ? ['id', 'title', 'updated', 'size']
              : method === 'drawing'
                ? ['id', 'title', 'data', 'version', 'geometry']
                : method === 'inbox' || method === 'mark'
                  ? ['id', 'title', 'detail', 'creation', 'read', 'source', 'record_id', 'record_type', 'origin', 'sender']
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
                                      ? ['service', 'connected', 'account', 'address', 'primary']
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
                                              ...(fields.receipt ? ['delivery'] : []),
                                              'document_title',
                                              'document_id',
                                              'document_format',
                                              'record_type',
                                              'record_id',
                                            ];
    const budget = (method === 'messages' || method === 'post') && fields.visibility === 'Agent'
      ? readBudget(v.budget) : undefined;
    return {
      site_id: a.id,
      ...(method==='post' && fields.device_tools ? {device_tool:toolResult(v.device_tool,fields.device_tools)} : {}),
      ...(budget ? {budget} : {}),
      rows: v.rows.map((row) =>
        reviewScope(method, row, Object.fromEntries(
          keys.map((k) => [
            k,
            (method === 'inbox' || method === 'mark') && (k === 'sender' || k === 'origin')
              ? label(record(row)[k], k === 'sender' ? 80 : 64)
              : record(row)[k] == null || record(row)[k] === ''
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
        ))
      ),
    };
  }
}

const callback = new URL(redirect);
/** Starts the loopback callback listener; resolves once it is listening so the browser can be opened. */
export function listen(
  session: ManagedSession,
  url: string,
  signal: AbortSignal,
  port = Number(callback.port)
): Promise<{ done: Promise<Home> }> {
  const state = new URL(url).searchParams.get('state');
  const host = callback.hostname + ':' + port;
  const forget = () => {
    if (session.pendingSignIn()?.url === url) session.clear();
  };
  return new Promise((ready, refuse) => {
    let listening = false;
    let used = false;
    let resolve!: (home: Home) => void;
    let reject!: (error: unknown) => void;
    const done = new Promise<Home>((yes, no) => {
      resolve = yes;
      reject = no;
    });
    const server = createServer((req, res) => {
      const fail = () => res.writeHead(400).end('Invalid sign-in request.');
      if (req.method !== 'GET' || req.headers.host !== host || used) return fail();
      let incoming: URL;
      try {
        incoming = new URL(req.url ?? '', 'http://' + host);
      } catch {
        return fail();
      }
      if (
        incoming.host !== host ||
        incoming.pathname !== callback.pathname ||
        !state ||
        incoming.searchParams.get('state') !== state
      )
        return fail();
      used = true;
      const code = incoming.searchParams.get('code');
      res.writeHead(200, {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store',
        'Content-Security-Policy': "default-src 'none'",
        'Referrer-Policy': 'no-referrer',
        Connection: 'close',
      });
      res.end(
        code
          ? 'Return to Muster to finish signing in. You can close this tab.'
          : 'Sign-in cancelled. Return to Muster.'
      );
      stop();
      if (!code) {
        forget();
        return reject(ended('Sign-in was cancelled in the browser. Start again when you are ready.'));
      }
      session.finish(state, code).then(resolve, reject);
    });
    const stop = () => {
      signal.removeEventListener('abort', cancel);
      clearTimeout(timer);
      server.close();
    };
    const cancel = () => {
      stop();
      forget();
      const error = ended();
      if (listening) reject(error);
      else refuse(error);
    };
    const timer = setTimeout(cancel, 180000);
    signal.addEventListener('abort', cancel, { once: true });
    server.once('error', (error: NodeJS.ErrnoException) => {
      if (listening) return cancel();
      stop();
      forget();
      refuse(
        error.code === 'EADDRINUSE' || error.code === 'EACCES'
          ? new SignInError(
              'port',
              `Muster needs local port ${port} to finish signing in, but another app is using it. Close other Muster windows or the app using port ${port}, then try again.`
            )
          : ended()
      );
    });
    if (signal.aborted) return cancel();
    server.listen(port, callback.hostname, () => {
      listening = true;
      ready({ done });
    });
  });
}

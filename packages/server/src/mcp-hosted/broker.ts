/**
 * Hosted MCP: one OAuth grant per (organisation, account, workspace, connection, external account), held only in the server's
 * encrypted secret store and bound to exactly that tuple. A connection definition is shared configuration (name, URL, which
 * workspaces may use it); it never carries a session. Nothing here is cached: every discovery, call and renewal opens its own
 * connection with that account's token and re-checks live authorization before the token is read and again before the result leaves.
 * Ambient host tools are not involved; this module speaks only to the one URL an admin defined.
 *
 * Guardrail vs. flow: the OAuth discovery, PKCE, registration and renewal are the desktop's own (mcp-oauth.ts). What this adds is the
 * server-side binding and authorization. The browser callback route and the settings UI that call this are listed in STATUS.md.
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { binding as oauthBinding, clientFor, discover, exchange, InvalidGrant, oauthUrl, post, type Client, type Endpoints, type Grant, type OAuthTarget } from '../../../agent-app/src/runtime/mcp-oauth.ts';
import { listTools, openMcpSession } from '../../../agent-app/src/runtime/mcp-session.ts';
import type { AuditLog } from '../audit.ts';
import type { ServerSecrets } from '../secret-box.ts';
import type { ServerStore, UserRecord } from '../store/types.ts';
import { assertAdmin, assertWorkspaceAccess, liveUser } from './access.ts';

export interface HostedConnection { id: string; name: string; url: string; issuer?: string; workspaces: string[] }
interface GrantRow { userId: string; workspace: string; connection: string; account: string; createdAt: string; gen: string }
interface Sealed { bind: string; gen: string; grant: Grant }
interface Pending { sessionId: string; userId: string; workspace: string; connection: string; account: string; url: string; verifier: string; redirect: string; client: Client; endpoints: Endpoints; at: number }
/** Where a call came from when an agent run (not a person at a browser) made it: recorded in the audit, never used to choose an identity. */
export interface RunVia { kind: 'turn' | 'watch'; runId: string }
export interface HostedRequest { workspace: string; connection: string; account?: string }

const ORG = 'org';
const KEYS = { enabled: 'mcp.hosted.enabled', connections: 'mcp.hosted.connections', grants: 'mcp.hosted.grants' } as const;
const IDENTITY_FIELDS = ['userId', 'user', 'principal', 'principalId', 'grantId', 'orgId', 'org', 'token', 'headers'];
const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const PENDING_TTL_MS = 10 * 60_000, MAX_PENDING = 200, MAX_ARGUMENT_BYTES = 256 * 1024;
const secretId = (grantId: string) => `mcp-hosted:${grantId}`;
const random = () => randomBytes(32).toString('base64url');
const sameIssuer = (a: string, b: string) => a.replace(/\/$/, '') === b.replace(/\/$/, '');
/** Identity-looking keys are refused wherever a request is built, so a renderer can never name an account. */
export function rejectIdentity(input: Record<string, unknown>) {
  for (const field of IDENTITY_FIELDS) if (field in input) throw new Error('Identity comes from the signed-in session; this field is forbidden.');
}
const refuse = () => new Error('Connect this account first: sign in to the service for this workspace.');

/** Only the two hints the tool policy reads are passed on, and only as true/false: nothing else a service says about itself travels. */
const declaredEffect = (value: unknown): { readOnlyHint?: boolean; destructiveHint?: boolean } | undefined => {
  if (!value || typeof value !== 'object') return undefined;
  const a = value as Record<string, unknown>, out: { readOnlyHint?: boolean; destructiveHint?: boolean } = {};
  if (typeof a.readOnlyHint === 'boolean') out.readOnlyHint = a.readOnlyHint;
  if (typeof a.destructiveHint === 'boolean') out.destructiveHint = a.destructiveHint;
  return Object.keys(out).length ? out : undefined;
};

export class HostedMcp {
  private pending = new Map<string, Pending>();
  private writes: Promise<unknown> = Promise.resolve();
  private renewing = new Map<string, Promise<string>>();
  private readonly now: () => number;
  constructor(private readonly deps: { store: ServerStore; secrets: ServerSecrets; audit: AuditLog; callbackUrl: () => string | null; projectExists: (id: string) => Promise<boolean>; now?: () => number }) { this.now = deps.now ?? Date.now; }

  // ---------------------------------------------------------------- stored state
  private async read<T>(key: string, fallback: T): Promise<T> {
    const raw = await this.deps.store.meta(key);
    if (!raw) return fallback;
    try { return JSON.parse(raw) as T; } catch { return fallback; }
  }
  /** Read-modify-write on one meta key, one at a time, so two requests never lose each other's change. */
  private update<T>(key: string, fallback: T, change: (value: T) => T): Promise<T> {
    const next = this.writes.then(async () => { const value = change(await this.read(key, fallback)); await this.deps.store.setMeta(key, JSON.stringify(value)); return value; });
    this.writes = next.catch(() => undefined);
    return next;
  }
  private async enabled() { return (await this.deps.store.meta(KEYS.enabled)) === '1'; }
  private async requireEnabled() { if (!await this.enabled()) throw new Error('Hosted MCP is not enabled on this server.'); }
  private connections() { return this.read<Record<string, HostedConnection>>(KEYS.connections, {}); }
  private grants() { return this.read<Record<string, GrantRow>>(KEYS.grants, {}); }
  private bind(user: string, workspace: string, connection: string, account: string, url: string, issuer = '') { return JSON.stringify([ORG, user, workspace, connection, account, url, issuer]); }
  private target(connection: HostedConnection): OAuthTarget { return { id: `hosted-${connection.id}`, url: connection.url, ...(connection.issuer ? { issuer: connection.issuer } : {}) }; }
  async isEnabled() { return this.enabled(); }

  // ---------------------------------------------------------------- admin
  async setEnabled(admin: UserRecord, on: boolean): Promise<void> {
    const actor = await assertAdmin(this.deps.store, admin);
    await this.deps.store.setMeta(KEYS.enabled, on ? '1' : '0');
    if (!on) await this.purge(() => true);
    await this.deps.audit.append({ actor: `user:${actor.id}`, action: on ? 'mcp.hosted.enabled' : 'mcp.hosted.disabled', target: 'server', detail: {} });
  }
  /** Defining or editing a shared connection. A new URL strands every grant on it: they are deleted, never re-pointed. */
  async defineConnection(admin: UserRecord, input: { id: string; name: string; url: string; issuer?: string; workspaces: string[] }): Promise<HostedConnection> {
    const actor = await assertAdmin(this.deps.store, admin);
    await this.requireEnabled();
    if (!NAME.test(input.id) || typeof input.name !== 'string' || !input.name.trim() || input.name.length > 80) throw new Error('Give the connection an id and a name.');
    const url = oauthUrl(input.url).href;
    if (!Array.isArray(input.workspaces) || input.workspaces.length > 200 || input.workspaces.some(w => typeof w !== 'string' || !w || w.length > 128)) throw new Error('Choose the workspaces that may use this connection.');
    const issuer = input.issuer ? oauthUrl(input.issuer, new URL(url)).href : undefined;
    const definition: HostedConnection = { id: input.id, name: input.name.trim(), url, ...(issuer ? { issuer } : {}), workspaces: [...new Set(input.workspaces)] };
    const before = (await this.connections())[definition.id];
    await this.update(KEYS.connections, {} as Record<string, HostedConnection>, all => ({ ...all, [definition.id]: definition }));
    if (before) {
      const replaced = before.url !== url || (before.issuer ?? '') !== (issuer ?? '');
      const removed = (row: GrantRow | Pending) => row.connection === definition.id && (replaced || !definition.workspaces.includes(row.workspace));
      for (const [state, pending] of this.pending) if (removed(pending)) this.pending.delete(state);
      await this.purge(removed);
    }
    await this.deps.audit.append({ actor: `user:${actor.id}`, action: 'mcp.hosted.defined', target: `mcp:${definition.id}`, detail: { workspaces: definition.workspaces.length } });
    return definition;
  }
  async removeConnection(admin: UserRecord, id: string): Promise<void> {
    const actor = await assertAdmin(this.deps.store, admin);
    await this.update(KEYS.connections, {} as Record<string, HostedConnection>, all => { const { [id]: _gone, ...rest } = all; return rest; });
    await this.purge(row => row.connection === id);
    await this.deps.audit.append({ actor: `user:${actor.id}`, action: 'mcp.hosted.removed', target: `mcp:${id}`, detail: {} });
  }
  async definitions(admin: UserRecord): Promise<HostedConnection[]> { await assertAdmin(this.deps.store, admin); return Object.values(await this.connections()); }
  /** Drops the grants this person can no longer use (role, status or workspace access changed), and tells the issuer. */
  async reconcile(userId: string): Promise<void> {
    const user = await this.deps.store.userById(userId);
    for (const [id, row] of Object.entries(await this.grants())) {
      if (row.userId !== userId) continue;
      const ok = user ? await assertWorkspaceAccess(this.deps.store, user, row.workspace).then(() => true, () => false) : false;
      if (!ok || !await this.deps.projectExists(row.workspace)) await this.drop(id, row);
    }
  }
  async forgetWorkspace(workspace: string) {
    for (const [state, pending] of this.pending) if (pending.workspace === workspace) this.pending.delete(state);
    await this.purge(row => row.workspace === workspace);
  }
  private async requireWorkspace(workspace: string) {
    // Unavailable runtimes throw and leave durable grants untouched. Only an
    // authoritative negative project lookup retires the grants.
    if (await this.deps.projectExists(workspace)) return;
    await this.forgetWorkspace(workspace);
    throw new Error('You do not have access to this workspace.');
  }
  /** A signed-out session takes its unfinished sign-ins with it. */
  forgetSession(sessionId: string) { for (const [state, p] of this.pending) if (p.sessionId === sessionId) this.pending.delete(state); }
  /** For wiring to account removal and role changes: drops every grant a person holds. */
  async purgeUser(userId: string): Promise<void> { await this.purge(row => row.userId === userId); }

  // ---------------------------------------------------------------- authorization
  private async resolve(user: UserRecord, request: HostedRequest & Record<string, unknown>) {
    if (!request || typeof request !== 'object') throw new Error('Bad request.');
    for (const field of IDENTITY_FIELDS) if (field in request) throw new Error('Identity comes from the signed-in session; this field is forbidden.');
    await this.requireEnabled();
    const account = request.account === undefined ? 'default' : String(request.account);
    if (!NAME.test(account)) throw new Error('Bad account name.');
    const definition = (await this.connections())[String(request.connection)];
    if (!definition || !definition.workspaces.includes(String(request.workspace))) throw new Error('You do not have access to this workspace.');
    const live = await assertWorkspaceAccess(this.deps.store, user, String(request.workspace));
    await this.requireWorkspace(String(request.workspace));
    return { live, definition, workspace: String(request.workspace), account };
  }
  private async find(userId: string, workspace: string, connection: string, account: string) {
    return Object.entries(await this.grants()).find(([, g]) => g.userId === userId && g.workspace === workspace && g.connection === connection && g.account === account);
  }
  /** The stored grant, only if it still belongs to exactly this tuple and this definition. */
  private async unseal(grantId: string, row: GrantRow, definition: HostedConnection): Promise<Sealed> {
    let sealed: Sealed;
    try { sealed = JSON.parse((await this.deps.secrets.get(secretId(grantId))) ?? ''); } catch { throw refuse(); }
    if (sealed.gen !== row.gen || sealed.bind !== this.bind(row.userId, row.workspace, row.connection, row.account, definition.url, definition.issuer) || sealed.grant.binding !== oauthBinding(this.target(definition))) throw refuse();
    return sealed;
  }
  private async authorized(user: UserRecord, request: HostedRequest) {
    const ctx = await this.resolve(user, request as never);
    let found: [string, GrantRow] | undefined;
    if (request.account === undefined) {
      // No account named: the only connected account is used; with several, the caller must choose instead of the server guessing.
      const mine = Object.entries(await this.grants()).filter(([, g]) => g.userId === ctx.live.id && g.workspace === ctx.workspace && g.connection === ctx.definition.id);
      if (mine.length > 1) throw new Error('More than one account is connected for this service; choose which account to use.');
      found = mine[0];
    } else found = await this.find(ctx.live.id, ctx.workspace, ctx.definition.id, ctx.account);
    if (!found) throw refuse();
    return { ...ctx, account: found[1].account, grantId: found[0], row: found[1] };
  }

  // ---------------------------------------------------------------- connect
  async beginConnect(user: UserRecord, request: HostedRequest, sessionId: string): Promise<{ url: string }> {
    if (!sessionId) throw new Error('Sign in from a browser session to connect a service.');
    const ctx = await this.resolve(user, request as never);
    const callback = this.deps.callbackUrl();
    if (!callback) throw new Error('Signing in to a service needs this server\u2019s public callback URL. Set one first.');
    const redirect = oauthUrl(callback).href;
    const target = this.target(ctx.definition), endpoints = await discover(target), client = await clientFor(target, endpoints, redirect);
    const state = random(), verifier = random();
    this.sweepPending();
    if (this.pending.size >= MAX_PENDING) throw new Error('Too many sign-ins are waiting. Try again shortly.');
    this.pending.set(state, { sessionId, userId: ctx.live.id, workspace: ctx.workspace, connection: ctx.definition.id, account: ctx.account, url: ctx.definition.url, verifier, redirect, client, endpoints, at: this.now() });
    const auth = new URL(endpoints.authorize);
    const params = { response_type: 'code', client_id: client.clientId, redirect_uri: redirect, state, resource: ctx.definition.url, code_challenge_method: 'S256', code_challenge: createHash('sha256').update(verifier).digest('base64url') };
    for (const [name, value] of Object.entries(params)) auth.searchParams.set(name, value);
    if (endpoints.scopes.length) auth.searchParams.set('scope', endpoints.scopes.join(' '));
    return { url: auth.href };
  }
  private sweepPending() { for (const [state, p] of this.pending) if (this.now() - p.at > PENDING_TTL_MS) this.pending.delete(state); }

  async completeConnect(user: UserRecord, input: { state: string; code: string; iss?: string }, sessionId: string): Promise<string> {
    const pending = this.pending.get(input.state);
    this.pending.delete(input.state); // one use, whoever presents it
    if (!pending || this.now() - pending.at > PENDING_TTL_MS || pending.userId !== user.id || !sessionId || pending.sessionId !== sessionId || (typeof input.iss === 'string' && !sameIssuer(input.iss, pending.endpoints.issuer)) || typeof input.code !== 'string' || !input.code) throw new Error('That sign-in is not valid. Start again.');
    const ctx = await this.resolve(user, { workspace: pending.workspace, connection: pending.connection, account: pending.account });
    if (ctx.definition.url !== pending.url || (ctx.definition.issuer && !sameIssuer(ctx.definition.issuer, pending.endpoints.issuer))) throw new Error('That sign-in is not valid. Start again.');
    let grant: Grant;
    try { grant = await exchange(this.target(ctx.definition), pending.client, pending.endpoints, { grant_type: 'authorization_code', code: input.code, redirect_uri: pending.redirect, code_verifier: pending.verifier }, this.now); }
    catch { throw new Error('That sign-in could not be completed.'); }
    await this.resolve(user, { workspace: pending.workspace, connection: pending.connection, account: pending.account }); // may have changed during the exchange
    const grantId = randomUUID(), gen = random(), createdAt = new Date(this.now()).toISOString();
    const sealed: Sealed = { bind: this.bind(ctx.live.id, pending.workspace, pending.connection, pending.account, ctx.definition.url, ctx.definition.issuer), gen, grant };
    const replaced = await this.find(ctx.live.id, pending.workspace, pending.connection, pending.account);
    await this.deps.secrets.put(secretId(grantId), JSON.stringify(sealed));
    await this.update(KEYS.grants, {} as Record<string, GrantRow>, all => {
      const next = { ...all }; if (replaced) delete next[replaced[0]];
      next[grantId] = { userId: ctx.live.id, workspace: pending.workspace, connection: pending.connection, account: pending.account, createdAt, gen };
      return next;
    });
    if (replaced) await this.discard(replaced[0], replaced[1], ctx.definition);
    await this.deps.audit.append({ actor: `user:${ctx.live.id}`, action: 'mcp.hosted.connected', target: `mcp:${pending.connection}`, detail: { workspace: pending.workspace, account: pending.account } });
    return pending.workspace;
  }

  async disconnect(user: UserRecord, request: HostedRequest): Promise<void> {
    const ctx = await this.resolve(user, request as never);
    const found = await this.find(ctx.live.id, ctx.workspace, ctx.definition.id, ctx.account);
    if (!found) return;
    await this.drop(found[0], found[1]);
    await this.deps.audit.append({ actor: `user:${ctx.live.id}`, action: 'mcp.hosted.disconnected', target: `mcp:${ctx.definition.id}`, detail: { workspace: ctx.workspace } });
  }

  // ---------------------------------------------------------------- removal
  /** Removes the grant first (every later step fails closed), then asks the issuer to revoke what it handed out. */
  private async drop(grantId: string, row: GrantRow) {
    const sealed = await this.deps.secrets.get(secretId(grantId)).then(raw => raw ? JSON.parse(raw) as Sealed : null, () => null);
    await this.update(KEYS.grants, {} as Record<string, GrantRow>, all => { const { [grantId]: _gone, ...rest } = all; return rest; });
    await this.deps.secrets.delete(secretId(grantId));
    this.renewing.delete(grantId);
    if (sealed?.grant.revoke) for (const token of [sealed.grant.refresh, sealed.grant.access]) {
      if (!token) continue;
      try { const res = await post(sealed.grant.revoke, sealed.grant, { token, token_type_hint: token === sealed.grant.access ? 'access_token' : 'refresh_token' }); await res.body?.cancel(); } catch { /* removed here; the issuer was unreachable */ }
    }
    void row;
  }
  private discard(grantId: string, row: GrantRow, _definition: HostedConnection) { return this.drop(grantId, row); }
  private async purge(match: (row: GrantRow) => boolean) {
    for (const [id, row] of Object.entries(await this.grants())) if (match(row)) await this.drop(id, row);
  }

  // ---------------------------------------------------------------- use
  /** The access token for this grant, renewed if due. The caller has already been authorized; a renewal is checked again before it is saved. */
  private async token(user: UserRecord, request: HostedRequest, ctx: Awaited<ReturnType<HostedMcp['authorized']>>): Promise<string> {
    const sealed = await this.unseal(ctx.grantId, ctx.row, ctx.definition);
    const { grant } = sealed;
    if (!grant.due || this.now() < grant.due) return grant.access;
    if (!grant.refresh) { if ((grant.expires ?? 0) > this.now()) return grant.access; throw refuse(); }
    const inflight = this.renewing.get(ctx.grantId);
    if (inflight) return inflight;
    const work = (async () => {
      let next: Grant;
      try { next = await exchange(this.target(ctx.definition), grant, grant, { grant_type: 'refresh_token', refresh_token: grant.refresh! }, this.now); }
      catch (error) { if (error instanceof InvalidGrant) { await this.drop(ctx.grantId, ctx.row); throw refuse(); } throw new Error('The sign-in could not be renewed. Try again later.'); }
      const again = await this.authorized(user, request);
      if (again.grantId !== ctx.grantId || again.row.gen !== ctx.row.gen) throw refuse();
      await this.deps.secrets.put(secretId(ctx.grantId), JSON.stringify({ ...sealed, grant: next } satisfies Sealed));
      return next.access;
    })().finally(() => { if (this.renewing.get(ctx.grantId) === work) this.renewing.delete(ctx.grantId); });
    this.renewing.set(ctx.grantId, work);
    return work;
  }
  private async use<T>(user: UserRecord, request: HostedRequest, action: string, via: RunVia | undefined, run: (session: Awaited<ReturnType<typeof openMcpSession>>) => Promise<T>): Promise<T> {
    const ctx = await this.authorized(user, request);
    const token = await this.token(user, request, ctx);
    let result: T;
    const session = await openMcpSession({ transport: 'http', url: ctx.definition.url, headers: { authorization: `Bearer ${token}` } }).catch(() => { throw new Error('The connected service could not be reached.'); });
    try { result = await run(session); }
    catch { throw new Error('The connected service could not complete this request.'); }
    finally { session.close(); }
    // Delivery: whatever happened meanwhile (revoked, downgraded, swapped), a result for a stale grant is dropped here.
    const after = await this.authorized(user, request);
    if (after.grantId !== ctx.grantId || after.row.gen !== ctx.row.gen) throw refuse();
    await this.deps.audit.append({ actor: `user:${ctx.live.id}`, action: `mcp.hosted.${action}`, target: `mcp:${ctx.definition.id}`, detail: { workspace: ctx.workspace, ...(via ? { run: via.kind, runId: via.runId } : {}) } });
    return result;
  }

  /** Tool list for this account. Nothing is cached, so a downgrade or revocation is seen on the next ask. */
  async tools(user: UserRecord, request: HostedRequest, via?: RunVia) {
    const list = await this.use(user, request, 'discovered', via, session => listTools(session));
    return list.map(tool => ({ name: String(tool.name), ...(typeof tool.description === 'string' ? { description: tool.description.slice(0, 500) } : {}), inputSchema: tool.inputSchema ?? { type: 'object' },
      ...(declaredEffect((tool as { annotations?: unknown }).annotations) ? { annotations: declaredEffect((tool as { annotations?: unknown }).annotations)! } : {}) }));
  }
  /** The result belongs to the caller alone: it is returned, never stored, logged or audited here. */
  async call(user: UserRecord, request: HostedRequest & { tool: string; arguments?: Record<string, unknown> }, via?: RunVia) {
    const tool = request.tool, args = request.arguments ?? {};
    if (typeof tool !== 'string' || !tool || tool.length > 128 || !args || typeof args !== 'object' || Array.isArray(args) || JSON.stringify(args).length > MAX_ARGUMENT_BYTES) throw new Error('Bad tool call.');
    const { tool: _tool, arguments: _args, ...identity } = request as unknown as Record<string, unknown>;
    return this.use(user, identity as unknown as HostedRequest, 'called', via, session => session.request('tools/call', { name: tool, arguments: args }));
  }
  /** What this person could connect in a workspace, and whether they have. No tokens, no URLs of other people's grants. */
  async listConnections(user: UserRecord, workspace: string) {
    if (!await this.enabled()) return [];
    const live = await assertWorkspaceAccess(this.deps.store, user, workspace);
    await this.requireWorkspace(workspace);
    const grants = Object.values(await this.grants());
    return Object.values(await this.connections()).filter(c => c.workspaces.includes(workspace))
      .map(c => ({ id: c.id, name: c.name, connected: grants.some(g => g.userId === live.id && g.workspace === workspace && g.connection === c.id) }));
  }
  /**
   * Everything this person has connected, across workspaces: only their own grants, only where the definition still lists the
   * workspace and they can still use it. Names and account labels, never tokens or addresses. A person who is no longer active throws.
   */
  async connectedFor(user: UserRecord): Promise<Array<{ workspace: string; connection: string; name: string; accounts: string[] }>> {
    const live = await liveUser(this.deps.store, user);
    if (!await this.enabled()) return [];
    const definitions = await this.connections(), usable = new Map<string, boolean>(), out = new Map<string, { workspace: string; connection: string; name: string; accounts: string[] }>();
    for (const grant of Object.values(await this.grants())) {
      const definition = definitions[grant.connection];
      if (grant.userId !== live.id || !definition || !definition.workspaces.includes(grant.workspace)) continue;
      if (!usable.has(grant.workspace)) usable.set(grant.workspace, await assertWorkspaceAccess(this.deps.store, live, grant.workspace).then(() => this.deps.projectExists(grant.workspace)).then(Boolean, () => false));
      if (!usable.get(grant.workspace)) continue;
      const key = `${grant.workspace}\0${grant.connection}`, entry = out.get(key) ?? { workspace: grant.workspace, connection: definition.id, name: definition.name, accounts: [] };
      entry.accounts.push(grant.account); out.set(key, entry);
    }
    return [...out.values()].map(entry => ({ ...entry, accounts: entry.accounts.sort() })).sort((a, b) => a.workspace.localeCompare(b.workspace) || a.connection.localeCompare(b.connection));
  }
}

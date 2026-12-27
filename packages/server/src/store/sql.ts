import type {
  AgentCredentialRecord, AgentInviteRecord, ApiTokenRecord, AuditRecord, ConnectorEventRecord, ConnectorHealthRecord, ConnectorRecord, ConnectorThreadRecord, IdentityLinkRecord,
  InviteRecord, ProjectAccessRecord, RoutingRuleRecord, ServerStore, SessionRecord, TurnActorRecord, UserRecord,
} from './types.ts';

const GENESIS = '0'.repeat(64);
export type Row = Record<string, unknown>;
const s = (v: unknown): string => String(v);
const n = (v: unknown): string | null => v === null || v === undefined ? null : String(v);

const user = (r: Row): UserRecord => ({ id: s(r.id), username: s(r.username), displayName: s(r.display_name), email: n(r.email), passwordHash: n(r.password_hash),
  role: s(r.role) as UserRecord['role'], status: s(r.status) as UserRecord['status'], authProvider: s(r.auth_provider), createdAt: s(r.created_at), updatedAt: s(r.updated_at), lastLoginAt: n(r.last_login_at) });
const session = (r: Row): SessionRecord => ({ idHash: s(r.id_hash), userId: s(r.user_id), csrf: s(r.csrf), createdAt: s(r.created_at), expiresAt: s(r.expires_at),
  lastSeenAt: s(r.last_seen_at), ip: n(r.ip), userAgent: n(r.user_agent), revokedAt: n(r.revoked_at) });
const token = (r: Row): ApiTokenRecord => ({ id: s(r.id), userId: s(r.user_id), name: s(r.name), tokenHash: s(r.token_hash), prefix: s(r.prefix), createdAt: s(r.created_at),
  expiresAt: n(r.expires_at), lastUsedAt: n(r.last_used_at), revokedAt: n(r.revoked_at), device: r.device === 'phone' ? 'phone' : null });
const invite = (r: Row): InviteRecord => ({ id: s(r.id), tokenHash: s(r.token_hash), role: s(r.role) as InviteRecord['role'], createdBy: s(r.created_by), createdAt: s(r.created_at),
  expiresAt: s(r.expires_at), usedAt: n(r.used_at), usedBy: n(r.used_by), revokedAt: n(r.revoked_at), note: n(r.note), projectId: n(r.project_id), projectRole: n(r.project_role) as InviteRecord['projectRole'] });
const agentInvite = (r: Row): AgentInviteRecord => ({ id: s(r.id), tokenHash: s(r.token_hash), projectId: s(r.project_id), agentName: s(r.agent_name), title: n(r.title), createdBy: s(r.created_by), createdAt: s(r.created_at), expiresAt: s(r.expires_at), usedAt: n(r.used_at), revokedAt: n(r.revoked_at), note: n(r.note) });
const agentCred = (r: Row): AgentCredentialRecord => ({ id: s(r.id), tokenHash: s(r.token_hash), prefix: s(r.prefix), projectId: s(r.project_id), memberId: s(r.member_id), agentName: s(r.agent_name), inviteId: s(r.invite_id), createdAt: s(r.created_at), expiresAt: n(r.expires_at), lastUsedAt: n(r.last_used_at), lastIp: n(r.last_ip), revokedAt: n(r.revoked_at) });
const access = (r: Row): ProjectAccessRecord => ({ projectId: s(r.project_id), userId: s(r.user_id), role: s(r.role) as ProjectAccessRecord['role'], memberId: n(r.member_id), grantedBy: s(r.granted_by), createdAt: s(r.created_at) });
const audit = (r: Row): AuditRecord => ({ seq: Number(r.seq), at: s(r.at), actor: s(r.actor), action: s(r.action), target: n(r.target), detail: JSON.parse(s(r.detail)) as Record<string, unknown>, prevHash: s(r.prev_hash), hash: s(r.hash) });
const connector = (r: Row): ConnectorRecord => ({ id: s(r.id), type: s(r.type), name: s(r.name), ownerUserId: s(r.owner_user_id), scope: s(r.scope) as ConnectorRecord['scope'],
  projectId: n(r.project_id), enabled: Number(r.enabled) === 1, mode: s(r.mode), secretRefs: JSON.parse(s(r.secret_refs)) as Record<string, string>,
  config: JSON.parse(s(r.config_json)) as Record<string, unknown>, webhookPublicId: s(r.webhook_public_id), createdAt: s(r.created_at), updatedAt: s(r.updated_at) });
const health = (r: Row): ConnectorHealthRecord => ({ connectorId: s(r.connector_id), state: s(r.state) as ConnectorHealthRecord['state'], lastEventAt: n(r.last_event_at), lastError: n(r.last_error),
  latencyMs: r.latency_ms === null ? null : Number(r.latency_ms), reconnects: Number(r.reconnects), checkedAt: s(r.checked_at) });
const rule = (r: Row): RoutingRuleRecord => ({ id: s(r.id), connectorId: s(r.connector_id), priority: Number(r.priority), match: JSON.parse(s(r.match_json)), action: JSON.parse(s(r.action_json)), createdAt: s(r.created_at) });
const link = (r: Row): IdentityLinkRecord => ({ connectorId: s(r.connector_id), externalId: s(r.external_id), userId: s(r.user_id), verifiedBy: s(r.verified_by) as IdentityLinkRecord['verifiedBy'], createdAt: s(r.created_at) });
const event = (r: Row): ConnectorEventRecord => ({ id: s(r.id), connectorId: s(r.connector_id), ts: s(r.ts), direction: s(r.direction) as ConnectorEventRecord['direction'], externalId: n(r.external_id),
  conversation: n(r.conversation), chatId: n(r.chat_id), runId: n(r.run_id), status: s(r.status), detail: n(r.detail) });

/** SQL shared by the two drivers. Question marks occur only as bind markers in these statements. */
export abstract class SqlServerStore implements ServerStore {
  abstract readonly kind: ServerStore['kind'];
  protected abstract get(sql: string, ...args: unknown[]): Promise<Row | undefined>;
  protected abstract all(sql: string, ...args: unknown[]): Promise<Row[]>;
  protected abstract run(sql: string, ...args: unknown[]): Promise<number>;
  abstract close(): Promise<void>;
  private tenant?: string;
  async memoryTenant() {
    if (!this.tenant) {
      await this.run('INSERT INTO server_meta(key,value) VALUES (?,?) ON CONFLICT(key) DO NOTHING', 'memory.tenant', crypto.randomUUID());
      const id = await this.meta('memory.tenant');
      if (!id) throw new Error('Memory unavailable.');
      this.tenant = id;
    }
    return this.tenant;
  }
  async meta(key: string) { return n((await this.get('SELECT value FROM server_meta WHERE key=?', key))?.value); }
  async setMeta(key: string, value: string) { await this.run('INSERT INTO server_meta (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', key, value); }

  async createUser(u: UserRecord) {
    await this.run('INSERT INTO users (id,username,display_name,email,password_hash,role,status,auth_provider,created_at,updated_at,last_login_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
      u.id, u.username, u.displayName, u.email, u.passwordHash, u.role, u.status, u.authProvider, u.createdAt, u.updatedAt, u.lastLoginAt);
  }
  async updateUser(id: string, patch: Partial<UserRecord>) {
    const cols: Record<string, string> = { displayName: 'display_name', email: 'email', passwordHash: 'password_hash', role: 'role', status: 'status', lastLoginAt: 'last_login_at' };
    const keys = Object.keys(patch).filter(k => Object.hasOwn(cols, k));
    if (!keys.length) return;
    await this.run(`UPDATE users SET ${keys.map(k => `${cols[k]}=?`).join(',')}, updated_at=? WHERE id=?`, ...keys.map(k => (patch as Row)[k]), new Date().toISOString(), id);
  }
  async userById(id: string) { const r = await this.get('SELECT * FROM users WHERE id=?', id); return r ? user(r) : null; }
  async userByName(username: string) { const r = await this.get('SELECT * FROM users WHERE lower(username)=lower(?)', username); return r ? user(r) : null; }
  async listUsers() { return (await this.all('SELECT * FROM users ORDER BY created_at')).map(user); }
  async countUsers() { return Number((await this.get('SELECT COUNT(*) AS c FROM users'))?.c ?? 0); }

  async createSession(x: SessionRecord) {
    await this.run('INSERT INTO sessions (id_hash,user_id,csrf,created_at,expires_at,last_seen_at,ip,user_agent,revoked_at) VALUES (?,?,?,?,?,?,?,?,?)',
      x.idHash, x.userId, x.csrf, x.createdAt, x.expiresAt, x.lastSeenAt, x.ip, x.userAgent, x.revokedAt);
  }
  async sessionByHash(h: string) { const r = await this.get('SELECT * FROM sessions WHERE id_hash=?', h); return r ? session(r) : null; }
  async touchSession(h: string, at: string) { await this.run('UPDATE sessions SET last_seen_at=? WHERE id_hash=?', at, h); }
  async revokeSession(h: string, at: string) { await this.run('UPDATE sessions SET revoked_at=? WHERE id_hash=? AND revoked_at IS NULL', at, h); }
  async revokeUserSessions(userId: string, at: string) { return await this.run('UPDATE sessions SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL', at, userId); }
  async listSessions(activeAt?: string) {
    return (activeAt ? await this.all('SELECT * FROM sessions WHERE revoked_at IS NULL AND expires_at>? ORDER BY last_seen_at DESC', activeAt) : await this.all('SELECT * FROM sessions ORDER BY last_seen_at DESC')).map(session);
  }

  async createToken(t: ApiTokenRecord) {
    await this.run('INSERT INTO api_tokens (id,user_id,name,token_hash,prefix,created_at,expires_at,last_used_at,revoked_at,device) VALUES (?,?,?,?,?,?,?,?,?,?)',
      t.id, t.userId, t.name, t.tokenHash, t.prefix, t.createdAt, t.expiresAt, t.lastUsedAt, t.revokedAt, t.device ?? null);
  }
  async tokenByHash(h: string) { const r = await this.get('SELECT * FROM api_tokens WHERE token_hash=?', h); return r ? token(r) : null; }
  async touchToken(id: string, at: string) { await this.run('UPDATE api_tokens SET last_used_at=? WHERE id=?', at, id); }
  async revokeToken(id: string, at: string) { return await this.run('UPDATE api_tokens SET revoked_at=? WHERE (id=? OR prefix=?) AND revoked_at IS NULL', at, id, id) > 0; }
  async revokeUserTokens(userId: string, at: string) { return await this.run('UPDATE api_tokens SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL', at, userId); }
  async listTokens(userId?: string) { return (userId ? await this.all('SELECT * FROM api_tokens WHERE user_id=? ORDER BY created_at', userId) : await this.all('SELECT * FROM api_tokens ORDER BY created_at')).map(token); }

  async createInvite(i: InviteRecord) {
    await this.run('INSERT INTO invites (id,token_hash,role,created_by,created_at,expires_at,used_at,used_by,revoked_at,note,project_id,project_role) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
      i.id, i.tokenHash, i.role, i.createdBy, i.createdAt, i.expiresAt, i.usedAt, i.usedBy, i.revokedAt, i.note, i.projectId, i.projectRole);
  }
  async inviteByHash(h: string) { const r = await this.get('SELECT * FROM invites WHERE token_hash=?', h); return r ? invite(r) : null; }
  async consumeInvite(id: string, userId: string, at: string) {
    return await this.run('UPDATE invites SET used_at=?, used_by=? WHERE id=? AND used_at IS NULL AND revoked_at IS NULL AND expires_at>?', at, userId, id, at) === 1;
  }
  async revokeInvite(id: string, at: string) { return await this.run('UPDATE invites SET revoked_at=? WHERE id=? AND revoked_at IS NULL AND used_at IS NULL', at, id) === 1; }
  async listInvites() { return (await this.all('SELECT * FROM invites ORDER BY created_at DESC')).map(invite); }

  async createAgentInvite(i: AgentInviteRecord) {
    await this.run('INSERT INTO agent_invites (id,token_hash,project_id,agent_name,title,created_by,created_at,expires_at,used_at,revoked_at,note) VALUES (?,?,?,?,?,?,?,?,?,?,?)', i.id, i.tokenHash, i.projectId, i.agentName, i.title, i.createdBy, i.createdAt, i.expiresAt, i.usedAt, i.revokedAt, i.note);
  }
  async agentInviteByHash(h: string) { const r = await this.get('SELECT * FROM agent_invites WHERE token_hash=?', h); return r ? agentInvite(r) : null; }
  async consumeAgentInvite(id: string, at: string) { return await this.run('UPDATE agent_invites SET used_at=? WHERE id=? AND used_at IS NULL AND revoked_at IS NULL AND expires_at>?', at, id, at) === 1; }
  async revokeAgentInvite(id: string, at: string) { return await this.run('UPDATE agent_invites SET revoked_at=? WHERE id=? AND revoked_at IS NULL AND used_at IS NULL', at, id) === 1; }
  async listAgentInvites() { return (await this.all('SELECT * FROM agent_invites ORDER BY created_at DESC')).map(agentInvite); }
  async createAgentCredential(c: AgentCredentialRecord) {
    await this.run('INSERT INTO agent_credentials (id,token_hash,prefix,project_id,member_id,agent_name,invite_id,created_at,expires_at,last_used_at,last_ip,revoked_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)', c.id, c.tokenHash, c.prefix, c.projectId, c.memberId, c.agentName, c.inviteId, c.createdAt, c.expiresAt, c.lastUsedAt, c.lastIp, c.revokedAt);
  }
  async agentCredentialByHash(h: string) { const r = await this.get('SELECT * FROM agent_credentials WHERE token_hash=?', h); return r ? agentCred(r) : null; }
  async touchAgentCredential(id: string, at: string, ip: string | null) { await this.run('UPDATE agent_credentials SET last_used_at=?, last_ip=? WHERE id=?', at, ip, id); }
  async revokeAgentCredential(id: string, at: string) { return await this.run('UPDATE agent_credentials SET revoked_at=? WHERE id=? AND revoked_at IS NULL', at, id) === 1; }
  async listAgentCredentials() { return (await this.all('SELECT * FROM agent_credentials ORDER BY created_at DESC')).map(agentCred); }

  async setProjectAccess(a: ProjectAccessRecord) {
    await this.run(`INSERT INTO project_access (project_id,user_id,role,member_id,granted_by,created_at) VALUES (?,?,?,?,?,?)
      ON CONFLICT(project_id,user_id) DO UPDATE SET role=excluded.role, member_id=COALESCE(excluded.member_id, project_access.member_id), granted_by=excluded.granted_by`,
    a.projectId, a.userId, a.role, a.memberId, a.grantedBy, a.createdAt);
  }
  async removeProjectAccess(projectId: string, userId: string) {
    const r = await this.get('DELETE FROM project_access WHERE project_id=? AND user_id=? RETURNING *', projectId, userId);
    return r ? access(r) : null;
  }
  async projectAccessFor(userId: string) { return (await this.all('SELECT * FROM project_access WHERE user_id=?', userId)).map(access); }
  async projectAccessList(projectId?: string) { return (projectId ? await this.all('SELECT * FROM project_access WHERE project_id=?', projectId) : await this.all('SELECT * FROM project_access')).map(access); }

  async setChatOwner(chatId: string, userId: string, at: string) { await this.run('INSERT INTO chat_owners (chat_id,user_id,created_at) VALUES (?,?,?) ON CONFLICT(chat_id) DO NOTHING', chatId, userId, at); }
  async chatOwners(userId?: string) {
    const sql = 'SELECT chat_id,user_id FROM chat_owners';
    const rows = userId === undefined ? await this.all(sql) : await this.all(`${sql} WHERE user_id=?`, userId);
    return new Map(rows.map(r => [s(r.chat_id), s(r.user_id)]));
  }
  async chatOwner(chatId: string) { return n((await this.get('SELECT user_id FROM chat_owners WHERE chat_id=?', chatId))?.user_id); }
  async setAutomationOwner(automationId: string, userId: string, at: string) { await this.run('INSERT INTO automation_owners (automation_id,user_id,created_at) VALUES (?,?,?) ON CONFLICT(automation_id) DO NOTHING', automationId, userId, at); }
  async automationsOwnedBy(userId: string) { return (await this.all('SELECT automation_id FROM automation_owners WHERE user_id=? ORDER BY created_at, automation_id', userId)).map(r => s(r.automation_id)); }
  async addTurnActor(a: Omit<TurnActorRecord, 'id'>) { await this.run('INSERT INTO turn_actors (chat_id,user_id,source,request_id,at) VALUES (?,?,?,?,?)', a.chatId, a.userId, a.source, a.requestId, a.at); }
  async latestTurnUser(chatId:string) {
    return n((await this.get('SELECT user_id FROM turn_actors WHERE chat_id=? ORDER BY id DESC LIMIT 1',chatId))?.user_id);
  }
  async turnActors(since?: string) {
    return (since ? await this.all('SELECT * FROM turn_actors WHERE at>=? ORDER BY at', since) : await this.all('SELECT * FROM turn_actors ORDER BY at'))
      .map(r => ({ id: Number(r.id), chatId: s(r.chat_id), userId: s(r.user_id), source: s(r.source), requestId: n(r.request_id), at: s(r.at) }));
  }

  async appendAudit(e: Omit<AuditRecord, 'seq'>) {
    const info = await this.get('INSERT INTO audit (at,actor,action,target,detail,prev_hash,hash) VALUES (?,?,?,?,?,?,?) RETURNING seq', e.at, e.actor, e.action, e.target, JSON.stringify(e.detail), e.prevHash, e.hash);
    return { ...e, seq: Number(info!.seq) };
  }
  async auditHead() { return n((await this.get('SELECT hash FROM audit ORDER BY seq DESC LIMIT 1'))?.hash) ?? GENESIS; }
  async listAudit(limit: number) { return (await this.all('SELECT * FROM audit ORDER BY seq DESC LIMIT ?', Math.max(1, Math.min(limit, 5000)))).map(audit); }
  async iterateAudit() { return (await this.all('SELECT * FROM audit ORDER BY seq')).map(audit); }

  async putSecret(id: string, cipher: string, at: string) { await this.run('INSERT INTO secrets (id,cipher,updated_at) VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET cipher=excluded.cipher, updated_at=excluded.updated_at', id, cipher, at); }
  async secret(id: string) { return n((await this.get('SELECT cipher FROM secrets WHERE id=?', id))?.cipher); }
  async deleteSecret(id: string) { await this.run('DELETE FROM secrets WHERE id=?', id); }

  async createConnector(c: ConnectorRecord) {
    await this.run('INSERT INTO connectors (id,type,name,owner_user_id,scope,project_id,enabled,mode,secret_refs,config_json,webhook_public_id,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)',
      c.id, c.type, c.name, c.ownerUserId, c.scope, c.projectId, c.enabled ? 1 : 0, c.mode, JSON.stringify(c.secretRefs), JSON.stringify(c.config), c.webhookPublicId, c.createdAt, c.updatedAt);
  }
  async updateConnector(id: string, patch: Partial<ConnectorRecord>) {
    const sets: string[] = [], args: unknown[] = [];
    if (patch.name !== undefined) { sets.push('name=?'); args.push(patch.name); }
    if (patch.enabled !== undefined) { sets.push('enabled=?'); args.push(patch.enabled ? 1 : 0); }
    if (patch.mode !== undefined) { sets.push('mode=?'); args.push(patch.mode); }
    if (patch.secretRefs !== undefined) { sets.push('secret_refs=?'); args.push(JSON.stringify(patch.secretRefs)); }
    if (patch.config !== undefined) { sets.push('config_json=?'); args.push(JSON.stringify(patch.config)); }
    if (patch.scope !== undefined) { sets.push('scope=?'); args.push(patch.scope); }
    if (patch.projectId !== undefined) { sets.push('project_id=?'); args.push(patch.projectId); }
    if (!sets.length) return;
    await this.run(`UPDATE connectors SET ${sets.join(',')}, updated_at=? WHERE id=?`, ...args, new Date().toISOString(), id);
  }
  async deleteConnector(id: string) { await this.run('DELETE FROM connectors WHERE id=?', id); }
  async connector(id: string) { const r = await this.get('SELECT * FROM connectors WHERE id=?', id); return r ? connector(r) : null; }
  async connectorByName(name: string) { const r = await this.get('SELECT * FROM connectors WHERE name=?', name); return r ? connector(r) : null; }
  async connectorByWebhook(p: string) { const r = await this.get('SELECT * FROM connectors WHERE webhook_public_id=?', p); return r ? connector(r) : null; }
  async listConnectors() { return (await this.all('SELECT * FROM connectors ORDER BY type, name')).map(connector); }
  async setHealth(h: ConnectorHealthRecord) {
    await this.run(`INSERT INTO connector_health (connector_id,state,last_event_at,last_error,latency_ms,reconnects,checked_at) VALUES (?,?,?,?,?,?,?)
      ON CONFLICT(connector_id) DO UPDATE SET state=excluded.state,last_event_at=excluded.last_event_at,last_error=excluded.last_error,latency_ms=excluded.latency_ms,reconnects=excluded.reconnects,checked_at=excluded.checked_at`,
    h.connectorId, h.state, h.lastEventAt, h.lastError, h.latencyMs, h.reconnects, h.checkedAt);
  }
  async health(id: string) { const r = await this.get('SELECT * FROM connector_health WHERE connector_id=?', id); return r ? health(r) : null; }
  async addRule(x: RoutingRuleRecord) { await this.run('INSERT INTO routing_rules (id,connector_id,priority,match_json,action_json,created_at) VALUES (?,?,?,?,?,?)', x.id, x.connectorId, x.priority, JSON.stringify(x.match), JSON.stringify(x.action), x.createdAt); }
  async removeRule(id: string) { return await this.run('DELETE FROM routing_rules WHERE id=?', id) === 1; }
  async rules(connectorId: string) { return (await this.all('SELECT * FROM routing_rules WHERE connector_id=? ORDER BY priority, created_at', connectorId)).map(rule); }
  async link(l: IdentityLinkRecord) {
    await this.run('INSERT INTO identity_links (connector_id,external_id,user_id,verified_by,created_at) VALUES (?,?,?,?,?) ON CONFLICT(connector_id,external_id) DO UPDATE SET user_id=excluded.user_id, verified_by=excluded.verified_by',
      l.connectorId, l.externalId, l.userId, l.verifiedBy, l.createdAt);
  }
  async unlink(c: string, e: string) { return await this.run('DELETE FROM identity_links WHERE connector_id=? AND external_id=?', c, e) === 1; }
  async linkFor(c: string, e: string) { const r = await this.get('SELECT * FROM identity_links WHERE connector_id=? AND external_id=?', c, e); return r ? link(r) : null; }
  async links(c?: string) { return (c ? await this.all('SELECT * FROM identity_links WHERE connector_id=?', c) : await this.all('SELECT * FROM identity_links')).map(link); }
  async addConnectorEvent(e: ConnectorEventRecord) {
    await this.run('INSERT INTO connector_events (id,connector_id,ts,direction,external_id,conversation,chat_id,run_id,status,detail) VALUES (?,?,?,?,?,?,?,?,?,?)',
      e.id, e.connectorId, e.ts, e.direction, e.externalId, e.conversation, e.chatId, e.runId, e.status, e.detail);
  }
  private inboundReady = false;
  private inboundPruned = 0;
  async claimInbound(connectorId: string, messageKey: string, nowMs: number, keepMs: number) {
    if (!this.inboundReady) {
      // Created on first use so a database that is already at the current schema version gets it too.
      await this.run('CREATE TABLE IF NOT EXISTS connector_inbound_seen (connector_id TEXT NOT NULL REFERENCES connectors(id) ON DELETE CASCADE, message_key TEXT NOT NULL, seen_at BIGINT NOT NULL, PRIMARY KEY (connector_id, message_key))');
      await this.run('CREATE INDEX IF NOT EXISTS connector_inbound_seen_at ON connector_inbound_seen(seen_at)');
      this.inboundReady = true;
    }
    const first = await this.run('INSERT INTO connector_inbound_seen (connector_id,message_key,seen_at) VALUES (?,?,?) ON CONFLICT(connector_id,message_key) DO NOTHING', connectorId, messageKey.slice(0, 400), nowMs) === 1;
    if (nowMs - this.inboundPruned > 3_600_000) { this.inboundPruned = nowMs; await this.run('DELETE FROM connector_inbound_seen WHERE seen_at < ?', nowMs - keepMs); }
    return first;
  }
  async connectorEvents(c: string | null, limit: number) {
    const l = Math.max(1, Math.min(limit, 1000));
    return (c ? await this.all('SELECT * FROM connector_events WHERE connector_id=? ORDER BY ts DESC LIMIT ?', c, l) : await this.all('SELECT * FROM connector_events ORDER BY ts DESC LIMIT ?', l)).map(event);
  }
  async thread(c: string, k: string) {
    const r = await this.get('SELECT * FROM connector_threads WHERE connector_id=? AND conversation_key=?', c, k);
    return r ? { connectorId: s(r.connector_id), conversationKey: s(r.conversation_key), chatId: s(r.chat_id), taskId: n(r.task_id), createdAt: s(r.created_at) } : null;
  }
  async setThread(t: ConnectorThreadRecord) {
    await this.run('INSERT INTO connector_threads (connector_id,conversation_key,chat_id,task_id,created_at) VALUES (?,?,?,?,?) ON CONFLICT(connector_id,conversation_key) DO UPDATE SET chat_id=excluded.chat_id, task_id=excluded.task_id',
      t.connectorId, t.conversationKey, t.chatId, t.taskId, t.createdAt);
  }
}

/**
 * Hosted MCP for agents: a private chat turn or a background watch uses a connected service as the person it runs for.
 *
 * The runtime opens a run for a person it already knows owns the chat or the watch (never a name a client or a model sent) and
 * receives a short-lived opaque token. Whatever executes the run presents that token; it identifies the person, the workspace and
 * the run, and nothing else. Every tool list and call goes through `HostedMcp`, which re-reads the person and re-checks workspace
 * access, the grant and the shared definition before the token is used and again before the result leaves. A run adds three limits:
 * it ends (token gone) when it finishes, expires, or its person is no longer active; it is fixed to one workspace; and it can name
 * neither another person, grant nor credential. Tokens are kept only as SHA-256 hashes, and the run token is never sent upstream.
 */
import { createHash, randomBytes } from 'node:crypto';
import type { AuditLog } from '../audit.ts';
import type { ServerStore, UserRecord } from '../store/types.ts';
import type { HostedMcp } from './broker.ts';
import { assertWorkspaceAccess } from './access.ts';
import { classifyEffect, INITIATOR_KINDS, type DeclaredEffect, type InitiatorKind, type ToolPolicy } from '../tool-policy.ts';

export type RunKind = 'turn' | 'watch';
/** Who started the run. Every caller of `open` says so (there is no default). A watch is always an automation whatever the caller says. `scope` is the workspace the run began in. */
export interface RunInitiator { kind: InitiatorKind; id: string; scope?: string }
export interface RunOpen { workspace: string; kind: RunKind; runId: string; ttlMs?: number; initiator: RunInitiator }
interface Live { userId: string; workspace: string; kind: RunKind; runId: string; expiresAt: number; initiator: RunInitiator }

const DEFAULT_TTL_MS = 15 * 60_000, MAX_TTL_MS = 6 * 3_600_000, MIN_TTL_MS = 1_000, MAX_LIVE_PER_USER = 25, MAX_LIVE = 5_000;
const IDENTITY_FIELDS = ['userId', 'user', 'principal', 'principalId', 'grantId', 'orgId', 'org', 'token', 'headers', 'workspace'];
const hash = (token: string) => createHash('sha256').update(token).digest('hex');
const ended = () => new Error('This run has ended or expired.');

export class HostedRunGateway {
  private live = new Map<string, Live>();
  private readonly now: () => number;
  constructor(private readonly deps: { mcp: HostedMcp; store: ServerStore; audit: AuditLog; now?: () => number; policy?: ToolPolicy }) { this.now = deps.now ?? Date.now; }

  /** For the runtime only: the person comes from the runtime's own record of who owns the chat or watch. */
  async open(userId: string, input: RunOpen): Promise<{ token: string; expiresAt: number }> {
    const { workspace, kind, runId } = input;
    const claimed = input.initiator as RunInitiator | undefined;
    if (!claimed || !(INITIATOR_KINDS as readonly string[]).includes(claimed.kind) || typeof claimed.id !== 'string' || !claimed.id) throw new Error('Bad run: say who started it.');
    if (typeof userId !== 'string' || !userId || (kind !== 'turn' && kind !== 'watch') || typeof runId !== 'string' || !runId || runId.length > 200) throw new Error('Bad run.');
    const user = await this.deps.store.userById(userId);
    if (!user) throw new Error('You do not have access to this workspace.');
    await assertWorkspaceAccess(this.deps.store, user, workspace);
    if (!await this.deps.mcp.isEnabled()) throw new Error('Hosted MCP is not enabled on this server.');
    this.sweep();
    this.close(runId); // one live token per run id
    if (this.live.size >= MAX_LIVE || [...this.live.values()].filter(r => r.userId === user.id).length >= MAX_LIVE_PER_USER) throw new Error('Too many runs are using connected services. Try again shortly.');
    const token = `mrun_${randomBytes(32).toString('base64url')}`;
    const ttl = Math.min(MAX_TTL_MS, Math.max(MIN_TTL_MS, Number.isFinite(input.ttlMs) ? Number(input.ttlMs) : DEFAULT_TTL_MS));
    const expiresAt = this.now() + ttl;
    // The initiator comes from the runtime, never from a model or a client: a watch is an automation whatever else is claimed.
    const initiator: RunInitiator = kind === 'watch' ? { kind: 'automation', id: runId } : claimed;
    this.live.set(hash(token), { userId: user.id, workspace, kind, runId, expiresAt, initiator });
    return { token, expiresAt };
  }

  close(runId: string) { for (const [key, run] of this.live) if (run.runId === runId) this.live.delete(key); }
  closeUser(userId: string) { for (const [key, run] of this.live) if (run.userId === userId) this.live.delete(key); }
  closeWorkspace(workspace: string) { for (const [key, run] of this.live) if (run.workspace === workspace) this.live.delete(key); }
  /** Hashes only, for tests that prove no token is held in the clear. */
  debugHeld(): string[] { return [...this.live.keys()]; }
  private sweep() { for (const [key, run] of this.live) if (run.expiresAt <= this.now()) this.live.delete(key); }

  private async who(token: unknown): Promise<{ key: string; run: Live; user: UserRecord }> {
    if (typeof token !== 'string' || !token || token.length > 200) throw ended();
    const key = hash(token), run = this.live.get(key);
    if (!run) throw ended();
    if (run.expiresAt <= this.now()) { this.live.delete(key); throw ended(); }
    const user = await this.deps.store.userById(run.userId);
    // A person who is gone or no longer active ends the run for good: restoring the account does not bring it back.
    if (!user || user.status !== 'active') { this.closeUser(run.userId); throw new Error('You do not have access to this workspace.'); }
    return { key, run, user };
  }
  private request(run: Live, input: Record<string, unknown>) {
    if (!input || typeof input !== 'object') throw new Error('Bad request.');
    const known = new Set(['connection', 'account', 'tool', 'arguments']);
    for (const field of Object.keys(input)) if (!known.has(field) || IDENTITY_FIELDS.includes(field)) throw new Error('Identity comes from the run; this field is forbidden.');
    return { workspace: run.workspace, connection: String(input.connection), ...(input.account !== undefined ? { account: String(input.account) } : {}) } as { workspace: string; connection: string; account?: string };
  }
  private async deliver<T>(token: unknown, input: Record<string, unknown>, work: (user: UserRecord, request: ReturnType<HostedRunGateway['request']>, via: { kind: RunKind; runId: string; initiator: RunInitiator }) => Promise<T>): Promise<T> {
    const { key, run, user } = await this.who(token);
    const request = this.request(run, input);
    const result = await work(user, request, { kind: run.kind, runId: run.runId, initiator: run.initiator });
    // The run may have finished, expired or lost its person while the service was answering: a late result is dropped.
    if (this.live.get(key) !== run || run.expiresAt <= this.now()) throw ended();
    return result;
  }

  tools(token: string, input: { connection: string; account?: string }) { return this.deliver(token, input as Record<string, unknown>, (user, request, via) => this.deps.mcp.tools(user, request, via)); }
  call(token: string, input: { connection: string; account?: string; tool: string; arguments?: Record<string, unknown> }) {
    return this.deliver(token, input as unknown as Record<string, unknown>, async (user, request, via) => {
      // The tool policy is asked before the connected service is: a refused call never reaches it.
      if (this.deps.policy) {
        if (typeof input.tool !== 'string' || !input.tool || input.tool.length > 128) throw new Error('Bad tool call.');
        const { initiator } = via;
        let action = classifyEffect(input.tool);
        // A run nobody watches is held to what the service says the tool does, not only to its name: ask for the declared hints when the name alone is not decisive.
        if (initiator.kind !== 'person' && (action === 'unknown' || action === 'write')) {
          const declared = await this.deps.mcp.tools(user, request, { kind: via.kind, runId: via.runId }).then(list => list.find(t => t.name === input.tool)?.annotations as DeclaredEffect | undefined, () => undefined);
          action = classifyEffect(input.tool, declared);
        }
        await this.deps.policy.check({ initiator: { kind: initiator.kind, id: initiator.id }, tool: 'mcp.call', action, mcp: { server: request.connection, tool: input.tool },
          target: request.workspace, ...(initiator.scope !== undefined ? { widens: request.workspace !== initiator.scope } : {}) });
      }
      return this.deps.mcp.call(user, { ...request, tool: input.tool, ...(input.arguments !== undefined ? { arguments: input.arguments } : {}) }, { kind: via.kind, runId: via.runId });
    });
  }
}

/**
 * Connects a hosted chat turn or a scheduled watch to the connected services of the person it runs for.
 *
 * The runtime asks, when a run starts, for a session. This decides whether that run may have one and for whom, from the server's
 * own records: the chat's recorded owner, whether the chat is private to that owner, and who is actually behind the turn. A
 * client-supplied name, project or model argument never takes part. The session opens a short-lived run (runs.ts) per workspace
 * actually used, speaks only through it, and ends every run when the turn or watch ends. Anything not clearly the owner's own
 * private chat gets no session, and the runtime then runs the turn as plain chat.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import type { ServerStore, UserRecord } from '../store/types.ts';
import type { HostedMcp } from './broker.ts';
import type { HostedRunGateway, RunInitiator, RunKind } from './runs.ts';
import { INITIATOR_KINDS, type InitiatorKind } from '../tool-policy.ts';

/** The signed-in person behind the RPC being served. It travels with the async chain that starts the run, so the run sees it without a race. */
export const runActor = new AsyncLocalStorage<{ userId: string }>();

interface ChatRef { id: string; projectId?: string | null; assistant?: boolean }
/** `initiator` is for the runtime to say a turn was woken by something other than a person at a screen (a connector message, a bot hand-off). It can only make the run stricter: a claim of `person` is ignored. */
export interface RunRef { chatId: string; requestId: string; scheduled: boolean; initiator?: { kind: InitiatorKind; id: string } }
export interface ConnectedItem { workspace: string; connection: string; name: string; accounts: string[] }
export interface ConnectedCall { workspace?: string; connection: string; account?: string; tool: string; arguments?: Record<string, unknown> }
export interface ServiceSession {
  list(): Promise<ConnectedItem[]>;
  tools(input: { workspace?: string; connection: string; account?: string }): Promise<Array<{ name: string; description?: string; inputSchema?: unknown }>>;
  call(input: ConnectedCall): Promise<unknown>;
  close(): void;
}

const RUN_TTL_MS = 2 * 3_600_000 + 15 * 60_000;
const denied = () => new Error('You do not have access to this workspace.');
const endedError = () => new Error('This run has ended.');
const forbidden = () => new Error('Identity comes from the run; this field is forbidden.');
const runId = (chat: string, request: string, workspace: string) => { const id = `${chat}:${request}:${workspace}`; return id.length <= 200 ? id : `${chat.slice(0, 60)}:${createHash('sha256').update(id).digest('hex')}`; };

export class RunConnectedServices {
  constructor(private readonly deps: { mcp: HostedMcp; runs: HostedRunGateway; store: ServerStore; chats: () => ChatRef[] }) {}

  /** A session for this run, or undefined: the chat is not its owner's private chat, the person behind the turn is someone else, or the person or feature is off. */
  async open(ref: RunRef & { projectId?: unknown }): Promise<ServiceSession | undefined> {
    const { store, mcp } = this.deps;
    if (!ref || typeof ref.chatId !== 'string' || !ref.chatId || typeof ref.requestId !== 'string') return undefined;
    // A project is a shared space: the team reads its chats, so private service data never enters one. A claimed project is not trusted either way.
    if (ref.projectId) return undefined;
    const chat = this.deps.chats().find(c => c.id === ref.chatId);
    if (!chat || chat.projectId) return undefined;
    const ownerId = await store.chatOwner(ref.chatId);
    if (!ownerId) return undefined;
    const owner = await store.userById(ownerId);
    if (!owner || owner.status !== 'active' || !await mcp.isEnabled()) return undefined;
    const behind = runActor.getStore()?.userId;
    let kind: RunKind;
    if (behind !== undefined) { if (behind !== ownerId) return undefined; kind = 'turn'; }
    // No person behind the run: a watch the agent's owner set up, or a message the server queued. Only a personal agent has watches.
    else if (ref.scheduled) { if (!chat.assistant) return undefined; kind = 'watch'; }
    else { if (await store.latestTurnUser(ref.chatId) !== ownerId) return undefined; kind = 'turn'; }
    // Who started it is decided here and passed on explicitly: a watch is an automation; a runtime-flagged wake-up keeps its kind; anything else is the owner at a screen.
    const flagged = ref.initiator && ref.initiator.kind !== 'person' && (INITIATOR_KINDS as readonly string[]).includes(ref.initiator.kind) && typeof ref.initiator.id === 'string' && ref.initiator.id ? { kind: ref.initiator.kind, id: ref.initiator.id } : undefined;
    const initiator: RunInitiator = kind === 'watch' ? { kind: 'automation', id: ref.chatId } : flagged ?? { kind: 'person', id: ownerId };
    return new Session(this.deps, ownerId, ref, kind, initiator);
  }

  /** The runtime's opener: as `open`, but a person with nothing connected gets none, so their chat stays plain chat. */
  async openIfConnected(ref: RunRef): Promise<ServiceSession | undefined> {
    const session = await this.open(ref).catch(() => undefined);
    if (!session) return undefined;
    const any = await session.list().then(items => items.length > 0, () => false);
    if (!any) { session.close(); return undefined; }
    return session;
  }
}

class Session implements ServiceSession {
  private done = false;
  private readonly tokens = new Map<string, Promise<string>>();
  constructor(private readonly deps: ConstructorParameters<typeof RunConnectedServices>[0], private readonly ownerId: string, private readonly ref: RunRef, private readonly kind: RunKind, private readonly initiator: RunInitiator) {}

  /** The person is read again every time: one who is gone or no longer active ends this session for good. */
  private async person(): Promise<UserRecord> {
    if (this.done) throw endedError();
    const user = await this.deps.store.userById(this.ownerId);
    if (!user || user.status !== 'active') { this.close(); throw denied(); }
    return user;
  }
  async list(): Promise<ConnectedItem[]> { return this.deps.mcp.connectedFor(await this.person()); }

  /** Which workspace a request is about: the one named, else the only one that holds this service for this person. */
  private async workspaceFor(user: UserRecord, input: { workspace?: string; connection: string; account?: string }): Promise<string> {
    if (input.workspace !== undefined && typeof input.workspace !== 'string') throw new Error('Bad request.');
    const all = await this.deps.mcp.connectedFor(user);
    const match = all.filter(c => c.connection === input.connection && (input.workspace === undefined || c.workspace === input.workspace) && (input.account === undefined || c.accounts.includes(input.account)));
    if (!match.length) throw new Error(input.workspace === undefined ? 'This service is not connected: connect it in Settings first.' : 'You do not have access to this workspace, or this service is not connected there.');
    if (match.length > 1) throw new Error(`This service is connected in more than one workspace (${match.map(c => c.workspace).join(', ')}): choose a workspace.`);
    return match[0]!.workspace;
  }
  private token(workspace: string): Promise<string> {
    let pending = this.tokens.get(workspace);
    if (!pending) {
      pending = this.deps.runs.open(this.ownerId, { workspace, kind: this.kind, runId: runId(this.ref.chatId, this.ref.requestId, workspace), ttlMs: RUN_TTL_MS, initiator: this.initiator }).then(opened => {
        // The turn ended while this was opening: nothing may stay live.
        if (this.done) { this.deps.runs.close(runId(this.ref.chatId, this.ref.requestId, workspace)); throw endedError(); }
        return opened.token;
      });
      pending.catch(() => this.tokens.delete(workspace));
      this.tokens.set(workspace, pending);
    }
    return pending;
  }
  private async through<T>(workspace: string, work: (token: string) => Promise<T>): Promise<T> {
    try { return await work(await this.token(workspace)); }
    catch (error) {
      // A run token that simply timed out is replaced once, after the person was checked again above.
      if (!this.done && error instanceof Error && /ended or expired/.test(error.message)) { this.tokens.delete(workspace); return work(await this.token(workspace)); }
      throw error;
    }
  }

  async tools(input: { workspace?: string; connection: string; account?: string }) {
    const clean = this.fields(input as Record<string, unknown>, ['workspace', 'connection', 'account']);
    const user = await this.person(), workspace = await this.workspaceFor(user, clean as never);
    return this.through(workspace, token => this.deps.runs.tools(token, { connection: String(clean.connection), ...(clean.account !== undefined ? { account: String(clean.account) } : {}) }));
  }
  async call(input: ConnectedCall) {
    const clean = this.fields(input as unknown as Record<string, unknown>, ['workspace', 'connection', 'account', 'tool', 'arguments']);
    const user = await this.person(), workspace = await this.workspaceFor(user, clean as never);
    return this.through(workspace, token => this.deps.runs.call(token, { connection: String(clean.connection), tool: String(clean.tool), ...(clean.account !== undefined ? { account: String(clean.account) } : {}), ...(clean.arguments !== undefined ? { arguments: clean.arguments as Record<string, unknown> } : {}) }));
  }
  /** The model may choose a service, a tool and arguments (and a workspace or account label). Any other key, above all one that names a person, is refused. */
  private fields(input: Record<string, unknown>, allowed: string[]): Record<string, unknown> {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Bad request.');
    for (const key of Object.keys(input)) if (!allowed.includes(key)) throw forbidden();
    return input;
  }

  close() {
    this.done = true;
    for (const workspace of this.tokens.keys()) this.deps.runs.close(runId(this.ref.chatId, this.ref.requestId, workspace));
    this.tokens.clear();
  }
}

import assert from 'node:assert/strict';
import { randomUUID as uuid } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { Client } from 'pg';
import { createAgentService } from '../../agent-app/src/runtime/service.ts';
import type { ProviderAdapter, ProviderInput } from '../../agent-app/src/runtime/provider.ts';
import type { CoordinatorProposal, ProjectTaskView, ProjectWorkState } from '../../agent-app/src/shared/domains/projects-protocol.ts';
import { defaultConfig } from '../src/config.ts';
import { MusterServer } from '../src/server.ts';
import type { Executor, Job, Outcome } from '../src/worker/executor.ts';
import { cluster, inProcess, until } from './worker-harness.ts';

/**
 * A hosted project's conversation, whole: a real MusterServer on a real temporary PostgreSQL cluster, the real agent runtime inside it (not a stub), people
 * signed in over HTTP, and workers that claim over the real worker gateway with their own credentials.
 * SIMULATED: the model. `say` is a function of exactly what the runtime would send to a real model, so a scripted lead can only repeat what it was told.
 */
export const PASSWORD = 'correct horse battery';
const freePort = () => new Promise<number>(ok => { const l = createServer(); l.listen(0, '127.0.0.1', () => { const { port } = l.address() as { port: number }; l.close(() => ok(port)); }); });
/** Everything sent to the model for one turn: instructions, the project's context, the board and the message. */
export type Say = (told: string) => string | Promise<string>;
export interface Who { cookie: string; csrf: string }

/** `ui`: serve the built web UI from these directories instead of an empty page, for a test that opens it in a browser. */
export async function leadServer(t: Pick<TestContext, 'after'>, ui?: { web: string; renderer: string },
  database: 'sqlite' | 'postgres' = 'postgres', steer?: ProviderAdapter['steer']) {
  let close = async () => undefined as void;
  t.after(() => close()); // registered before the cluster's own clean-up, so the server stops while its database is still up
  const shared = database === 'postgres' ? cluster(t) : undefined, dir = mkdtempSync(join(tmpdir(), 'muster-lead-')), runtime = join(dir, 'rt'), web = join(dir, 'web'), renderer = join(dir, 'renderer');
  for (const d of [runtime, web, renderer]) mkdirSync(d, { recursive: true });
  const made = `lead_${uuid().replaceAll('-', '')}`, faults: { settle?: Error } = {}, told: string[] = [];
  let say: Say = () => 'Understood.';
  // The runtime is the one the product ships, loaded from source; the only thing a test can break is the step that records an applied proposal.
  (globalThis as Record<string, unknown>)[made] = (o: Parameters<typeof createAgentService>[0]) => {
    const service = createAgentService(o), settle = service.settleProposal.bind(service);
    return Object.assign(service, { settleProposal: async (input: Parameters<typeof settle>[0]) => { const f = faults.settle; if (f) { delete faults.settle; throw f; } return settle(input); } });
  };
  writeFileSync(join(runtime, 'service.cjs'), `exports.createAgentService = o => globalThis[${JSON.stringify(made)}](o);`);
  writeFileSync(join(web, 'shim.js'), ''); writeFileSync(join(renderer, 'index.html'), '<html><head><title>Muster Agent</title></head><body><script type="module"></script></body></html>');
  if (!shared) delete process.env.MUSTER_SERVER_DATABASE_URL;
  Object.assign(process.env, { MUSTER_SERVER_WEB_DIR: ui?.web ?? web, MUSTER_SERVER_RENDERER_DIR: ui?.renderer ?? renderer, MUSTER_SERVER_SECRET_KEY: 'ce'.repeat(32), ...(shared ? { MUSTER_SERVER_DATABASE_URL: shared.url() } : {}) });
  const provider: ProviderAdapter = {
    info: () => [{ id: 'scripted', name: 'Simulated model', available: true, identityMasked: 'configured', models: [{ id: 'scripted-model', name: 'Simulated model' }] }],
    stop: async () => true, dispose() {}, steer,
    async run(input: ProviderInput) {
      const seen = `${input.developerInstructions ?? ''}\n${input.prompt}`; told.push(seen);
      input.onTurnAccepted?.({ threadId: `thr-${input.chat.id}`, turnId: `turn-${told.length}`, dispatchState: 'dispatched' });
      // A `say` that throws is a model that answered with an error (no credit, a rate limit), as a provider reports it.
      try { return { status: 'completed' as const, finalMessage: await say(seen), dispatchState: 'dispatched' as const }; }
      catch (error) { return { status: 'failed' as const, finalMessage: '', errorMessage: (error as Error).message, dispatchState: 'dispatched' as const }; }
    },
  };
  const server = new MusterServer({ dataDir: dir, runtimeDir: runtime, log: () => undefined, provider, config: { ...defaultConfig(), host: '127.0.0.1', port: await freePort(), database } });
  await server.open(true);
  const ownerUser = await server.accounts.initOwner({ username: 'owner', password: PASSWORD });
  const url = await server.start(), db = shared ? new Client({ connectionString: shared.url() }) : undefined; await db?.connect();
  close = async () => {
    await db?.end().catch(() => undefined); await server.stop().catch(() => undefined); rmSync(dir, { recursive: true, force: true }); delete (globalThis as Record<string, unknown>)[made];
    delete process.env.MUSTER_SERVER_SECRET_KEY; delete process.env.MUSTER_SERVER_DATABASE_URL;
  };
  const login = async (username: string): Promise<Who> => {
    const res = await fetch(`${url}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json', origin: url }, body: JSON.stringify({ username, password: PASSWORD }) });
    assert.equal(res.status, 200);
    return { cookie: (res.headers.get('set-cookie') ?? '').split(';')[0]!, csrf: (await res.json() as { csrf: string }).csrf };
  };
  const rpc = async (who: Who, command: string, input: Record<string, unknown> = {}) => {
    const res = await fetch(`${url}/rpc`, { method: 'POST', headers: { 'content-type': 'application/json', origin: url, cookie: who.cookie, 'x-muster-csrf': who.csrf }, body: JSON.stringify({ command, input }) });
    return { status: res.status, body: await res.json() as { ok: boolean; value?: any; error?: string; code?: string } };
  };
  const ok = async <T = any>(who: Who, command: string, input: Record<string, unknown> = {}): Promise<T> => { const r = await rpc(who, command, input); assert.equal(r.status, 200, `${command}: ${JSON.stringify(r.body)}`); return r.body.value as T; };
  const refused = async (who: Who, command: string, input: Record<string, unknown>, status: number, text?: RegExp) => { const r = await rpc(who, command, input); assert.equal(r.status, status, `${command}: ${JSON.stringify(r.body)}`); if (text) assert.match(r.body.error ?? '', text); return r.body; };
  const owner = await login('owner');
  /** Someone with an account; `role` is what they may do in the project. */
  const person = async (username: string, projectId?: string, role?: 'owner' | 'editor' | 'viewer', org: 'member' | 'admin' = 'member') => {
    const invite = await server.accounts.createInvite(ownerUser, { role: org }), user = await server.accounts.acceptInvite(invite.token, { username, password: PASSWORD });
    if (projectId && role) await server.store.setProjectAccess({ projectId, userId: user.id, role, memberId: null, createdAt: '', grantedBy: ownerUser.id });
    return { id: user.id, ...await login(username) };
  };
  const project = async (name: string) => (await ok(owner, 'project.create', { name, taskStorage: 'postgres', goal: '', folderIds: [] })).id as string;
  const worker = async (projectId: string, name: string, more: Record<string, unknown> = {}) => {
    const w = await ok(owner, 'server.workers.create', { name, projectIds: [projectId], maxActive: 1, synthetic: true, ...more });
    return { name, token: w.token as string, id: w.worker.serviceUserId as string };
  };
  const work = (projectId: string, who: Who = owner) => ok<ProjectWorkState>(who, 'project.work', { projectId, activityLimit: 200 });
  /** Sends one message to the lead's chat and waits for the reply. */
  const ask = async (who: Who, chatId: string, text: string, reply: Say): Promise<string> => {
    say = reply; const before = told.length;
    await ok(who, 'chat.send', { id: chatId, text, requestId: uuid() });
    const settled = async () => { const c = (await ok<any>(who, 'app.snapshot')).chats.find((x: any) => x.id === chatId); return told.length > before && c && !['running', 'stopping', 'queued'].includes(c.status); };
    await until(settled, 20_000, 'the lead to answer');
    const line = (await ok<any>(who, 'chat.timeline', { id: chatId })).items.filter((i: any) => i.kind === 'assistant').at(-1);
    return line?.text as string;
  };
  /** What the lead answers from now on, for a message a person types in the page instead of through `ask`. */
  const answer = (reply: Say) => { say = reply; };
  const proposals = async (projectId: string, who: Who = owner) => (await work(projectId, who)).coordinator.proposals as CoordinatorProposal[];
  const pending = async (projectId: string) => { const p = (await proposals(projectId)).filter(x => x.state === 'pending'); assert.equal(p.length, 1); return p[0]!; };
  /** One worker program that runs until nothing is left for it. `run` sees exactly the job the server handed over. */
  const runWorker = async (w: { token: string }, run: (job: Job) => Outcome | Promise<Outcome>) => {
    const scratch = mkdtempSync(join(tmpdir(), 'muster-lead-worker-')), executor: Executor = { run: async job => run(job) };
    try { await inProcess({ gateway: url }, w.token, scratch, { executor }).runtime.run(); } finally { rmSync(scratch, { recursive: true, force: true }); }
  };
  const tickets = async (projectId: string) => [...(await work(projectId)).tasks.items].sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0)) as ProjectTaskView[];
  const approve = async (who: Who, task: Pick<ProjectTaskView, 'id' | 'projectId'>, notes: string) => { const now = (await tickets(task.projectId)).find(x => x.id === task.id)!; return ok<ProjectTaskView>(who, 'project.tasks.verify', { projectId: now.projectId, id: now.id, revision: now.revision, kind: 'review', notes, requestId: uuid() }); };
  const sendBack = async (who: Who, task: Pick<ProjectTaskView, 'id' | 'projectId'>, reason: string) => { const now = (await tickets(task.projectId)).find(x => x.id === task.id)!; return ok<ProjectTaskView>(who, 'project.tasks.setState', { projectId: now.projectId, id: now.id, revision: now.revision, state: 'todo', reason, requestId: uuid() }); };
  const lead = async (projectId: string, who: Who = owner) => (await ok(who, 'project.coordinator.start', { projectId })).chatId as string;
  return { server, url, get db() { assert.ok(db, "Expected a PostgreSQL test server"); return db; }, owner, ownerUser, login, rpc, ok, refused, person, project, worker, work, ask, answer, told, faults, proposals, pending, runWorker, tickets, approve, sendBack, lead };
}
export type LeadServer = Awaited<ReturnType<typeof leadServer>>;
export const block = (ops: unknown[]) => `\`\`\`muster-tasks\n${JSON.stringify(ops)}\n\`\`\``;
export { until, uuid };

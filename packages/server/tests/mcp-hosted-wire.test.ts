import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test, type TestContext } from 'node:test';
import { AuditLog } from '../src/audit.ts';
import { createSecretBox, ServerSecrets } from '../src/secret-box.ts';
import { SqliteServerStore } from '../src/store/sqlite.ts';
import type { UserRecord } from '../src/store/types.ts';
import { HostedMcp } from '../src/mcp-hosted/broker.ts';
import { HostedRunGateway } from '../src/mcp-hosted/runs.ts';
import { RunConnectedServices, runActor } from '../src/mcp-hosted/wire.ts';
import { fakeService } from './fake-mcp-service.ts';

const person = (id: string, role: UserRecord['role'] = 'member'): UserRecord => ({ id, username: id, displayName: id, email: null, passwordHash: null, role, status: 'active', authProvider: 'local', createdAt: '', updatedAt: '', lastLoginAt: null });
const text = (v: unknown) => JSON.stringify(v);
type Chat = { id: string; projectId?: string; assistant?: boolean };

/** Real broker, real run gateway, a local issuer; the chats are what the runtime's snapshot would say. */
async function harness(t: TestContext) {
  const store = new SqliteServerStore(':memory:'), key = randomBytes(32);
  const service = await fakeService(t), audit = new AuditLog(store), secrets = new ServerSecrets(store, createSecretBox(key));
  const mcp = new HostedMcp({ store, secrets, audit, callbackUrl: () => 'http://127.0.0.1:9/api/mcp/callback', projectExists: async id => ['ops', 'finance'].includes(id) });
  const runs = new HostedRunGateway({ mcp, store, audit });
  const chats: Chat[] = [{ id: 'ana-agent', assistant: true }, { id: 'ben-agent', assistant: true }, { id: 'ana-private' }, { id: 'ops-room', projectId: 'ops' }, { id: 'orphan', assistant: true }];
  const wire = new RunConnectedServices({ mcp, runs, store, chats: () => chats });
  const admin = person('admin', 'admin'), ana = person('ana'), ben = person('ben');
  for (const u of [admin, ana, ben]) await store.createUser(u);
  for (const [project, user] of [['ops', 'ana'], ['finance', 'ana'], ['ops', 'ben']] as const) await store.setProjectAccess({ projectId: project, userId: user, role: 'editor', memberId: null, grantedBy: 'admin', createdAt: '' });
  await store.setChatOwner('ana-agent', 'ana', ''); await store.setChatOwner('ben-agent', 'ben', ''); await store.setChatOwner('ana-private', 'ana', ''); await store.setChatOwner('ops-room', 'ana', '');
  await mcp.setEnabled(admin, true);
  await mcp.defineConnection(admin, { id: 'crm', name: 'CRM', url: service.url, workspaces: ['ops', 'finance'] });
  const connect = async (user: UserRecord, workspace = 'ops', account?: string) => {
    const { url } = await mcp.beginConnect(user, { workspace, connection: 'crm', ...(account ? { account } : {}) }, `s-${user.id}-${workspace}`);
    await mcp.completeConnect(user, { state: new URL(url).searchParams.get('state')!, code: `code-${user.id}` }, `s-${user.id}-${workspace}`);
  };
  /** The person's own turn, as the server's RPC layer runs it. */
  const asTurn = <T>(userId: string, work: () => Promise<T>) => runActor.run({ userId }, work);
  return { store, service, audit, mcp, runs, wire, chats, admin, ana, ben, connect, asTurn };
}
type H = Awaited<ReturnType<typeof harness>>;
const ref = (chatId: string, over: Partial<{ requestId: string; scheduled: boolean; projectId: string }> = {}) => ({ chatId, requestId: 'req-1', scheduled: false, ...over });

// Spec: MUS-SPEC-13-1226A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1226a)
test('the owner of a personal chat gets their own connected services for that turn, and the run ends with the turn', async t => {
  const h = await harness(t);
  await h.connect(h.ana); await h.connect(h.ben);
  const session = (await h.asTurn('ana', () => h.wire.open(ref('ana-agent'))))!;
  assert.ok(session, 'the owner of a personal agent gets a session');
  assert.deepEqual((await session.list()).map(c => [c.workspace, c.connection]), [['ops', 'crm']], 'only what Ana connected, never Ben\'s');
  assert.deepEqual((await session.tools({ connection: 'crm' })).map((x: { name: string }) => x.name), ['whoami', 'slow']);
  assert.match(text(await session.call({ connection: 'crm', tool: 'whoami' })), /private:ana/);
  assert.deepEqual(h.service.log.map(l => l.user), ['ana']);
  // The model can say which service and tool, never who: identity fields in a call are refused before anything leaves.
  for (const extra of [{ userId: 'ben' }, { user: 'ben' }, { principal: 'ben' }, { grantId: 'g' }, { token: 'x' }, { headers: { authorization: 'Bearer x' } }]) {
    await assert.rejects(session.call({ connection: 'crm', tool: 'whoami', ...extra } as never), /forbidden|identity/i);
  }
  assert.equal(h.service.log.length, 1, 'refused calls never reached the service');
  assert.equal(h.runs.debugHeld().length, 1, 'one live run token while the turn runs');
  session.close();
  assert.equal(h.runs.debugHeld().length, 0, 'the run ends with the turn');
  await assert.rejects(session.call({ connection: 'crm', tool: 'whoami' }), /ended|expired|closed/i);
  assert.match(text(await h.store.iterateAudit()), /turn/, 'the audit says the call came from a turn');
  assert.doesNotMatch(text(await h.store.iterateAudit()), /private:ana/);
});

// Spec: MUS-SPEC-13-1226B (docs/spec/clauses/13-muster-server.md#mus-spec-13-1226b)
test('nobody but the chat owner, in a chat only the owner can see, gets that person\'s services', async t => {
  const h = await harness(t);
  await h.connect(h.ana); await h.connect(h.ben);
  // Another signed-in person sending a turn into Ana's chat does not borrow Ana's account, and does not get their own either.
  assert.equal(await h.asTurn('ben', () => h.wire.open(ref('ana-agent'))), undefined);
  // A turn with no signed-in person behind it (a connector sender, a queued message) is attributed by the server's own turn record.
  await h.store.addTurnActor({ chatId: 'ana-agent', userId: 'connector:slack-1', source: 'connector:slack-1', requestId: null, at: '' });
  assert.equal(await h.wire.open(ref('ana-agent')), undefined, 'an unlinked connector sender is not the owner');
  await h.store.addTurnActor({ chatId: 'ana-agent', userId: 'ben', source: 'web', requestId: null, at: '' });
  assert.equal(await h.wire.open(ref('ana-agent')), undefined, 'the latest actor is another person');
  await h.store.addTurnActor({ chatId: 'ana-agent', userId: 'ana', source: 'web', requestId: null, at: '' });
  assert.ok(await h.wire.open(ref('ana-agent')), 'the owner\'s own turn works without an RPC scope too');
  // A chat nobody owns, a chat the runtime does not know, a shared project chat and a stranger's id all get nothing.
  assert.equal(await h.asTurn('ana', () => h.wire.open(ref('orphan'))), undefined, 'no recorded owner');
  assert.equal(await h.asTurn('ana', () => h.wire.open(ref('nope'))), undefined, 'unknown chat');
  assert.equal(await h.asTurn('ana', () => h.wire.open(ref('ops-room'))), undefined, 'a project chat is read by the team: private service data never enters it');
  assert.equal(await h.asTurn('ana', () => h.wire.open(ref('ana-private', { projectId: 'ops' }))), undefined, 'a client-claimed project does not turn a private chat into a workspace chat');
  // Ben in his own agent gets Ben's account, never Ana's.
  const own = (await h.asTurn('ben', () => h.wire.open(ref('ben-agent'))))!;
  assert.deepEqual((await own.list()).map(c => c.connection), ['crm']);
  assert.match(text(await own.call({ connection: 'crm', tool: 'whoami' })), /private:ben/);
  own.close();
  // Disabled, suspended or removed: no session at all.
  await h.store.updateUser('ben', { status: 'revoked' });
  assert.equal(await h.asTurn('ben', () => h.wire.open(ref('ben-agent'))), undefined);
  await h.mcp.setEnabled(h.admin, false);
  assert.equal(await h.asTurn('ana', () => h.wire.open(ref('ana-agent'))), undefined, 'hosted MCP switched off');
  assert.equal(h.service.log.filter(l => l.user === 'ana').length, 0, 'nothing was called as Ana by any of the refused turns');
});

// Spec: MUS-SPEC-13-1226C (docs/spec/clauses/13-muster-server.md#mus-spec-13-1226c)
test('a scheduled watch runs as the owner of the personal agent and cannot outlive the revoke', async t => {
  const h = await harness(t);
  await h.connect(h.ana);
  const watch = (await h.wire.open(ref('ana-agent', { scheduled: true, requestId: 'auto-daily-1' })))!;
  assert.ok(watch, 'a scheduled run has no signed-in person; the owner of the agent is who it runs for');
  assert.match(text(await watch.call({ connection: 'crm', tool: 'whoami' })), /private:ana/);
  assert.match(text(await h.store.iterateAudit()), /watch/, 'the audit says a watch made the call');
  // Scheduled runs belong to personal agents only: a project chat or an ownerless chat never gets a watch.
  assert.equal(await h.wire.open(ref('ops-room', { scheduled: true })), undefined);
  assert.equal(await h.wire.open(ref('orphan', { scheduled: true })), undefined);
  assert.equal(await h.wire.open(ref('ben-agent', { scheduled: true, requestId: 'auto-x-1' })) !== undefined, true, 'Ben\'s own agent runs for Ben');
  // The person is removed while the session is still open: the next call and the tool list both fail, and so does a new session.
  await h.store.updateUser('ana', { status: 'revoked' });
  await assert.rejects(watch.call({ connection: 'crm', tool: 'whoami' }), /access|ended/i);
  await assert.rejects(watch.tools({ connection: 'crm' }), /access|ended/i);
  assert.equal(await h.wire.open(ref('ana-agent', { scheduled: true })), undefined);
  await h.store.updateUser('ana', { status: 'active' });
  await assert.rejects(watch.call({ connection: 'crm', tool: 'whoami' }), /access|ended|sign in/i, 'restoring the account does not revive the run');
  // Run tokens are fixed to the run: two fires of the same agent are two runs, and finishing one does not end the other.
  const a = (await h.wire.open(ref('ben-agent', { scheduled: true, requestId: 'auto-x-2' })))!;
  const b = (await h.wire.open(ref('ben-agent', { scheduled: true, requestId: 'auto-x-3' })))!;
  await h.connect(h.ben);
  a.close();
  assert.match(text(await b.call({ connection: 'crm', tool: 'whoami' })), /private:ben/);
  b.close();
});

// Spec: MUS-SPEC-13-1226D (docs/spec/clauses/13-muster-server.md#mus-spec-13-1226d)
test('a personal agent has no workspace of its own: the person\'s grants decide, and the model must pick when it is unclear', async t => {
  const h = await harness(t);
  await h.connect(h.ana, 'ops'); await h.connect(h.ana, 'finance');
  const session = (await h.asTurn('ana', () => h.wire.open(ref('ana-agent'))))!;
  assert.deepEqual((await session.list()).map(c => c.workspace).sort(), ['finance', 'ops']);
  await assert.rejects(session.call({ connection: 'crm', tool: 'whoami' }), /workspace/i, 'two workspaces hold this service: ask which');
  assert.match(text(await session.call({ workspace: 'finance', connection: 'crm', tool: 'whoami' })), /private:ana/);
  assert.equal(h.runs.debugHeld().length, 1, 'a run is opened per workspace actually used');
  // A workspace the person has no access to (or never connected) is refused, and nothing is opened for it.
  await assert.rejects(session.call({ workspace: 'secret', connection: 'crm', tool: 'whoami' }), /access|connect|workspace/i);
  await h.store.removeProjectAccess('finance', 'ana');
  await assert.rejects(session.call({ workspace: 'finance', connection: 'crm', tool: 'whoami' }), /access/i, 'removed from the workspace mid-turn');
  assert.deepEqual((await session.list()).map(c => c.workspace), ['ops'], 'and it disappears from the list');
  session.close();
  assert.equal(h.runs.debugHeld().length, 0);
});

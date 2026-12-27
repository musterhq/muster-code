import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { AuditLog } from '../src/audit.ts';
import { Accounts } from '../src/auth/accounts.ts';
import { CONNECTOR_TYPES } from '../src/connectors/catalog.ts';
import { ConnectorRegistry, framed, type TurnRunner } from '../src/connectors/registry.ts';
import { matches, parseMatch, route } from '../src/connectors/router.ts';
import type { AdapterContext, InboundMessage, OutboundMessage } from '../src/connectors/types.ts';
import { createSecretBox, ServerSecrets } from '../src/secret-box.ts';
import { SqliteServerStore } from '../src/store/sqlite.ts';
import type { ConnectorRecord } from '../src/store/types.ts';
import { randomBytes } from 'node:crypto';

const msg = (over: Partial<InboundMessage> = {}): InboundMessage => ({ connectorId: 'c', messageId: 'm1', externalUserId: 'U1', userName: 'Ana', text: 'please fix the build',
  conversation: { kind: 'channel', id: 'C1', name: '#support', threadId: 'm1' }, mentioned: true, guest: false, audience: { members: 12, guests: 1 }, ...over });
const connector = (config: Record<string, unknown> = {}): ConnectorRecord => ({ id: 'c', type: 'test', name: 'n', ownerUserId: 'u', scope: 'org', projectId: null, enabled: true, mode: 'x', secretRefs: {}, config, webhookPublicId: 'w', createdAt: '', updatedAt: '' });

test('routing: first match by priority, channel names or ids, guests never reach internal or default routes', () => {
  assert.equal(matches({ channel: '#support' }, msg()), true);
  assert.equal(matches({ channel: 'C1' }, msg()), true);
  assert.equal(matches({ channel: '#eng' }, msg()), false);
  assert.equal(matches({ dm: true }, msg()), false);
  assert.equal(matches({ keyword: 'BUILD' }, msg()), true);
  assert.equal(matches({}, msg({ guest: true })), false, 'default senderRole is internal');
  assert.equal(matches({ senderRole: 'any' }, msg({ guest: true })), true);
  const rules = [
    { id: 'r2', connectorId: 'c', priority: 20, match: {}, action: { projectId: 'p-general', mode: 'reply' as const }, createdAt: '2' },
    { id: 'r1', connectorId: 'c', priority: 10, match: { channel: '#support' }, action: { projectId: 'p-support', mode: 'task' as const }, createdAt: '1' },
  ];
  assert.equal(route(connector(), rules, msg())?.action.projectId, 'p-support');
  assert.equal(route(connector(), rules, msg({ conversation: { kind: 'channel', id: 'C2', name: '#eng', threadId: 'x' } }))?.ruleId, 'r2');
  assert.equal(route(connector({ defaultProjectId: 'p-def' }), [], msg())?.action.projectId, 'p-def');
  assert.equal(route(connector({ defaultProjectId: 'p-def' }), [], msg({ guest: true })), null);
  assert.deepEqual(parseMatch('channel=#support, mention=true, sender=any'), { channel: '#support', mention: true, senderRole: 'any' });
  assert.throws(() => parseMatch('color=red'), /Unknown match key/);
  assert.throws(() => parseMatch('dm=maybe'), /true or false/);
});

test('the agent is told who asked and that the whole channel reads the reply', () => {
  const text = framed(connector(), msg(), null);
  assert.match(text, /Everyone in this channel reads the reply \(12 members, including 1 guest\)/);
  assert.match(text, /not linked to a Muster account/);
  assert.match(framed(connector(), msg({ conversation: { kind: 'dm', id: 'D1' } }), null), /Only the sender reads the reply/);
});

async function harness() {
  const store = new SqliteServerStore(':memory:');
  const audit = new AuditLog(store);
  const accounts = new Accounts(store, audit);
  const owner = await accounts.initOwner({ username: 'olivia', password: 'correct horse battery' });
  const secrets = new ServerSecrets(store, createSecretBox(randomBytes(32)));
  const sent: OutboundMessage[] = [];
  const contexts: AdapterContext[] = [];
  CONNECTOR_TYPES.fake = { type: 'fake', label: 'Fake', status: 'available', modes: ['socket'], secrets: () => ['botToken'], configKeys: ['defaultProjectId', 'guestPolicy', 'requireLink', 'defaultMode', 'notifyChannel', 'notifyProject'],
    create: ctx => { contexts.push(ctx); return { start: async () => ctx.health('ok'), stop: async () => undefined, test: async () => ({ ok: true, detail: 'fake ok', latencyMs: 1 }), send: async m => { sent.push(m); } }; } };
  const turns: Array<{ kind: string; chatId: string | null; text: string; actor: string; projectId: string }> = [];
  let n = 0;
  const runner: TurnRunner = {
    reply: async i => { turns.push({ kind: 'reply', chatId: i.chatId, text: i.text, actor: i.actor, projectId: i.projectId }); return { chatId: i.chatId ?? `chat-${++n}`, runId: `run-${n}` }; },
    task: async i => { turns.push({ kind: 'task', chatId: null, text: i.text, actor: i.actor, projectId: i.projectId }); return { chatId: `task-chat-${++n}`, runId: `run-${n}`, taskId: `task-${n}` }; },
    wait: async () => ({ ok: true, text: 'Done: the build is green.' }),
    projectExists: async id => ['p-support', 'p-general'].includes(id),
    chatProject: async id => id.startsWith('task-chat') ? 'p-support' : 'p-general',
  };
  const registry = new ConnectorRegistry({ store, secrets, audit, runner, publicUrl: () => null, log: () => undefined });
  CONNECTOR_TYPES.fake!.configKeys = [...CONNECTOR_TYPES.fake!.configKeys, 'url'];
  return { store, audit, accounts, owner, secrets, registry, sent, contexts, turns, runner };
}

// Spec: MUS-SPEC-19-1082C (docs/spec/clauses/19-security-and-redaction.md#mus-spec-19-1082c)
test('connector credentials cannot follow a changed resource', async t => {
  const h = await harness();
  t.after(() => h.registry.stopAll());
  const a = await h.registry.add(h.owner, { type: 'fake', name: 'a', secrets: { botToken: 'fixture-a' },
    scope: 'project', projectId: 'p-general', config: { url: 'https://example.invalid' } });
  const b = await h.registry.add(h.owner, { type: 'fake', name: 'b', secrets: { botToken: 'fixture-b' }, config: { url: 'https://example.invalid' } });
  await assert.rejects(h.registry.setConfig(h.owner, a.id, { url: 'https://other.invalid' }), /endpoint/);
  await assert.rejects(h.registry.setConfig(h.owner, a.id, { defaultProjectId: 'p-support' }), /workspace/);
  await assert.rejects(h.registry.link({ ...h.owner, role: 'member' }, a.id, 'U1', h.owner.id), /admin/);
  const first = h.contexts[0]!;
  assert.equal(await first.secret('botToken'), 'fixture-a');
  await h.registry.setEnabled(h.owner, a.id, false);
  assert.equal(await first.secret('botToken'), null);
  await h.store.updateConnector(a.id, { secretRefs: (await h.store.connector(b.id))!.secretRefs });
  await h.registry.setEnabled(h.owner, a.id, true);
  assert.equal(await h.contexts.at(-1)!.secret('botToken'), null);
});

// Spec: MUS-SPEC-19-1082X (docs/spec/clauses/19-security-and-redaction.md#mus-spec-19-1082x)
test('connector threads stay private across restart, relinking and a viewer-only employee', async t => {
  const h = await harness();
  const c = await h.registry.add(h.owner, { type: 'fake', name: 'shared2', secrets: { botToken: 'fixture' }, config: { defaultProjectId: 'p-general' } });
  const employee = { ...h.owner, id: 'emp2', username: 'emp2', role: 'member' as const, passwordHash: null };
  await h.store.createUser(employee);
  await h.store.setProjectAccess({ projectId: 'p-general', userId: employee.id, role: 'viewer', memberId: null, grantedBy: h.owner.id, createdAt: '' });
  await h.registry.link(h.owner, c.id, 'U1', h.owner.id);
  await h.registry.link(h.owner, c.id, 'U2', employee.id);
  await h.registry.inbound(c.id, msg());
  await h.registry.inbound(c.id, msg({ externalUserId: 'U2' }));
  assert.deepEqual(h.turns.map(r => r.actor), [h.owner.id], 'a viewer grant cannot run turns');
  await h.registry.stopAll();
  const again = new ConnectorRegistry({ store: h.store, secrets: h.secrets, audit: h.audit, runner: h.runner, publicUrl: () => null, log: () => undefined });
  await again.startAll();
  t.after(() => again.stopAll());
  await again.inbound(c.id, msg({ messageId: 'm2', mentioned: false }));
  assert.equal(h.turns.at(-1)?.chatId, 'chat-1', 'the same sender continues after restart');
  await h.store.setProjectAccess({ projectId: 'p-general', userId: employee.id, role: 'editor', memberId: null, grantedBy: h.owner.id, createdAt: '' });
  await again.inbound(c.id, msg({ externalUserId: 'U2', messageId: 'm3', mentioned: true }));
  assert.equal(h.turns.at(-1)?.actor, employee.id);
  assert.equal(h.turns.at(-1)?.chatId, null, 'another account never joins the first account chat');
  await again.link(h.owner, c.id, 'U1', employee.id);
  await again.inbound(c.id, msg({ messageId: 'm4' }));
  assert.deepEqual([h.turns.at(-1)?.actor, h.turns.at(-1)?.chatId], [employee.id, null]);
});

// Spec: MUS-SPEC-19-1082Y (docs/spec/clauses/19-security-and-redaction.md#mus-spec-19-1082y)
test('connector delivery never picks a later run from the same chat', async () => {
  const { MusterServer } = await import('../src/server.ts');
  let busy = true;
  const runtime = {
    snapshot: async () => {
      const status = busy ? 'running' : 'idle';
      busy = false;
      return { chats: [{ id: 'chat', status }] };
    },
    invoke: async () => ({ items: [
      { kind: 'assistant', text: 'reply', data: { runId: 'expected' } },
      { kind: 'assistant', text: 'another sender', data: { runId: 'different' } },
    ] }),
  };
  const wait = MusterServer.prototype.waitForTurn.bind({ runtime } as never);
  assert.equal((await wait('chat', 2000, 'expected')).text, 'reply');
  busy = true;
  assert.equal((await wait('chat', 2000, 'missing')).text, '');
});

// Spec: MUS-SPEC-19-1082B (docs/spec/clauses/19-security-and-redaction.md#mus-spec-19-1082b)
test('connector turns require live sender and workspace grants', async t => {
  const h = await harness();
  t.after(() => h.registry.stopAll());
  const c = await h.registry.add(h.owner, { type: 'fake', name: 'shared', secrets: { botToken: 'fixture' }, config: { defaultProjectId: 'p-general' } });
  const employee = { ...h.owner, id: 'employee', username: 'employee', role: 'member' as const, passwordHash: null };
  await h.store.createUser(employee);
  await h.store.setProjectAccess({ projectId: 'p-general', userId: employee.id, role: 'editor', memberId: null, grantedBy: h.owner.id, createdAt: '' });
  await h.registry.link(h.owner, c.id, 'U1', h.owner.id);
  await h.registry.link(h.owner, c.id, 'U2', employee.id);
  let seq = 0; // each delivery is a different message: a repeated id is a redelivery and is ignored (14-1233A)
  const send = (externalUserId: string) => h.registry.inbound(c.id, { ...msg({ externalUserId, messageId: `m-${++seq}` }), userId: h.owner.id } as InboundMessage);
  await send('U1');
  await send('U2');
  assert.deepEqual(h.turns.map(r => [r.actor, r.chatId]), [[h.owner.id, null], [employee.id, null]]);
  await send('U3');
  assert.equal(h.turns.length, 2);
  h.runner.wait = async () => {
    await h.store.removeProjectAccess('p-general', employee.id);
    return { ok: true, text: 'private result' };
  };
  await send('U2');
  assert.equal(h.turns.at(-1)?.chatId, 'chat-2');
  await send('U2');
  assert.equal(h.turns.length, 3);
  h.runner.wait = async () => { throw new Error('private exception'); };
  await send('U1');
  assert.doesNotMatch(JSON.stringify([h.sent, await h.store.connectorEvents(c.id, 100)]), /private/);
});

test('registry: many instances per type, secrets encrypted by reference, config rejects secrets, health tracked', async () => {
  const h = await harness();
  const a = await h.registry.add(h.owner, { type: 'fake', name: 'acme', secrets: { botToken: 'xoxb-AAA' } });
  const b = await h.registry.add(h.owner, { type: 'fake', name: 'globex', secrets: { botToken: 'xoxb-BBB' } });
  assert.notEqual(a.id, b.id);
  assert.deepEqual(a.secrets, { botToken: true });
  const raw = await h.store.connector(a.id);
  assert.equal(JSON.stringify(raw).includes('xoxb-AAA'), false, 'no plaintext secret in the connector row');
  assert.equal(await h.contexts[0]!.secret('botToken'), 'xoxb-AAA');
  assert.equal(await h.contexts[1]!.secret('botToken'), 'xoxb-BBB');
  await assert.rejects(h.registry.add(h.owner, { type: 'fake', name: 'acme' }), /already exists/);
  await assert.rejects(h.registry.add(h.owner, { type: 'fake', name: 'x', config: { botToken: 'leak' } as never }), /Unknown config key|looks like a secret/);
  await assert.rejects(h.registry.add(h.owner, { type: 'nope', name: 'x' }), /Unknown connector type/);
  const missing = await h.registry.add(h.owner, { type: 'fake', name: 'nokey' });
  assert.equal(missing.health?.state, 'unauth');
  assert.equal((await h.registry.list()).find(c => c.name === 'acme')?.health?.state, 'ok');
  const soon = await h.registry.add(h.owner, { type: 'discord', name: 'disc' });
  assert.equal(soon.health?.state, 'unsupported', 'coming-soon types never report success');
  assert.equal((await h.registry.test('disc')).ok, false);
  await h.registry.remove(h.owner, 'globex');
  assert.equal(await h.store.secret(`connector:${b.id}:botToken`), null, 'removing a connector deletes its secrets');
  await h.registry.stopAll();
});

test('inbound: routed to a task, reply posted to the same thread, events and attribution recorded; follow-ups continue the chat', async () => {
  const h = await harness();
  const c = await h.registry.add(h.owner, { type: 'fake', name: 'acme', secrets: { botToken: 't' } });
  await h.registry.addRule(h.owner, 'acme', { match: { channel: '#support' }, action: { projectId: 'p-support', mode: 'task' } });
  await h.registry.link(h.owner, c.id, 'U1', h.owner.id);
  await h.registry.inbound(c.id, msg());
  assert.equal(h.turns[0]?.kind, 'task');
  assert.equal(h.turns[0]?.actor, h.owner.id);
  assert.deepEqual(h.sent.map(s => [s.conversation.threadId, s.text]), [['m1', 'Done: the build is green.']]);
  await h.registry.inbound(c.id, msg({ messageId: 'm2', text: 'and the docs?', mentioned: false }));
  assert.equal(h.turns[1]?.kind, 'reply');
  assert.equal(h.turns[1]?.chatId, 'task-chat-1', 'a reply in the thread continues the same Muster chat');
  const events = await h.store.connectorEvents(c.id, 50);
  assert.ok(events.some(e => e.status === 'routed' && e.chatId === 'task-chat-1'));
  assert.ok(events.some(e => e.direction === 'out' && e.status === 'replied'));
  await h.registry.stopAll();
});

test('refusals are posted back, never silent: guests, unrouted channels, unlinked senders, viewers, unmentioned noise ignored', async () => {
  const h = await harness();
  const c = await h.registry.add(h.owner, { type: 'fake', name: 'acme', secrets: { botToken: 't' }, config: { requireLink: true } });
  await h.registry.inbound(c.id, msg({ guest: true }));
  assert.match(h.sent.at(-1)!.text, /guest accounts/);
  await h.registry.inbound(c.id, msg({ messageId: 'm3' }));
  assert.match(h.sent.at(-1)!.text, /only answers linked Muster accounts/);
  const { token } = await h.accounts.createInvite(h.owner, { role: 'viewer' });
  const vic = await h.accounts.acceptInvite(token, { username: 'vic', password: 'correct horse battery' });
  await h.registry.link(h.owner, 'acme', 'U1', 'vic');
  await h.registry.inbound(c.id, msg({ messageId: 'm4' }));
  assert.match(h.sent.at(-1)!.text, /No Muster project is routed/);
  await h.registry.addRule(h.owner, 'acme', { match: {}, action: { projectId: 'p-general', mode: 'reply' } });
  await h.registry.inbound(c.id, msg({ messageId: 'm5' }));
  assert.match(h.sent.at(-1)!.text, /read-only/);
  await h.accounts.revokeUser(h.owner, vic.id);
  await h.registry.inbound(c.id, msg({ messageId: 'm6' }));
  assert.match(h.sent.at(-1)!.text, /access was revoked/);
  const before = h.sent.length;
  await h.registry.inbound(c.id, msg({ messageId: 'm7', mentioned: false, conversation: { kind: 'channel', id: 'C9', threadId: 'm7' } }));
  assert.equal(h.sent.length, before, 'channel chatter without a mention is ignored');
  assert.equal(h.turns.length, 0, 'no refused message started a turn');
  assert.ok((await h.store.iterateAudit()).filter(a => a.action === 'connector.refused').length >= 5);
  await h.registry.stopAll();
});

test('linked members need write access to the routed project; admins and project editors get through', async () => {
  const h = await harness();
  const c = await h.registry.add(h.owner, { type: 'fake', name: 'acme', secrets: { botToken: 't' } });
  await h.registry.addRule(h.owner, 'acme', { match: {}, action: { projectId: 'p-general', mode: 'reply' } });
  const { token } = await h.accounts.createInvite(h.owner, { role: 'member' });
  const mel = await h.accounts.acceptInvite(token, { username: 'mel', password: 'correct horse battery' });
  await h.registry.link(h.owner, 'acme', 'U1', 'mel');
  await h.registry.inbound(c.id, msg());
  assert.match(h.sent.at(-1)!.text, /do not have write access/);
  await h.store.setProjectAccess({ projectId: 'p-general', userId: mel.id, role: 'editor', memberId: null, grantedBy: h.owner.id, createdAt: '' });
  await h.registry.inbound(c.id, msg({ messageId: 'm9', conversation: { kind: 'channel', id: 'C1', name: '#support', threadId: 'm9' } }));
  assert.equal(h.turns.at(-1)?.actor, mel.id, 'a linked sender’s turn is attributed to their Muster account');
  await assert.rejects(h.registry.addRule(h.owner, 'acme', { match: {}, action: { projectId: 'p-missing', mode: 'reply' } }), /No project/);
  await h.registry.stopAll();
});

test('gateway.json import: one connector per configured channel, secrets moved into the encrypted store', async () => {
  const h = await harness();
  const dir = mkdtempSync(join(tmpdir(), 'gw-'));
  try {
    const file = join(dir, 'gateway.json');
    writeFileSync(file, JSON.stringify({ token: 'gateway-bearer', telegram: { botToken: '123:abc', secretToken: 'tg-secret' }, slack: { botToken: 'xoxb-1', appToken: 'xapp-1', mode: 'socket' }, discord: { botToken: 'disc' } }));
    const dry = await h.registry.importGateway(h.owner, file, { dryRun: true });
    assert.equal(dry.length, 3);
    assert.equal((await h.store.listConnectors()).length, 0, 'dry run writes nothing');
    const result = await h.registry.importGateway(h.owner, file);
    assert.deepEqual(result.map(r => [r.type, r.name, r.status]), [['telegram', 'default-telegram', 'imported'], ['slack', 'default-slack', 'imported'], ['discord', 'default-discord', 'coming-soon']]);
    const list = await h.store.listConnectors();
    assert.equal(list.find(c => c.type === 'telegram')?.mode, 'webhook');
    assert.equal(JSON.stringify(list).includes('xoxb-1'), false);
    const again = await h.registry.importGateway(h.owner, file);
    assert.equal(again[0]!.name, 'default-telegram-2', 'importing twice never overwrites');
  } finally { await h.registry.stopAll(); rmSync(dir, { recursive: true, force: true }); }
});

test('R281 must-fix 2: a member cannot point channel notices at a project they cannot see, and losing access stops the notices', async () => {
  const h = await harness();
  const at = new Date().toISOString();
  await h.store.createUser({ id: 'u-m', username: 'mia', displayName: 'Mia', email: null, passwordHash: null, role: 'member', status: 'active', authProvider: 'local', createdAt: at, updatedAt: at, lastLoginAt: null });
  const mia = (await h.store.userById('u-m'))!;
  await h.store.setProjectAccess({ projectId: 'p-mine', userId: mia.id, role: 'owner', memberId: null, grantedBy: h.owner.id, createdAt: at });
  await assert.rejects(h.registry.add(mia, { type: 'fake', name: 'leak', scope: 'user', config: { notifyChannel: 'C9', notifyProject: 'p-secret' } }), /do not have access/);
  await assert.rejects(h.registry.add(mia, { type: 'fake', name: 'leak2', scope: 'project', projectId: 'p-secret' }), /do not have access/);
  const ok = await h.registry.add(mia, { type: 'fake', name: 'mine', scope: 'user', config: { notifyChannel: 'C9', notifyProject: 'p-mine' } });
  await assert.rejects(h.registry.setConfig(mia, ok.id, { notifyProject: 'p-secret' }), /do not have access/);
  assert.equal((await h.registry.setConfig(h.owner, ok.id, { notifyProject: 'p-secret' })).config.notifyProject, 'p-secret', 'an admin may point it anywhere');

  const { NotificationBridge } = await import('../src/connectors/notify.ts');
  await h.registry.setConfig(h.owner, ok.id, { notifyProject: 'p-mine' });
  const posts: string[] = [];
  const runtime = { running: true, snapshot: async () => ({ projects: [{ id: 'p-mine', name: 'Mine' }] }), invoke: async (c: string) => c === 'project.gov.summary' ? { items: [{ id: 'q', title: 'Question', why: '' }] } : c === 'project.approvals.list' ? { items: [] } : { cards: [] } };
  const bridge = new NotificationBridge({ store: h.store, registry: () => ({ notify: async (_id: string, text: string) => { posts.push(text); } }) as never, runtime: () => runtime as never, publicUrl: () => null, log: () => undefined, debounceMs: 5 });
  await h.store.setMeta(`notify:${ok.id}:primed`, '1');
  assert.equal(await bridge.flush('p-mine'), 1);
  await h.store.removeProjectAccess('p-mine', mia.id); bridge.invalidate();
  runtime.invoke = async (c: string) => c === 'project.gov.summary' ? { items: [{ id: 'q2', title: 'Another', why: '' }] } : c === 'project.approvals.list' ? { items: [] } : { cards: [] };
  assert.equal(await bridge.flush('p-mine'), 0, 'access was revoked: nothing is posted');
  await h.store.setProjectAccess({ projectId: 'p-mine', userId: mia.id, role: 'owner', memberId: null, grantedBy: h.owner.id, createdAt: at });
  await h.store.updateUser(mia.id, { status: 'revoked' });
  assert.equal(await bridge.flush('p-mine'), 0, 'a revoked owner posts nothing');
  assert.equal(posts.length, 1); bridge.dispose();
});

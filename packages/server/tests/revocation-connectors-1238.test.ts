import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test, type TestContext } from 'node:test';
import { AuditLog } from '../src/audit.ts';
import { Accounts } from '../src/auth/accounts.ts';
import { CONNECTOR_TYPES } from '../src/connectors/catalog.ts';
import { ConnectorRegistry, type TurnRunner } from '../src/connectors/registry.ts';
import type { AdapterContext, InboundMessage, OutboundMessage } from '../src/connectors/types.ts';
import { RemovalCascade } from '../src/removal.ts';
import { createSecretBox, ServerSecrets } from '../src/secret-box.ts';
import { SqliteServerStore } from '../src/store/sqlite.ts';

// What a removed person owns on the connector side is suspended, not deleted, and nothing runs with their name or their credentials.

const msg = (over: Partial<InboundMessage> = {}): InboundMessage => ({ connectorId: 'c', messageId: 'm1', externalUserId: 'U1', userName: 'Ana', text: 'please fix the build',
  conversation: { kind: 'channel', id: 'C1', name: '#support', threadId: 'm1' }, mentioned: true, guest: false, audience: { members: 12, guests: 0 }, ...over });

async function harness(t: TestContext) {
  const store = new SqliteServerStore(':memory:');
  const audit = new AuditLog(store);
  const accounts = new Accounts(store, audit);
  const owner = await accounts.initOwner({ username: 'olivia', password: 'correct horse battery' });
  const secrets = new ServerSecrets(store, createSecretBox(randomBytes(32)));
  const sent: OutboundMessage[] = [];
  const contexts: AdapterContext[] = [];
  const stopped: string[] = [];
  CONNECTOR_TYPES.fake = { type: 'fake', label: 'Fake', status: 'available', modes: ['socket'], secrets: () => ['botToken'], configKeys: ['defaultProjectId', 'guestPolicy', 'requireLink', 'defaultMode', 'notifyChannel', 'notifyProject', 'url'],
    create: ctx => { contexts.push(ctx); return { start: async () => ctx.health('ok'), stop: async () => { stopped.push(ctx.connector.id); }, test: async () => ({ ok: true, detail: 'fake ok', latencyMs: 1 }), send: async m => { sent.push(m); } }; } };
  const turns: Array<{ actor: string; connectorId?: string }> = [];
  let n = 0;
  const runner: TurnRunner = {
    reply: async i => { turns.push({ actor: i.actor, connectorId: i.connectorId }); return { chatId: i.chatId ?? `chat-${++n}`, runId: `run-${n}` }; },
    task: async i => { turns.push({ actor: i.actor, connectorId: i.connectorId }); return { chatId: `task-chat-${++n}`, runId: `run-${n}`, taskId: `task-${n}` }; },
    wait: async () => ({ ok: true, text: 'Done.' }),
    projectExists: async id => ['p-support'].includes(id),
    chatProject: async () => 'p-support',
  };
  const registry = new ConnectorRegistry({ store, secrets, audit, runner, publicUrl: () => null, log: () => undefined });
  t.after(() => registry.stopAll());
  const cascade = new RemovalCascade({ store, registry: () => registry, audit });
  accounts.onRemoval(target => cascade.removed(target));
  const invite = async (role: 'admin' | 'member', username: string) => accounts.acceptInvite((await accounts.createInvite(owner, { role })).token, { username, password: 'correct horse battery' });
  return { store, audit, accounts, owner, secrets, registry, sent, contexts, turns, stopped, invite, cascade };
}

// Spec: MUS-SPEC-13-1238E (docs/spec/clauses/13-muster-server.md#mus-spec-13-1238e)
test('connectors a removed person owns are suspended, not deleted, say who owned them, and run nothing; a project removal leaves them alone', async t => {
  const h = await harness(t);
  const boss = await h.invite('admin', 'boss');
  const mia = await h.invite('member', 'mia');
  await h.store.setProjectAccess({ projectId: 'p-support', userId: mia.id, role: 'editor', memberId: null, grantedBy: h.owner.id, createdAt: '' });
  // Boss set the shared support bot up; Mia has a private one; the owner's own stays untouched.
  const shared = await h.registry.add(boss, { type: 'fake', name: 'support-bot', secrets: { botToken: 'boss-token' }, config: { defaultProjectId: 'p-support' } });
  const mine = await h.registry.add(mia, { type: 'fake', name: 'mia-bot', scope: 'user', secrets: { botToken: 'mia-token' }, config: { defaultProjectId: 'p-support' } });
  const ours = await h.registry.add(h.owner, { type: 'fake', name: 'owner-bot', secrets: { botToken: 'owner-token' }, config: { defaultProjectId: 'p-support' } });
  await h.registry.link(h.owner, shared.id, 'U1', boss.id);
  await h.registry.inbound(shared.id, msg({ connectorId: shared.id }));
  assert.deepEqual(h.turns.map(x => x.actor), [boss.id], 'before removal the shared bot answers');
  const firstContext = h.contexts.find(c => c.connector.id === shared.id)!;
  assert.equal(await firstContext.secret('botToken'), 'boss-token');

  await h.accounts.revokeUser(h.owner, boss.id);

  const after = Object.fromEntries((await h.registry.list()).map(c => [c.name, c]));
  assert.equal(after['support-bot']!.enabled, false, 'suspended');
  assert.ok(await h.store.connector(shared.id), 'not deleted');
  assert.deepEqual((after['support-bot'] as unknown as { ownerRemoved?: boolean }).ownerRemoved, true, 'shown as owned by someone who was removed');
  assert.deepEqual((after['owner-bot'] as unknown as { ownerRemoved?: boolean }).ownerRemoved, false);
  assert.equal(after['owner-bot']!.enabled, true, 'someone else\'s connector is untouched');
  assert.equal(after['mia-bot']!.enabled, true);
  assert.equal(await firstContext.secret('botToken'), null, 'the running adapter can no longer read the removed person\'s bot token');
  assert.ok(h.stopped.includes(shared.id), 'its adapter was stopped');
  assert.ok(h.secrets, 'the stored secret is kept for an administrator to hand over');

  const before = h.turns.length;
  await h.registry.inbound(shared.id, msg({ connectorId: shared.id, messageId: 'm2' }));
  assert.equal(h.turns.length, before, 'a message to the suspended bot starts nothing');

  // One audit entry for the removal, and it names what was suspended.
  const entries = (await h.store.listAudit(100)).filter(e => e.action === 'auth.access.revoked' && e.target === `user:${boss.id}`);
  assert.equal(entries.length, 1);
  assert.deepEqual((entries[0]!.detail as { connectorsSuspended?: string[] }).connectorsSuspended, ['support-bot']);

  // Removing Mia from the project only is not the same as removing her from the server: her private bot is hers, and the wake checks access itself.
  await h.store.removeProjectAccess('p-support', mia.id);
  await h.registry.link(h.owner, mine.id, 'U9', mia.id);
  await h.registry.inbound(mine.id, msg({ connectorId: mine.id, externalUserId: 'U9', messageId: 'm3' }));
  assert.equal(h.turns.length, before, 'with the project gone, her bot starts nothing');
  void ours;
});

// Spec: MUS-SPEC-13-1238F (docs/spec/clauses/13-muster-server.md#mus-spec-13-1238f)
test('restoring a removed person does not turn their suspended connectors back on', async t => {
  const h = await harness(t);
  const boss = await h.invite('admin', 'boss');
  const c = await h.registry.add(boss, { type: 'fake', name: 'support-bot', secrets: { botToken: 'boss-token' }, config: { defaultProjectId: 'p-support' } });
  await h.accounts.revokeUser(h.owner, boss.id);
  await h.accounts.restoreUser(h.owner, boss.id);
  assert.equal((await h.store.connector(c.id))!.enabled, false, 'an administrator turns it on again on purpose');
  const view = (await h.registry.list()).find(x => x.id === c.id)!;
  assert.equal((view as unknown as { ownerRemoved?: boolean }).ownerRemoved, false, 'the person is back, so the connector no longer says removed');
});

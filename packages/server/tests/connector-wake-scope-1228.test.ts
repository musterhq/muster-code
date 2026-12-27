/**
 * Item 4 (handoff 1222): hosted connectors wake only the agent chat they were routed to, for the person who owns that route,
 * and nobody without write access to a project can register a wake route into it.
 * Local fakes only: an in-memory store, a fake adapter and a scripted turn runner. Not proof against a real Slack, Telegram or Mattermost workspace.
 */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { AuditLog } from '../src/audit.ts';
import { Accounts } from '../src/auth/accounts.ts';
import { CONNECTOR_TYPES } from '../src/connectors/catalog.ts';
import { ConnectorRegistry, type TurnRunner } from '../src/connectors/registry.ts';
import type { InboundMessage, OutboundMessage } from '../src/connectors/types.ts';
import { createSecretBox, ServerSecrets } from '../src/secret-box.ts';
import { SqliteServerStore } from '../src/store/sqlite.ts';
import type { UserRecord } from '../src/store/types.ts';

const msg = (over: Partial<InboundMessage> = {}): InboundMessage => ({ connectorId: 'c', messageId: 'm1', externalUserId: 'U1', userName: 'Ana', text: 'please fix the build',
  conversation: { kind: 'dm', id: 'D1', threadId: 'm1' }, mentioned: true, guest: false, audience: { members: 2, guests: 0 }, ...over });

async function world() {
  const store = new SqliteServerStore(':memory:');
  const audit = new AuditLog(store);
  const accounts = new Accounts(store, audit);
  const owner = await accounts.initOwner({ username: 'olivia', password: 'correct horse battery' });
  const secrets = new ServerSecrets(store, createSecretBox(randomBytes(32)));
  const sent: OutboundMessage[] = [];
  CONNECTOR_TYPES.fake = { type: 'fake', label: 'Fake', status: 'available', modes: ['socket'], secrets: () => ['botToken'], configKeys: ['defaultProjectId', 'guestPolicy', 'requireLink', 'defaultMode', 'notifyChannel', 'notifyProject', 'url'],
    create: ctx => ({ start: async () => ctx.health('ok'), stop: async () => undefined, test: async () => ({ ok: true, detail: 'fake ok', latencyMs: 1 }), send: async m => { sent.push(m); } }) };
  const turns: Array<{ projectId: string; agentId?: string | null; chatId: string | null; actor: string }> = [];
  let n = 0;
  const runner: TurnRunner = {
    reply: async i => { turns.push({ projectId: i.projectId, agentId: i.agentId, chatId: i.chatId, actor: i.actor }); return { chatId: i.chatId ?? `chat-${++n}`, runId: `run-${n}` }; },
    task: async i => { turns.push({ projectId: i.projectId, chatId: null, actor: i.actor }); return { chatId: `task-chat-${++n}`, runId: `run-${n}`, taskId: `task-${n}` }; },
    wait: async () => ({ ok: true, text: 'done' }),
    projectExists: async id => ['p-mira', 'p-robin', 'p-general'].includes(id),
    chatProject: async id => id.startsWith('chat-') ? 'p-mira' : 'p-general',
  };
  const registry = new ConnectorRegistry({ store, secrets, audit, runner, publicUrl: () => null, log: () => undefined });
  const member = async (name: string, grants: Record<string, 'owner' | 'editor' | 'viewer'> = {}): Promise<UserRecord> => {
    const u = { ...owner, id: name, username: name, role: 'member' as const, passwordHash: null };
    await store.createUser(u);
    for (const [projectId, role] of Object.entries(grants)) await store.setProjectAccess({ projectId, userId: u.id, role, memberId: null, grantedBy: owner.id, createdAt: '' });
    return u;
  };
  return { store, owner, registry, sent, turns, member };
}

// Spec: MUS-SPEC-14-1228G (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1228g)
test('nobody can register a wake route into a project they cannot write to, or manage another person’s connector', async t => {
  const w = await world();
  t.after(() => w.registry.stopAll());
  const ana = await w.member('ana', { 'p-mira': 'editor', 'p-robin': 'viewer' });
  const ben = await w.member('ben', {});
  const mine = await w.registry.add(ana, { type: 'fake', name: 'ana-dm', scope: 'user', secrets: { botToken: 'x' } });
  await w.registry.addRule(ana, mine.id, { match: { dm: true }, action: { projectId: 'p-mira', agentId: 'mira', mode: 'reply' } });
  await assert.rejects(w.registry.addRule(ana, mine.id, { match: {}, action: { projectId: 'p-robin', mode: 'reply' } }), /do not have access/i, 'a viewer grant is read-only: it cannot start turns, so it cannot register a wake route either');
  await assert.rejects(w.registry.addRule(ana, mine.id, { match: {}, action: { projectId: 'p-general', mode: 'reply' } }), /access/i, 'no grant at all');
  await assert.rejects(w.registry.add(ana, { type: 'fake', name: 'ana-viewer', scope: 'project', projectId: 'p-robin', secrets: { botToken: 'x' } }), /do not have access/i);
  await assert.rejects(w.registry.add(ana, { type: 'fake', name: 'org-wide', scope: 'org', secrets: { botToken: 'x' } }), /admins/);
  // Someone else's connector: no route, no enable/disable, no removal, no secret, no wake source for their agent.
  await assert.rejects(w.registry.addRule(ben, mine.id, { match: {}, action: { projectId: 'p-mira', mode: 'reply' } }), /owner or an admin/);
  await assert.rejects(w.registry.setEnabled(ben, mine.id, false), /owner or an admin/);
  await assert.rejects(w.registry.setSecret(ben, mine.id, 'botToken', 'stolen'), /owner or an admin/);
  await assert.rejects(w.registry.remove(ben, mine.id), /owner or an admin/);
  assert.equal((await w.store.rules(mine.id)).length, 1, 'only the owner’s own route exists');
});

// Spec: MUS-SPEC-14-1228H (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1228h)
test('a wake lands only in the routed project and agent for the linked owner; pause, removal and lost access stop delivery at once, with no catch-up flood', async t => {
  const w = await world();
  t.after(() => w.registry.stopAll());
  const ana = await w.member('ana', { 'p-mira': 'editor' });
  const ben = await w.member('ben', { 'p-robin': 'editor' });
  const c = await w.registry.add(w.owner, { type: 'fake', name: 'team', scope: 'org', secrets: { botToken: 'x' } });
  await w.registry.addRule(w.owner, c.id, { match: { dm: true }, action: { projectId: 'p-mira', agentId: 'mira', mode: 'reply' } });
  await w.registry.link(w.owner, c.id, 'U-ana', ana.id);
  await w.registry.link(w.owner, c.id, 'U-ben', ben.id);
  const send = (externalUserId: string, id: string) => w.registry.inbound(c.id, msg({ externalUserId, messageId: id, conversation: { kind: 'dm', id: 'D-' + externalUserId, threadId: id } }));
  await send('U-ana', 'a1');
  assert.deepEqual(w.turns.map(x => [x.projectId, x.agentId, x.actor]), [['p-mira', 'mira', ana.id]], 'the routed project and agent, for the linked person');
  // Ben is linked but has no write access to Mira's project: his message wakes nobody and tells him why.
  await send('U-ben', 'b1');
  assert.equal(w.turns.length, 1, 'another person’s message never starts a turn in Mira’s project');
  assert.match(w.sent.at(-1)!.text, /do not have write access/);
  // Someone not linked at all wakes nobody.
  await send('U-stranger', 's1');
  assert.equal(w.turns.length, 1);
  // Pause: a disabled connector drops messages at the door; nothing is stored for later.
  await w.registry.setEnabled(w.owner, c.id, false);
  await send('U-ana', 'a2'); await send('U-ana', 'a3'); await send('U-ana', 'a4');
  assert.equal(w.turns.length, 1, 'paused: nothing wakes');
  await w.registry.setEnabled(w.owner, c.id, true);
  assert.equal(w.turns.length, 1, 'resume replays nothing: the paused messages were not kept, so there is no flood');
  await send('U-ana', 'a5');
  assert.equal(w.turns.length, 2, 'after resume new messages wake again');
  // Revoke: losing the project grant stops the very next message, with no restart.
  await w.store.removeProjectAccess('p-mira', ana.id);
  await send('U-ana', 'a6');
  assert.equal(w.turns.length, 2);
  await w.store.setProjectAccess({ projectId: 'p-mira', userId: ana.id, role: 'editor', memberId: null, grantedBy: w.owner.id, createdAt: '' });
  // Disconnect: removing the connector stops delivery for everyone at once.
  await w.registry.remove(w.owner, c.id);
  await send('U-ana', 'a7');
  assert.equal(w.turns.length, 2);
});

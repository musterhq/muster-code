/**
 * SIMULATED Slack (handoff 1222, item 4): the real SlackAdapter and the real ConnectorRegistry against a fake Slack on loopback
 * (Web API, Socket Mode WebSocket, signed Events API requests). The turn runner is scripted. Not proof against a real Slack workspace:
 * Slack's own retry timing, rate limits, app review, token rotation and Enterprise Grid are not exercised.
 */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test, type TestContext } from 'node:test';
import { AuditLog } from '../src/audit.ts';
import { Accounts } from '../src/auth/accounts.ts';
import { ConnectorRegistry, type TurnRunner } from '../src/connectors/registry.ts';
import { createSecretBox, ServerSecrets } from '../src/secret-box.ts';
import { SqliteServerStore } from '../src/store/sqlite.ts';
import type { UserRecord } from '../src/store/types.ts';
import { fakeSlack, type FakeSlack } from './fakes/fake-slack.ts';

const SECRETS = { botToken: 'xoxb-SIM-bot-token-7f31c9a2', appToken: 'xapp-SIM-app-token-5d02be41', signingSecret: 'SIM-signing-secret-0a9c44d7' };
const until = async (f: () => boolean, ms = 6000) => { const t0 = Date.now(); while (!f() && Date.now() - t0 < ms) await new Promise(r => setTimeout(r, 20)); return f(); };
const quiet = (ms = 250) => new Promise(r => setTimeout(r, ms));

async function world(t: TestContext) {
  const slack = await fakeSlack({ ...SECRETS, users: { U1: { name: 'Ana' }, U2: { name: 'Ben' }, U3: { name: 'Gus', guest: true }, U9: { name: 'Zed' } }, channels: { C1: { name: 'ops-oncall', members: 6 }, C9: { name: 'random', members: 40 } } });
  const store = new SqliteServerStore(':memory:');
  const audit = new AuditLog(store);
  const owner = await new Accounts(store, audit).initOwner({ username: 'olivia', password: 'correct horse battery' });
  const secrets = new ServerSecrets(store, createSecretBox(randomBytes(32)));
  const logs: string[] = [];
  const turns: Array<{ projectId: string; agentId?: string | null; chatId: string | null; actor: string; text: string }> = [];
  let n = 0;
  const runner: TurnRunner = {
    reply: async i => { turns.push({ projectId: i.projectId, agentId: i.agentId, chatId: i.chatId, actor: i.actor, text: i.text }); return { chatId: i.chatId ?? `chat-${++n}`, runId: `run-${n}` }; },
    task: async i => { turns.push({ projectId: i.projectId, chatId: null, actor: i.actor, text: i.text }); return { chatId: `task-chat-${++n}`, runId: `run-${n}`, taskId: `task-${n}` }; },
    wait: async () => ({ ok: true, text: 'On it: the build is fixed.' }),
    projectExists: async id => ['p-ops', 'p-fin'].includes(id),
    chatProject: async id => id.startsWith('chat-') ? 'p-ops' : null,
  };
  const registry = new ConnectorRegistry({ store, secrets, audit, runner, publicUrl: () => null, log: m => logs.push(m) });
  t.after(async () => { await registry.stopAll(); slack.close(); await store.close(); });
  const member = async (name: string, grants: Record<string, 'owner' | 'editor' | 'viewer'> = {}): Promise<UserRecord> => {
    const u = { ...owner, id: name, username: name, role: 'member' as const, passwordHash: null };
    await store.createUser(u);
    for (const [projectId, role] of Object.entries(grants)) await store.setProjectAccess({ projectId, userId: u.id, role, memberId: null, grantedBy: owner.id, createdAt: '' });
    return u;
  };
  const connect = async (mode: 'events' | 'socket', extra: { rules?: boolean } = { rules: true }) => {
    const c = await registry.add(owner, { type: 'slack', name: `slack-${mode}`, mode, scope: 'org', config: { apiBase: `${slack.base}/api`, defaultProjectId: 'p-fin' },
      secrets: mode === 'events' ? { botToken: SECRETS.botToken, signingSecret: SECRETS.signingSecret } : { botToken: SECRETS.botToken, appToken: SECRETS.appToken } });
    // Scope: only #ops-oncall (C1) reaches the ops project's agent; everything else falls to the default route (finance), which only admins can use.
    if (extra.rules) await registry.addRule(owner, c.id, { match: { channel: 'C1' }, action: { projectId: 'p-ops', agentId: 'oncall', mode: 'reply' } });
    return c;
  };
  const hook = async (c: { type: string; webhookPublicId: string }, r: { headers: Record<string, string>; body: string }) => registry.webhook(c.type, c.webhookPublicId, r);
  /** Everything the server wrote down about this run: logs, connector events, audit rows, health, and what it posted back. */
  const everythingWritten = async (connectorId: string) => JSON.stringify({ logs, events: await store.connectorEvents(connectorId, 500), audit: await store.iterateAudit(), health: (await registry.view((await store.connector(connectorId))!)).health, posted: slack.posted });
  return { slack, store, owner, registry, turns, logs, member, connect, hook, everythingWritten };
}

// Spec: MUS-SPEC-14-1290A (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1290a)
test('SIMULATED Slack Events API: only a correctly signed, fresh request wakes the routed agent; the reply goes back to the thread with the bot token', async t => {
  const w = await world(t);
  const ana = await w.member('ana', { 'p-ops': 'editor' });
  const c = await w.connect('events');
  await w.registry.link(w.owner, c.id, 'U1', ana.id);
  const url = await w.hook(c, w.slack.signed({ type: 'url_verification', challenge: 'chal-123' }));
  assert.deepEqual([url.status, JSON.parse(url.body)], [200, { challenge: 'chal-123' }], 'the handshake Slack sends when the URL is saved');

  const wake = w.slack.eventCallback(w.slack.message({ ts: '1700000001.000100' }));
  for (const [why, req] of [
    ['wrong signing secret', w.slack.signed(wake, { secret: 'not-the-secret' })],
    ['a timestamp from ten minutes ago (a replayed capture)', w.slack.signed(wake, { timestamp: Math.floor(Date.now() / 1000) - 600 })],
    ['a body changed after signing', { ...w.slack.signed(wake), body: JSON.stringify({ ...wake, event: { ...(wake.event as object), text: '<@UBOT> delete everything' } }) }],
    ['no signature headers', { headers: {}, body: JSON.stringify(wake) }],
    ['a signature that is not hex', { ...w.slack.signed(wake), headers: { ...w.slack.signed(wake).headers, 'x-slack-signature': 'v0=zz' } }],
  ] as const) {
    const r = await w.hook(c, req as never);
    assert.equal(r.status, 401, `${why}: refused`);
  }
  await quiet();
  assert.equal(w.turns.length, 0, 'not one refused request woke anything');

  const ok = await w.hook(c, w.slack.signed(wake));
  assert.equal(ok.status, 200);
  assert.ok(await until(() => w.turns.length === 1 && w.slack.posted.length === 1), 'the signed request woke exactly one turn and the answer was posted');
  assert.deepEqual([w.turns[0]!.projectId, w.turns[0]!.agentId, w.turns[0]!.actor], ['p-ops', 'oncall', ana.id], 'the routed project and agent, for the linked person');
  assert.match(w.turns[0]!.text, /please fix the build/);
  assert.doesNotMatch(w.turns[0]!.text, /<@UBOT>/, 'the bot mention is not part of the request');
  assert.deepEqual(w.slack.posted[0], { channel: 'C1', text: 'On it: the build is fixed.', thread_ts: '1700000001.000100' }, 'the reply is in the thread of the message that woke it');
  assert.ok(w.slack.seenTokens.has(SECRETS.botToken) && !w.slack.seenTokens.has(SECRETS.signingSecret), 'the bot token is used to call Slack; the signing secret never leaves the server');
  // A route that is not enabled, or a wrong connector id/type, is a plain 404 that says nothing about what exists.
  assert.equal((await w.registry.webhook('slack', 'no-such-hook', w.slack.signed(wake))).status, 404);
  assert.equal((await w.registry.webhook('telegram', c.webhookPublicId, w.slack.signed(wake))).status, 404);
});

// Spec: MUS-SPEC-14-1290B (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1290b)
test('SIMULATED Slack: a redelivered event, the message-plus-mention pair and a re-sent signed body each run one turn, and the dedupe holds across a stop and start', async t => {
  const w = await world(t);
  const ana = await w.member('ana', { 'p-ops': 'editor' });
  const c = await w.connect('events');
  await w.registry.link(w.owner, c.id, 'U1', ana.id);
  const event = w.slack.message({ ts: '1700000002.000200' });
  const first = w.slack.signed(w.slack.eventCallback(event));
  assert.equal((await w.hook(c, first)).status, 200);
  assert.ok(await until(() => w.turns.length === 1));
  // Slack retries an event it did not see acknowledged: same event id, same timestamp, a fresh signature. And the very same bytes can be sent again.
  assert.equal((await w.hook(c, w.slack.signed(w.slack.eventCallback(event)))).status, 200);
  assert.equal((await w.hook(c, first)).status, 200);
  // The same message also arrives as an `app_mention` event.
  assert.equal((await w.hook(c, w.slack.signed(w.slack.eventCallback({ ...event, type: 'app_mention' })))).status, 200);
  await quiet(400);
  assert.equal(w.turns.length, 1, 'four deliveries of one message: one turn');
  // A new message in the same thread continues the same chat (the computer is already awake and keeps its context).
  const reply = w.slack.message({ ts: '1700000003.000300', thread_ts: '1700000002.000200' });
  assert.equal((await w.hook(c, w.slack.signed(w.slack.eventCallback(reply)))).status, 200);
  assert.ok(await until(() => w.turns.length === 2));
  assert.equal(w.turns[1]!.chatId, 'chat-1', 'the follow-up goes to the chat the first message started');
  // The dedupe record is stored, so a stop and start of the connector does not run an old delivery again.
  await w.registry.setEnabled(w.owner, c.id, false);
  await w.registry.setEnabled(w.owner, c.id, true);
  assert.equal((await w.hook(c, first)).status, 200);
  await quiet(400);
  assert.equal(w.turns.length, 2, 'a replay after a restart of the connector still runs nothing');
  // The adapter's in-memory window dropped the first repeats; after the restart that window is empty, so it is the stored record that refuses, and says so.
  assert.ok((await w.store.connectorEvents(c.id, 100)).some(e => e.status === 'duplicate-ignored'), 'the stored dedupe refused it and recorded that');
});

// Spec: MUS-SPEC-14-1290C (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1290c)
test('SIMULATED Slack scope: a channel outside the route, a guest, an unlinked person, a person without write access and the bot itself wake nothing', async t => {
  const w = await world(t);
  const ana = await w.member('ana', { 'p-ops': 'editor' });
  const ben = await w.member('ben', { 'p-ops': 'viewer' });
  const gus = await w.member('gus', { 'p-ops': 'editor' });
  const c = await w.connect('events');
  for (const [slackId, user] of [['U1', ana], ['U2', ben], ['U3', gus]] as const) await w.registry.link(w.owner, c.id, slackId, user.id);
  const send = (over: Record<string, unknown>) => w.hook(c, w.slack.signed(w.slack.eventCallback(w.slack.message(over))));

  // Out of scope: #random is not routed to the ops project, so it falls to the default route, which is the finance project Ana cannot write to.
  assert.equal((await send({ channel: 'C9', ts: '1700000010.000001' })).status, 200);
  await until(() => w.slack.posted.length === 1);
  assert.equal(w.turns.length, 0, 'a message from a channel outside the route woke nothing');
  assert.match(w.slack.posted[0]!.text, /do not have write access/i, 'and the person is told why instead of being ignored');
  assert.equal(w.slack.posted[0]!.channel, 'C9');
  // A viewer, an unlinked person, a guest (even one linked to an editor), the bot itself and a bot-authored post.
  for (const over of [{ user: 'U2', ts: '1700000010.000002' }, { user: 'U9', ts: '1700000010.000003' }, { user: 'U3', ts: '1700000010.000004' }, { user: 'UBOT', ts: '1700000010.000005' }, { user: undefined, bot_id: 'B777', subtype: 'bot_message', ts: '1700000010.000006' }]) await send(over);
  await quiet(500);
  assert.equal(w.turns.length, 0, 'none of them started a turn');
  assert.ok(!w.slack.posted.some(p => /fix the build/.test(p.text)), 'nothing was echoed back to a channel');
  // The message that is in scope, from the person who may write, still works afterwards.
  assert.equal((await send({ ts: '1700000010.000007' })).status, 200);
  assert.ok(await until(() => w.turns.length === 1));
  assert.deepEqual([w.turns[0]!.projectId, w.turns[0]!.actor], ['p-ops', ana.id]);
  // Losing the grant stops the very next message, with no restart.
  await w.store.removeProjectAccess('p-ops', ana.id);
  await send({ ts: '1700000010.000008' });
  await quiet(400);
  assert.equal(w.turns.length, 1);
  const refusals = (await w.store.connectorEvents(c.id, 200)).filter(e => e.direction === 'refusal').map(e => e.status);
  assert.ok(refusals.length >= 4, `refusals are recorded (${refusals.join(', ')})`);
});

// Spec: MUS-SPEC-14-1290D (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1290d)
test('SIMULATED Slack Socket Mode: events are acknowledged and run once, a disconnect envelope reconnects, and a bad app token ends in "unauth", not a loop', async t => {
  const w = await world(t);
  const ana = await w.member('ana', { 'p-ops': 'editor' });
  const c = await w.connect('socket');
  await w.registry.link(w.owner, c.id, 'U1', ana.id);
  assert.ok(await until(() => w.slack.connected() === 1), 'the adapter opened the socket with its app token');
  assert.ok(w.slack.calls.includes('apps.connections.open'));
  const id = w.slack.push(w.slack.message({ ts: '1700000020.000001' }));
  assert.ok(await until(() => w.turns.length === 1 && w.slack.posted.length === 1));
  assert.ok(w.slack.acks.includes(id), 'the envelope was acknowledged before the turn finished (Slack retries unacknowledged ones after three seconds)');
  const again = w.slack.push(w.slack.message({ ts: '1700000020.000001' }));
  assert.ok(await until(() => w.slack.acks.includes(again)));
  await quiet(300);
  assert.equal(w.turns.length, 1, 'an envelope Slack sends twice runs one turn');
  w.slack.disconnect();
  assert.ok(await until(() => w.slack.counts.upgrades === 2 && w.slack.connected() === 1, 12_000), 'a disconnect envelope makes the adapter reconnect');
  w.slack.push(w.slack.message({ ts: '1700000020.000002', thread_ts: '1700000020.000001' }));
  assert.ok(await until(() => w.turns.length === 2));
  assert.equal(w.turns[1]!.chatId, 'chat-1', 'after the reconnect the thread continues in the same chat');
  // A revoked app token is a visible "unauth" state with its reason, and the adapter stops instead of hammering Slack.
  await w.registry.setSecret(w.owner, c.id, 'appToken', 'xapp-SIM-revoked-token');
  const stateOf = async () => (await w.registry.view((await w.store.connector(c.id))!)).health?.state;
  let unauth = false;
  for (let i = 0; i < 150 && !unauth; i++) { unauth = (await stateOf()) === 'unauth'; if (!unauth) await quiet(40); }
  assert.ok(unauth, 'a refused app token is shown as unauth');
  const opens = w.slack.calls.filter(x => x === 'apps.connections.open').length;
  await quiet(1500);
  assert.ok(w.slack.calls.filter(x => x === 'apps.connections.open').length <= opens + 1, 'no reconnect storm after the token is refused');
});

// Spec: MUS-SPEC-14-1290E (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1290e)
test('SIMULATED Slack: no bot token, app token or signing secret appears in any log, connector event, audit row, health record or posted message, and removing the connector stops delivery', async t => {
  const w = await world(t);
  const ana = await w.member('ana', { 'p-ops': 'editor' });
  const c = await w.connect('events');
  await w.registry.link(w.owner, c.id, 'U1', ana.id);
  await w.registry.setSecret(w.owner, c.id, 'appToken', SECRETS.appToken);
  // Good traffic, bad signatures, a platform error from Slack (an unknown user), and an event from a channel Slack cannot describe.
  await w.hook(c, w.slack.signed(w.slack.eventCallback(w.slack.message({ ts: '1700000030.000001' }))));
  await w.hook(c, w.slack.signed(w.slack.eventCallback(w.slack.message({ ts: '1700000030.000002' })), { secret: SECRETS.signingSecret + 'x' }));
  await w.hook(c, w.slack.signed(w.slack.eventCallback(w.slack.message({ ts: '1700000030.000003', user: 'U404' }))));
  await w.hook(c, w.slack.signed(w.slack.eventCallback(w.slack.message({ ts: '1700000030.000004', channel: 'C404' }))));
  assert.ok(await until(() => w.turns.length >= 1));
  await quiet(500);
  const written = await w.everythingWritten(c.id);
  for (const [name, value] of Object.entries(SECRETS)) assert.equal(written.includes(value), false, `${name} appears nowhere the server wrote down`);
  assert.doesNotMatch(written, /xox[bpa]-|xapp-/, 'nor any other token-shaped value');
  // The secret store holds them (encrypted), and the connector view only says that they are set.
  const view = await w.registry.view((await w.store.connector(c.id))!);
  assert.deepEqual(view.secrets, { botToken: true, signingSecret: true, appToken: true });
  assert.equal(JSON.stringify(view).includes(SECRETS.botToken), false);
  // Removing the connector: its webhook is gone (404), and its secrets are deleted.
  const before = w.turns.length;
  await w.registry.remove(w.owner, c.id);
  assert.equal((await w.hook(c, w.slack.signed(w.slack.eventCallback(w.slack.message({ ts: '1700000030.000009' }))))).status, 404);
  await quiet(300);
  assert.equal(w.turns.length, before);
});

export type { FakeSlack };

/**
 * Handoff 1222 item 18: who started a run decides what its tools may do (tool-policy.ts).
 * Local fakes only: an in-memory SQLite store, a fake connected service on loopback, a fake chat connector and a scripted turn runner.
 * This is not proof against a real connected service, a real chat workspace or a real bot loop.
 */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { AuditLog } from '../src/audit.ts';
import { Accounts } from '../src/auth/accounts.ts';
import { main } from '../src/cli.ts';
import { defaultConfig, paths, writeConfig } from '../src/config.ts';
import { CONNECTOR_TYPES } from '../src/connectors/catalog.ts';
import { ConnectorRegistry, type TurnRunner } from '../src/connectors/registry.ts';
import type { InboundMessage, OutboundMessage } from '../src/connectors/types.ts';
import { HostedMcp } from '../src/mcp-hosted/broker.ts';
import { HostedRunGateway } from '../src/mcp-hosted/runs.ts';
import { PolicyError } from '../src/policy.ts';
import { dispatch, type RpcContext } from '../src/rpc.ts';
import { createSecretBox, ServerSecrets } from '../src/secret-box.ts';
import { MusterServer } from '../src/server.ts';
import { SqliteServerStore } from '../src/store/sqlite.ts';
import type { UserRecord } from '../src/store/types.ts';
import { classifyEffect, POLICY_KEY, ToolPolicy, validateRules, type CallFacts, type Rule } from '../src/tool-policy.ts';
import { fakeService } from './fake-mcp-service.ts';

const person = (id: string, role: UserRecord['role'] = 'member'): UserRecord => ({ id, username: id, displayName: id, email: null, passwordHash: null, role, status: 'active', authProvider: 'local', createdAt: '', updatedAt: '', lastLoginAt: null });
const text = (v: unknown) => JSON.stringify(v);
const facts = (over: Partial<CallFacts> & { kind?: CallFacts['initiator']['kind'] } = {}): CallFacts => ({ initiator: { kind: over.kind ?? 'automation', id: 'a1' }, tool: 'mcp.call', action: 'read', ...over });
const decisions = async (store: SqliteServerStore) => (await store.iterateAudit()).filter(r => r.action === 'tool.policy.decision');

async function policyWorld(options: { seed?: boolean } = {}) {
  const store = new SqliteServerStore(':memory:'), audit = new AuditLog(store), policy = new ToolPolicy({ store, audit });
  const admin = person('admin', 'admin');
  await store.createUser(admin);
  if (options.seed !== false) await policy.seed();
  return { store, audit, policy, admin };
}

// Spec: MUS-SPEC-13-1240A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1240a)
test('a rule list is checked in full when it is saved: unknown facts, unknown keys and bad values are refused and nothing is changed', async () => {
  const w = await policyWorld();
  const good: Rule[] = [{ id: 'no-pay', effect: 'forbid', action: ['pay', 'send'], when: { 'initiator.kind': ['automation', 'worker'], 'mcp.server': 'crm', 'scope.widens': { not: false } } }];
  await w.policy.set(w.admin, { rules: good, mode: 'enforce' });
  const saved = await w.store.meta(POLICY_KEY);
  const bad: Array<[unknown, RegExp]> = [
    [[{ effect: 'forbid', action: 'pay', when: { 'initiator.name': 'x' } }], /unknown fact "initiator.name"/],
    [[{ effect: 'forbid', action: 'pay', when: { 'user.email': 'x' } }], /unknown fact/],
    [[{ effect: 'forbid', action: 'pay', extra: 1 }], /unknown field "extra"/],
    [[{ effect: 'deny', action: 'pay' }], /effect must be forbid or permit/],
    [[{ effect: 'forbid', action: 'steal' }], /action must be/],
    [[{ effect: 'forbid', action: [] }], /action must be/],
    [[{ effect: 'forbid', action: 'pay', when: { 'initiator.kind': 'robot' } }], /initiator.kind must be one of/],
    [[{ effect: 'forbid', action: 'pay', when: { 'scope.widens': 'yes' } }], /true or false/],
    [[{ effect: 'forbid', action: 'pay', when: { 'mcp.effect': 'explode' } }], /mcp.effect must be one of/],
    [[{ effect: 'forbid', action: 'pay', when: { tool: { is: 'x' } } }], /a condition is a value/],
    [[{ effect: 'forbid', action: 'pay', when: { tool: '' } }], /short text/],
    [[{ effect: 'forbid', action: 'pay', when: { tool: 'x'.repeat(201) } }], /short text/],
    [[{ id: 'a', effect: 'forbid', action: 'pay' }, { id: 'a', effect: 'forbid', action: 'send' }], /used twice/],
    [[{ id: 'default:mine', effect: 'permit', action: 'send' }], /id is a short name/],
    [{ effect: 'forbid', action: 'pay' }, /must be a list/],
    [['forbid pay'], /must be an object/],
    [Array.from({ length: 201 }, () => ({ effect: 'forbid', action: 'pay' })), /At most 200/],
  ];
  for (const [rules, why] of bad) {
    assert.throws(() => validateRules(rules), why);
    await assert.rejects(w.policy.set(w.admin, { rules }), why);
  }
  await assert.rejects(w.policy.set(w.admin, { mode: 'observe' }), /mode must be enforce or dry-run/);
  assert.equal(await w.store.meta(POLICY_KEY), saved, 'every refused save left the saved list exactly as it was');
  // Negative: only administrators save; a member, a viewer and a removed admin are refused.
  for (const who of [person('member'), person('viewer', 'viewer'), { ...w.admin, status: 'revoked' as const }]) await assert.rejects(w.policy.set(who, { rules: [] }), /Only owners and admins/);
  assert.equal(await w.store.meta(POLICY_KEY), saved);
  // A list that was tampered with after saving does not load: it is treated as unreadable, not as "no rules".
  await w.store.setMeta(POLICY_KEY, JSON.stringify({ version: 1, mode: 'enforce', rules: [{ effect: 'forbid', action: 'pay', when: { nonsense: 1 } }] }));
  assert.equal((await w.policy.get()).status, 'unloadable');
});

// Spec: MUS-SPEC-13-1240B (docs/spec/clauses/13-muster-server.md#mus-spec-13-1240b)
test('forbid is evaluated before permit; by default a run nobody is watching cannot send, delete, share, pay or run commands, and a bot hand-off cannot widen its scope', async () => {
  const w = await policyWorld();
  const decide = (over: Parameters<typeof facts>[0]) => w.policy.decide(facts(over));
  // The built-in defaults, with no rules of the tenant's own.
  for (const kind of ['connector', 'automation', 'handoff', 'worker'] as const) {
    for (const action of ['send', 'delete', 'share', 'pay', 'exec'] as const) {
      const d = await decide({ kind, action });
      assert.equal(d.allow, false, `${kind} may not ${action}`);
      assert.equal(d.rule, 'default:unattended-no-dangerous');
    }
    for (const action of ['read', 'write', 'reply', 'notify'] as const) assert.equal((await decide({ kind, action })).allow, true, `${kind} may ${action}`);
  }
  for (const action of ['read', 'write', 'send', 'delete', 'share', 'pay', 'exec'] as const) assert.equal((await decide({ kind: 'person', action })).allow, true, `a person keeps today's behaviour for ${action}`);
  // A hand-off from a bot cannot reach beyond where it started, even for a read.
  assert.equal((await decide({ kind: 'handoff', action: 'read', widens: true })).rule, 'default:handoff-no-widen');
  assert.equal((await decide({ kind: 'handoff', action: 'read', widens: false })).allow, true);
  assert.equal((await decide({ kind: 'automation', action: 'read', widens: true })).allow, true, 'the widening default is for hand-offs only');
  assert.equal((await decide({ kind: 'person', action: 'read', widens: true })).allow, true);
  // Forbid before permit: a permit never beats a forbid, whatever order they are listed in.
  await w.policy.set(w.admin, { rules: [
    { id: 'allow-all', effect: 'permit', action: ['send', 'pay'], when: { 'initiator.kind': 'automation' } },
    { id: 'no-crm-pay', effect: 'forbid', action: 'pay', when: { 'mcp.server': 'crm' } },
  ] });
  const crm = { mcp: { server: 'crm', tool: 'refund' } }, other = { mcp: { server: 'books', tool: 'refund' } };
  assert.equal((await decide({ kind: 'automation', action: 'pay', ...crm })).rule, 'no-crm-pay', 'the forbid wins over the permit that also matches');
  assert.equal((await decide({ kind: 'automation', action: 'pay', ...other })).allow, true, 'the permit names the action and who: it lifts the default');
  assert.equal((await decide({ kind: 'automation', action: 'send', ...crm })).rule, 'allow-all');
  assert.equal((await decide({ kind: 'automation', action: 'delete', ...crm })).allow, false, 'a permit for send and pay does not lift delete');
  assert.equal((await decide({ kind: 'connector', action: 'send', ...crm })).allow, false, 'nor does it lift the default for another kind of initiator');
  assert.equal((await decide({ kind: 'person', action: 'pay', ...crm })).rule, 'no-crm-pay', 'a tenant forbid also holds for a person');
  // A broad permit does not switch a default off: it must name who it is for.
  await w.policy.set(w.admin, { rules: [{ effect: 'permit', action: '*' }, { effect: 'permit', action: 'send' }, { effect: 'permit', action: 'send', when: { 'mcp.server': 'crm' } }] });
  assert.equal((await decide({ kind: 'automation', action: 'send', ...crm })).allow, false);
  assert.equal((await decide({ kind: 'handoff', action: 'read', widens: true })).allow, false, 'nor the hand-off default');
  await w.policy.set(w.admin, { rules: [{ effect: 'permit', action: 'read', when: { 'initiator.kind': 'handoff', 'scope.widens': true } }] });
  assert.equal((await decide({ kind: 'handoff', action: 'read', widens: true })).allow, true, 'naming both facts is an explicit allowance');
  // What a tool does is read from its name, most serious verb first.
  const cases: Array<[string, string]> = [['get_invoice', 'read'], ['listCustomers', 'read'], ['whoami', 'read'], ['send_email', 'send'], ['create_message', 'send'], ['delete_file', 'delete'],
    ['refund_payment', 'pay'], ['share_document', 'share'], ['run_script', 'exec'], ['update_record', 'write'], ['get_and_delete', 'read'], ['purge_and_send', 'delete']];
  for (const [name, effect] of cases) assert.equal(classifyEffect(name), effect, name);
});

// Spec: MUS-SPEC-13-1240C (docs/spec/clauses/13-muster-server.md#mus-spec-13-1240c)
test('a missing or unreadable rule table refuses every unattended initiator and never a person, and dry-run does not soften it', async () => {
  const w = await policyWorld({ seed: false });
  // Never configured and never seeded: the table is missing.
  for (const kind of ['connector', 'automation', 'handoff', 'worker'] as const) {
    const d = await w.policy.decide(facts({ kind, action: 'read' }));
    assert.deepEqual([d.allow, d.rule, d.outcome], [false, 'fail-closed', 'deny'], `${kind} is refused with no table`);
  }
  assert.equal((await w.policy.decide(facts({ kind: 'person', action: 'pay' }))).allow, true, 'a person keeps current behaviour');
  // The first start writes an empty table, so a later gap is a fault and not a fresh install.
  await w.policy.seed();
  assert.equal((await w.policy.decide(facts({ action: 'read' }))).allow, true);
  assert.equal(await w.store.meta('tool.policy.seeded'), '1');
  await w.store.setMeta(POLICY_KEY, '');
  assert.equal((await w.policy.decide(facts({ action: 'read' }))).rule, 'fail-closed', 'a table that went missing after the first start is refused');
  await w.policy.seed();
  assert.equal((await w.policy.decide(facts({ action: 'read' }))).rule, 'fail-closed', 'a restart does not quietly write a new empty table over a fault');
  // Unreadable text, a wrong version and a read error are all refused.
  for (const raw of ['{not json', JSON.stringify({ version: 2, mode: 'enforce', rules: [] }), JSON.stringify({ version: 1, mode: 'dry-run', rules: 'none' }), 'null']) {
    await w.store.setMeta(POLICY_KEY, raw);
    assert.equal((await w.policy.get()).status, 'unloadable');
    assert.equal((await w.policy.decide(facts({ kind: 'worker', action: 'read' }))).allow, false, raw);
  }
  // Dry-run is a mode of a table that loaded. It never makes a missing table pass.
  await w.store.setMeta(POLICY_KEY, JSON.stringify({ version: 1, mode: 'dry-run', rules: 'broken' }));
  assert.equal((await w.policy.decide(facts({ action: 'read' }))).outcome, 'deny');
  // The way out is an administrator saving a full list; a mode change alone cannot repair a table nobody can read.
  await assert.rejects(w.policy.set(w.admin, { mode: 'enforce' }), /send the full rule list/);
  await w.policy.set(w.admin, { rules: [] });
  assert.equal((await w.policy.decide(facts({ action: 'read' }))).allow, true);
  // A read error from the store is a refusal too.
  const broken = new ToolPolicy({ store: { meta: async () => { throw new Error('disk'); }, setMeta: async () => undefined }, audit: w.audit });
  assert.equal((await broken.decide(facts({ action: 'read' }))).allow, false);
  // A decision that cannot be written to the audit log does not let an unattended run through; a person is not held up by it.
  const mute = new ToolPolicy({ store: w.store, audit: { append: async () => { throw new Error('audit down'); } } as unknown as AuditLog });
  await assert.rejects(mute.check(facts({ kind: 'automation', action: 'read' })), /could not be recorded/);
  assert.equal((await mute.check(facts({ kind: 'person', action: 'read' }))).allow, true);
});

// Spec: MUS-SPEC-13-1240D (docs/spec/clauses/13-muster-server.md#mus-spec-13-1240d)
test('dry-run records what would be refused and lets the call through; every decision is one audit row that carries no arguments or message text', async () => {
  const w = await policyWorld();
  await w.policy.set(w.admin, { mode: 'dry-run', rules: [{ id: 'no-pay', effect: 'forbid', action: 'pay', note: 'nobody pays from a run' }] });
  const before = (await decisions(w.store)).length;
  const dry = await w.policy.check(facts({ kind: 'automation', action: 'pay', mcp: { server: 'crm', tool: 'refund' } }));
  assert.deepEqual([dry.allow, dry.outcome, dry.rule], [true, 'would-deny', 'no-pay'], 'the call goes through');
  const dry2 = await w.policy.check(facts({ kind: 'connector', action: 'delete' }));
  assert.deepEqual([dry2.allow, dry2.outcome, dry2.rule], [true, 'would-deny', 'default:unattended-no-dangerous'], 'a built-in default is dry-run too');
  await w.policy.check(facts({ kind: 'person', action: 'read' }));
  const rows = await decisions(w.store);
  assert.equal(rows.length - before, 3, 'one row per decision: three decisions, three rows');
  assert.deepEqual(rows.slice(before).map(r => r.detail.outcome), ['would-deny', 'would-deny', 'allow']);
  assert.deepEqual(rows.slice(before).map(r => r.actor), ['automation:a1', 'connector:a1', 'user:a1']);
  assert.equal(rows[before]!.target, 'mcp:crm/refund');
  assert.equal(rows[before]!.detail.rule, 'no-pay');
  // Enforce: the same call is refused, and says which rule.
  await w.policy.set(w.admin, { mode: 'enforce' });
  await assert.rejects(w.policy.check(facts({ kind: 'automation', action: 'pay', mcp: { server: 'crm', tool: 'refund' } })), /tool policy \(nobody pays from a run\)/);
  const last = (await decisions(w.store)).at(-1)!;
  assert.deepEqual([last.detail.outcome, last.detail.mode], ['deny', 'enforce']);
  assert.equal(text(await w.store.iterateAudit()).includes('hunter2'), false);
  assert.equal((await w.audit.verify()).ok, true, 'the rows are part of the hash-chained log');
});

// Spec: MUS-SPEC-13-1240E (docs/spec/clauses/13-muster-server.md#mus-spec-13-1240e)
test('the hosted MCP broker asks the policy first: a watch cannot send or pay and never reaches the service, a person still can, a hand-off cannot leave its workspace', async t => {
  const store = new SqliteServerStore(':memory:'), key = randomBytes(32);
  const service = await fakeService(t), audit = new AuditLog(store), secrets = new ServerSecrets(store, createSecretBox(key));
  const mcp = new HostedMcp({ store, secrets, audit, callbackUrl: () => 'http://127.0.0.1:9/api/mcp/callback', projectExists: async id => ['ops', 'finance'].includes(id) });
  const policy = new ToolPolicy({ store, audit }), runs = new HostedRunGateway({ mcp, store, audit, policy });
  const admin = person('admin', 'admin'), manager = person('manager');
  for (const u of [admin, manager]) await store.createUser(u);
  for (const projectId of ['ops', 'finance']) await store.setProjectAccess({ projectId, userId: 'manager', role: 'editor', memberId: null, grantedBy: 'admin', createdAt: '' });
  await mcp.setEnabled(admin, true);
  await mcp.defineConnection(admin, { id: 'crm', name: 'CRM', url: service.url, workspaces: ['ops', 'finance'] });
  for (const workspace of ['ops', 'finance']) {
    const { url } = await mcp.beginConnect(manager, { workspace, connection: 'crm' }, `s-${workspace}`);
    await mcp.completeConnect(manager, { state: new URL(url).searchParams.get('state')!, code: 'code-manager' }, `s-${workspace}`);
  }
  const call = (token: string, tool: string, args: Record<string, unknown> = {}) => runs.call(token, { connection: 'crm', tool, arguments: args });
  const watch = await runs.open('manager', { workspace: 'ops', kind: 'watch', runId: 'watch-1', initiator: { kind: 'person', id: 'manager' } });
  const turn = await runs.open('manager', { workspace: 'ops', kind: 'turn', runId: 'turn-1', initiator: { kind: 'person', id: 'manager' } });

  // Before the table is saved a fresh server has the default empty table; the defaults already apply.
  await policy.seed();
  assert.match(text(await call(watch.token, 'whoami')), /private:manager/, 'a watch may read');
  await assert.rejects(call(watch.token, 'send_message', { body: 'hunter2 the wire pin' }), /tool policy/);
  await assert.rejects(call(watch.token, 'refund_payment'), /tool policy/);
  await assert.rejects(call(watch.token, 'deleteContact'), /tool policy/);
  assert.deepEqual(service.log.map(l => l.tool), ['whoami'], 'the refused calls never reached the service');
  assert.match(text(await call(turn.token, 'send_message', { body: 'hello' })), /private:manager/, 'a person at a screen keeps current behaviour');
  assert.deepEqual(service.log.map(l => l.tool), ['whoami', 'send_message']);

  // A watch cannot pass itself off as a person, whatever the caller says.
  const sneaky = await runs.open('manager', { workspace: 'ops', kind: 'watch', runId: 'watch-2', initiator: { kind: 'person', id: 'manager' } });
  await assert.rejects(call(sneaky.token, 'send_message'), /tool policy/);

  // One row per decision, naming who started the run and which rule; no arguments, no message text.
  const rows = await decisions(store);
  assert.equal(rows.length, 6, 'whoami, three refusals, the person send and the sneaky watch: one row each');
  const refused = rows.filter(r => r.detail.outcome === 'deny');
  assert.deepEqual(refused.map(r => [r.actor, r.detail.rule]), [['automation:watch-1', 'default:unattended-no-dangerous'], ['automation:watch-1', 'default:unattended-no-dangerous'],
    ['automation:watch-1', 'default:unattended-no-dangerous'], ['automation:watch-2', 'default:unattended-no-dangerous']]);
  assert.equal(text(await store.iterateAudit()).includes('hunter2'), false, 'the arguments are not in the audit log');

  // A tenant forbid reaches a person's run too.
  await policy.set(admin, { rules: [{ id: 'no-refunds', effect: 'forbid', action: 'pay', when: { 'mcp.server': 'crm' } }] });
  await assert.rejects(call(turn.token, 'refund_payment'), /tool policy \(rule no-refunds forbids pay\)/);
  // A permit that names who and what lifts the default for exactly that; a broad one does not.
  await policy.set(admin, { rules: [{ effect: 'permit', action: 'send' }] });
  await assert.rejects(call(watch.token, 'send_message'), /tool policy/);
  await policy.set(admin, { rules: [{ id: 'digest', effect: 'permit', action: 'send', when: { 'initiator.kind': 'automation', 'mcp.server': 'crm', 'mcp.tool': 'send_digest' } }] });
  assert.match(text(await call(watch.token, 'send_digest')), /private:manager/);
  await assert.rejects(call(watch.token, 'send_message'), /tool policy/, 'only the named tool is allowed');

  // A run a bot handed off is fixed to the workspace it started in.
  const handoff = await runs.open('manager', { workspace: 'finance', kind: 'turn', runId: 'handoff-1', initiator: { kind: 'handoff', id: 'ci-bot', scope: 'ops' } });
  await assert.rejects(call(handoff.token, 'whoami'), /tool policy \(A run that a bot handed off/);
  const home = await runs.open('manager', { workspace: 'ops', kind: 'turn', runId: 'handoff-2', initiator: { kind: 'handoff', id: 'ci-bot', scope: 'ops' } });
  assert.match(text(await call(home.token, 'whoami')), /private:manager/);

  // Dry-run lets the same refusal through, and says so. A missing table refuses a watch but never the person.
  await policy.set(admin, { rules: [], mode: 'dry-run' });
  assert.match(text(await call(watch.token, 'refund_payment')), /private:manager/);
  assert.equal((await decisions(store)).at(-1)!.detail.outcome, 'would-deny');
  await policy.set(admin, { mode: 'enforce' });
  await store.setMeta(POLICY_KEY, '');
  await assert.rejects(call(watch.token, 'whoami'), /tool policy \(the rule table is missing/);
  assert.match(text(await call(turn.token, 'whoami')), /private:manager/);
  // The list of tools is not a call and is not held to it.
  assert.equal((await runs.tools(watch.token, { connection: 'crm' })).length, 2);
});

// Spec: MUS-SPEC-13-1240F (docs/spec/clauses/13-muster-server.md#mus-spec-13-1240f)
test('the connector send path asks the policy before a reply or a notification goes out, and a refusal is recorded and sends nothing', async t => {
  const store = new SqliteServerStore(':memory:'), audit = new AuditLog(store), accounts = new Accounts(store, audit), policy = new ToolPolicy({ store, audit });
  const owner = await accounts.initOwner({ username: 'olivia', password: 'correct horse battery' });
  await policy.seed();
  const secrets = new ServerSecrets(store, createSecretBox(randomBytes(32)));
  const sent: OutboundMessage[] = [];
  CONNECTOR_TYPES.fake = { type: 'fake', label: 'Fake', status: 'available', modes: ['socket'], secrets: () => ['botToken'], configKeys: ['defaultProjectId', 'notifyChannel'],
    create: ctx => ({ start: async () => ctx.health('ok'), stop: async () => undefined, test: async () => ({ ok: true, detail: 'ok', latencyMs: 1 }), send: async m => { sent.push(m); } }) };
  const turns: string[] = [];
  const runner: TurnRunner = {
    reply: async i => { turns.push(i.text); return { chatId: i.chatId ?? 'chat-1', runId: 'run-1' }; }, task: async () => ({ chatId: 'c', runId: 'r', taskId: 't' }),
    wait: async () => ({ ok: true, text: 'Done.' }), projectExists: async () => true, chatProject: async () => 'p-general',
  };
  const registry = new ConnectorRegistry({ store, secrets, audit, runner, publicUrl: () => null, log: () => undefined, policy });
  t.after(() => registry.stopAll());
  const c = await registry.add(owner, { type: 'fake', name: 'chat', secrets: { botToken: 'x' }, config: { defaultProjectId: 'p-general' } });
  await registry.link(owner, c.id, 'U1', owner.id); await registry.link(owner, c.id, 'B1', owner.id);
  await registry.addRule(owner, c.id, { match: { bots: true }, action: { projectId: 'p-general', mode: 'reply' } });
  const msg = (id: string, over: Partial<InboundMessage> = {}): InboundMessage => ({ connectorId: c.id, messageId: id, externalUserId: 'U1', userName: 'Ana', text: 'please fix the build',
    conversation: { kind: 'dm', id: 'D1', threadId: id }, mentioned: true, guest: false, audience: { members: 2, guests: 0 }, ...over });
  const statuses = async () => (await store.connectorEvents(c.id, 200)).reverse().map(e => e.status);

  // A reply to the conversation that asked is allowed by default: no default forbids it.
  await registry.inbound(c.id, msg('m1'));
  assert.deepEqual(sent.map(m => m.text), ['Done.']);
  const first = (await decisions(store)).at(-1)!;
  assert.deepEqual([first.actor, first.detail.rule, first.detail.outcome, first.detail.tool, first.detail.target], [`connector:${c.id}`, 'none', 'allow', 'connector.reply', 'D1']);
  assert.equal(text(first).includes('Done.'), false, 'the message text is not in the row');

  // A tenant forbid stops the reply: nothing is sent and the connector event says why. The turn itself already ran.
  await policy.set(owner, { rules: [{ id: 'quiet', effect: 'forbid', action: 'reply', when: { 'initiator.kind': 'connector' } }] });
  await registry.inbound(c.id, msg('m2'));
  assert.equal(sent.length, 1, 'no second message went out');
  assert.equal(turns.length, 2);
  assert.ok((await statuses()).includes('policy-denied'));
  assert.equal((await decisions(store)).at(-1)!.detail.rule, 'quiet');

  // A reply to a message a bot started is a hand-off: its own initiator kind, so a rule can name it. A person's route is untouched.
  await policy.set(owner, { rules: [{ effect: 'forbid', action: 'reply', when: { 'initiator.kind': 'handoff' } }] });
  await registry.inbound(c.id, msg('m3', { externalUserId: 'B1', bot: true, userName: 'ci-bot' }));
  assert.equal(sent.length, 1, 'the bot hand-off got no reply');
  assert.equal((await decisions(store)).at(-1)!.actor, 'handoff:B1');
  await registry.inbound(c.id, msg('m4'));
  assert.equal(sent.length, 2, 'the person on the same route is answered');

  // Dry-run: the reply goes out and the row says what would have happened.
  await policy.set(owner, { mode: 'dry-run', rules: [{ effect: 'forbid', action: 'reply', when: { 'initiator.kind': 'connector' } }] });
  await registry.inbound(c.id, msg('m5'));
  assert.equal(sent.length, 3);
  assert.equal((await decisions(store)).at(-1)!.detail.outcome, 'would-deny');

  // A notification is an automated send too: allowed with a table, refused when the table is gone.
  await policy.set(owner, { mode: 'enforce', rules: [] });
  await registry.setConfig(owner, c.id, { notifyChannel: 'C9' });
  await registry.notify(c.id, 'build is green', 'k1');
  assert.deepEqual(sent.at(-1), { conversation: { kind: 'channel', id: 'C9' }, text: 'build is green' });
  await store.setMeta(POLICY_KEY, '');
  const count = sent.length;
  await assert.rejects(registry.notify(c.id, 'build is red', 'k2'), /tool policy \(the rule table is missing/);
  assert.equal(sent.length, count, 'nothing was posted');
});

// Spec: MUS-SPEC-13-1240G (docs/spec/clauses/13-muster-server.md#mus-spec-13-1240g)
test('only an administrator reads or sets the rule list and mode, over the RPC and the command line, and a bad list is refused with a reason', async t => {
  const w = await policyWorld();
  const ctx = { store: w.store, audit: w.audit, toolPolicy: w.policy } as unknown as RpcContext;
  const as = (user: UserRecord) => ({ user, via: 'session' as const });
  for (const role of ['viewer', 'member'] as const) await w.store.createUser(person(role, role));
  for (const role of ['viewer', 'member'] as const) for (const command of ['server.policy.get', 'server.policy.set']) {
    await assert.rejects(dispatch(ctx, as(person(role, role)), command, { rules: [] }), (e: PolicyError) => e instanceof PolicyError && e.status === 403);
  }
  const view = await dispatch(ctx, as(w.admin), 'server.policy.get', {}) as { status: string; mode: string; defaults: Array<{ id: string }>; facts: string[] };
  assert.deepEqual([view.status, view.mode, view.defaults.map(d => d.id)], ['ok', 'enforce', ['default:unattended-no-dangerous', 'default:handoff-no-widen']]);
  assert.ok(view.facts.includes('initiator.kind') && view.facts.includes('scope.widens'));
  const set = await dispatch(ctx, as(w.admin), 'server.policy.set', { mode: 'dry-run', rules: [{ id: 'r1', effect: 'forbid', action: 'send', when: { 'initiator.kind': 'worker' } }] }) as { mode: string; rules: unknown[] };
  assert.deepEqual([set.mode, set.rules.length], ['dry-run', 1]);
  await assert.rejects(dispatch(ctx, as(w.admin), 'server.policy.set', { rules: [{ effect: 'forbid', action: 'send', when: { colour: 'red' } }] }), (e: PolicyError) => e.status === 400 && /unknown fact "colour"/.test(e.message));
  assert.equal(((await dispatch(ctx, as(w.admin), 'server.policy.get', {})) as { rules: unknown[] }).rules.length, 1, 'the refused list changed nothing');
  const changed = (await w.store.iterateAudit()).filter(r => r.action === 'tool.policy.changed');
  assert.deepEqual(changed.map(r => [r.actor, r.detail.mode, r.detail.rules]), [['user:admin', 'dry-run', 1]]);

  // The command line: show, set from a file, and dry-run on/off, on a real data directory with no server running.
  const dir = mkdtempSync(join(tmpdir(), 'muster-policy-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const pt = paths(dir);
  writeConfig(pt, defaultConfig());
  const server = new MusterServer({ dataDir: dir, config: defaultConfig(), noRuntime: true, log: () => undefined });
  await server.open(true);
  await server.accounts.initOwner({ username: 'olivia', password: 'correct horse battery' });
  await server.store.close();
  const run = async (...args: string[]) => {
    let out = ''; const write = process.stdout.write.bind(process.stdout);
    process.stdout.write = ((chunk: string) => { out += chunk; return true; }) as typeof process.stdout.write;
    try { await main(['policy', ...args, '--data-dir', dir, '--json']); } finally { process.stdout.write = write; }
    return JSON.parse(out) as { mode?: string; rules?: unknown[]; ok?: boolean; error?: string; status?: string };
  };
  t.after(() => { process.exitCode = undefined; });
  assert.deepEqual([(await run('show')).status, (await run('show')).mode], ['ok', 'enforce'], 'a fresh server has the seeded empty table');
  const file = join(dir, 'rules.json');
  writeFileSync(file, JSON.stringify([{ id: 'no-pay', effect: 'forbid', action: 'pay' }]));
  const saved = await run('set', '--file', file, '--mode', 'dry-run');
  assert.deepEqual([saved.mode, saved.rules?.length], ['dry-run', 1]);
  assert.equal((await run('dry-run', 'off')).mode, 'enforce');
  assert.equal((await run('dry-run')).mode, 'dry-run');
  writeFileSync(file, JSON.stringify([{ effect: 'forbid', action: 'pay', when: { bogus: 1 } }]));
  const refused = await run('set', '--file', file);
  assert.match(refused.error ?? '', /unknown fact "bogus"/);
  assert.equal((await run('show')).rules?.length, 1, 'the refused file changed nothing');
  process.exitCode = undefined;
});

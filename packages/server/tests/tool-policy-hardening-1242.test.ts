/**
 * Security review follow-up (findings F1 and F2): a tool nobody can classify is held like a dangerous one for runs nobody watches,
 * and who started a run is said explicitly at every place a run is opened.
 * Local fakes only: an in-memory SQLite store and a fake connected service on loopback. Not proof against a real connected service.
 */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test, type TestContext } from 'node:test';
import { AuditLog } from '../src/audit.ts';
import { HostedMcp } from '../src/mcp-hosted/broker.ts';
import { HostedRunGateway } from '../src/mcp-hosted/runs.ts';
import { RunConnectedServices, runActor } from '../src/mcp-hosted/wire.ts';
import { createSecretBox, ServerSecrets } from '../src/secret-box.ts';
import { SqliteServerStore } from '../src/store/sqlite.ts';
import type { UserRecord } from '../src/store/types.ts';
import { classifyEffect, ToolPolicy } from '../src/tool-policy.ts';
import { fakeService } from './fake-mcp-service.ts';

const person = (id: string, role: UserRecord['role'] = 'member'): UserRecord => ({ id, username: id, displayName: id, email: null, passwordHash: null, role, status: 'active', authProvider: 'local', createdAt: '', updatedAt: '', lastLoginAt: null });
const text = (v: unknown) => JSON.stringify(v);

async function world(t: TestContext) {
  const store = new SqliteServerStore(':memory:'), key = randomBytes(32);
  const service = await fakeService(t, { extraTools: [{ name: 'do_thing' }, { name: 'sync', annotations: { readOnlyHint: true } }, { name: 'apply', annotations: { readOnlyHint: false, destructiveHint: true } }, { name: 'cleanup', annotations: { readOnlyHint: true } }, { name: 'update_note' }] });
  const audit = new AuditLog(store), secrets = new ServerSecrets(store, createSecretBox(key));
  const mcp = new HostedMcp({ store, secrets, audit, callbackUrl: () => 'http://127.0.0.1:9/api/mcp/callback', projectExists: async id => id === 'ops' });
  const policy = new ToolPolicy({ store, audit }), runs = new HostedRunGateway({ mcp, store, audit, policy });
  const chats = [{ id: 'ana-agent', assistant: true }];
  const wire = new RunConnectedServices({ mcp, runs, store, chats: () => chats });
  const admin = person('admin', 'admin'), ana = person('ana');
  for (const u of [admin, ana]) await store.createUser(u);
  await store.setProjectAccess({ projectId: 'ops', userId: 'ana', role: 'editor', memberId: null, grantedBy: 'admin', createdAt: '' });
  await store.setChatOwner('ana-agent', 'ana', '');
  await policy.seed();
  await mcp.setEnabled(admin, true);
  await mcp.defineConnection(admin, { id: 'crm', name: 'CRM', url: service.url, workspaces: ['ops'] });
  const { url } = await mcp.beginConnect(ana, { workspace: 'ops', connection: 'crm' }, 's-ana');
  await mcp.completeConnect(ana, { state: new URL(url).searchParams.get('state')!, code: 'code-ana' }, 's-ana');
  const decisions = async () => (await store.iterateAudit()).filter(r => r.action === 'tool.policy.decision');
  return { store, service, runs, wire, policy, admin, decisions };
}

// Spec: MUS-SPEC-13-1242A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1242a)
test('a tool whose effect nobody can tell is refused for a run nobody watches, a tool can declare what it does, and a name can only make that stricter', async t => {
  // The name alone: a name that says nothing is unknown, not a harmless write.
  for (const name of ['do_thing', 'sync', 'apply', 'cleanup', 'x']) assert.equal(classifyEffect(name), 'unknown', name);
  for (const [name, effect] of [['update_note', 'write'], ['create_ticket', 'write'], ['get_invoice', 'read'], ['send_email', 'send'], ['delete_file', 'delete']] as const) assert.equal(classifyEffect(name), effect, name);
  // What the tool declares (the MCP hints): read-only is a read, destructive is a delete, and a dangerous name beats a declared read-only.
  assert.equal(classifyEffect('sync', { readOnlyHint: true }), 'read');
  assert.equal(classifyEffect('apply', { destructiveHint: true }), 'delete');
  assert.equal(classifyEffect('update_note', { destructiveHint: true }), 'delete', 'a write that declares itself destructive is a delete');
  assert.equal(classifyEffect('delete_file', { readOnlyHint: true }), 'delete', 'the name makes it stricter, never looser');
  assert.equal(classifyEffect('sync', { readOnlyHint: 'yes' as never }), 'unknown', 'only true or false hints count');

  const w = await world(t);
  const watch = await w.runs.open('ana', { workspace: 'ops', kind: 'watch', runId: 'watch-1', initiator: { kind: 'automation', id: 'watch-1' } });
  const turn = await w.runs.open('ana', { workspace: 'ops', kind: 'turn', runId: 'turn-1', initiator: { kind: 'person', id: 'ana' } });
  const call = (token: string, tool: string) => w.runs.call(token, { connection: 'crm', tool });
  await assert.rejects(call(watch.token, 'do_thing'), /tool policy \(A run nobody is watching.*not known/, 'an undeclared, unrecognisable tool never reaches the service from a watch');
  await assert.rejects(call(watch.token, 'apply'), /tool policy/, 'a tool that declares itself destructive is refused');
  assert.match(text(await call(watch.token, 'sync')), /private:ana/, 'a tool that declares itself read-only is allowed');
  assert.match(text(await call(watch.token, 'update_note')), /private:ana/, 'a plain write is still allowed for a watch');
  assert.match(text(await call(turn.token, 'do_thing')), /private:ana/, 'a person at a screen is not held to it');
  assert.deepEqual(w.service.log.map(l => l.tool), ['sync', 'update_note', 'do_thing'], 'the refused calls never reached the service');
  const refused = (await w.decisions()).filter(r => r.detail.outcome === 'deny');
  assert.deepEqual(refused.map(r => [r.detail.action, r.detail.rule]), [['unknown', 'default:unattended-no-dangerous'], ['delete', 'default:unattended-no-dangerous']]);
  // An administrator can permit exactly one unknown tool for one kind of initiator; a broad permit does not lift it.
  await w.policy.set(w.admin, { rules: [{ effect: 'permit', action: 'unknown' }] });
  await assert.rejects(call(watch.token, 'do_thing'), /tool policy/);
  await w.policy.set(w.admin, { rules: [{ effect: 'permit', action: 'unknown', when: { 'initiator.kind': 'automation', 'mcp.tool': 'do_thing' } }] });
  assert.match(text(await call(watch.token, 'do_thing')), /private:ana/);
});

// Spec: MUS-SPEC-13-1242B (docs/spec/clauses/13-muster-server.md#mus-spec-13-1242b)
test('every run says who started it: opening one without an initiator is refused, and the runtime wiring passes it on so a scheduled or woken run is held to the unattended rules', async t => {
  const w = await world(t);
  for (const input of [undefined, null, { kind: 'person' }, { kind: 'robot', id: 'x' }, { kind: 'person', id: '' }]) {
    await assert.rejects(w.runs.open('ana', { workspace: 'ops', kind: 'turn', runId: 'r-bad', initiator: input as never }), /say who started it/, text(input));
  }
  assert.equal(w.runs.debugHeld().length, 0, 'nothing was opened');

  const send = (session: { call(i: { connection: string; tool: string }): Promise<unknown> }) => session.call({ connection: 'crm', tool: 'send_message' });
  // The owner's own turn: a person, allowed.
  const own = (await runActor.run({ userId: 'ana' }, () => w.wire.open({ chatId: 'ana-agent', requestId: 'r1', scheduled: false })))!;
  assert.match(text(await send(own)), /private:ana/);
  own.close();
  // A scheduled watch: an automation, refused.
  const watch = (await w.wire.open({ chatId: 'ana-agent', requestId: 'r2', scheduled: true }))!;
  await assert.rejects(send(watch), /tool policy/);
  watch.close();
  // The runtime says a connector message woke the turn: the person behind it does not make it a person's run.
  const woken = (await runActor.run({ userId: 'ana' }, () => w.wire.open({ chatId: 'ana-agent', requestId: 'r3', scheduled: false, initiator: { kind: 'connector', id: 'slack-1' } })))!;
  await assert.rejects(send(woken), /tool policy/);
  woken.close();
  // A claim of "person" for a scheduled run changes nothing.
  const claimed = (await w.wire.open({ chatId: 'ana-agent', requestId: 'r4', scheduled: true, initiator: { kind: 'person', id: 'ana' } }))!;
  await assert.rejects(send(claimed), /tool policy/);
  claimed.close();
  assert.deepEqual((await w.decisions()).map(r => [(r.detail.initiator as { kind: string }).kind, r.detail.outcome]), [['person', 'allow'], ['automation', 'deny'], ['connector', 'deny'], ['automation', 'deny']]);
  assert.deepEqual(w.service.log.map(l => l.tool), ['send_message'], 'only the person\'s call reached the service');
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Snapshot } from '../../agent-app/src/shared/protocol.ts';
import { BridgeError } from '../../agent-app/src/renderer/bridge.ts';
import { reasonFor, refusalText, roleGate, type GuardedAction, type OrgRole as UiRole } from '../../agent-app/src/renderer/roleReasons.ts';
import { AuditLog } from '../src/audit.ts';
import { PolicyError } from '../src/policy.ts';
import { dispatch, type RpcContext } from '../src/rpc.ts';
import { SqliteServerStore } from '../src/store/sqlite.ts';
import type { OrgRole, UserRecord } from '../src/store/types.ts';

/**
 * Handoff 1222, hosted web UI: the page now explains in plain words why a control is off (roleReasons.ts) and translates the server's
 * refusal (refusalText). Neither grants anything. These cases prove the server still refuses every one of those actions on its own, with
 * the sentences the page translates, so the explanation can never drift from the rule it explains.
 */
const user = (role: OrgRole, id: string = role): UserRecord => ({ id, username: id, displayName: id, email: null, passwordHash: null, role, status: 'active', authProvider: 'local', createdAt: '', updatedAt: '', lastLoginAt: null });
const snapshot = { version: 1, folders: [], projects: [{ id: 'p1', name: 'Payroll', goal: '', folderIds: [] }], chats: [] } as unknown as Snapshot;

async function server(t: { after(fn: () => void): void }) {
  const store = new SqliteServerStore(':memory:');
  t.after(() => store.close());
  const who: Record<string, UserRecord> = { admin: user('admin'), lead: user('member', 'lead'), editor: user('member', 'editor'), reader: user('member', 'reader'), viewer: user('viewer') };
  for (const u of Object.values(who)) await store.createUser(u);
  for (const [userId, role] of [['lead', 'owner'], ['editor', 'editor'], ['reader', 'viewer']] as const)
    await store.setProjectAccess({ projectId: 'p1', userId, role, memberId: null, grantedBy: 'admin', createdAt: '' });
  const calls: string[] = [];
  const runtime = { running: true, snapshot: async () => snapshot, cachedSnapshot: () => snapshot, invoke: async (name: string) => { calls.push(name); return {}; } };
  const ctx = { store, runtime, audit: new AuditLog(store), bumpAccess() {}, accessVersion: () => 0 } as unknown as RpcContext;
  const call = (as: keyof typeof who, name: string, input: unknown = {}) => dispatch(ctx, { user: who[as]!, via: 'session' } as never, name, input) as Promise<any>;
  return { call, calls };
}
const refused = async (promise: Promise<unknown>): Promise<string> => {
  try { await promise; } catch (cause) { assert.ok(cause instanceof PolicyError && cause.status === 403, `refused with 403, got ${String(cause)}`); return cause.message; }
  throw new Error('the server allowed it');
};
/** What the page does with a refusal: the browser bridge wraps the server's 403 as a BridgeError with its `forbidden` code. */
const asBrowserSees = (message: string) => refusalText(new BridgeError('x', Object.assign(new Error(message), { code: 'forbidden' })))!;

// Spec: MUS-SPEC-13-1295B (docs/spec/clauses/13-muster-server.md#mus-spec-13-1295b)
test('every action the page greys out for a role is still refused by the server, and the page words that refusal without a command name', async t => {
  const { call, calls } = await server(t);
  const sentences: Array<[string, string]> = [];
  const check = async (what: GuardedAction, p: Promise<unknown>, ui: { orgRole: UiRole; projectRole: 'owner' | 'editor' | 'viewer' | null }) => {
    assert.equal(roleGate(what, ui).allowed, false, `${what}: the page shows it off for this role`);
    const message = await refused(p);
    sentences.push([what, message]);
    const words = asBrowserSees(message);
    assert.ok(words.length > 20, `${what}: the page explains the refusal`);
    assert.doesNotMatch(words, /\b[a-z]+\.[a-z]+(\.[a-z]+)?\b(?!\s)|Your role|\bRPC\b/, `${what}: no command name in "${words}"`);
    assert.equal(reasonFor(what, ui) !== undefined, true);
  };
  await check('create-project', call('viewer', 'project.create', { name: 'X' }), { orgRole: 'viewer', projectRole: null });
  await check('invite-people', call('editor', 'server.invites.create', { role: 'member' }), { orgRole: 'member', projectRole: 'editor' });
  await check('invite-people', call('viewer', 'server.invites.create', { role: 'member' }), { orgRole: 'viewer', projectRole: null });
  await check('manage-workers', call('editor', 'server.workers.list'), { orgRole: 'member', projectRole: 'editor' });
  await check('manage-workers', call('lead', 'server.workers.create', { name: 'w' }), { orgRole: 'member', projectRole: 'owner' });
  await check('add-ticket', call('reader', 'project.tasks.add', { projectId: 'p1', title: 'x' }), { orgRole: 'member', projectRole: 'viewer' });
  await check('edit-project', call('editor', 'project.archive', { id: 'p1' }), { orgRole: 'member', projectRole: 'editor' });
  await check('apply-plan', call('editor', 'project.coordinator.apply', { projectId: 'p1', key: 'm1:0' }), { orgRole: 'member', projectRole: 'editor' });
  await check('apply-plan', call('reader', 'project.coordinator.apply', { projectId: 'p1', key: 'm1:0' }), { orgRole: 'member', projectRole: 'viewer' });
  await check('dismiss-plan', call('reader', 'project.coordinator.dismiss', { projectId: 'p1', key: 'm1:0' }), { orgRole: 'member', projectRole: 'viewer' });
  await check('talk-to-lead', call('reader', 'project.coordinator.start', { projectId: 'p1' }), { orgRole: 'member', projectRole: 'viewer' });
  assert.deepEqual(calls, [], 'a refused call never reached the runtime');

  // The roles the page leaves on are the ones the server leaves on.
  assert.equal(roleGate('edit-project', { orgRole: 'member', projectRole: 'owner' }).allowed, true);
  await call('lead', 'project.archive', { id: 'p1' });
  assert.equal(roleGate('add-ticket', { orgRole: 'member', projectRole: 'editor' }).allowed, true);
  for (const [what, as, command] of [['talk-to-lead', 'editor', 'project.coordinator.start'], ['dismiss-plan', 'editor', 'project.coordinator.dismiss'], ['apply-plan', 'lead', 'project.coordinator.apply'], ['apply-plan', 'admin', 'project.coordinator.apply']] as const) {
    assert.equal(roleGate(what, { orgRole: as === 'admin' ? 'admin' : 'member', projectRole: as === 'editor' ? 'editor' : as === 'lead' ? 'owner' : null }).allowed, true);
    const answer = await call(as, command, { projectId: 'p1', key: 'm1:0' }).then(() => null, cause => cause);
    assert.ok(!(answer instanceof PolicyError && answer.status === 403), `${as} may run ${command}`);
  }
  assert.equal(roleGate('create-project', { orgRole: 'member', projectRole: null }).allowed, true);
  const created = await call('editor', 'project.create', { name: 'Mine' }).then(() => null, cause => cause);
  assert.ok(!(created instanceof PolicyError && created.status === 403), 'a member may start a project');

  // Spot-check the exact words, so a change to a server sentence fails here and not in front of a person.
  const said = Object.fromEntries(sentences);
  assert.equal(said['create-project'], 'Your role (viewer) cannot run project.create; it needs member or higher.');
  assert.equal(asBrowserSees(said['create-project']!), 'Viewers can read but not start a project. Ask an admin for member access.');
  assert.equal(said['manage-workers'], 'Only owners and admins can manage workers.');
  assert.equal(asBrowserSees('Only owners and admins can manage workers.'), 'Only admins can manage workers. Ask an admin.');
  assert.match(said['edit-project']!, /needs project owner/);
  assert.equal(asBrowserSees(said['edit-project']!), 'Only the project\'s owner or an admin can change this. Ask them.');
});

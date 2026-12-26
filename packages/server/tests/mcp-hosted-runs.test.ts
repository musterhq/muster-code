import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test, type TestContext } from 'node:test';
import { AuditLog } from '../src/audit.ts';
import { createSecretBox, ServerSecrets } from '../src/secret-box.ts';
import { SqliteServerStore } from '../src/store/sqlite.ts';
import type { UserRecord } from '../src/store/types.ts';
import { HostedMcp } from '../src/mcp-hosted/broker.ts';
import { HostedRunGateway } from '../src/mcp-hosted/runs.ts';
import { fakeService } from './fake-mcp-service.ts';

const person = (id: string, role: UserRecord['role'] = 'member'): UserRecord => ({ id, username: id, displayName: id, email: null, passwordHash: null, role, status: 'active', authProvider: 'local', createdAt: '', updatedAt: '', lastLoginAt: null });
const text = (v: unknown) => JSON.stringify(v);

async function harness(t: TestContext, options: { exists?: (id: string) => Promise<boolean> } = {}) {
  const store = new SqliteServerStore(':memory:'), key = randomBytes(32);
  const service = await fakeService(t), audit = new AuditLog(store), secrets = new ServerSecrets(store, createSecretBox(key));
  let clock = Date.now();
  const now = () => clock;
  const exists = options.exists ?? (async (id: string) => ['ops', 'finance'].includes(id));
  const mcp = new HostedMcp({ store, secrets, audit, now, callbackUrl: () => 'http://127.0.0.1:9/api/mcp/callback', projectExists: id => exists(id) });
  const runs = new HostedRunGateway({ mcp, store, audit, now });
  const admin = person('admin', 'admin'), manager = person('manager'), employee = person('employee');
  for (const u of [admin, manager, employee]) await store.createUser(u);
  const grant = (projectId: string, userId: string, role: 'editor' | 'viewer') => store.setProjectAccess({ projectId, userId, role, memberId: null, grantedBy: 'admin', createdAt: '' });
  await grant('ops', 'manager', 'editor'); await grant('finance', 'manager', 'editor'); await grant('ops', 'employee', 'editor');
  await mcp.setEnabled(admin, true);
  await mcp.defineConnection(admin, { id: 'crm', name: 'CRM', url: service.url, workspaces: ['ops', 'finance'] });
  const connect = async (user: UserRecord, workspace = 'ops', account?: string, code = `code-${user.id}`) => {
    const { url } = await mcp.beginConnect(user, { workspace, connection: 'crm', ...(account ? { account } : {}) }, `s-${user.id}`);
    const state = new URL(url).searchParams.get('state')!;
    await mcp.completeConnect(user, { state, code }, `s-${user.id}`);
    return state;
  };
  return { store, key, service, audit, secrets, mcp, runs, admin, manager, employee, connect, grant, advance: (ms: number) => { clock += ms; }, clock: () => clock };
}
type H = Awaited<ReturnType<typeof harness>>;
const whoami = (h: H, token: string, extra: Record<string, unknown> = {}) => h.runs.call(token, { connection: 'crm', tool: 'whoami', ...extra } as never);

// Spec: MUS-SPEC-13-1224A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1224a)
test('a private turn and a watch use hosted tools as the person who owns them, in the workspace they run in', async t => {
  const h = await harness(t);
  await h.connect(h.manager); await h.connect(h.employee); await h.connect(h.manager, 'finance');
  const turn = await h.runs.open('employee', { workspace: 'ops', kind: 'turn', runId: 'chat-e1:turn-1', initiator: { kind: 'person', id: 'employee' } });
  const watch = await h.runs.open('manager', { workspace: 'ops', kind: 'watch', runId: 'watch-m1:fire-7', initiator: { kind: 'person', id: 'manager' } });
  assert.match(text(await whoami(h, turn.token)), /private:employee/);
  assert.match(text(await whoami(h, watch.token)), /private:manager/);
  assert.equal((await h.runs.tools(turn.token, { connection: 'crm' })).length, 2);
  assert.deepEqual(h.service.log.map(l => l.user), ['employee', 'manager']);
  // A run never names another person, workspace or credential, whatever it sends.
  for (const extra of [{ userId: 'manager' }, { user: 'manager' }, { principal: 'manager' }, { grantId: 'g' }, { orgId: 'o' }, { headers: { authorization: 'Bearer x' } }, { token: 'x' }]) {
    await assert.rejects(whoami(h, turn.token, extra), /forbidden|identity/i);
  }
  await assert.rejects(whoami(h, turn.token, { workspace: 'finance' }), /workspace|identity|forbidden/i, 'a run is fixed to the workspace it was opened for');
  assert.equal(h.service.log.length, 2, 'refused calls never reached the service');
  // The manager's finance grant is not reachable from an ops run, and the employee never had one.
  const fin = await h.runs.open('manager', { workspace: 'finance', kind: 'turn', runId: 'chat-m2:turn-1', initiator: { kind: 'person', id: 'manager' } });
  assert.match(text(await whoami(h, fin.token)), /private:manager/);
  await assert.rejects(h.runs.open('employee', { workspace: 'finance', kind: 'turn', runId: 'chat-e9:turn-1', initiator: { kind: 'person', id: 'employee' } }), /access/i);
  // Two runs for the same person on two accounts must say which.
  await h.connect(h.manager, 'ops', 'second', 'code-manager');
  await assert.rejects(whoami(h, watch.token), /account/i, 'more than one account is connected: the run must choose');
  assert.match(text(await whoami(h, watch.token, { account: 'second' })), /private:manager/);
  // Nothing private is stored or audited, and the run token is not what the issuer saw.
  const everything = text([await h.store.iterateAudit(), await h.store.meta('mcp.hosted.grants')]);
  assert.doesNotMatch(everything, /private:|at-manager|at-employee|rt-manager|rt-employee/);
  assert.doesNotMatch(everything, new RegExp(turn.token));
  assert.ok(!h.service.controls.sawAuth.includes(turn.token), 'the service never receives the run token');
  assert.match(text(await h.store.iterateAudit()), /turn/, 'the audit says the call came from a run');
});

// Spec: MUS-SPEC-13-1224B (docs/spec/clauses/13-muster-server.md#mus-spec-13-1224b)
test('run tokens expire, end with the run and with the person, and are held only as hashes', async t => {
  const h = await harness(t);
  await h.connect(h.employee);
  const a = await h.runs.open('employee', { workspace: 'ops', kind: 'turn', runId: 'chat-e1:turn-1', ttlMs: 60_000, initiator: { kind: 'person', id: 'employee' } });
  assert.ok(a.expiresAt > h.clock());
  assert.doesNotMatch(text([...h.runs.debugHeld()]), new RegExp(a.token), 'only a hash of the token is kept');
  assert.match(text(await whoami(h, a.token)), /private:employee/);
  h.advance(61_000);
  await assert.rejects(whoami(h, a.token), /expired|ended|run/i);
  const b = await h.runs.open('employee', { workspace: 'ops', kind: 'turn', runId: 'chat-e1:turn-2', initiator: { kind: 'person', id: 'employee' } });
  h.runs.close('chat-e1:turn-2');
  await assert.rejects(whoami(h, b.token), /expired|ended|run/i, 'the run finished');
  await assert.rejects(whoami(h, 'not-a-token'), /expired|ended|run/i);
  await assert.rejects(whoami(h, ''), /expired|ended|run/i);
  // A lifetime beyond the cap is clamped, not honoured.
  const c = await h.runs.open('employee', { workspace: 'ops', kind: 'watch', runId: 'w:1', ttlMs: 10 * 86_400_000, initiator: { kind: 'person', id: 'employee' } });
  assert.ok(c.expiresAt - h.clock() <= 6 * 3_600_000);
  // Removing the person ends their runs at once, even before the token expires.
  await h.store.updateUser('employee', { status: 'revoked' });
  await assert.rejects(whoami(h, c.token), /access|ended/i);
  await h.store.updateUser('employee', { status: 'active' });
  await assert.rejects(whoami(h, c.token), /access|ended|sign in/i, 'restoring the account does not revive the run or the grant');
  // One person cannot hold an unbounded number of runs.
  const many = await harness(t);
  await many.connect(many.employee);
  for (let i = 0; i < 25; i++) await many.runs.open('employee', { workspace: 'ops', kind: 'turn', runId: `r:${i}`, initiator: { kind: 'person', id: 'employee' } });
  await assert.rejects(many.runs.open('employee', { workspace: 'ops', kind: 'turn', runId: 'r:overflow', initiator: { kind: 'person', id: 'employee' } }), /too many/i);
  // A run id is one run: opening it twice does not mint a second live token.
  const first = await many.runs.open('manager', { workspace: 'ops', kind: 'turn', runId: 'dup', initiator: { kind: 'person', id: 'manager' } });
  const again = await many.runs.open('manager', { workspace: 'ops', kind: 'turn', runId: 'dup', initiator: { kind: 'person', id: 'manager' } });
  await assert.rejects(many.runs.call(first.token, { connection: 'crm', tool: 'whoami' }), /expired|ended|run|sign in|connect/i);
  void again;
});

// Spec: MUS-SPEC-13-1224C (docs/spec/clauses/13-muster-server.md#mus-spec-13-1224c)
test('a run loses hosted tools the moment the person disconnects, is downgraded or the workspace goes, including mid-call', async t => {
  const h = await harness(t);
  await h.connect(h.employee); await h.connect(h.manager);
  const run = await h.runs.open('employee', { workspace: 'ops', kind: 'turn', runId: 'chat-e1:turn-1', initiator: { kind: 'person', id: 'employee' } });
  const peer = await h.runs.open('manager', { workspace: 'ops', kind: 'watch', runId: 'w:1', initiator: { kind: 'person', id: 'manager' } });
  // Revoke while the tool call is in flight: nothing comes back and the issuer is told.
  const began = h.service.gate.onStart();
  const inflight = h.runs.call(run.token, { connection: 'crm', tool: 'slow' }).then(() => 'returned', () => 'refused');
  await began;
  await h.mcp.disconnect(h.employee, { workspace: 'ops', connection: 'crm' });
  h.service.release();
  assert.equal(await inflight, 'refused');
  assert.ok([...h.service.revoked].some(x => x.includes('employee')));
  await assert.rejects(whoami(h, run.token), /sign in|connect/i);
  assert.match(text(await whoami(h, peer.token)), /private:manager/, 'the other person keeps working');
  // Reconnecting does not need a new run, but a downgrade ends it again on the very next step.
  await h.connect(h.employee);
  assert.match(text(await whoami(h, run.token)), /private:employee/);
  await h.grant('ops', 'employee', 'viewer');
  await assert.rejects(whoami(h, run.token), /access/i);
  await assert.rejects(h.runs.tools(run.token, { connection: 'crm' }), /access/i);
  await assert.rejects(h.runs.open('employee', { workspace: 'ops', kind: 'turn', runId: 'again', initiator: { kind: 'person', id: 'employee' } }), /access/i, 'a viewer cannot start a run that uses tools');
  await h.grant('ops', 'employee', 'editor');
  // The workspace is deleted (authoritative): grants are retired and a restore does not revive them.
  let gone = false;
  const g = await harness(t, { exists: async id => id === 'ops' ? !gone : id === 'finance' });
  await g.connect(g.employee);
  const r = await g.runs.open('employee', { workspace: 'ops', kind: 'watch', runId: 'w:2', initiator: { kind: 'person', id: 'employee' } });
  assert.match(text(await whoami(g, r.token)), /private:employee/);
  gone = true;
  await assert.rejects(whoami(g, r.token), /access/i);
  gone = false;
  await assert.rejects(whoami(g, r.token), /sign in|connect|access/i, 'restoring the workspace does not restore the credential');
  // A lookup that is merely unavailable leaves the credential alone.
  let down = false;
  const u = await harness(t, { exists: async id => { if (down) throw new Error('runtime restarting'); return id === 'ops'; } });
  await u.connect(u.employee);
  const ur = await u.runs.open('employee', { workspace: 'ops', kind: 'watch', runId: 'w:3', initiator: { kind: 'person', id: 'employee' } });
  down = true;
  await assert.rejects(whoami(u, ur.token), /unavailable|restarting|reached|access/i);
  down = false;
  assert.match(text(await whoami(u, ur.token)), /private:employee/, 'an outage is not a deletion');
});

// Spec: MUS-SPEC-13-1224D (docs/spec/clauses/13-muster-server.md#mus-spec-13-1224d)
test('sign-in state, renewal and account choice refuse wrong, stale and ambiguous use', async t => {
  const h = await harness(t);
  // Expired state: ten minutes is the limit.
  const started = await h.mcp.beginConnect(h.employee, { workspace: 'ops', connection: 'crm' }, 's-employee');
  h.advance(11 * 60_000);
  await assert.rejects(h.mcp.completeConnect(h.employee, { state: new URL(started.url).searchParams.get('state')!, code: 'code-employee' }, 's-employee'), /sign-in/i);
  // Wrong browser session, wrong issuer: both consume the state, so a retry with the right one also fails.
  for (const wrong of [{ session: 's-other', iss: undefined }, { session: 's-employee', iss: 'http://127.0.0.1:1' }]) {
    const s = await h.mcp.beginConnect(h.employee, { workspace: 'ops', connection: 'crm' }, 's-employee');
    const state = new URL(s.url).searchParams.get('state')!;
    await assert.rejects(h.mcp.completeConnect(h.employee, { state, code: 'code-employee', ...(wrong.iss ? { iss: wrong.iss } : {}) }, wrong.session), /sign-in/i);
    await assert.rejects(h.mcp.completeConnect(h.employee, { state, code: 'code-employee' }, 's-employee'), /sign-in/i);
  }
  assert.deepEqual(await h.mcp.listConnections(h.employee, 'ops'), [{ id: 'crm', name: 'CRM', connected: false }]);
  // Access removed while the browser was at the issuer: the exchange finishes but nothing is stored.
  let release!: () => void;
  h.service.controls.hold = new Promise<void>(r => { release = r; });
  const slow = await h.mcp.beginConnect(h.employee, { workspace: 'ops', connection: 'crm' }, 's-employee');
  const landing = h.mcp.completeConnect(h.employee, { state: new URL(slow.url).searchParams.get('state')!, code: 'code-employee' }, 's-employee').then(() => 'stored', () => 'refused');
  await new Promise(r => setTimeout(r, 50));
  await h.store.updateUser('employee', { status: 'revoked' });
  release();
  assert.equal(await landing, 'refused');
  h.service.controls.hold = null;
  await h.store.updateUser('employee', { status: 'active' });
  assert.deepEqual(await h.mcp.listConnections(h.employee, 'ops'), [{ id: 'crm', name: 'CRM', connected: false }], 'a late result is not saved');
  // Renewal: concurrent callers share one refresh; a transient failure keeps the grant; invalid_grant removes it.
  await h.connect(h.manager);
  h.advance(3_600_000);
  const both = await Promise.all([h.mcp.call(h.manager, { workspace: 'ops', connection: 'crm', tool: 'whoami' }), h.mcp.call(h.manager, { workspace: 'ops', connection: 'crm', tool: 'whoami' })]);
  assert.equal(h.service.refreshes.length, 1, 'one renewal for two concurrent calls');
  assert.match(text(both), /private:manager/);
  h.advance(3_600_000);
  h.service.controls.refresh = 'server-error';
  await assert.rejects(h.mcp.call(h.manager, { workspace: 'ops', connection: 'crm', tool: 'whoami' }), /renewed|try again/i);
  h.service.controls.refresh = 'ok';
  assert.match(text(await h.mcp.call(h.manager, { workspace: 'ops', connection: 'crm', tool: 'whoami' })), /private:manager/, 'an outage at the issuer does not disconnect anyone');
  h.advance(3_600_000);
  h.service.controls.refresh = 'invalid_grant';
  await assert.rejects(h.mcp.call(h.manager, { workspace: 'ops', connection: 'crm', tool: 'whoami' }), /sign in|connect/i);
  h.service.controls.refresh = 'ok';
  await assert.rejects(h.mcp.call(h.manager, { workspace: 'ops', connection: 'crm', tool: 'whoami' }), /sign in|connect/i, 'a revoked refresh token is gone for good');
  // Two accounts, no account named: refuse instead of guessing.
  await h.connect(h.manager); await h.connect(h.manager, 'ops', 'second', 'code-manager');
  await assert.rejects(h.mcp.call(h.manager, { workspace: 'ops', connection: 'crm', tool: 'whoami' }), /account/i);
  await assert.rejects(h.mcp.tools(h.manager, { workspace: 'ops', connection: 'crm' }), /account/i);
  assert.match(text(await h.mcp.call(h.manager, { workspace: 'ops', connection: 'crm', account: 'second', tool: 'whoami' })), /private:manager/);
});

// Spec: MUS-SPEC-13-1224E (docs/spec/clauses/13-muster-server.md#mus-spec-13-1224e)
test('no token, code or private result reaches errors, audit, events or stored state, and the run token is never forwarded', async t => {
  const h = await harness(t);
  await h.connect(h.employee);
  const run = await h.runs.open('employee', { workspace: 'ops', kind: 'turn', runId: 'chat-e1:turn-1', initiator: { kind: 'person', id: 'employee' } });
  const errors: string[] = [];
  const attempt = async (f: () => Promise<unknown>) => { try { await f(); } catch (e) { errors.push(String((e as Error).message)); } };
  await attempt(() => h.runs.call(run.token, { connection: 'missing', tool: 'whoami' }));
  await attempt(() => h.runs.call(run.token, { connection: 'crm', tool: '' }));
  await attempt(() => h.runs.call(run.token, { connection: 'crm', tool: 'x'.repeat(500) }));
  await attempt(() => h.runs.call(run.token, { connection: 'crm', tool: 'whoami', arguments: { blob: 'z'.repeat(300_000) } }));
  await attempt(() => h.runs.call(`${run.token}x`, { connection: 'crm', tool: 'whoami' }));
  await h.service.tokens.clear(); // the issuer forgets its tokens: every call is now unauthorised upstream
  await attempt(() => h.runs.call(run.token, { connection: 'crm', tool: 'whoami' }));
  await attempt(() => h.runs.tools(run.token, { connection: 'crm' }));
  assert.ok(errors.length >= 7);
  assert.doesNotMatch(errors.join('\n'), /at-employee|rt-employee|code-employee|private:|Bearer|authorization/i);
  assert.ok(!errors.join('\n').includes(run.token));
  const stored = text([await h.store.iterateAudit(), await h.store.meta('mcp.hosted.grants'), await h.store.meta('mcp.hosted.connections'), await h.store.meta('mcp.hosted.enabled')]);
  assert.doesNotMatch(stored, /at-employee|rt-employee|code-employee|private:/);
  assert.ok(!stored.includes(run.token));
  assert.doesNotMatch(await rawSecretText(h), /private:/);
  assert.ok(h.service.controls.sawAuth.every(a => a.startsWith('at-') || a === ''), 'the service only ever saw its own access tokens');
});
async function rawSecretText(h: H) { return text(await h.store.iterateAudit()) + String(await h.store.meta('mcp.hosted.grants')); }

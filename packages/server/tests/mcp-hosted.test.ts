import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test, type TestContext } from 'node:test';
import { AuditLog } from '../src/audit.ts';
import { createSecretBox, ServerSecrets } from '../src/secret-box.ts';
import { SqliteServerStore } from '../src/store/sqlite.ts';
import type { UserRecord } from '../src/store/types.ts';
import { HostedMcp } from '../src/mcp-hosted/broker.ts';
import { fakeService } from './fake-mcp-service.ts';

const person = (id: string, role: UserRecord['role'] = 'member'): UserRecord => ({ id, username: id, displayName: id, email: null, passwordHash: null, role, status: 'active', authProvider: 'local', createdAt: '', updatedAt: '', lastLoginAt: null });

async function harness(t: TestContext, shared?: { store: SqliteServerStore; key: Buffer }) {
  const store = shared?.store ?? new SqliteServerStore(':memory:'), key = shared?.key ?? randomBytes(32);
  const service = await fakeService(t), audit = new AuditLog(store), secrets = new ServerSecrets(store, createSecretBox(key));
  let clock = Date.now();
  const open = () => new HostedMcp({ store, secrets, audit, now: () => clock, callbackUrl: () => 'http://127.0.0.1:9/api/mcp/callback', projectExists: async id => ['ops', 'finance'].includes(id) });
  const admin = person('admin', 'admin'), manager = person('manager'), employee = person('employee');
  if (!shared) {
    for (const u of [admin, manager, employee]) await store.createUser(u);
    const grant = (projectId: string, userId: string, role: 'editor' | 'viewer') => store.setProjectAccess({ projectId, userId, role, memberId: null, grantedBy: 'admin', createdAt: '' });
    await grant('ops', 'manager', 'editor'); await grant('finance', 'manager', 'editor'); await grant('ops', 'employee', 'editor');
  }
  return { store, key, service, audit, mcp: open(), reopen: open, admin, manager, employee, advance: (ms: number) => { clock += ms; } };
}
type H = Awaited<ReturnType<typeof harness>>;
const connect = async (h: H, user: UserRecord, workspace = 'ops', code = `code-${user.id}`) => {
  const { url } = await h.mcp.beginConnect(user, { workspace, connection: 'crm' }, `s-${user.id}`);
  const state = new URL(url).searchParams.get('state')!;
  await h.mcp.completeConnect(user, { state, code }, `s-${user.id}`);
  return state;
};
const define = async (h: H, workspaces = ['ops', 'finance']) => { await h.mcp.setEnabled(h.admin, true); await h.mcp.defineConnection(h.admin, { id: 'crm', name: 'CRM', url: h.service.url, workspaces }); };
const text = (r: unknown) => JSON.stringify(r);

// Spec: MUS-SPEC-19-1082D (docs/spec/clauses/19-security-and-redaction.md#mus-spec-19-1082d)
test('two users share one definition and never share a session', async t => {
  const h = await harness(t); await define(h);
  await connect(h, h.manager); await connect(h, h.employee);
  assert.match(text(await h.mcp.call(h.manager, { workspace: 'ops', connection: 'crm', tool: 'whoami' })), /private:manager/);
  assert.match(text(await h.mcp.call(h.employee, { workspace: 'ops', connection: 'crm', tool: 'whoami' })), /private:employee/);
  assert.deepEqual(h.service.log.map(l => l.user), ['manager', 'employee']);
  assert.equal((await h.mcp.tools(h.employee, { workspace: 'ops', connection: 'crm' })).length, 2);
  assert.equal((await h.mcp.listConnections(h.employee, 'ops'))[0]?.connected, true);
  await assert.rejects(h.mcp.call(h.employee, { workspace: 'finance', connection: 'crm', tool: 'whoami' }), /access/i);
  await assert.rejects(h.mcp.beginConnect(h.employee, { workspace: 'finance', connection: 'crm' }, 's-employee'), /access/i);
  await connect(h, h.manager, 'finance');
  assert.match(text(await h.mcp.call(h.manager, { workspace: 'finance', connection: 'crm', tool: 'whoami' })), /private:manager/);
  assert.equal(h.service.log.filter(l => l.user === 'employee').length, 1, 'the manager never used the employee session');
  const everything = text([await h.store.iterateAudit(), await h.store.meta('mcp.hosted.grants'), await h.store.meta('mcp.hosted.connections')]);
  assert.doesNotMatch(everything, /private:|at-manager|at-employee|rt-manager|rt-employee/, 'no private result or token outside the encrypted store');
  assert.equal((await h.mcp.listConnections(h.admin, 'ops')).length, 1);
});

// Spec: MUS-SPEC-19-1082E (docs/spec/clauses/19-security-and-redaction.md#mus-spec-19-1082e)
test('swaps, downgrades, mid-call revocation and renewal fail closed', async t => {
  const h = await harness(t); await define(h);
  const ana = await connect(h, h.manager); await connect(h, h.employee);
  // The sign-in state belongs to the person who started it.
  const { url } = await h.mcp.beginConnect(h.employee, { workspace: 'ops', connection: 'crm', account: 'second' }, 's-employee');
  await assert.rejects(h.mcp.completeConnect(h.manager, { state: new URL(url).searchParams.get('state')!, code: 'code-manager' }, 's-manager'), /sign-in/i);
  await assert.rejects(h.mcp.completeConnect(h.manager, { state: ana, code: 'code-manager' }, 's-manager'), /sign-in/i, 'a used state is gone');
  // Identity fields in the request never choose the account.
  for (const extra of [{ userId: 'manager' }, { grantId: 'x' }, { orgId: 'other' }]) {
    await assert.rejects(h.mcp.call(h.employee, { workspace: 'ops', connection: 'crm', tool: 'whoami', ...extra } as never), /forbidden|identity/i);
  }
  // A grant row or secret copied between people is refused.
  const grants = JSON.parse((await h.store.meta('mcp.hosted.grants'))!) as Record<string, { userId: string; workspace: string }>;
  const [managerId] = Object.entries(grants).find(([, g]) => g.userId === 'manager' && g.workspace === 'ops')!;
  const [employeeId] = Object.entries(grants).find(([, g]) => g.userId === 'employee' && g.workspace === 'ops')!;
  const managerCipher = (await h.store.secret(`mcp-hosted:${managerId}`))!, employeeCipher = (await h.store.secret(`mcp-hosted:${employeeId}`))!;
  await h.store.putSecret(`mcp-hosted:${employeeId}`, managerCipher, '');
  await assert.rejects(h.mcp.call(h.employee, { workspace: 'ops', connection: 'crm', tool: 'whoami' }), /sign in|binding|access/i);
  await h.store.putSecret(`mcp-hosted:${employeeId}`, employeeCipher, '');
  assert.match(text(await h.mcp.call(h.employee, { workspace: 'ops', connection: 'crm', tool: 'whoami' })), /private:employee/);
  // Pointing the shared definition somewhere else strands every grant.
  await h.mcp.defineConnection(h.admin, { id: 'crm', name: 'CRM', url: `${h.service.url}/`, workspaces: ['ops', 'finance'] });
  await assert.rejects(h.mcp.call(h.employee, { workspace: 'ops', connection: 'crm', tool: 'whoami' }), /sign in|binding|connect/i);
  await h.mcp.defineConnection(h.admin, { id: 'crm', name: 'CRM', url: h.service.url, workspaces: ['ops', 'finance'] });
  await assert.rejects(h.mcp.call(h.employee, { workspace: 'ops', connection: 'crm', tool: 'whoami' }), /sign in|binding|connect/i, 'restoring the URL does not revive the old grant');
  await connect(h, h.employee);
  // Downgrades take effect on the next step.
  await connect(h, h.manager);
  await h.mcp.tools(h.employee, { workspace: 'ops', connection: 'crm' });
  await h.store.setProjectAccess({ projectId: 'ops', userId: 'employee', role: 'viewer', memberId: null, grantedBy: 'admin', createdAt: '' });
  await assert.rejects(h.mcp.call(h.employee, { workspace: 'ops', connection: 'crm', tool: 'whoami' }), /access/i);
  await assert.rejects(h.mcp.tools(h.employee, { workspace: 'ops', connection: 'crm' }), /access/i);
  await h.store.setProjectAccess({ projectId: 'ops', userId: 'employee', role: 'editor', memberId: null, grantedBy: 'admin', createdAt: '' });
  assert.match(text(await h.mcp.call(h.employee, { workspace: 'ops', connection: 'crm', tool: 'whoami' })), /employee/);
  await h.store.updateUser('employee', { role: 'viewer' });
  await assert.rejects(h.mcp.call(h.employee, { workspace: 'ops', connection: 'crm', tool: 'whoami' }), /access/i);
  await h.store.updateUser('employee', { role: 'member' });
  await h.mcp.defineConnection(h.admin, { id: 'crm', name: 'CRM', url: h.service.url, workspaces: ['finance'] });
  await assert.rejects(h.mcp.call(h.employee, { workspace: 'ops', connection: 'crm', tool: 'whoami' }), /access/i);
  await h.mcp.defineConnection(h.admin, { id: 'crm', name: 'CRM', url: h.service.url, workspaces: ['ops', 'finance'] });
  for (const person of [h.manager, h.employee]) {
    await assert.rejects(h.mcp.call(person, { workspace: 'ops', connection: 'crm', tool: 'whoami' }), /sign in|connect/i, 'restoring scope must not revive credentials');
    await connect(h, person);
  }
  // Renewal is authorized again, and a refused renewal leaves no stale token.
  h.advance(3_600_000);
  assert.match(text(await h.mcp.call(h.manager, { workspace: 'ops', connection: 'crm', tool: 'whoami' })), /private:manager/);
  assert.equal(h.service.refreshes.length, 1);
  assert.match(h.service.refreshes[0]!, /^rt-manager/);
  await h.store.setProjectAccess({ projectId: 'ops', userId: 'employee', role: 'viewer', memberId: null, grantedBy: 'admin', createdAt: '' });
  await assert.rejects(h.mcp.call(h.employee, { workspace: 'ops', connection: 'crm', tool: 'whoami' }), /access/i);
  assert.equal(h.service.refreshes.length, 1, 'a downgraded person never triggers a renewal');
  await h.store.setProjectAccess({ projectId: 'ops', userId: 'employee', role: 'editor', memberId: null, grantedBy: 'admin', createdAt: '' });
  // Revoking in the middle of a call returns nothing.
  const began = h.service.gate.onStart();
  const inflight = h.mcp.call(h.employee, { workspace: 'ops', connection: 'crm', tool: 'slow' });
  const settled = inflight.then(() => 'returned', () => 'refused'); await began;
  await h.mcp.disconnect(h.employee, { workspace: 'ops', connection: 'crm' });
  h.service.release();
  assert.equal(await settled, 'refused');
  assert.ok([...h.service.revoked].some(token => token.includes('employee')), 'the issuer was told to revoke');
  await assert.rejects(h.mcp.call(h.employee, { workspace: 'ops', connection: 'crm', tool: 'whoami' }), /sign in|connect/i);
  assert.match(text(await h.mcp.call(h.manager, { workspace: 'ops', connection: 'crm', tool: 'whoami' })), /private:manager/, 'one person revoking leaves the other connected');
  // A removed person loses every grant at once.
  await h.store.updateUser('manager', { status: 'revoked' });
  await assert.rejects(h.mcp.call(h.manager, { workspace: 'ops', connection: 'crm', tool: 'whoami' }), /access/i);
  assert.doesNotMatch(text(await h.store.iterateAudit()), /private:/);
});

// Spec: MUS-SPEC-19-1082F (docs/spec/clauses/19-security-and-redaction.md#mus-spec-19-1082f)
test('grants survive restart, pending sign-ins do not, and hosted MCP is off by default', async t => {
  const h = await harness(t);
  await assert.rejects(h.mcp.beginConnect(h.employee, { workspace: 'ops', connection: 'crm' }, 's-employee'), /off|not enabled/i);
  await assert.rejects(h.mcp.setEnabled(h.employee, true), /admin/i);
  await assert.rejects(h.mcp.defineConnection(h.employee, { id: 'x', name: 'X', url: h.service.url, workspaces: ['ops'] }), /admin|off|enable/i);
  await define(h);
  await assert.rejects(h.mcp.defineConnection(h.admin, { id: 'bad', name: 'Bad', url: 'http://example.invalid/mcp', workspaces: ['ops'] }), /HTTPS/i);
  await connect(h, h.employee);
  const { url } = await h.mcp.beginConnect(h.manager, { workspace: 'ops', connection: 'crm' }, 's-manager');
  const restarted = await harness(t, { store: h.store, key: h.key });
  const again = h.reopen();
  assert.match(text(await again.call(h.employee, { workspace: 'ops', connection: 'crm', tool: 'whoami' })), /private:employee/, 'the grant came back from encrypted storage');
  await assert.rejects(again.completeConnect(h.manager, { state: new URL(url).searchParams.get('state')!, code: 'code-manager' }, 's-manager'), /sign-in/i);
  const unreachable = new HostedMcp({ store: h.store, secrets: new ServerSecrets(h.store, createSecretBox(randomBytes(32))), audit: h.audit, callbackUrl: () => null, projectExists: async () => true });
  await assert.rejects(unreachable.call(h.employee, { workspace: 'ops', connection: 'crm', tool: 'whoami' }), /sign in|connect|access/i, 'a different key cannot read the grants');
  await assert.rejects(unreachable.beginConnect(h.employee, { workspace: 'ops', connection: 'crm', account: 'x' }, 's-employee'), /public|callback/i, 'no loopback fallback');
  void restarted;
});

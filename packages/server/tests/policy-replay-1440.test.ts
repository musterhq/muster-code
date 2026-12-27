import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AuditLog } from '../src/audit.ts';
import { PolicyError } from '../src/policy.ts';
import { dispatch, type RpcContext } from '../src/rpc.ts';
import { SqliteServerStore } from '../src/store/sqlite.ts';
import type { UserRecord } from '../src/store/types.ts';
import { POLICY_KEY, ToolPolicy, ToolPolicyDenied, type CallFacts } from '../src/tool-policy.ts';

// Replay before rollout (concept: runReplay()): a draft rule list is tried against the tool decisions the policy already recorded, so an
// administrator sees what it would change before saving it. Read-only: no rule, mode or audit row changes. In-memory SQLite and the real policy.

const person = (id: string, role: UserRecord['role']): UserRecord => ({ id, username: id, displayName: id, email: null, passwordHash: null, role, status: 'active', authProvider: 'local', createdAt: '', updatedAt: '', lastLoginAt: null });
type Replay = { replayed: number; mode: string; draft: boolean; allowed: number; refused: number; noted: number; changed: number;
  examples: Array<{ tool: string; initiator: string; action: string; before: string; after: string; rule: string }> };

// Spec: MUS-SPEC-13-1440D (docs/spec/clauses/13-muster-server.md#mus-spec-13-1440d)
test('Replay before rollout runs the current or a draft rule list against the recorded tool decisions and says what would be allowed and refused and what would change, with no side effects, for an administrator\'s session only', async () => {
  const store = new SqliteServerStore(':memory:'), audit = new AuditLog(store), policy = new ToolPolicy({ store, audit });
  const admin = person('admin', 'admin'), owner = person('owner', 'owner'), member = person('member', 'member'), viewer = person('viewer', 'viewer');
  for (const u of [admin, owner, member, viewer]) await store.createUser(u);
  await policy.seed();
  const ctx = { store, audit, toolPolicy: policy } as unknown as RpcContext;
  const as = (user: UserRecord, via: 'session' | 'token' = 'session') => ({ user, via });

  // What happened on the server: three reads and a send by connector runs, a send by a person, an automation's command (refused by the
  // built-in rule) and a write by a worker.
  const call = async (f: CallFacts) => { try { await policy.check(f); } catch (e) { if (!(e instanceof ToolPolicyDenied)) throw e; } };
  for (let i = 0; i < 3; i++) await call({ initiator: { kind: 'connector', id: 'slack-1' }, tool: 'mcp.call', action: 'read', mcp: { server: 'crm', tool: 'list_deals' }, route: 'r1' });
  await call({ initiator: { kind: 'person', id: 'member' }, tool: 'connector.reply', action: 'send', target: 'C1' });
  await call({ initiator: { kind: 'automation', id: 'nightly' }, tool: 'mcp.call', action: 'exec', mcp: { server: 'ops', tool: 'run_script' } });
  await call({ initiator: { kind: 'worker', id: 'w1' }, tool: 'mcp.call', action: 'write', mcp: { server: 'crm', tool: 'update_deal' } });
  const rulesBefore = await store.meta(POLICY_KEY), auditBefore = (await store.iterateAudit()).length;

  // The rules as they are: the replay agrees with what was recorded.
  const now = await dispatch(ctx, as(admin), 'server.policy.replay', {}) as Replay;
  assert.deepEqual([now.replayed, now.draft, now.mode, now.allowed, now.refused, now.noted, now.changed], [6, false, 'enforce', 5, 1, 0, 0]);

  // A draft that refuses connector runs reading the CRM, and workers writing anywhere.
  const draft = [{ id: 'no-crm-for-bots', effect: 'forbid', action: 'read', when: { 'initiator.kind': 'connector', 'mcp.server': 'crm' } },
    { id: 'workers-read-only', effect: 'forbid', action: 'write', when: { 'initiator.kind': 'worker' } }];
  const r = await dispatch(ctx, as(owner), 'server.policy.replay', { rules: draft }) as Replay;
  assert.deepEqual([r.replayed, r.draft, r.allowed, r.refused, r.noted, r.changed], [6, true, 1, 5, 0, 4]);
  assert.equal(r.examples.length, 4);
  assert.deepEqual(r.examples.map(e => [e.tool, e.initiator, e.action, e.before, e.after, e.rule]).sort(), [
    ['crm/list_deals', 'connector', 'read', 'allowed', 'refused', 'no-crm-for-bots'], ['crm/list_deals', 'connector', 'read', 'allowed', 'refused', 'no-crm-for-bots'],
    ['crm/list_deals', 'connector', 'read', 'allowed', 'refused', 'no-crm-for-bots'], ['crm/update_deal', 'worker', 'write', 'allowed', 'refused', 'workers-read-only']]);

  // The same draft in dry-run mode: those calls would only be noted, not refused (the built-in refusal of the command is noted too).
  const dry = await dispatch(ctx, as(admin), 'server.policy.replay', { rules: draft, mode: 'dry-run' }) as Replay;
  assert.deepEqual([dry.mode, dry.allowed, dry.refused, dry.noted, dry.changed], ['dry-run', 1, 0, 5, 5]);

  // An invalid draft is refused with its reason.
  await assert.rejects(dispatch(ctx, as(admin), 'server.policy.replay', { rules: [{ effect: 'forbid', action: 'read', when: { colour: 'red' } }] }),
    (e: PolicyError) => e instanceof PolicyError && e.status === 400 && /unknown fact "colour"/.test(e.message));
  await assert.rejects(dispatch(ctx, as(admin), 'server.policy.replay', { mode: 'loud' }), (e: PolicyError) => e.status === 400);

  // Nothing changed: the stored rules, the mode and the audit log are exactly as before the replays.
  assert.equal(await store.meta(POLICY_KEY), rulesBefore);
  assert.equal((await store.iterateAudit()).length, auditBefore);

  // Members, viewers and an API token may not replay.
  for (const u of [member, viewer]) await assert.rejects(dispatch(ctx, as(u), 'server.policy.replay', {}), (e: PolicyError) => e instanceof PolicyError && e.status === 403);
  await assert.rejects(dispatch(ctx, as(admin, 'token'), 'server.policy.replay', {}), (e: PolicyError) => e instanceof PolicyError && e.status === 403);
});

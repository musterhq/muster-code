import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import type { WorkspaceSnapshot } from '../../agent-app/src/shared/domains/paperclip-protocol.ts';
import { stillHidden } from '../src/store/inbox-dismissals.ts';
import { skip, workspace } from './worker-harness.ts';

// A person dismisses an Inbox row of a hosted ticket and it must stay dismissed for them: after reconnecting, on another device, and not for anyone else.
// The desktop runtime keeps one dismissed list for the whole install and does not know the server's tickets, so before this the row came back.

const uuid = () => randomUUID();
const usage = (costUsd: number, model = 'fake-model-1') => ({ provider: 'fake', model, inputTokens: 1000, outputTokens: 200, costUsd, durationMs: 1500, synthetic: true });
type Claimed = { leaseId: string; revision: number; task: { id: string } };

/** What the desktop runtime returns for a project with no desktop tickets, receipts or files. */
function runtimeStub() {
  const known: { id: string; name: string }[] = [];
  const zero = { inputTokens: 0, cachedInputTokens: 0, cacheWriteTokens: 0, outputTokens: 0, reasoningOutputTokens: 0, requests: 0 };
  const handlers: Record<string, (input: any) => unknown> = {
    'project.list': () => known.map(p => ({ id: p.id, name: p.name, goal: `Goal of ${p.name}`, archived: false, primaryFolderId: null, folderIds: [] })),
    'project.members.list': () => ({ members: [], settings: undefined }),
    'project.work': () => ({ tasks: { items: [], truncated: false }, activity: { items: [], truncated: false }, dispatching: null, scheduler: { paused: false, autoDispatch: false }, context: {}, decisions: { items: [] }, eventSeq: 0 }),
    'paperclip.snapshot': () => ({ paperclip: null, tasks: [], agents: [{ id: 'user:local', name: 'You', role: 'board', title: 'Owner', model: null, adapter: null, source: 'local', status: 'active', reportsTo: null, lastActiveAt: null, error: null, pausable: false, capabilities: null }],
      projects: known.map(p => ({ id: p.id, name: p.name, status: 'in_progress', description: `Goal of ${p.name}`, source: 'local', repo: null, cwd: null, taskCount: 0, openCount: 0, paused: false, memory: null, org: null })),
      goals: [], runs: [], inbox: [], agentCounts: { active: 0, paused: 0, resumable: { paperclip: 0, local: 0, projects: {} } }, counts: { liveRuns: 0, inbox: 0, failedRuns: 0, openTasks: 0 }, fetchedAt: new Date().toISOString() }),
    'paperclip.dashboard': () => ({ days: [], runs: [], tasksByDay: [], activity: [], spend: { usd: null, pricedTurns: 0, unpricedTurns: 0, since: new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1)).toISOString(), source: 'ledger', tokens: 0 }, generatedAt: new Date().toISOString() }),
    'paperclip.badge': () => ({ connected: false, inbox: 0, liveRuns: 0, mail: 0, chatIds: [], company: null, orgs: {} }),
    'paperclip.ledger': () => ({ entries: [], chain: { ok: true, entries: 0, head: '0'.repeat(64), brokenAt: null } }),
    'paperclip.list': (input: { kind: string }) => ({ kind: input.kind, rows: [], note: '' }),
    'models.usage.project': (input: { projectId: string }) => ({ scope: 'project', id: input.projectId, rows: [], totals: zero, costUsd: null, unpricedTokens: 0, incrementalInput: false, updatedAt: null, tasks: [], chats: 0 }),
  };
  return { known, handlers };
}

async function fixture(t: Parameters<typeof skip>[0]) {
  const stub = runtimeStub();
  const w = await workspace(t, undefined, 'postgres', stub.handlers);
  const make = async (name: string, maxActive = 2) => {
    const projectId = await w.project(name);
    stub.known.push({ id: projectId, name });
    const { token, worker } = await w.createWorker(`${name.split(' ')[0]!.toLowerCase()}-runner-1`, [projectId], { maxActive, synthetic: true });
    const owner = { id: worker.serviceUserId };
    const add = (title: string, dependencies: string[] = []) => w.add(projectId, w.adminSession, title, owner, dependencies);
    const claim = async () => (await w.worker(token, 'worker.claimNext', { requestId: uuid() })).body.value as Claimed;
    const call = (command: string, input: object) => w.worker(token, command, { projectId, ...input });
    const accept = async (l: Claimed) => assert.equal((await call('worker.ack', { id: l.task.id, revision: l.revision, leaseId: l.leaseId, requestId: uuid() })).status, 200);
    const report = async (l: Claimed, costUsd: number) => { const r = await call('worker.usage', { id: l.task.id, revision: l.revision, leaseId: l.leaseId, requestId: uuid(), usage: usage(costUsd) }); assert.equal(r.status, 200, JSON.stringify(r.body)); };
    const finish = async (l: Claimed, costUsd: number, note: string) => {
      const r = await call('worker.complete', { id: l.task.id, revision: l.revision, leaseId: l.leaseId, requestId: uuid(), entries: [note], usage: usage(costUsd) });
      assert.equal(r.status, 200, JSON.stringify(r.body));
    };
    const expire = (id: string) => w.db.query(`UPDATE hosted_task_leases SET expires_at=clock_timestamp()-interval '1 second' WHERE task_id=$1`, [id]);
    return { projectId, token, worker, add, claim, accept, report, finish, expire };
  };
  return { w, make };
}


// Spec: MUS-SPEC-13-1272A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1272a)
test('a dismissed hosted Inbox row stays dismissed for that person across sessions, is restorable, and is not dismissed for anyone else', async t => {
  if (skip(t)) return;
  const { w, make } = await fixture(t);
  const s = await make('Quarterly close');
  const ticket = await s.add('Export general ledger');
  const lease = await s.claim(); await s.accept(lease); await s.finish(lease, 0.03, 'Update: general ledger exported.');
  const alice = await w.person('alice', 'member'), bob = await w.person('bob', 'member'), carol = await w.person('carol', 'member');
  await w.grant(s.projectId, alice, 'editor'); await w.grant(s.projectId, bob, 'editor');
  const rowsFor = async (session: Awaited<ReturnType<typeof w.session>>) => ((await w.call('paperclip.snapshot', {}, session) as WorkspaceSnapshot).inbox).filter(i => i.taskId === ticket.id);
  const aliceSession = await w.session('alice'), bobSession = await w.session('bob');

  const before = await rowsFor(aliceSession);
  assert.equal(before.length, 1, 'a ticket waiting for review is an Inbox row');
  const row = before[0]!;
  assert.equal(row.id, `task:${ticket.id}`);
  const counts = (await w.call('paperclip.snapshot', {}, aliceSession) as WorkspaceSnapshot).counts.inbox;

  assert.deepEqual(await w.call('paperclip.inbox.dismiss', { id: row.id, at: row.at }, aliceSession), { ok: true }, 'a member may dismiss their own row');
  assert.equal((await rowsFor(aliceSession)).length, 0);
  assert.equal((await w.call('paperclip.snapshot', {}, aliceSession) as WorkspaceSnapshot).counts.inbox, counts - 1, 'the count follows');
  assert.equal((await rowsFor(bobSession)).length, 1, 'Bob still has it');
  assert.equal((await rowsFor(w.adminSession)).length, 1, 'so does the administrator');

  // A new sign-in (a reconnect, another device) is the same person.
  const again = await w.session('alice');
  assert.equal((await rowsFor(again)).length, 0, 'still dismissed after signing in again');
  const list = await w.call('paperclip.inbox.dismissed', {}, again) as { items: { id: string; at: string }[] };
  assert.deepEqual(list.items.filter(i => i.id === row.id), [{ id: row.id, at: row.at }]);
  assert.equal((await w.call('paperclip.inbox.dismissed', {}, bobSession) as { items: unknown[] }).items.some(i => (i as { id: string }).id === row.id), false, 'it is not in Bob\'s list');

  // A person who cannot see the project cannot touch its rows.
  await assert.rejects(w.call('paperclip.inbox.dismiss', { id: row.id, at: row.at }, await w.session('carol')), /not found/i);
  assert.equal((await rowsFor(bobSession)).length, 1);

  await w.call('paperclip.inbox.restore', { id: row.id }, again);
  assert.equal((await rowsFor(again)).length, 1, 'restore brings it back');
  assert.equal((await w.call('paperclip.inbox.dismissed', {}, again) as { items: { id: string }[] }).items.some(i => i.id === row.id), false);
});

// Spec: MUS-SPEC-13-1272B (docs/spec/clauses/13-muster-server.md#mus-spec-13-1272b)
test('a dismissed row comes back when its ticket changes after the dismissal', () => {
  const dismissed = new Map([['task:1', '2026-12-01T10:00:00.000Z']]);
  assert.equal(stillHidden({ id: 'task:1', at: '2026-12-01T10:00:00.000Z' }, dismissed), true);
  assert.equal(stillHidden({ id: 'task:1', at: '2026-12-01T09:00:00.000Z' }, dismissed), true);
  assert.equal(stillHidden({ id: 'task:1', at: '2026-12-01T10:00:01.000Z' }, dismissed), false, 'a later change shows again');
  assert.equal(stillHidden({ id: 'task:2', at: '2026-12-01T10:00:00.000Z' }, dismissed), false);
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Snapshot } from '../../agent-app/src/shared/protocol.ts';
import { accessView, filterEvent } from '../src/access.ts';
import { AuditLog } from '../src/audit.ts';
import { classifyCommand, PolicyError } from '../src/policy.ts';
import { dispatch, type RpcContext } from '../src/rpc.ts';
import { SqliteServerStore } from '../src/store/sqlite.ts';
import type { OrgRole, UserRecord } from '../src/store/types.ts';

/** Round 2 of the RBAC audit (handoff 1222, item 6): ids that name something through another object, a person's own handles, and access that changes while a request runs. */
const denied = (p: Promise<unknown>, status = 403) => assert.rejects(p, (e: PolicyError) => e instanceof PolicyError && e.status === status);
const user = (role: OrgRole, id: string = role): UserRecord => ({ id, username: id, displayName: id, email: null, passwordHash: null, role, status: 'active', authProvider: 'local', createdAt: '', updatedAt: '', lastLoginAt: null });
const chat = (id: string, extra: Record<string, unknown> = {}) => ({ id, title: id, pinned: false, archived: false, draft: '', status: 'idle', updatedAt: '', ...extra }) as unknown as Snapshot['chats'][number];
const snapshot: Snapshot = {
  version: 1,
  folders: [{ id: 'f-shared', path: '/srv/a', name: 'a' }, { id: 'f-secret', path: '/srv/b', name: 'b' }, { id: 'f-own', path: '/srv/c', name: 'c' }],
  projects: [{ id: 'p-shared', name: 'Shared', goal: '', folderIds: ['f-shared'] }, { id: 'p-secret', name: 'Secret', goal: '', folderIds: ['f-secret'] }],
  chats: [chat('c-shared', { projectId: 'p-shared' }), chat('c-secret', { projectId: 'p-secret' }), chat('c-mine', { folderId: 'f-own' })],
} as Snapshot;
const baselines: Record<string, Record<string, unknown>> = {
  'r-shared': { runId: 'r-shared', chatId: 'c-shared', folderId: 'f-shared', treeSha: 'a', at: '', reason: null },
  'r-secret': { runId: 'r-secret', chatId: 'c-secret', folderId: 'f-secret', treeSha: 'b', at: '', reason: null },
  'r-mine': { runId: 'r-mine', chatId: 'c-mine', folderId: 'f-own', treeSha: 'c', at: '', reason: null },
  'r-gone': { runId: 'r-gone', chatId: 'c-deleted', folderId: 'f-shared', treeSha: 'd', at: '', reason: null },
};
const ids = { admin: 'a', member: 'm', peer: 'p', viewer: 'v' };

async function server(t: { after(fn: () => void): void }, answer: (name: string, input: any) => unknown | Promise<unknown> = () => ({}), options: { version?: { n: number } } = {}) {
  const store = new SqliteServerStore(':memory:');
  t.after(() => store.close());
  const who: Record<string, UserRecord> = { admin: user('admin', ids.admin), member: user('member', ids.member), peer: user('member', ids.peer), viewer: user('viewer', ids.viewer) };
  for (const u of Object.values(who)) await store.createUser(u);
  for (const [userId, projectId, role] of [[ids.member, 'p-shared', 'editor'], [ids.viewer, 'p-shared', 'viewer']] as const)
    await store.setProjectAccess({ projectId, userId, role, memberId: null, grantedBy: ids.admin, createdAt: '' });
  await store.setChatOwner('c-mine', ids.member, '');
  const calls: Array<{ name: string; input: any }> = [];
  const runtime = { running: true, snapshot: async () => snapshot, cachedSnapshot: () => snapshot,
    invoke: async (name: string, input: any) => { calls.push({ name, input }); return answer(name, input); } };
  const version = options.version ?? { n: 0 };
  const ctx = { store, runtime, audit: new AuditLog(store), bumpAccess() { version.n++; }, accessVersion: () => version.n } as unknown as RpcContext;
  const call = (who_: keyof typeof who, name: string, input: unknown = {}, principal: Record<string, unknown> = {}) =>
    dispatch(ctx, { user: who[who_]!, via: 'session', ...principal } as never, name, input) as Promise<any>;
  return { call, calls, store, ctx, who };
}
const reviewAnswer = (name: string, input: any) => {
  if (name === 'review.baselines') return input.runId ? (baselines[input.runId] ? [baselines[input.runId]] : []) : Object.values(baselines).filter(b => b.chatId === input.chatId);
  if (name === 'review.marks') return { kept: [], undone: [] };
  if (name === 'review.keep') return { kept: [input.path], undone: [] };
  return {};
};

// Spec: MUS-SPEC-13-1232A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1232a)
test('a run id is resolved to its chat on the server: another person\'s run, an unknown run and an orphaned run are refused, and nothing reaches the runtime', async t => {
  const { call, calls } = await server(t, reviewAnswer);
  const before = () => calls.filter(c => /^review\.(keep|marks|changes|fileDiff|undoHunk|undoFile)$/.test(c.name)).length;
  for (const runId of ['r-secret', 'r-unknown', 'r-gone']) {
    await denied(call('member', 'review.keep', { runId, path: 'a.ts', hunkIds: ['h1'] }));
    await denied(call('member', 'review.marks', { runId }));
    await denied(call('peer', 'review.marks', { runId: 'r-shared' }));
  }
  const baseline = { runId: 'r-secret' };
  for (const name of ['review.changes', 'review.fileDiff', 'review.undoHunk', 'review.undoFile'])
    await denied(call('member', name, { folderId: 'f-shared', baseline, path: 'a.ts', hunkId: 'h1', expectedAfterHash: 'x' }));
  assert.equal(before(), 0, 'a refused call never reached the runtime');
  // A run that is not enumerable by run id alone is not a way around it.
  await denied(call('member', 'review.baselines', { runId: 'r-secret' }));
  await call('member', 'review.baselines', { chatId: 'c-shared', runId: 'r-secret' });
  assert.deepEqual(calls.filter(c => c.name === 'review.baselines').at(-1)!.input, { chatId: 'c-shared' }, 'a run id sent beside a chat id is dropped');
  // The member's own runs, and a project run they may edit, work. A viewer reads marks but cannot keep.
  assert.deepEqual((await call('member', 'review.keep', { runId: 'r-mine', path: 'a.ts', hunkIds: ['h1'] })).kept, ['a.ts']);
  assert.deepEqual((await call('member', 'review.keep', { runId: 'r-shared', path: 'a.ts', hunkIds: ['h1'] })).kept, ['a.ts']);
  await call('member', 'review.changes', { folderId: 'f-shared', baseline: { runId: 'r-shared' } });
  await call('viewer', 'review.marks', { runId: 'r-shared' });
  await denied(call('viewer', 'review.keep', { runId: 'r-shared', path: 'a.ts', hunkIds: ['h1'] }));
  await denied(call('viewer', 'review.marks', { runId: 'r-mine' }));
  // An administrator sees every run, including one whose chat is gone.
  await call('admin', 'review.marks', { runId: 'r-secret' });
  await call('admin', 'review.keep', { runId: 'r-gone', path: 'a.ts', hunkIds: ['h1'] });
});

// Spec: MUS-SPEC-13-1232B (docs/spec/clauses/13-muster-server.md#mus-spec-13-1232b)
test('request ids, preview ids and their events belong to the person who made them: a foreign id finds nothing, and nested chat or folder ids are checked', async t => {
  const { call, calls } = await server(t, (name, input) => name.startsWith('office.live') ? { id: input.id, state: 'ready', pages: [] } : name === 'files.searchContent' ? { matches: [], truncated: false } : {});
  const seen = (name: string) => calls.filter(c => c.name === name).map(c => c.input);
  // The same client-chosen id from two people reaches the runtime as two different ids.
  await call('member', 'files.searchContent', { folderId: 'f-shared', query: 'x', requestId: 'req-1' });
  await call('peer', 'files.searchContent', { folderId: 'f-shared', query: 'x', requestId: 'req-1' }).catch(() => undefined);
  await call('admin', 'files.searchContent', { folderId: 'f-shared', query: 'x', requestId: 'req-1' });
  const requestIds = seen('files.searchContent').map(i => i.requestId);
  assert.equal(new Set(requestIds).size, requestIds.length, 'one runtime id per person');
  assert.ok(requestIds.every(id => id !== 'req-1' && id.endsWith('req-1')), 'the client id is still recognisable');
  await call('member', 'files.searchContent.cancel', { requestId: 'req-1' });
  await call('peer', 'files.searchContent.cancel', { requestId: 'req-1' });
  const [cancelMember, cancelPeer] = seen('files.searchContent.cancel').map(i => i.requestId);
  assert.equal(cancelMember, requestIds[0], 'a person cancels their own search');
  assert.notEqual(cancelPeer, requestIds[0], 'another person\'s cancel does not name it');
  // Office live previews: the id is per person, the answer shows the client its own id back, and the source must be one the person may open.
  const own = await call('member', 'office.live.watch', { id: 'view-1', source: { kind: 'render', chatId: 'c-shared', path: 'a.pptx', pages: [] } });
  assert.equal(own.id, 'view-1');
  const runtimeId = seen('office.live.watch')[0].id as string;
  assert.notEqual(runtimeId, 'view-1');
  await call('peer', 'office.live.pages', { id: 'view-1' }).catch(() => undefined);
  await call('peer', 'office.live.unwatch', { id: 'view-1' }).catch(() => undefined);
  assert.ok(seen('office.live.pages').every(i => i.id !== runtimeId) && seen('office.live.unwatch').every(i => i.id !== runtimeId), 'another person\'s pages and unwatch never name this preview');
  await call('member', 'office.live.pages', { id: 'view-1' });
  assert.equal(seen('office.live.pages').at(-1).id, runtimeId);
  const n = calls.length;
  await denied(call('member', 'office.live.watch', { id: 'v2', source: { kind: 'render', chatId: 'c-secret', path: 'a.pptx', pages: [] } }));
  await denied(call('member', 'office.live.watch', { id: 'v3', source: { kind: 'file', folderId: 'f-secret', path: 'a.xlsx' } }));
  await denied(call('peer', 'office.live.watch', { id: 'v4', source: { kind: 'render', chatId: 'c-shared', path: 'a.pptx', pages: [] } }));
  assert.equal(calls.length, n, 'refused before the runtime');
  await call('member', 'office.live.watch', { id: 'v5', source: { kind: 'file', folderId: 'f-shared', path: 'a.xlsx' } });
  // Events: only the person who watches receives a preview's change, under the id they chose.
  const view = (role: OrgRole, id: string) => accessView(user(role, id), [], new Map());
  const event = { type: 'officeLiveChanged', id: runtimeId, state: 'ready', pages: [] };
  const member = filterEvent(view('member', ids.member), event as never, snapshot) as unknown as { id: string };
  assert.equal(member.id, 'view-1');
  assert.equal(filterEvent(view('member', ids.peer), event as never, snapshot), null);
  assert.equal(filterEvent(view('admin', ids.admin), event as never, snapshot), null, 'not even an administrator is sent another person\'s preview');
  assert.equal(filterEvent(view('member', ids.member), { ...event, id: 'view-1' } as never, snapshot), null, 'an id nobody namespaced reaches no one');
});

// Spec: MUS-SPEC-13-1232C (docs/spec/clauses/13-muster-server.md#mus-spec-13-1232c)
test('server-wide connection outputs and the host\'s devices are administrator-only, and their events too', async t => {
  const { call, calls } = await server(t);
  for (const name of ['paperclip.output.preview', 'paperclip.attachment.image', 'paperclip.output.fetch', 'devices.list', 'devices.open', 'devices.boot', 'devices.installHelper', 'devices.installApk', 'devices.sessions', 'devices.screenshot']) {
    assert.equal(classifyCommand(name), 'host', name);
    await denied(call('member', name, { path: '/x', src: '/api/attachments/00000000-0000-0000-0000-000000000000/content', id: 'x', projectId: 'p-shared' }));
    await denied(call('viewer', name, {}));
  }
  assert.equal(calls.length, 0);
  await call('admin', 'paperclip.output.preview', { path: '/x' });
  await call('admin', 'devices.list', {});
  const member = accessView(user('member', ids.member), [], new Map()), admin = accessView(user('admin', ids.admin), [], new Map());
  for (const type of ['deviceSessions', 'deviceList', 'deviceSetup']) {
    assert.equal(filterEvent(member, { type } as never, snapshot), null, type);
    assert.ok(filterEvent(admin, { type } as never, snapshot), type);
  }
});

// Spec: MUS-SPEC-13-1232D (docs/spec/clauses/13-muster-server.md#mus-spec-13-1232d)
test('access that ends or narrows while a request is running withholds its answer: revoked, signed out, downgraded or unshared', async t => {
  const gate: { release?: () => void; started?: () => void } = {};
  const answer = (name: string) => name === 'chat.timeline' ? new Promise(resolve => { gate.release = () => resolve({ items: [{ text: 'secret reply' }] }); gate.started?.(); }) : {};
  const flight = async (srv: Awaited<ReturnType<typeof server>>, who: 'member' | 'admin', principal: Record<string, unknown>, change: () => Promise<unknown>, input = { id: 'c-shared' }) => {
    const started = new Promise<void>(r => { gate.started = r; });
    const pending = srv.call(who, 'chat.timeline', input, principal);
    const settled = pending.then(v => ({ v }), e => ({ e }));
    await started;
    await change();
    gate.release!();
    return settled;
  };
  // Revoked while the runtime works: 401, no data.
  let srv = await server(t, answer);
  let r = await flight(srv, 'member', {}, () => srv.store.updateUser(ids.member, { status: 'revoked' } as never)) as { v?: unknown; e?: PolicyError };
  assert.equal(r.v, undefined); assert.equal(r.e?.status, 401);
  // Role downgraded (admin to member) and the chat is not the member's: 403.
  srv = await server(t, answer);
  r = await flight(srv, 'admin', {}, () => srv.store.updateUser(ids.admin, { role: 'member' } as never), { id: 'c-secret' }) as typeof r;
  assert.equal(r.v, undefined); assert.equal(r.e?.status, 403);
  // Project access removed while it runs: 403.
  srv = await server(t, answer);
  r = await flight(srv, 'member', {}, async () => { await srv.store.removeProjectAccess('p-shared', ids.member); srv.ctx.bumpAccess(); }) as typeof r;
  assert.equal(r.v, undefined); assert.equal(r.e?.status, 403);
  // Session revoked while it runs: 401.
  srv = await server(t, answer);
  await srv.store.createSession({ idHash: 'sess-1', userId: ids.member, csrf: 'c', createdAt: '2026-01-01T00:00:00.000Z', expiresAt: '2099-01-01T00:00:00.000Z', lastSeenAt: '2026-01-01T00:00:00.000Z', userAgent: null, ip: null, revokedAt: null });
  const session = { idHash: 'sess-1', userId: ids.member };
  r = await flight(srv, 'member', { session }, () => srv.store.revokeSession('sess-1', '2026-01-02T00:00:00.000Z')) as typeof r;
  assert.equal(r.v, undefined); assert.equal(r.e?.status, 401);
  // Nothing changes: the person gets their answer.
  srv = await server(t, answer);
  r = await flight(srv, 'member', {}, async () => undefined) as typeof r;
  assert.deepEqual(r.v, { items: [{ text: 'secret reply' }] });
});

// Spec: MUS-SPEC-13-1232E (docs/spec/clauses/13-muster-server.md#mus-spec-13-1232e)
test('a deleted workspace takes its grants with it, so a workspace restored under the same id does not bring a former member back', async t => {
  let deleted = false;
  const srv = await server(t, name => name === 'project.delete' ? { deleted } : name === 'project.restore' ? { restored: true } : {});
  await srv.call('member', 'chat.timeline', { id: 'c-shared' });
  // A failed delete changes nothing.
  await srv.call('admin', 'project.delete', { id: 'p-shared' });
  assert.equal((await srv.store.projectAccessList('p-shared')).length, 2);
  deleted = true;
  await srv.call('admin', 'project.delete', { id: 'p-shared' });
  assert.deepEqual(await srv.store.projectAccessList('p-shared'), []);
  // The same id comes back (restored from a backup or created again).
  await denied(srv.call('member', 'chat.timeline', { id: 'c-shared' }));
  await denied(srv.call('viewer', 'chat.timeline', { id: 'c-shared' }));
  await denied(srv.call('member', 'project.tasks.list', { projectId: 'p-shared' }));
  // Archiving and restoring a workspace keeps the people who are still on it; a member removed earlier stays out.
  const other = await server(t, () => ({ ok: true }));
  await other.call('admin', 'project.archive', { id: 'p-shared' });
  await other.call('admin', 'project.restore', { id: 'p-shared' });
  await other.call('member', 'chat.timeline', { id: 'c-shared' });
  await other.store.removeProjectAccess('p-shared', ids.member); other.ctx.bumpAccess();
  await other.call('admin', 'project.archive', { id: 'p-shared' });
  await other.call('admin', 'project.restore', { id: 'p-shared' });
  await denied(other.call('member', 'chat.timeline', { id: 'c-shared' }));
});

// Spec: MUS-SPEC-13-1232F (docs/spec/clauses/13-muster-server.md#mus-spec-13-1232f)
test('the same client signing in as two people in turn never gets the first person\'s handles, previews or file links', async t => {
  const handle = 'h-' + 'x'.repeat(24);
  const { call, calls } = await server(t, name => name === 'artifacts.authorize' ? { handle, path: 'a.txt', name: 'a.txt', size: 1 } : name === 'artifacts.read' ? { handle, path: 'a.txt', name: 'a.txt', size: 1, truncated: false, binary: false, text: 'private body' } : name.startsWith('office.live') ? { id: 'x' } : {});
  // Person A (a member) opens a file link in their chat.
  await call('member', 'artifacts.authorize', { chatId: 'c-shared', path: 'a.txt' });
  assert.equal((await call('member', 'artifacts.read', { handle })).text, 'private body');
  // The same connection now carries person B: the link is not theirs, whatever their project access.
  await denied(call('viewer', 'artifacts.read', { handle }));
  await denied(call('peer', 'artifacts.read', { handle }));
  await denied(call('peer', 'artifacts.read', { handle: 'never-issued' }));
  // An administrator may open any link.
  const reads = calls.filter(c => c.name === 'artifacts.read').length;
  await call('admin', 'artifacts.read', { handle });
  assert.equal(calls.filter(c => c.name === 'artifacts.read').length, reads + 1);
});
// Spec: MUS-SPEC-13-1232G (docs/spec/clauses/13-muster-server.md#mus-spec-13-1232g)
test('exports, delegated task reads and file links of another project are refused for a member, and a file link stops working when the chat leaves their access', async t => {
  const handle = 'h-' + 'y'.repeat(24);
  const srv = await server(t, name => name === 'artifacts.authorize' ? { handle } : name === 'artifacts.read' ? { handle, text: 'body' } : { ok: true });
  for (const [name, input] of [['chat.export', { id: 'c-secret', format: 'json' }], ['project.export', { projectId: 'p-secret' }], ['delegation.children', { chatId: 'c-secret' }], ['delegation.stopChildren', { chatId: 'c-secret' }],
    ['subagents.transcript', { chatId: 'c-secret', threadId: 't' }], ['subagents.control', { chatId: 'c-secret', threadId: 't', action: 'stop' }], ['artifacts.authorize', { chatId: 'c-secret', path: 'a.txt' }],
    ['sandbox.changes', { chatId: 'c-secret' }], ['sandbox.fileDiff', { chatId: 'c-secret', path: 'a' }]] as const) {
    await denied(srv.call('member', name, input));
    await srv.call('admin', name, input);
  }
  for (const name of ['memory.export', 'settings.export']) await denied(srv.call('member', name, { parts: [] }));
  await srv.call('member', 'chat.export', { id: 'c-shared', format: 'json' });
  await srv.call('member', 'artifacts.authorize', { chatId: 'c-shared', path: 'a.txt' });
  await srv.call('member', 'artifacts.read', { handle });
  await srv.store.removeProjectAccess('p-shared', ids.member); srv.ctx.bumpAccess();
  await denied(srv.call('member', 'artifacts.read', { handle }));
});

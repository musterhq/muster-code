import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { COMMAND_NAMES } from '../../agent-app/src/main/commands.ts';
import type { Snapshot } from '../../agent-app/src/shared/protocol.ts';
import { accessView, authorizeResource, filterEvent, filterOutput } from '../src/access.ts';
import { AuditLog } from '../src/audit.ts';
import { authorizeCommand, classifyCommand, PolicyError, type CommandClass } from '../src/policy.ts';
import { dispatch, type RpcContext } from '../src/rpc.ts';
import { SqliteServerStore } from '../src/store/sqlite.ts';
import type { OrgRole, UserRecord } from '../src/store/types.ts';

const ROLES: OrgRole[] = ['viewer', 'member', 'admin', 'owner'];
const RANK: Record<OrgRole, number> = { viewer: 1, member: 2, admin: 3, owner: 4 };
const denied = (fn: () => unknown, code = 'forbidden') => assert.throws(fn, (e: PolicyError) => e instanceof PolicyError && e.code === code);
const deniedAsync = (p: Promise<unknown>) => assert.rejects(p, (e: PolicyError) => e instanceof PolicyError && e.status === 403);

// Spec: MUS-SPEC-13-1223A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1223a)
test('every runtime command has a pinned class, and the role matrix follows the class for all four roles', () => {
  const pinned = JSON.parse(readFileSync(new URL('./fixtures/command-classes.json', import.meta.url), 'utf8')) as Record<string, CommandClass>;
  const actual: Record<string, CommandClass> = {};
  for (const name of COMMAND_NAMES) actual[name] = classifyCommand(name) as CommandClass;
  // A new command is `write` (member level) unless it is classified on purpose: adding one must change this manifest in the same commit.
  assert.deepEqual(Object.keys(actual).sort(), Object.keys(pinned).sort(), 'commands were added or removed: classify them, then regenerate the manifest');
  const moved = Object.keys(actual).filter(name => actual[name] !== pinned[name]).map(name => `${name}: ${pinned[name]} -> ${actual[name]}`);
  assert.deepEqual(moved, []);
  assert.ok(COMMAND_NAMES.length > 700, 'the enumeration is the whole runtime command map');
  for (const name of COMMAND_NAMES) {
    const cls = actual[name]!;
    for (const role of ROLES) {
      if (cls === 'desktop') { denied(() => authorizeCommand(name, role), 'desktop-only'); continue; }
      const min = cls === 'read' ? 1 : cls === 'write' ? 2 : 3;
      if (RANK[role] >= min) assert.equal(authorizeCommand(name, role), cls, `${role} ${name}`);
      else denied(() => authorizeCommand(name, role));
    }
  }
});

// Spec: MUS-SPEC-13-1223B (docs/spec/clauses/13-muster-server.md#mus-spec-13-1223b)
test('commands that change server-wide connections, credentials or tools are administrator-only, never plain member writes', () => {
  const adminOnly = COMMAND_NAMES.filter(name => /^(remote\.|forge\.|checkout\.|orgs\.)/.test(name) || [
    'office.runtime.download', 'office.runtime.remove', 'office.libraries.remove', 'dictation.config.set', 'models.policy.setContextWindow',
    'files.external.inspect', 'paperclip.inbox.dismiss', 'paperclip.inbox.restore', 'paperclip.import.restore',
  ].includes(name));
  assert.ok(adminOnly.length >= 40, `expected the remote, forge, checkout and org families, found ${adminOnly.length}`);
  for (const name of adminOnly) {
    assert.equal(classifyCommand(name), 'host', name);
    for (const role of ['viewer', 'member'] as const) denied(() => authorizeCommand(name, role));
    authorizeCommand(name, 'admin');
  }
});

const user = (role: OrgRole, id: string = role): UserRecord => ({ id, username: id, displayName: id, email: null, passwordHash: null, role, status: 'active', authProvider: 'local', createdAt: '', updatedAt: '', lastLoginAt: null });
const chat = (id: string, extra: Record<string, unknown> = {}) => ({ id, title: id, pinned: false, archived: false, draft: '', status: 'idle', updatedAt: '', ...extra }) as unknown as Snapshot['chats'][number];
const request = (itemId: string, kind: 'approval' | 'question', sourceLabel: string) => ({ itemId, kind, createdAt: '', sourceLabel });
const snapshot: Snapshot = {
  version: 1,
  folders: [{ id: 'f-shared', path: '/srv/a', name: 'a' }, { id: 'f-secret', path: '/srv/b', name: 'b' }, { id: 'f-own', path: '/srv/c', name: 'c' }],
  projects: [{ id: 'p-shared', name: 'Shared', goal: '', folderIds: ['f-shared'] }, { id: 'p-view', name: 'Viewed', goal: '', folderIds: [] }, { id: 'p-secret', name: 'Secret', goal: '', folderIds: ['f-secret'] }],
  chats: [chat('c-shared', { projectId: 'p-shared' }), chat('c-view', { projectId: 'p-view' }), chat('c-secret', { projectId: 'p-secret' }), chat('c-mine', { folderId: 'f-own' }), chat('c-other')],
  attention: { totalRequests: 3, chats: [
    { chatId: 'c-secret', chatTitle: 's', approvalCount: 0, questionCount: 1, requests: [request('secret-secret', 'question', 'Secret request')] },
    { chatId: 'c-shared', chatTitle: 'x', approvalCount: 0, questionCount: 1, requests: [request('secret-shared', 'question', 'Secret request')] },
  ] },
} as Snapshot;
const grants = [{ projectId: 'p-shared', role: 'editor' as const }, { projectId: 'p-view', role: 'viewer' as const }];
const owners = new Map([['c-mine', 'member'], ['c-other', 'someone']]);
const memberView = () => accessView(user('member'), grants, owners);
const cls = (name: string) => classifyCommand(name) as CommandClass;

// Spec: MUS-SPEC-13-1223C (docs/spec/clauses/13-muster-server.md#mus-spec-13-1223c)
test('resource ids under any field name are checked: another project or person is refused, the member\'s own is allowed', () => {
  const v = memberView();
  const must = (name: string, input: unknown) => denied(() => authorizeResource(v, name, cls(name), input, snapshot), 'forbidden');
  const may = (name: string, input: unknown) => authorizeResource(v, name, cls(name), input, snapshot);
  // A side chat is a chat about a parent chat: the parent is a chat id under a different name.
  must('artifacts.sideChat.create', { parentChatId: 'c-secret', binding: { kind: 'file', folderId: 'f-shared', path: 'a.ts' } });
  must('artifacts.sideChat.create', { parentChatId: 'c-shared', binding: { kind: 'file', folderId: 'f-secret', path: 'a.ts' } });
  may('artifacts.sideChat.create', { parentChatId: 'c-shared', binding: { kind: 'file', folderId: 'f-shared', path: 'a.ts' } });
  // A secret request is answered by id; the id belongs to a chat the person must be able to write.
  must('secret.answer', { id: 'secret-secret', value: 'x' });
  must('secret.decline', { id: 'secret-secret' });
  must('secret.forget', { id: 'unknown-request' });
  may('secret.answer', { id: 'secret-shared', value: 'x' });
  // Any `...ChatId` field is a chat reference, whatever the command calls it.
  must('compare.start', { chatId: 'c-shared', sourceChatId: 'c-secret', text: 't', requestId: 'r', targets: [] });
  must('stashes.restore', { id: 's1', chatId: 'c-secret' });
  must('mailbox.ack', { messageId: 'm1', chatId: 'c-secret' });
  must('chat.update', { id: 'c-shared', winnerChatId: 'c-other' });
  // Mail is delivered into the chat or project it is addressed to: that needs write access there.
  must('mailbox.send', { to: { kind: 'chat', id: 'c-secret' }, body: 'x' });
  must('mailbox.send', { to: { kind: 'agent', id: 'a1', projectId: 'p-secret' }, body: 'x' });
  must('mailbox.send', { to: { kind: 'project', id: 'p-view' }, body: 'x' });
  may('mailbox.send', { to: { kind: 'chat', id: 'c-shared' }, body: 'x' });
  may('mailbox.send', { to: { kind: 'user', id: 'someone' }, body: 'x' });
  // Chat links (#1331): reading needs sight of the chat, changing them needs write access, and the old-link import checks every chat it names.
  must('chat.links.list', { chatId: 'c-secret' });
  may('chat.links.list', { chatId: 'c-view' });
  must('chat.links.add', { chatId: 'c-view', url: 'https://github.com/acme/widgets/pull/1' });
  may('chat.links.add', { chatId: 'c-shared', url: 'https://github.com/acme/widgets/pull/1' });
  must('chat.links.remove', { chatId: 'c-secret', target: { kind: 'pr', host: 'github.com', repo: 'acme/widgets', number: 1 } });
  must('chat.links.migrate', { entries: [{ chatId: 'c-shared', url: 'https://github.com/acme/widgets/pull/1' }, { chatId: 'c-secret', url: 'https://github.com/acme/widgets/pull/2' }] });
  may('chat.links.migrate', { entries: [{ chatId: 'c-shared', url: 'https://github.com/acme/widgets/pull/1' }] });
  const linked = ['c-shared', 'c-secret', 'c-other'].map(chatId => ({ chatId, title: chatId, source: 'user', addedAt: '' }));
  assert.deepEqual((filterOutput(v, 'chat.links.byTarget', linked, snapshot) as Array<{ chatId: string }>).map(c => c.chatId), ['c-shared'], 'the reverse lookup names only chats this person can see');
  assert.equal(filterEvent(v, { type: 'chatLinksChanged', chatId: 'c-secret', links: [] }, snapshot), null, 'link changes of a hidden chat are not sent');
  // Existing field names keep working.
  must('chat.timeline', { id: 'c-secret' });
  must('chat.send', { id: 'c-view', text: 't', requestId: 'r' });
  must('review.baselines', { chatId: 'c-secret' });
  must('files.read', { folderId: 'f-secret', path: 'x' });
  must('project.tasks.list', { projectId: 'p-secret' });
  may('chat.timeline', { id: 'c-view' });
  may('chat.send', { id: 'c-mine', text: 't', requestId: 'r' });
});

const ids = { admin: 'a', member: 'm', peer: 'p', viewer: 'v' };
async function server(t: { after(fn: () => void): void }, answers: Record<string, unknown>) {
  const store = new SqliteServerStore(':memory:');
  t.after(() => store.close());
  const who: Record<string, UserRecord> = { admin: user('admin', ids.admin), member: user('member', ids.member), peer: user('member', ids.peer), viewer: user('viewer', ids.viewer) };
  for (const u of Object.values(who)) await store.createUser(u);
  await store.setProjectAccess({ projectId: 'p-shared', userId: ids.member, role: 'editor', memberId: null, grantedBy: ids.admin, createdAt: '' });
  await store.setProjectAccess({ projectId: 'p-view', userId: ids.member, role: 'viewer', memberId: null, grantedBy: ids.admin, createdAt: '' });
  await store.setProjectAccess({ projectId: 'p-shared', userId: ids.viewer, role: 'viewer', memberId: null, grantedBy: ids.admin, createdAt: '' });
  await store.setChatOwner('c-mine', ids.member, '');
  await store.setChatOwner('c-other', 'someone', '');
  const calls: Array<{ name: string; input: unknown }> = [];
  const runtime = { running: true, snapshot: async () => snapshot, cachedSnapshot: () => snapshot,
    invoke: async (name: string, input: unknown) => { calls.push({ name, input }); return name in answers ? answers[name] : {}; } };
  const ctx = { store, runtime, audit: new AuditLog(store), bumpAccess() {} } as unknown as RpcContext;
  const call = (who_: keyof typeof who, name: string, input: unknown = {}) => dispatch(ctx, { user: who[who_]!, via: 'session' }, name, input) as Promise<any>;
  return { call, calls, store };
}

const canvases = [
  { id: 'cv-secret-chat', chatId: 'c-secret', title: 'secret plan', size: 1 }, { id: 'cv-shared-chat', chatId: 'c-shared', title: 'shared plan', size: 1 },
  { id: 'cv-view-chat', chatId: 'c-view', title: 'viewed plan', size: 1 }, { id: 'cv-secret-folder', folderId: 'f-secret', title: 'secret folder', size: 1 },
  { id: 'cv-shared-folder', folderId: 'f-shared', title: 'shared folder', size: 1 }, { id: 'cv-orphan', title: 'nobody', size: 1 }, { id: 'cv-mine', chatId: 'c-mine', title: 'mine', size: 1 },
];
const comparisons = [{ id: 'cmp-secret', folderId: 'f-secret', sourceChatId: 'c-secret', runs: [] }, { id: 'cmp-shared', folderId: 'f-shared', sourceChatId: 'c-shared', runs: [] }];
const stashes = [{ id: 'st-secret', name: 'secret', text: 'p', chatId: 'c-secret' }, { id: 'st-shared', name: 'shared', text: 'p', chatId: 'c-shared' }, { id: 'st-loose', name: 'loose', text: 'p' }];
const goals = [{ chatId: 'c-secret', text: 'secret goal' }, { chatId: 'c-shared', text: 'shared goal' }, { chatId: 'c-other', text: 'someone else' }, { chatId: 'c-mine', text: 'my goal' }];
const sideChats = { sideChats: [{ chatId: 'sc-1', parentChatId: 'c-secret', label: 'x' }, { chatId: 'sc-2', parentChatId: 'c-shared', label: 'y' }] };
const mail = (id: string, projectId: string | null) => ({ id, seq: 1, projectId, body: `mail ${id}` });
const mailbox = { messages: [mail('mb-secret', 'p-secret'), mail('mb-shared', 'p-shared'), mail('mb-none', null)], unacked: 3, pending: 0 };
const answers: Record<string, unknown> = {
  'artifacts.canvas.list': { canvases }, 'compare.list': comparisons, 'stashes.list': { stashes }, 'goals.list': goals, 'artifacts.sideChat.list': sideChats, 'mailbox.list': mailbox,
  'mailbox.get': mail('mb-secret', 'p-secret'),
  'ci.repair.list': [{ id: 'ci-secret', folderId: 'f-secret', number: 1 }, { id: 'ci-shared', folderId: 'f-shared', number: 2 }],
};

// Spec: MUS-SPEC-13-1223D (docs/spec/clauses/13-muster-server.md#mus-spec-13-1223d)
test('list commands return only what the person may see', async t => {
  const { call } = await server(t, answers);
  assert.deepEqual((await call('member', 'artifacts.canvas.list')).canvases.map((c: { id: string }) => c.id), ['cv-shared-chat', 'cv-view-chat', 'cv-shared-folder', 'cv-mine']);
  assert.deepEqual((await call('member', 'compare.list')).map((c: { id: string }) => c.id), ['cmp-shared']);
  assert.deepEqual((await call('member', 'stashes.list')).stashes.map((s: { id: string }) => s.id), ['st-shared']);
  assert.deepEqual((await call('member', 'goals.list')).map((g: { chatId: string }) => g.chatId), ['c-shared', 'c-mine']);
  assert.deepEqual((await call('member', 'artifacts.sideChat.list')).sideChats.map((s: { chatId: string }) => s.chatId), ['sc-2']);
  assert.deepEqual((await call('member', 'mailbox.list')).messages.map((m: { id: string }) => m.id), ['mb-shared']);
  assert.deepEqual((await call('member', 'ci.repair.list')).map((c: { id: string }) => c.id), ['ci-shared']);
  // Administrators keep the whole picture.
  assert.equal((await call('admin', 'artifacts.canvas.list')).canvases.length, canvases.length);
  assert.equal((await call('admin', 'goals.list')).length, goals.length);
  assert.equal((await call('admin', 'stashes.list')).stashes.length, stashes.length);
});

// Spec: MUS-SPEC-13-1223E (docs/spec/clauses/13-muster-server.md#mus-spec-13-1223e)
test('commands that name a canvas, comparison, stash, message or repair by id resolve its owner and refuse when it is not the person\'s', async t => {
  const { call, calls } = await server(t, answers);
  for (const id of ['cv-secret-chat', 'cv-secret-folder', 'cv-orphan', 'cv-unknown']) {
    for (const name of ['artifacts.canvas.get', 'artifacts.canvas.versions', 'artifacts.canvas.version', 'artifacts.canvas.update', 'artifacts.canvas.restore', 'artifacts.canvas.delete'])
      await deniedAsync(call('member', name, { id, version: 1, content: 'x' }));
  }
  const before = calls.length;
  await call('member', 'artifacts.canvas.get', { id: 'cv-shared-chat' });
  await call('member', 'artifacts.canvas.update', { id: 'cv-shared-chat', content: 'x' });
  await call('member', 'artifacts.canvas.get', { id: 'cv-mine' });
  assert.ok(calls.length > before);
  // A viewer of a project may read its canvas but not change it.
  await call('member', 'artifacts.canvas.get', { id: 'cv-view-chat' });
  await deniedAsync(call('member', 'artifacts.canvas.update', { id: 'cv-view-chat', content: 'x' }));
  await deniedAsync(call('member', 'artifacts.canvas.delete', { id: 'cv-view-chat' }));
  await call('admin', 'artifacts.canvas.get', { id: 'cv-secret-chat' });
  for (const name of ['compare.get', 'compare.fileDiff']) await deniedAsync(call('member', name, { id: 'cmp-secret', path: 'x' }));
  await call('member', 'compare.get', { id: 'cmp-shared' });
  for (const name of ['stashes.rename', 'stashes.delete']) { await deniedAsync(call('member', name, { id: 'st-secret', name: 'n' })); await deniedAsync(call('member', name, { id: 'st-loose', name: 'n' })); }
  await call('member', 'stashes.delete', { id: 'st-shared' });
  await deniedAsync(call('member', 'mailbox.get', { id: 'mb-secret' }));
  await deniedAsync(call('member', 'mailbox.reply', { messageId: 'mb-secret', body: 'x' }));
  await deniedAsync(call('member', 'ci.repair.stop', { id: 'ci-secret' }));
  await call('member', 'ci.repair.stop', { id: 'ci-shared' });
});

// Spec: MUS-SPEC-13-1223F (docs/spec/clauses/13-muster-server.md#mus-spec-13-1223f)
test('a viewer, a member and a revoked person are each held to their own access on the same request', async t => {
  const { call, store } = await server(t, answers);
  await deniedAsync(call('viewer', 'artifacts.canvas.update', { id: 'cv-shared-chat', content: 'x' }));
  await deniedAsync(call('viewer', 'secret.answer', { id: 'secret-shared', value: 'x' }));
  await call('viewer', 'artifacts.canvas.get', { id: 'cv-shared-chat' });
  await deniedAsync(call('viewer', 'artifacts.canvas.get', { id: 'cv-view-chat' }));
  // Another member with no grants sees none of the project's canvases, even by id.
  await deniedAsync(call('peer', 'artifacts.canvas.get', { id: 'cv-shared-chat' }));
  assert.deepEqual((await call('peer', 'artifacts.canvas.list')).canvases.map((c: { id: string }) => c.id), []);
  // Revoking a grant applies to the very next call.
  await call('member', 'artifacts.canvas.get', { id: 'cv-shared-chat' });
  await store.setProjectAccess({ projectId: 'p-shared', userId: ids.member, role: 'viewer', memberId: null, grantedBy: ids.admin, createdAt: '' });
  await deniedAsync(call('member', 'artifacts.canvas.update', { id: 'cv-shared-chat', content: 'x' }));
  await store.updateUser(ids.member, { status: 'revoked' } as never);
  await assert.rejects(call('member', 'artifacts.canvas.get', { id: 'cv-shared-chat' }), { status: 401 });
});

// Spec: MUS-SPEC-13-1223G (docs/spec/clauses/13-muster-server.md#mus-spec-13-1223g)
test('live events carrying an object, a list of ids or server configuration reach only the people who may see them', () => {
  const v = memberView(), admin = accessView(user('admin'), [], new Map());
  const send = (view: typeof v, event: unknown) => filterEvent(view, event as never, snapshot);
  const canvas = (extra: Record<string, unknown>) => ({ type: 'canvasChanged', canvas: { id: 'cv', title: 'plan', size: 1, ...extra } });
  assert.equal(send(v, canvas({ chatId: 'c-secret' })), null);
  assert.equal(send(v, canvas({ folderId: 'f-secret' })), null);
  assert.equal(send(v, canvas({})), null, 'a canvas that belongs to nothing is not broadcast');
  assert.ok(send(v, canvas({ chatId: 'c-shared' })));
  assert.ok(send(admin, canvas({ chatId: 'c-secret' })));
  assert.equal(send(v, { type: 'comparison', comparison: { id: 'x', sourceChatId: 'c-secret', folderId: 'f-secret', prompt: 'secret prompt' } }), null);
  assert.ok(send(v, { type: 'comparison', comparison: { id: 'x', sourceChatId: 'c-shared', folderId: 'f-shared', prompt: 'ok' } }));
  const sc = send(v, { type: 'sideChatsChanged', sideChats: [{ chatId: 'a', parentChatId: 'c-secret' }, { chatId: 'b', parentChatId: 'c-shared' }] }) as unknown as { sideChats: Array<{ chatId: string }> };
  assert.deepEqual(sc.sideChats.map(x => x.chatId), ['b']);
  const mail = send(v, { type: 'mailboxChanged', chatIds: ['c-secret', 'c-shared'], projectIds: ['p-secret', 'p-shared'] }) as unknown as { chatIds: string[]; projectIds: string[] };
  assert.deepEqual([mail.chatIds, mail.projectIds], [['c-shared'], ['p-shared']]);
  assert.equal(send(v, { type: 'mailboxChanged', chatIds: ['c-secret'], projectIds: ['p-secret'] }), null);
  for (const type of ['remoteChanged', 'musterServerChanged', 'checkoutChanged', 'providerUsage', 'providerCliChanged', 'providersChanged', 'backupsChanged', 'officeRuntimeChanged', 'terminalAccessChanged', 'setupProgress', 'importProgress']) {
    assert.equal(send(v, { type }), null, `${type} is administrator-only`);
    assert.ok(send(admin, { type }), `${type} reaches an administrator`);
  }
  assert.equal(send(v, { type: 'envsChanged', scope: 'ssh' }), null);
  assert.equal(send(v, { type: 'modelPolicyChanged', policy: {} }), null);
});

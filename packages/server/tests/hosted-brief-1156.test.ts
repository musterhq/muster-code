import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { leadServer, until } from './lead-harness.ts';
import { skip } from './worker-harness.ts';

const command = 'project.team.brief';
const text = 'Keep the estimate private.';
const checks = { include: ['Done'], exclude: ['customer'] };
async function running(t: TestContext, database: 'sqlite' | 'postgres', wait?: Promise<void>) {
  const deliveries: string[] = [];
  const b = await leadServer(t, undefined, database, async (_chat, body) => {
    deliveries.push(body);
    await wait;
    return true;
  });
  const path = mkdtempSync(join(tmpdir(), 'muster-team-repo-'));
  t.after(() => rmSync(path, { recursive: true, force: true }));
  const admin = (name: string, input: Record<string, unknown>) => b.ok(b.owner, name, input);
  const folderId = (await admin('folder.add', { path })).id;
  const projectId = (await admin('project.create', { name: 'Quotes', goal: '', folderIds: [folderId],
    ...(database === 'postgres' ? { taskStorage: 'postgres' } : {}) })).id;
  const member = await admin('project.members.add', { projectId, kind: 'agent', role: 'agent', name: 'Mina',
    runner: { providerId: 'scripted', model: 'scripted-model' } });
  const editor = await b.person('editor', projectId, 'editor');
  const chatId = (await b.ok(editor, 'chat.create', { projectId, folderId })).id;
  const scope = { projectId, chatId, requestId: 'quote' };
  const gate = Promise.withResolvers<string>();
  b.answer(() => gate.promise);
  const { tasks } = await b.ok(editor, 'project.team.message', { ...scope, memberIds: [member.id], text: 'Estimate cost.' });
  await until(() => b.told.length === 1, 5000, 'assigned run');
  const edit = { ...scope, action: 'revise', text, checks, changeId: 'change-one', version: 0 };
  return { ...scope, scope, folderId, edit, editor, b, admin, deliveries, tasks, finish: () => gate.resolve('Done') };
}

async function checkHostedEdit(t: TestContext, database: 'sqlite' | 'postgres') {
  if (database === 'postgres' && skip(t)) return;
  const h = await running(t, database);
  const { b, scope, admin, editor, projectId, chatId, edit } = h;
  try {
    const read = { ...scope, action: 'read' };
    assert.equal((await b.ok(editor, command, read)).version, 0);
    const viewer = await b.person('viewer', projectId, 'viewer');
    for (const input of [read, edit]) await b.refused(viewer, command, input, 403);
    const other = await admin('project.create', { name: 'Other', goal: '', folderIds: [] });
    await b.refused(b.owner, command, { ...edit, projectId: other.id }, 403);
    await b.refused(editor, command, { ...edit, runChatId: chatId }, 403);
    assert.equal(h.deliveries.length, 0);
    const result = await b.ok(editor, command, edit);
    assert.equal(result.version, 1);
    assert.deepEqual(result.checks, checks);
    const retry = { ...scope, action: 'retry', version: 1 };
    await b.refused(viewer, command, retry, 403);
    assert.deepEqual(await b.ok(editor, command, retry), result);
    assert.equal(result.targets[0].status, 'sent');
    assert.equal(result.targets[0].taskId, h.tasks[0]);
    assert.deepEqual(await b.ok(editor, command, edit), result);
    assert.equal(h.deliveries.length, 1);
    assert.ok(h.deliveries[0]!.includes(text));
    assert.equal((await admin('chat.timeline', { id: chatId })).items.filter((x: any) => x.data?.briefVersion === 1).length, 1);
    assert.equal((await b.rpc(editor, command, { ...read, requestId: 'unrelated' })).body.ok, false);
    h.finish();
    await until(async () => (await b.ok(editor, command, read)).targets[0].verification === 'matched', 5000, 'reply checked');
    const review = { ...scope, action: 'keep', version: 1, taskRevision: 1, taskId: 'unrelated' };
    assert.equal((await b.rpc(editor, command, review)).body.ok, false);
    await b.refused(viewer, command, review, 403);
    await admin('server.access.set', { projectId, userId: editor.id, role: 'viewer' });
    await b.refused(editor, command, read, 403);
    assert.equal((await b.ok(editor, 'project.members.list', { projectId })).viewerGrant.canDecide, false);
  } finally { h.finish(); }
}

// Spec: MUS-SPEC-13-1156H (docs/spec/clauses/13-muster-server.md#mus-spec-13-1156h)
test('a hosted editor revises one running request once on sqlite', t => checkHostedEdit(t, 'sqlite'));

// Spec: MUS-SPEC-13-1156K (docs/spec/clauses/13-muster-server.md#mus-spec-13-1156k)
test('a hosted editor revises one running request once on postgres', t => checkHostedEdit(t, 'postgres'));

// Spec: MUS-SPEC-13-1156I (docs/spec/clauses/13-muster-server.md#mus-spec-13-1156i)
test('revoking a hosted editor withholds the pending receipt and blocks later actions', async t => {
  const gate = Promise.withResolvers<void>();
  const h = await running(t, 'sqlite', gate.promise);
  const { b, scope, editor, projectId, edit } = h;
  try {
    const pending = b.rpc(editor, command, edit);
    await until(() => h.deliveries.length === 1, 5000, 'provider receiving the revision');
    // Model a second server revoking the same grant without changing this server’s in-memory counter.
    await b.server.store.removeProjectAccess(projectId, editor.id);
    gate.resolve();
    const reply = await pending;
    assert.equal(reply.status, 403);
    assert.equal(reply.body.value, undefined);
    for (const action of ['read', 'retry', 'keep', 'revise'])
      await b.refused(editor, command, { ...scope, action, version: 1 }, 403);
    assert.equal(h.deliveries.length, 1);
  } finally { gate.resolve(); h.finish(); }
});

// Spec: MUS-SPEC-13-1156J (docs/spec/clauses/13-muster-server.md#mus-spec-13-1156j)
test('a different room, stale version and deleted assignment cannot replay the hosted brief', async t => {
  const h = await running(t, 'sqlite');
  const { b, scope, editor, projectId, folderId, edit } = h;
  const read = { ...scope, action: 'read' };
  const denied = async (input: Record<string, unknown>) => {
    const response = await b.rpc(editor, command, input);
    assert.equal(response.body.ok, false);
    assert.equal(response.body.value, undefined);
    assert.ok(!JSON.stringify(response.body).includes(text));
  };
  try {
    const other = await b.ok(editor, 'chat.create', { projectId, folderId });
    assert.equal((await b.ok(editor, command, edit)).version, 1);
    await denied({ ...read, chatId: other.id });
    await denied({ ...edit, chatId: other.id });
    await denied({ ...edit, changeId: 'stale', text: 'Superseded' });
    await denied({ ...scope, action: 'retry', version: 0 });
    h.finish();
    await until(async () => (await b.ok(editor, command, read)).targets[0].verification === 'matched', 5000, 'reply checked');
    const [target] = (await b.ok(editor, command, read)).targets;
    await b.ok(editor, 'project.tasks.delete', { projectId, id: target.taskId, revision: target.revision });
    await denied(read);
    await denied(edit);
    await denied({ ...scope, action: 'retry', version: 1 });
    assert.equal(h.deliveries.length, 1);
  } finally { h.finish(); }
});

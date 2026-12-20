import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { Client } from 'pg';
import { Accounts } from '../src/auth/accounts.ts';
import { AuditLog } from '../src/audit.ts';
import { dispatch, type RpcContext } from '../src/rpc.ts';
import { openServerStore } from '../src/store/sqlite.ts';
import type { ProjectTaskView } from '../../agent-app/src/shared/domains/projects-protocol.ts';

// Spec: MUS-SPEC-13-1087 (docs/spec/clauses/13-muster-server.md#mus-spec-13-1087)
test('PostgreSQL owns authenticated project task revisions', async t => {
  if (spawnSync('initdb', ['--version']).error || process.getuid?.() === 0) return t.skip('requires non-root PostgreSQL');
  const dir = mkdtempSync('/tmp/muster-tasks-');
  const run = (cmd: string, ...args: string[]) => execFileSync(cmd, ['-D', join(dir, 'data'), ...args],
    { env: { PATH: process.env.PATH, LC_ALL: 'C', HOME: dir } });
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  run('initdb', '-A', 'trust', '-U', 'fixture', '-E', 'UTF8', '--no-sync');
  run('pg_ctl', '-l', join(dir, 'log'), '-o', `-h '' -k ${dir}`, '-w', 'start');
  const url = `postgresql://fixture@localhost/postgres?host=${encodeURIComponent(dir)}`;
  let store = await openServerStore(url);
  const db = new Client({ connectionString: url });
  await db.connect();
  try {
    const projects = [{ id: 'legacy', folderIds: [] as string[] }];
    const snapshot = () => ({ projects, folders: [], chats: [], version: 1 });
    const runtime = { running: true, cachedSnapshot: snapshot, snapshot, async invoke(name: string, input: {projectId: string}) {
      if (name === 'project.create') {
        const project = { id: randomUUID(), folderIds: [] };
        projects.push(project);
        return project;
      }
      if (name === 'project.members.add') return { id: randomUUID() };
      if (name === 'project.work') return { tasks: {items: [], truncated: false}, activity: {items: [], truncated: false} };
      if (input.projectId === 'legacy' && name === 'project.tasks.list') return { items: ['existing'], truncated: false };
      throw Error(`unexpected runtime fallback: ${name}`);
    }};
    const accounts = () => new Accounts(store, new AuditLog(store));
    const password = randomUUID();
    const owner = await accounts().initOwner({ username: 'fixture', password });
    const editor = { ...owner, id: randomUUID(), username: 'editor', role: 'member' as const };
    await store.createUser(editor);
    const signIn = async (username: string) => (await accounts().login(username, password)).sessionToken;
    const admin = await signIn(owner.username), member = await signIn(editor.username);
    const call = async (command: string, input: object, token = admin) => {
      const principal = await accounts().authenticateSession(token);
      assert.ok(principal);
      return dispatch({ store, runtime, audit: new AuditLog(store), bumpAccess() {} } as unknown as RpcContext, principal, command, input);
    };
    const create = async () => (await call('project.create', { name: 'Fixture', taskStorage: 'postgres' }) as {id:string}).id;
    const projectId = await create(), other = await create();
    const grant = (role: 'editor'|'viewer') => store.setProjectAccess({ projectId, role, userId: editor.id, memberId: null, grantedBy: owner.id, createdAt: new Date().toISOString() });
    await grant('editor');
    const add = { projectId, title: 'Deliver', dependencies: [], acceptance: 'Tests', requestId: 'add' };
    const task = await call('project.tasks.add', add, member) as ProjectTaskView;
    assert.deepEqual(await call('project.tasks.add', add, member), task);
    await assert.rejects(call('project.tasks.add', {...add, title: 'Changed'}, member), /request/i);
    const key = { projectId, id: task.id };
    const edit = (id: string) => call('project.tasks.edit', { ...key, revision: task.revision, requestId: id, patch: { owner: {kind:'user', id} } });
    const race = await Promise.allSettled([edit(owner.id), edit(editor.id)]);
    assert.equal(race.filter(x => x.status === 'fulfilled').length, 1);
    const winner = await call('project.tasks.get', key) as ProjectTaskView;
    assert.equal(winner.owner.id, race[0]!.status === 'fulfilled' ? owner.id : editor.id);
    assert.equal(winner.revision, task.revision + 1);
    const evidence = { ...key, revision: winner.revision, entries: ['tested'], requestId: 'proof' };
    await db.query(`CREATE FUNCTION interrupt_write() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'interrupted'; END $$;
      CREATE CONSTRAINT TRIGGER interrupt AFTER INSERT ON hosted_task_history DEFERRABLE INITIALLY DEFERRED
      FOR EACH ROW EXECUTE FUNCTION interrupt_write()`);
    await assert.rejects(call('project.tasks.addEvidence', evidence));
    assert.deepEqual(await call('project.tasks.get', key), winner);
    await db.query('DROP TRIGGER interrupt ON hosted_task_history');
    const saved = await call('project.tasks.addEvidence', evidence) as ProjectTaskView;
    assert.deepEqual(saved.evidence, ['tested']);
    await store.close();
    store = await openServerStore(url);
    assert.deepEqual(await call('project.tasks.addEvidence', evidence), saved);
    assert.deepEqual(await call('project.tasks.list', {projectId}), { items:[saved], truncated:false });
    const work = await call('project.work', {projectId}) as {tasks:{items:unknown[]}; activity:{items:{actor:string}[]}};
    assert.deepEqual(work.tasks.items, [saved]);
    assert.equal(work.activity.items.length, 3);
    assert.equal(work.activity.items[2]!.actor, `user:${editor.id}`);
    await assert.rejects(call('project.tasks.get', {...key, projectId: other}), /not found/i);
    await assert.rejects(call('project.tasks.get', {...key, projectId: other}, member), /access/i);
    await assert.rejects(call('project.tasks.dispatch', key), /unsupported/i);
    await grant('viewer');
    await assert.rejects(call('project.tasks.add', add, member), /access/i);
    await store.removeProjectAccess(projectId, editor.id);
    await assert.rejects(call('project.tasks.get', key, member), /access/i);
    assert.deepEqual(await call('project.tasks.list', {projectId:'legacy'}), {items:['existing'], truncated:false});
  } finally {
    await db.end();
    await store.close();
    run('pg_ctl', '-m', 'fast', '-w', 'stop');
  }
});

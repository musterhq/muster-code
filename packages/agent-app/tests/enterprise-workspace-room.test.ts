import { build } from 'esbuild';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ManagedSession } from '../src/main/enterprise/session.ts';

const uuid = '123e4567-e89b-42d3-a456-426614174000';
// Spec: MUS-SPEC-13-1099N (docs/spec/clauses/13-muster-server.md#mus-spec-13-1099n)
test('project_room goes through ManagedSession with only workspace and returns bounded all-string rows', async () => {
  let rows: unknown = [];
  const sent: string[] = [];
  const session = new ManagedSession(async (url, init) => {
    if (url.endsWith('.discover')) return { message: { version: 1, site_id: 'north', client_id: 'desktop' } };
    if (url.endsWith('.get_token')) return { access_token: 'secret' };
    if (url.endsWith('.home')) return { message: { site_id: 'north', user: 'u', workspaces: [] } };
    sent.push(url + ' ' + String(init.body));
    return { message: { site_id: 'north', rows } };
  });
  const start = await session.begin('north.example');
  await session.finish(new URL(start.url).searchParams.get('state')!, 'code');
  assert.deepEqual(await session.call('project_room', { workspace: 'w1' }), { site_id: 'north', rows: [] });
  assert.match(sent.at(-1)!, /\.project_room /);
  assert.deepEqual(JSON.parse(sent.at(-1)!.split(' ').slice(1).join(' ')), { workspace: 'w1' });
  rows = [{ kind: 'member', id: 'm1', name: 'Lead', role: 'Lead', avatar: 'frog', prompt: 'secret', email: 'x@y.z' }];
  const [member] = (await session.call('project_room', { workspace: 'w1' })).rows;
  assert.deepEqual(Object.keys(member).sort(), ['actor', 'at', 'avatar', 'body', 'conversation', 'id', 'kind', 'manager', 'name', 'phase', 'recipient', 'role', 'state', 'task'].sort());
  assert.equal(member.manager, '', 'missing fields are empty strings');
  assert.ok(!('prompt' in member) && !('email' in member), 'unknown fields are dropped');
  const ok = { kind: 'event', id: 'e1' };
  for (const bad of [
    [{ ...ok, kind: 'agent' }], [{ ...ok, id: '' }], [{ ...ok, body: 7 }], [{ ...ok, conversation: 'nope' }],
    [{ ...ok, name: '<b>x</b>' }], [{ ...ok, body: 'a\u202eb' }], [{ ...ok, body: 'x'.repeat(4001) }],
    [{ ...ok, name: 'ann@corp.example' }], Array(2001).fill(ok),
  ]) {
    rows = bad;
    await assert.rejects(session.call('project_room', { workspace: 'w1' }));
  }
  await assert.rejects(session.call('project_room', {}), 'workspace is required');
});

// Spec: MUS-SPEC-13-1099O (docs/spec/clauses/13-muster-server.md#mus-spec-13-1099o)
test('project_room is on the entry IPC allowlist and the room wraps the existing board in Projects only', () => {
  const main = readFileSync(new URL('../src/main/enterprise/entry.ts', import.meta.url), 'utf8');
  assert.match(main, /op === 'project_room' \|\|/);
  const entry = readFileSync(new URL('../src/enterprise/entry.tsx', import.meta.url), 'utf8');
  assert.match(entry, /active === 'Projects' && rows\.length \? \(\s*<WorkspaceRoom/);
  const projectViews = entry.slice(entry.indexOf("active === 'Projects' && space.project_catalog ? ("),entry.indexOf("active === 'Memory' && busy !== 'loading'"));
  assert.equal(projectViews.match(/<WorkspaceRoom/g)?.length, 4, 'catalog and legacy paths each support linked implementation and project boards');
  assert.equal(entry.match(/<WorkspaceRoom/g)?.length, 4, 'no extra rooms outside Projects');
  const catalog=readFileSync(new URL('../src/enterprise/ProjectCatalog.tsx', import.meta.url), 'utf8');
  assert.match(catalog,/project=\{selected.id\} allowDiscussion/);
  assert.match(entry, /active === 'Projects' && taskTool \? \(\s*space\.implementation_room \?\s*<WorkspaceRoom key=\{catalogKey\}/);
  assert.match(entry, /board=\{\(discuss\)=><FlowProject workspace=\{space.id\}/);
  assert.match(entry, /board=\{<ProjectBoard key=\{`\$\{account\.user\}:\$\{space\.id\}`\} rows=\{rows\}/);
  assert.match(entry, /open: space\.agent \? \(chat\) => resume\(chat\) : undefined/);
  const room = readFileSync(new URL('../src/enterprise/WorkspaceRoom.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(room, /dangerouslySetInnerHTML|OmniRoute|Frappe/);
});

// Spec: MUS-SPEC-13-1099P (docs/spec/clauses/13-muster-server.md#mus-spec-13-1099p)
test('workspace room renders live conversation, team and tasks; clears on revoke and failure; keeps the board', async () => {
  const root = new URL('../', import.meta.url);
  const outfile = fileURLToPath(new URL('dist/tests/enterprise-workspace-room-dom.mjs', root));
  await build({
    entryPoints: [fileURLToPath(new URL('tests/enterprise-workspace-room-dom.tsx', root))],
    outfile, bundle: true, platform: 'node', format: 'esm', packages: 'external', loader: { '.css': 'empty' }, jsx: 'automatic',
  });
  assert.equal(spawnSync(process.execPath, [outfile], { stdio: 'inherit', env: { ...process.env, ROOM_UUID: uuid } }).status, 0);
});

// Spec: MUS-SPEC-13-1338L (docs/spec/clauses/13-muster-server.md#mus-spec-13-1338l)
test('project_work sends only a well-formed work id and Retry, Cancel or Approve, and returns room rows with stuck work', async () => {
  const sent: string[] = [];
  const work = 'a'.repeat(64);
  const session = new ManagedSession(async (url, init) => {
    if (url.endsWith('.discover')) return { message: { version: 1, site_id: 'north', client_id: 'desktop' } };
    if (url.endsWith('.get_token')) return { access_token: 'secret' };
    if (url.endsWith('.home')) return { message: { site_id: 'north', user: 'u', workspaces: [] } };
    sent.push(url + ' ' + String(init.body));
    return { message: { site_id: 'north', rows: [{ kind: 'work', id: work, task: 'TASK-1', state: 'stuck', phase: 'Stuck', body: 'The model provider was unavailable' }] } };
  });
  const start = await session.begin('north.example');
  await session.finish(new URL(start.url).searchParams.get('state')!, 'code');
  const result = await session.call('project_work', { workspace: 'w1', work, action: 'retry', project: 'north', body: 'dropped' });
  assert.match(sent.at(-1)!, /\.project_work /);
  assert.deepEqual(JSON.parse(sent.at(-1)!.split(' ').slice(1).join(' ')), { workspace: 'w1', project: 'north', work, action: 'retry' });
  assert.deepEqual([result.rows[0].kind, result.rows[0].state, result.rows[0].body], ['work', 'stuck', 'The model provider was unavailable']);
  for (const bad of [{ work: 'A'.repeat(64), action: 'retry' }, { work: 'a'.repeat(63), action: 'retry' }, { work, action: 'delete' },
    { work, action: 'return' }, { work }]) {
    await assert.rejects(session.call('project_work', { workspace: 'w1', ...bad } as Record<string, string>));
  }
  const main = readFileSync(new URL('../src/main/enterprise/entry.ts', import.meta.url), 'utf8');
  assert.match(main, /op === 'project_work' \|\|/);
});

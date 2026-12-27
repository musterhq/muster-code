import { build } from 'esbuild';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ManagedSession } from '../src/main/enterprise/session.ts';

const uuid = '123e4567-e89b-42d3-a456-426614174000';
test('project_run sends strict args and parses bounded all-string rows', async () => {
  let rows: unknown[] = [];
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
  assert.deepEqual(await session.call('project_run', { workspace: 'a', task: 'TASK-1' }), { site_id: 'north', rows: [] });
  assert.match(sent.at(-1)!, /\.project_run /);
  assert.deepEqual(JSON.parse(sent.at(-1)!.split(' ').slice(1).join(' ')), { workspace: 'a', task: 'TASK-1' });
  const steps = [{ at: '10:00', actor: 'Lead', phase: 'Assigned', detail: 'Agensh · Lead · Assigned\n\nSplit work', extra: 'drop' }];
  rows = [{ state: 'running', task: 'TASK-1', origin: 'Gmail', conversation: uuid, steps: JSON.stringify(steps), secret: 'x' }];
  assert.deepEqual((await session.call('project_run', { workspace: 'a', task: 'TASK-1' })).rows, [
    {
      state: 'running', stage: '', result: '', task: 'TASK-1', title: '', origin: 'Gmail', conversation: uuid, updated: '',
      steps: JSON.stringify([{ at: '10:00', actor: 'Lead', phase: 'Assigned', detail: 'Agensh · Lead · Assigned\n\nSplit work' }]),
    },
  ]);
  for (const bad of [{}, { task: '' }, { task: '<b>' }, { task: 'x'.repeat(141) }])
    await assert.rejects(session.call('project_run', { workspace: 'a', ...bad } as Record<string, string>));
  const ok = { state: 'queued', task: 'TASK-1' };
  for (const bad of [
    [{ ...ok, state: 'done' }],
    [{ ...ok, state: '' }],
    [{ ...ok, task: 'TASK-2' }],
    [{ ...ok, conversation: 'nope' }],
    [{ ...ok, title: 'x'.repeat(141) }],
    [{ ...ok, title: 'a\u202eb' }],
    [{ ...ok, result: 7 }],
    [{ ...ok, steps: 'nope' }],
    [{ ...ok, steps: '{}' }],
    [{ ...ok, steps: JSON.stringify([{ at: '', actor: 1, phase: '', detail: '' }]) }],
    [{ ...ok, steps: JSON.stringify(Array(201).fill({ at: '', actor: 'QA', phase: '', detail: '' })) }],
    [ok, ok],
  ]) {
    rows = bad;
    await assert.rejects(session.call('project_run', { workspace: 'a', task: 'TASK-1' }));
  }
});

test('entry wires the run pane to the existing chat and Inbox Open task to the accepted task', () => {
  const entry = readFileSync(new URL('../src/enterprise/entry.tsx', import.meta.url), 'utf8');
  assert.match(entry, /open: space\.agent \? \(chat\) => resume\(chat\) : undefined/);
  assert.match(entry, /if \(task\) pendingTask\.current = \{ workspace, task \};/);
  assert.match(entry, /pendingChat\.current = \{ workspace, chat \};/);
  const inbox = readFileSync(new URL('../src/enterprise/Inbox.tsx', import.meta.url), 'utf8');
  assert.match(inbox, /const open = \(conversation: string, id\?: string\) => \{\s*if \(granted\(destination\)\) go\(destination, conversation, id\);/);
  assert.match(inbox, /onClick=\{\(\) => open\('', task\.task\)\}/);
});

test('Agent activity pane renders lanes, polls only while live and clears when revoked', async () => {
  const root = new URL('../', import.meta.url);
  const outfile = fileURLToPath(new URL('dist/tests/enterprise-project-run-dom.mjs', root));
  await build({
    entryPoints: [fileURLToPath(new URL('tests/enterprise-project-run-dom.tsx', root))],
    outfile, bundle: true, platform: 'node', format: 'esm', packages: 'external', loader: { '.css': 'empty' }, jsx: 'automatic',
  });
  assert.equal(spawnSync(process.execPath, [outfile], { stdio: 'inherit' }).status, 0);
});

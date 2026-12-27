import { build } from 'esbuild';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ManagedSession } from '../src/main/enterprise/session.ts';

test('inbox_task sends strict args and parses all-string rows including empty values', async () => {
  let rows: unknown[] = [];
  const sent: string[] = [];
  const session = new ManagedSession(async (url, init) => {
    if (url.endsWith('.discover')) return { message: { version: 1, site_id: 'north', client_id: 'desktop' } };
    if (url.endsWith('.get_token')) return { access_token: 'secret' };
    if (url.endsWith('.home'))
      return {
        message: {
          site_id: 'north',
          user: 'u',
          workspaces: [
            { id: 'live', name: 'Live', projects: true, agent: true },
            { id: 'idle', name: 'Idle', projects: true, agent: false },
          ],
        },
      };
    sent.push(String(init.body));
    return { message: { site_id: 'north', rows } };
  });
  const start = await session.begin('north.example');
  await session.finish(new URL(start.url).searchParams.get('state')!, 'code');
  const empty = { state: '', title: '', target: '', task: '', conversation: '', stage: '', result: '', updated: '', origin: '' };
  rows = [{ state: 'proposal', title: 'Reply to vendor', extra: 'drop' }];
  assert.deepEqual((await session.call('inbox_task', { workspace: 'a', item: 'n1', target: 'b', start: '0' })).rows, [
    { ...empty, state: 'proposal', title: 'Reply to vendor' },
  ]);
  assert.match(sent.at(-1)!, /"start":"0"/);
  rows = [{}];
  assert.deepEqual((await session.call('inbox_task', { workspace: 'a', item: 'n1', start: '0' })).rows, [empty]);
  for (const bad of [
    { start: '2' },
    { start: '1', target: 'b', title: '' },
    { start: '1', title: 'x' },
    { start: '0', title: 'x'.repeat(116) },
    { start: '0', title: 'a\u202eb' },
  ])
    await assert.rejects(session.call('inbox_task', { workspace: 'a', item: 'n1', ...bad } as Record<string, string>));
  for (const bad of [{ state: 'done' }, { task: 7 }, { conversation: 'nope' }, { target: 'other' }]) {
    rows = [bad];
    await assert.rejects(session.call('inbox_task', { workspace: 'a', item: 'n1', target: 'b', start: '0' }));
  }
  rows = [{ state: 'running', task: 'T-1', target: 'live' }];
  assert.equal((await session.call('inbox_task', { workspace: 'a', item: 'n1', target: 'b', start: '0' })).rows[0].target, 'live');
  for (const bad of [
    { state: 'running', task: 'T-1', target: 'idle' },
    { state: 'running', task: 'T-1', target: 'gone' },
    { state: 'running', task: '', target: 'live' },
    { state: 'proposal', task: 'T-1', target: 'live' },
  ]) {
    rows = [bad];
    await assert.rejects(session.call('inbox_task', { workspace: 'a', item: 'n1', target: 'b', start: '0' }));
  }
  rows = [{ state: 'running', task: 'T-1', target: 'live' }];
  await assert.rejects(session.call('inbox_task', { workspace: 'a', item: 'n1', target: 'b', title: 'x', start: '1' }));
});

test('Inbox task offer previews, confirms once, polls and switches targets', async () => {
  const root = new URL('../', import.meta.url);
  const outfile = fileURLToPath(new URL('dist/tests/enterprise-inbox-task-dom.mjs', root));
  await build({
    entryPoints: [fileURLToPath(new URL('tests/enterprise-inbox-task-dom.tsx', root))],
    outfile,
    bundle: true,
    platform: 'node',
    format: 'esm',
    packages: 'external',
    loader: { '.css': 'empty' },
    jsx: 'automatic',
  });
  const result = spawnSync(process.execPath, [outfile], { stdio: 'inherit' });
  assert.equal(result.status, 0);
});

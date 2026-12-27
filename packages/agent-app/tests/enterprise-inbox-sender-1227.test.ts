import { build } from 'esbuild';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ManagedSession } from '../src/main/enterprise/session.ts';

// Spec: MUS-SPEC-13-1227A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1227a)
test('enterprise Inbox keeps only a plain sender name and origin, and tolerates servers that omit them', async () => {
  let rows: Record<string, unknown>[] = [];
  let site = 'north';
  const session = new ManagedSession(async (url) => {
    if (url.endsWith('.discover')) return { message: { version: 1, site_id: 'north', client_id: 'desktop' } };
    if (url.endsWith('.get_token')) return { access_token: 'secret' };
    if (url.endsWith('.home'))
      return { message: { site_id: 'north', user: 'buyer', workspaces: [{ id: 'a', name: 'Purchasing', inbox: true }] } };
    return { message: { site_id: site, rows } };
  });
  const start = await session.begin('north.example');
  await session.finish(new URL(start.url).searchParams.get('state')!, 'code');
  const base = { id: 'n1', title: 'Check stock', detail: '', creation: '2026-12-27 10:00:00', read: '0', source: 'ToDo' };
  rows = [
    {
      ...base,
      origin: 'Task assignment',
      sender: '\u202eMira\u200b <mira@north.example> Shah\u0007 ' + 'x'.repeat(200),
      secret: 'drop me',
    },
  ];
  const [row] = (await session.call('inbox', { workspace: 'a' })).rows;
  assert.equal(row.origin, 'Task assignment');
  assert.ok(row.sender.startsWith('Mira Shah x'));
  assert.ok(row.sender.length <= 80);
  assert.doesNotMatch(row.sender, /[@<>\u202e\u200b\u0007]/);
  assert.equal('secret' in row, false);
  rows = [base];
  const [old] = (await session.call('inbox', { workspace: 'a' })).rows;
  assert.equal(old.origin, '');
  assert.equal(old.sender, '');
  rows = [{ ...base, origin: 42, sender: ['Mira'] }];
  const [odd] = (await session.call('mark', { workspace: 'a', item: 'n1', read: '1' })).rows;
  assert.deepEqual([odd.origin, odd.sender], ['', '']);
  site = 'south';
  rows = [{ ...base, sender: 'Mira' }];
  await assert.rejects(session.call('inbox', { workspace: 'a' }));
});

// Spec: MUS-SPEC-13-1227B (docs/spec/clauses/13-muster-server.md#mus-spec-13-1227b)
test('enterprise Inbox shows sender and origin, falls back without them, and drops them on revocation or workspace switch', async () => {
  const root = new URL('../', import.meta.url);
  const outfile = fileURLToPath(new URL('dist/tests/enterprise-inbox-sender-1227-dom.mjs', root));
  await build({
    entryPoints: [fileURLToPath(new URL('tests/enterprise-inbox-sender-1227-dom.tsx', root))],
    outfile,
    bundle: true,
    platform: 'node',
    format: 'esm',
    packages: 'external',
    loader: { '.css': 'empty' },
    jsx: 'automatic',
  });
  const result = spawnSync(process.execPath, ['--max-old-space-size=1024', outfile], { stdio: 'inherit' });
  assert.equal(result.status, 0, 'enterprise Inbox sender DOM checks pass');
});

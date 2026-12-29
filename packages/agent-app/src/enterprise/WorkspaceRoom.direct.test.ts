import { build } from 'esbuild';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ManagedSession } from '../main/enterprise/session.ts';

const request = '123e4567-e89b-42d3-a456-426614174000';
test('project_direct posts bounded fields through the authenticated session and returns room-shaped rows', async () => {
  const sent: string[] = [];
  const session = new ManagedSession(async (url, init) => {
    if (url.endsWith('.discover')) return { message: { version: 1, site_id: 'north', client_id: 'desktop' } };
    if (url.endsWith('.get_token')) return { access_token: 'secret' };
    if (url.endsWith('.home')) return { message: { site_id: 'north', user: 'u', workspaces: [] } };
    sent.push(url + ' ' + String(init.body));
    return { message: { site_id: 'north', rows: [{ kind: 'task', id: 'TASK-9', state: 'Accepted', secret: 'x' }] } };
  });
  const start = await session.begin('north.example');
  await session.finish(new URL(start.url).searchParams.get('state')!, 'code');
  const ok = { workspace: 'w1', task: 'TASK-1', body: 'Please check', request_id: request, recipient: 'eng' };
  const result = await session.call('project_direct', ok);
  assert.match(sent.at(-1)!, /muster_enterprise\.api\.project_direct /);
  assert.deepEqual(JSON.parse(sent.at(-1)!.split(' ').slice(1).join(' ')), ok);
  assert.equal(result.site_id, 'north');
  assert.equal(result.rows[0].id, 'TASK-9');
  assert.ok(!('secret' in result.rows[0]));
  await session.call('project_direct', { workspace: 'w1', task: '', body: 'x', request_id: request });
  assert.deepEqual(JSON.parse(sent.at(-1)!.split(' ').slice(1).join(' ')), { workspace: 'w1', task: '', body: 'x', request_id: request });
  for (const bad of [
    { body: 'x'.repeat(1501) }, { body: '  ' }, { request_id: 'r1' }, { recipient: 'Eng Lead' },
    { task: '../x' }, { workspace: '' }, { body: 'a\u202eb' },
  ]) await assert.rejects(session.call('project_direct', { ...ok, ...bad }), JSON.stringify(bad));
});

test('entry allowlists project_direct and the room UI stays free of engine names', () => {
  assert.match(readFileSync(new URL('../main/enterprise/entry.ts', import.meta.url), 'utf8'), /op === 'project_direct' \|\|/);
  const room = readFileSync(new URL('./WorkspaceRoom.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(room, /dangerouslySetInnerHTML|OmniRoute|Frappe|Codex|Claude|OpenAI/);
  assert.match(room, /crypto\.randomUUID\(\)/);
});

// Spec: MUS-SPEC-13-1178B (docs/spec/clauses/13-muster-server.md#mus-spec-13-1178b)
test('composer renders, routes, refreshes, guards stale replies and hides without capability', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'room-check-'));
  const outfile = join(dir, 'dom.mjs');
  try {
  await build({
    entryPoints: [fileURLToPath(new URL('./WorkspaceRoom.direct.dom.tsx', import.meta.url))],
    outfile, bundle: true, platform: 'node', format: 'esm', external: ['linkedom'], loader: { '.css': 'empty' }, jsx: 'automatic',
  });
  assert.equal(spawnSync(process.execPath, [outfile], { timeout: 20000, stdio: 'inherit', cwd: fileURLToPath(new URL('../..', import.meta.url)) }).status, 0);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

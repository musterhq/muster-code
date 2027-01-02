import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ManagedSession } from './session.ts';

async function home(workspace: Record<string, unknown>) {
  const session = new ManagedSession(async (url) => {
    if (url.endsWith('.discover')) return { message: { version: 1, site_id: 'north', client_id: 'desktop' } };
    if (url.endsWith('.get_token')) return { access_token: 'fixture' };
    return { message: { site_id: 'north', user: 'ana@example.test', name: 'North', workspaces: [{ id: 'w1', name: 'Work', ...workspace }] } };
  });
  const start = await session.begin('north.example');
  await session.finish(new URL(start.url).searchParams.get('state')!, 'code');
  return (await session.call('home')).workspaces[0]!;
}

// Spec: MUS-SPEC-13-PRNUMF (docs/spec/clauses/13-muster-server.md#mus-spec-13-prnumf)
test('home keeps known pending connection setups and the Flow flag, and older sites stay unchanged', async () => {
  const current = await home({ gmail: false, needs_setup: ['gmail', 'drive', 'gmail', 'shell', 7, '<b>'], flow: false });
  assert.deepEqual(current.needs_setup, ['gmail', 'drive']);
  assert.equal(current.flow, false);
  assert.equal((await home({ flow: true })).flow, true);
  const older = await home({ gmail: false, needs_setup: 'gmail', flow: 'yes' });
  assert.deepEqual(older.needs_setup, []);
  assert.equal('flow' in older, false, 'a site that does not say is asked for Flow tools as before');
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ManagedSession } from '../src/main/enterprise/session.ts';

const callback = encodeURIComponent('https://north.example/api/method/muster_enterprise.google.callback');
const chat = encodeURIComponent('https://www.googleapis.com/auth/chat.messages.readonly');
const gmail = encodeURIComponent('https://www.googleapis.com/auth/gmail.readonly');
const google = 'https://accounts.google.com/o/oauth2/v2/auth?redirect_uri=';

async function open(workspaces: Record<string, unknown>[], reply: (url: string, body: string) => unknown) {
  const sent: string[] = [];
  const session = new ManagedSession(async (url, init) => {
    if (url.endsWith('.discover')) return { message: { version: 1, site_id: 'north', client_id: 'desktop' } };
    if (url.endsWith('.get_token')) return { access_token: 'secret' };
    if (url.endsWith('.home')) return { message: { site_id: 'north', user: 'buyer', workspaces } };
    sent.push(url);
    return reply(url, String(init?.body ?? ''));
  });
  const start = await session.begin('north.example');
  await session.finish(new URL(start.url).searchParams.get('state')!, 'code');
  return { session, sent };
}

// Spec: MUS-SPEC-13-1227C (docs/spec/clauses/13-muster-server.md#mus-spec-13-1227c)
test('enterprise Google Chat follows the live home flag and never rides on the Gmail flag', async () => {
  let workspaces: Record<string, unknown>[] = [{ id: 'a', name: 'Plant', gmail: true }];
  const live = new ManagedSession(async (url) => {
    if (url.endsWith('.discover')) return { message: { version: 1, site_id: 'north', client_id: 'desktop' } };
    if (url.endsWith('.get_token')) return { access_token: 'secret' };
    return { message: { site_id: 'north', user: 'buyer', workspaces } };
  });
  const start = await live.begin('north.example');
  await live.finish(new URL(start.url).searchParams.get('state')!, 'code');
  const first = (await live.call('home')) as unknown as { workspaces: Record<string, unknown>[] };
  assert.equal(first.workspaces[0].gchat, false);
  workspaces = [{ id: 'a', name: 'Plant', gmail: true, gchat: true }];
  const second = (await live.call('home')) as unknown as { workspaces: Record<string, unknown>[] };
  assert.equal(second.workspaces[0].gchat, true);
  workspaces = [{ id: 'a', name: 'Plant', gmail: true, gchat: 'yes' }];
  const third = (await live.call('home')) as unknown as { workspaces: Record<string, unknown>[] };
  assert.equal(third.workspaces[0].gchat, false);
});

// Spec: MUS-SPEC-13-1227D (docs/spec/clauses/13-muster-server.md#mus-spec-13-1227d)
test('enterprise Google Chat consent requires the exact read-only scope and Google callback; search is refused', async () => {
  let url = google + callback + '&scope=' + chat;
  let site = 'north';
  let fail = false;
  const { session, sent } = await open([{ id: 'a', name: 'Plant', gchat: true }], () => {
    if (fail) throw new Error('403 PermissionError');
    return { message: { site_id: site, url, rows: [], revoked: true } };
  });
  const ok = await session.call('connect', { workspace: 'a', service: 'gchat' });
  assert.equal(ok.rows[0].url, url);
  for (const bad of [
    google + callback,
    google + callback + '&scope=' + gmail,
    google + callback + '&scope=' + chat + '%20' + gmail,
    google + callback + '&scope=' + chat + '&scope=' + chat,
    google + encodeURIComponent('https://attacker.example/api/method/muster_enterprise.google.callback') + '&scope=' + chat,
    'https://accounts.google.com.attacker.example/o/oauth2/v2/auth?redirect_uri=' + callback + '&scope=' + chat,
  ]) {
    url = bad;
    await assert.rejects(session.call('connect', { workspace: 'a', service: 'gchat' }), bad);
  }
  url = google + callback + '&scope=' + gmail + '%20' + chat;
  await assert.rejects(session.call('connect', { workspace: 'a', service: 'gmail' }));
  url = google + callback + '&scope=' + chat;
  site = 'south';
  await assert.rejects(session.call('connect', { workspace: 'a', service: 'gchat' }));
  site = 'north';
  fail = true;
  await assert.rejects(session.call('connect', { workspace: 'a', service: 'gchat' }));
  fail = false;
  assert.equal((await session.call('disconnect', { workspace: 'a', service: 'gchat' })).revoked, true);
  const before = sent.length;
  await assert.rejects(session.call('search', { workspace: 'a', service: 'gchat', query: 'x' }));
  assert.equal(sent.length, before);
});

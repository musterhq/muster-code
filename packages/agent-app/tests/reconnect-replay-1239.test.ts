/** #1239: a window (or phone) that missed chat events catches up from its last revision, not by re-reading the whole chat.
 *  The sequence number is the chat's durable timeline revision (timeline_cursors / timeline_changes), the same one every
 *  timelinePatch already carries as `after` and `revision`. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {build} from 'esbuild';
import {createAgentService} from '../src/runtime/service.ts';
import {AgentStore} from '../src/runtime/store.ts';
import type {ProviderAdapter, ProviderResult} from '../src/runtime/provider.ts';
import type {AgentEvent} from '../src/shared/protocol.ts';

const info: ProviderAdapter['info'] = () => [{id: 'hybrow', name: 'Hybrow', available: true, identityMasked: 'Hidden', bindingId: 'gateway', models: [{id: 'fixture-model', name: 'Fixture'}]}];
const idle: ProviderAdapter = {info, async run() { return {status: 'completed', finalMessage: 'ok'} as ProviderResult; }, async stop() { return true; }, dispose() {}};
async function until(check: () => boolean | Promise<boolean>, ms = 5000) { const end = Date.now() + ms; while (Date.now() < end) { if (await check()) return; await delay(5); } assert.fail('condition not reached'); }

// Spec: MUS-SPEC-02-1239A (docs/spec/clauses/02-turns-streaming-and-queue.md#mus-spec-02-1239a)
test('chat.timelineSince replays only the rows changed after a revision, across a restart, and says reset when it cannot', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'muster-1239-since-'));
  t.after(() => rm(dataDir, {recursive: true, force: true, maxRetries: 5, retryDelay: 200}));
  // History written by an earlier run of Muster.
  let store = new AgentStore(dataDir);
  const chat = store.createChat({model: 'fixture-model', mode: 'agent'});
  const rows = Array.from({length: 300}, (_, i) => store.appendItem(chat.id, 'tool', `cmd ${i}`, 'completed', {type: 'commandExecution', command: `ls ${i}`, aggregatedOutput: 'x'.repeat(2_000)}));
  const cursor = store.timelineRevision(chat.id);
  const added = store.appendItem(chat.id, 'assistant', 'Tests pass.', 'completed');
  store.updateItem(rows[10]!.id, 'cmd 10', 'failed', {type: 'commandExecution', command: 'ls 10', exitCode: 1});
  store.close();

  const service = createAgentService({dataDir, provider: idle, onEvent() {}});
  t.after(() => service.dispose());
  const replay = await service.invoke('chat.timelineSince', {id: chat.id, after: cursor});
  assert.equal(replay.reset, undefined, 'a cursor inside the log replays');
  assert.equal(replay.after, cursor);
  assert.equal(replay.revision, (await service.invoke('chat.timelineRevision', {id: chat.id})).revision);
  assert.deepEqual(replay.items.map(item => item.id).sort(), [rows[10]!.id, added.id].sort(), 'only the changed rows come back, never the other 299');
  assert.equal(replay.items.find(item => item.id === rows[10]!.id)?.status, 'failed', 'an updated row comes back as it is now');
  const current = await service.invoke('chat.timelineSince', {id: chat.id, after: replay.revision});
  assert.deepEqual(current.items, [], 'a client that is up to date gets nothing');
  assert.equal(current.revision, replay.revision);
  // A cursor from another database (ahead of this one) cannot be trusted: take a snapshot.
  const ahead = await service.invoke('chat.timelineSince', {id: chat.id, after: replay.revision + 50});
  assert.equal(ahead.reset, true);assert.deepEqual(ahead.items, []);
  await assert.rejects(service.invoke('chat.timelineSince', {id: chat.id, after: -1}), /Invalid/);
  await service.dispose();

  // Edit › Replace removes rows. Removals never travel as patches, so a cursor from before it must reload.
  store = new AgentStore(dataDir);
  const before = store.timelineRevision(chat.id);
  store.truncateFrom(chat.id, rows[200]!.id);
  const after = store.timelineRevision(chat.id);
  store.appendItem(chat.id, 'user', 'Try again with the new schema.', 'completed');
  store.close();
  const again = createAgentService({dataDir, provider: idle, onEvent() {}});
  t.after(() => again.dispose());
  const stale = await again.invoke('chat.timelineSince', {id: chat.id, after: before});
  assert.equal(stale.reset, true, 'rows removed after the cursor: reload, never a silent partial replay');
  assert.deepEqual(stale.items, []);
  const fresh = await again.invoke('chat.timelineSince', {id: chat.id, after});
  assert.equal(fresh.reset, undefined, 'a cursor taken after the removal still replays');
  assert.deepEqual(fresh.items.map(item => item.text), ['Try again with the new schema.']);
});

// Spec: MUS-SPEC-02-1239B (docs/spec/clauses/02-turns-streaming-and-queue.md#mus-spec-02-1239b)
test('a window that missed chat events catches up with only the missed rows, without re-reading the whole chat', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'muster-1239-window-'));
  // A long chat from an earlier session.
  const seed = new AgentStore(dataDir);
  const chat = seed.createChat({model: 'fixture-model', mode: 'agent'});
  for (let i = 0; i < 200; i++) seed.appendItem(chat.id, 'tool', `cmd ${i}`, 'completed', {type: 'commandExecution', command: `ls ${i}`, aggregatedOutput: 'y'.repeat(2_000)});
  seed.updateChat(chat.id, {providerId: 'hybrow'});
  seed.close();
  let answer = 0;
  const provider: ProviderAdapter = {...idle, async run(input) {
    answer++;
    input.onDelta(`Answer ${answer}, part one. `);
    await delay(60);
    input.onDelta(`Answer ${answer}, part two.`);
    return {status: 'completed', finalMessage: `Answer ${answer}, part one. Answer ${answer}, part two.`} as ProviderResult;
  }};
  let hidden = false;
  const listeners = new Set<(event: AgentEvent) => void>();
  const service = createAgentService({dataDir, provider, onEvent: event => { if (!hidden) for (const listener of listeners) listener(event); }});
  t.after(async () => { await service.dispose(); await rm(dataDir, {recursive: true, force: true, maxRetries: 5, retryDelay: 200}); });
  const calls: string[] = [];
  const noop = () => {};
  (globalThis as {window?: unknown}).window = {
    addEventListener: noop, removeEventListener: noop, setTimeout, clearTimeout,
    muster: {invoke: (command: string, input: never) => { calls.push(command); return service.invoke(command as never, input); }, subscribe: (listener: (event: AgentEvent) => void) => { listeners.add(listener); return () => listeners.delete(listener); }},
  };
  const hadStorage = 'localStorage' in globalThis;
  if (!hadStorage) (globalThis as {localStorage?: unknown}).localStorage = {getItem: () => null, setItem: noop, removeItem: noop};
  t.after(() => { delete (globalThis as {window?: unknown}).window; if (!hadStorage) delete (globalThis as {localStorage?: unknown}).localStorage; });
  const here = dirname(fileURLToPath(import.meta.url)), outfile = join(here, '../dist/tests/reconnect-replay-store-1239.mjs');
  await build({entryPoints: [join(here, '../src/renderer/store.ts')], outfile, bundle: true, platform: 'node', format: 'esm', packages: 'external', logLevel: 'silent'});
  const renderer = await import(pathToFileURL(outfile).href) as typeof import('../src/renderer/store.ts');
  await renderer.boot();
  await renderer.selectChat(chat.id);
  const shown = () => renderer.getState().timelines[chat.id]?.value ?? [];
  const durable = async () => (await service.invoke('chat.timeline', {id: chat.id})).items;
  assert.equal(shown().length, 200);
  const reads = () => calls.filter(command => command === 'chat.timeline').length;
  const readsAfterOpen = reads();

  // The window is hidden (main stops sending it events) while a whole turn runs.
  hidden = true;
  await service.invoke('chat.send', {id: chat.id, text: 'Run the migration', requestId: 'hidden-turn'});
  await until(async () => (await durable()).some(item => item.text.includes('Answer 1, part two.')) && (await service.invoke('app.snapshot', undefined)).chats.find(entry => entry.id === chat.id)?.status === 'completed');
  hidden = false;
  // The next live event reveals the gap.
  await service.invoke('chat.send', {id: chat.id, text: 'Now run the tests', requestId: 'visible-turn'});
  await until(async () => JSON.stringify(shown().map(item => [item.id, item.text, item.status])) === JSON.stringify((await durable()).map(item => [item.id, item.text, item.status])));
  assert.ok(shown().some(item => item.text === 'Run the migration'), 'the missed turn is shown');
  assert.ok(calls.includes('chat.timelineSince'), 'the gap is filled from the event log');
  assert.equal(reads(), readsAfterOpen, 'the whole chat is never downloaded again');

  // A quiet chat that changed behind the window's back (the stream-health probe) also replays.
  await until(async () => (await service.invoke('app.snapshot', undefined)).chats.find(entry => entry.id === chat.id)?.status === 'completed');
  hidden = true;
  await service.invoke('chat.send', {id: chat.id, text: 'And deploy', requestId: 'probe-turn'});
  await until(async () => (await service.invoke('app.snapshot', undefined)).chats.find(entry => entry.id === chat.id)?.status === 'completed' && (await durable()).some(item => item.text.includes('Answer 3, part two.')));
  hidden = false;
  calls.length = 0;
  assert.equal(await renderer.probeTimeline(chat.id), 'resynced');
  assert.deepEqual(calls, ['chat.timelineRevision', 'chat.timelineSince'], 'a revision check, then only the missed rows');
  assert.deepEqual(shown().map(item => item.text), (await durable()).map(item => item.text));
});

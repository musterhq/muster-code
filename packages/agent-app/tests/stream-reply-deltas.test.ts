/** F07 (#1229): a streaming reply crosses from main to the window as appends, not as its whole text every 33 ms. */
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {serialize} from 'node:v8';
import {setTimeout as delay} from 'node:timers/promises';
import {createAgentService} from '../src/runtime/service.ts';
import type {ProviderAdapter} from '../src/runtime/provider.ts';
import type {AgentEvent, TimelineItem, TimelinePatch} from '../src/shared/protocol.ts';
import {TimelineReplica} from '../src/renderer/timeline-replica.ts';
import {createTimelineDeltaEncoder} from '../src/main/timeline-deltas.ts';

const info: ProviderAdapter['info'] = () => [{id: 'fx', name: 'Fixture', available: true, identityMasked: 'fx', models: [{id: 'm', name: 'M'}]}];
const VOCAB = ['the', 'reply', 'streams', 'café', 'naïve', 'résumé', 'function', 'value', '`code`', '**bold**', '日本語', '🙂', 'and', 'a', 'long', 'sentence.\n\n'];
/** 20,000 words with multi-byte text and emoji, so offsets that split code units would show. */
const words = Array.from({length: 20_000}, (_, i) => VOCAB[(i * 7 + (i >> 3)) % VOCAB.length]! + ' ');
const replyText = words.join('');

// Spec: MUS-SPEC-20-1229A (docs/spec/clauses/20-performance.md#mus-spec-20-1229a)
test('streaming a 20k-word reply sends at most twice its size to the window, and the final text is identical', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'muster-deltas-'));
  let release!: () => void; const finished = new Promise<void>(resolve => { release = resolve; });
  const TICKS = 100, per = words.length / TICKS;
  const provider: ProviderAdapter = {info, stop: async () => false, dispose() {}, run: async input => {
    input.onThreadReady?.('th'); input.onTurnAccepted?.({threadId: 'th', turnId: 'tu', dispatchState: 'dispatched'});
    // Wait past the 33 ms publish window between chunks, so each chunk is its own timeline patch as in a real stream.
    for (let tick = 0; tick < TICKS; tick++) { input.onDelta(words.slice(tick * per, (tick + 1) * per).join('')); await delay(40); }
    release();
    return {status: 'completed', finalMessage: '', threadId: 'th', turnId: 'tu', dispatchState: 'dispatched'};
  }};
  const encoder = createTimelineDeltaEncoder();
  const replica = new TimelineReplica();
  let wireBytes = 0, patches = 0;
  const service = createAgentService({dataDir, provider, onEvent(event: AgentEvent) {
    if (event.type !== 'timelinePatch') return;
    // What main hands to webContents.send; v8.serialize stands in for Electron's structured clone.
    const sent = encoder.encode(event) as Extract<AgentEvent, {type: 'timelinePatch'}>;
    wireBytes += serialize(sent).length; patches++;
    replica.patch(sent.patch);
  }});
  t.after(async () => { await service.dispose(); await rm(dataDir, {recursive: true, force: true, maxRetries: 5, retryDelay: 200}); });
  const chat = await service.invoke('chat.create', {});
  replica.snapshot(await service.invoke('chat.timeline', {id: chat.id, compact: true}));
  await service.invoke('chat.send', {id: chat.id, text: 'go', requestId: 'r1'});
  await finished;
  for (let i = 0; i < 200 && (await service.invoke('app.snapshot', undefined)).chats[0]!.status === 'running'; i++) await delay(10);
  await delay(80);
  const durable = (await service.invoke('chat.timeline', {id: chat.id})).items;
  const reply = durable.find(item => item.kind === 'assistant');
  assert.equal(reply?.text, replyText, 'durable reply is the streamed text');
  assert.equal(reply?.status, 'completed');
  const shown = replica.value?.items.find(item => item.id === reply.id);
  assert.equal(shown?.text, replyText, 'the window shows exactly the same text');
  assert.deepEqual(replica.value?.items, durable, 'every row in the window equals durable history');
  assert.equal(replica.needsSnapshot, false);
  const replyBytes = serialize(replyText).length;
  t.diagnostic(`wire ${wireBytes} bytes over ${patches} patches; reply ${replyBytes} bytes`);
  assert.ok(patches >= TICKS / 2, `the reply streamed over ${patches} patches`);
  assert.ok(wireBytes <= 2 * replyBytes, `sent ${(wireBytes / 1e6).toFixed(2)} MB over ${patches} patches for a ${(replyBytes / 1e6).toFixed(2)} MB reply`);
});

const row = (id: string, text: string, status = 'running', kind: TimelineItem['kind'] = 'assistant'): TimelineItem => ({id, chatId: 'c', kind, text, status, createdAt: 't'});
const patchEvent = (after: number, revision: number, items: TimelineItem[]): AgentEvent => ({type: 'timelinePatch', chatId: 'c', patch: {after, revision, items}});
const wire = (event: AgentEvent): TimelinePatch => (event as Extract<AgentEvent, {type: 'timelinePatch'}>).patch;

// Spec: MUS-SPEC-20-1229B (docs/spec/clauses/20-performance.md#mus-spec-20-1229b)
test('a missing or mismatched append asks for that message again, and the resync restores the exact text', () => {
  const encoder = createTimelineDeltaEncoder();
  const replica = new TimelineReplica();
  const resyncs: string[] = [];
  replica.onResync = itemId => resyncs.push(itemId);
  replica.snapshot({items: [row('u', 'hi', 'completed', 'user')], revision: 1});
  replica.patch(wire(encoder.encode(patchEvent(1, 2, [row('a', 'Hello')]))));
  const appended = wire(encoder.encode(patchEvent(2, 3, [row('a', 'Hello, wor')])));
  assert.equal(appended.textDeltas?.[0]?.append, ', wor', 'only the new text crosses');
  replica.patch(appended);
  assert.equal(replica.value?.items[1]?.text, 'Hello, wor');
  // A delta is lost (say, a renderer listener threw): the next one does not fit.
  encoder.encode(patchEvent(3, 4, [row('a', 'Hello, world')]));
  const next = wire(encoder.encode(patchEvent(4, 5, [row('a', 'Hello, world! Bye')])));
  replica.snapshot({items: replica.value!.items, revision: 4});
  replica.patch(next);
  assert.deepEqual(resyncs, ['a'], 'the gap asks for message a, not the whole chat');
  assert.equal(replica.value?.items[1]?.text, 'Hello, wor', 'a gap never guesses text');
  assert.equal(replica.needsSnapshot, false, 'the rest of the chat stays in step');
  replica.resyncItem(row('a', 'Hello, world! Bye'));
  // A later append that overlaps what the resync brought joins exactly once.
  replica.patch(wire(encoder.encode(patchEvent(5, 6, [row('a', 'Hello, world! Bye now.', 'completed')]))));
  assert.equal(replica.value?.items[1]?.text, 'Hello, world! Bye now.');
  assert.equal(replica.value?.items[1]?.status, 'completed');
});

// Spec: MUS-SPEC-20-1229C (docs/spec/clauses/20-performance.md#mus-spec-20-1229c)
test('text that is not a pure append, a reloaded window and a finished row are sent whole', () => {
  const encoder = createTimelineDeltaEncoder();
  const first = wire(encoder.encode(patchEvent(0, 1, [row('a', 'secret sk-123 here')])));
  assert.equal(first.textDeltas, undefined, 'a row the window has not seen goes whole');
  const redacted = wire(encoder.encode(patchEvent(1, 2, [row('a', 'secret [redacted] here and more')])));
  assert.equal(redacted.textDeltas, undefined, 'a rewrite of earlier text goes whole');
  assert.equal(redacted.items[0]?.text, 'secret [redacted] here and more');
  encoder.reset();
  const reloaded = wire(encoder.encode(patchEvent(2, 3, [row('a', 'secret [redacted] here and more!')])));
  assert.equal(reloaded.textDeltas, undefined, 'after a reload the window gets the whole row once');
  const tool = wire(encoder.encode(patchEvent(3, 4, [row('t', 'ls', 'running', 'tool')])));
  const toolMore = wire(encoder.encode(patchEvent(4, 5, [row('t', 'ls -la', 'running', 'tool')])));
  assert.equal(tool.textDeltas ?? toolMore.textDeltas, undefined, 'only streaming prose rows use appends');
  // The original event is never changed: other listeners in main (phones, notifications) still see whole rows.
  const event = patchEvent(5, 6, [row('a', 'secret [redacted] here and more! end', 'completed')]);
  const sent = wire(encoder.encode(event));
  assert.equal(wire(event).items[0]?.text, 'secret [redacted] here and more! end');
  assert.equal(sent.textDeltas?.[0]?.append, ' end');
  const again = wire(encoder.encode(patchEvent(6, 7, [row('a', 'secret [redacted] here and more! end', 'completed', 'assistant')])));
  assert.equal(again.textDeltas, undefined, 'a settled row is forgotten and later edits go whole');
});

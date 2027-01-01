/** #1297: a multi-round Anthropic Messages turn bills every round, including the rounds of a turn that later fails. */
import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {mkdtemp, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {claudeMessagesAdapter, ClaudeConversationMemory} from '../src/runtime/adapters/claude-messages.ts';
import type {AdapterRunInput} from '../src/runtime/adapters/types.ts';
import {attachTurnLedger, TurnLedger} from '../src/runtime/turn-ledger.ts';
import {applyProviderEvent, EMPTY_CONTEXT_TELEMETRY} from '../src/runtime/context-telemetry.ts';
import {usageStep, type UsageCursor} from '../src/runtime/model-usage.ts';
import type {DomainContext, DomainHooks} from '../src/runtime/domains/types.ts';
import {removeTmp} from './fixtures/tmp-dir.ts';

type Usage = {fresh: number; read: number; write: number; output: number};
/** One streamed Messages reply: a tool call (list_directory) or a final text, with this round's usage. */
function reply(usage: Usage, tool?: string): Response {
  const events: object[] = [{type: 'message_start', message: {id: 'msg', role: 'assistant', content: [], usage: {input_tokens: usage.fresh, cache_read_input_tokens: usage.read, cache_creation_input_tokens: usage.write, output_tokens: 1}}}];
  if (tool) events.push({type: 'content_block_start', index: 0, content_block: {type: 'tool_use', id: tool, name: 'list_directory', input: {}}}, {type: 'content_block_delta', index: 0, delta: {type: 'input_json_delta', partial_json: '{}'}});
  else events.push({type: 'content_block_start', index: 0, content_block: {type: 'text', text: ''}}, {type: 'content_block_delta', index: 0, delta: {type: 'text_delta', text: 'Done.'}});
  events.push({type: 'content_block_stop', index: 0}, {type: 'message_delta', delta: {stop_reason: tool ? 'tool_use' : 'end_turn'}, usage: {output_tokens: usage.output}}, {type: 'message_stop'});
  return new Response(events.map(e => `event: ${(e as {type: string}).type}\ndata: ${JSON.stringify(e)}\n\n`).join(''), {headers: {'content-type': 'text/event-stream'}});
}

async function workspace(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'muster-1297-'));
  t.after(() => removeTmp(dir));
  await writeFile(join(dir, 'notes.txt'), 'hello');
  return dir;
}

async function runTurn(cwd: string, answers: Array<() => Response>) {
  let requests = 0;
  const fetch = (async () => answers[requests++]!()) as typeof globalThis.fetch;
  const adapter = claudeMessagesAdapter({endpoint: 'https://router.test/v1', headers: async () => ({authorization: 'Bearer test-token'}), label: 'Router', fetch, memory: new ClaudeConversationMemory()});
  const events: Array<[string, Record<string, unknown>]> = [];
  const input: AdapterRunInput = {chat: {id: 'chat', mode: 'agent'} as AdapterRunInput['chat'], cwd, prompt: 'look around', model: 'mock-model', permissionMode: 'read-only', signal: new AbortController().signal,
    onThreadReady() {}, onTurnAccepted() {}, onDelta() {}, onReasoning() {}, onEvent: (method, params) => events.push([method, params as Record<string, unknown>])};
  const result = await adapter.run(input);
  return {result, events, requests: () => requests, reports: events.filter(([method]) => method === 'thread/tokenUsage/updated').map(([, params]) => params)};
}

/** The real turn ledger, fed a turn's events through the run hooks. */
async function ledgerEntry(t: TestContext, dataDir: string, events: Array<[string, Record<string, unknown>]>, status: 'completed' | 'failed') {
  const db = new DatabaseSync(':memory:'); t.after(() => db.close());
  const hooks = {start: [] as Parameters<DomainHooks['onRunStarted']>[0][], event: [] as Parameters<DomainHooks['onProviderEvent']>[0][], settle: [] as Parameters<DomainHooks['onRunSettled']>[0][]};
  const ctx = {dataDir, db: () => db, emit() {}, hooks: {onRunStarted: (fn: typeof hooks.start[number]) => { hooks.start.push(fn); return () => {}; }, onProviderEvent: (fn: typeof hooks.event[number]) => { hooks.event.push(fn); return () => {}; }, onRunSettled: (fn: typeof hooks.settle[number]) => { hooks.settle.push(fn); return () => {}; }}} as unknown as DomainContext;
  const ledger = new TurnLedger(db); t.after(attachTurnLedger(ctx, () => ledger));
  const chat = {id: 'chat', providerId: 'fixture', model: 'mock-model', title: 'Chat'} as never;
  for (const fn of hooks.start) fn({runId: 'run-1', chat, cwd: undefined} as never);
  for (const [method, params] of events) for (const fn of hooks.event) fn({chat, method, params} as never);
  for (const fn of hooks.settle) await fn({runId: 'run-1', chat, status} as never);
  return ledger.list()[0];
}

// Spec: MUS-SPEC-17-1297A (docs/spec/clauses/17-usage-cost-and-ledger.md#mus-spec-17-1297a)
test('#1297 a three-round Messages turn records every round in the ledger and the meter shows the third round', async t => {
  const cwd = await workspace(t);
  const rounds: Usage[] = [{fresh: 1000, read: 0, write: 500, output: 10}, {fresh: 300, read: 1500, write: 200, output: 20}, {fresh: 100, read: 2000, write: 0, output: 30}];
  const run = await runTurn(cwd, [() => reply(rounds[0]!, 'toolu_1'), () => reply(rounds[1]!, 'toolu_2'), () => reply(rounds[2]!)]);
  assert.equal(run.result.status, 'completed', run.result.errorMessage ?? 'turn did not complete'); assert.equal(run.result.finalMessage, 'Done.'); assert.equal(run.requests(), 3);
  assert.equal(run.reports.length, 3, 'one usage report per billed round');
  assert.deepEqual(run.reports.map(report => (report.tokenUsage as {last: unknown}).last), [
    {inputTokens: 1500, cachedInputTokens: 0, cacheWriteTokens: 500, outputTokens: 10, totalTokens: 1510},
    {inputTokens: 2000, cachedInputTokens: 1500, cacheWriteTokens: 200, outputTokens: 20, totalTokens: 2020},
    {inputTokens: 2100, cachedInputTokens: 2000, outputTokens: 30, totalTokens: 2130},
  ]);

  const entry = await ledgerEntry(t, cwd, run.events, 'completed');
  assert.deepEqual(entry?.tokens, {input: 5600, cached: 3500, output: 60, reasoning: 0, cacheWrite: 700}, 'before #1297 only the last round’s 2,100 input was recorded');

  // The usage table (models domain) adds each round as one request.
  let cursor: UsageCursor | undefined, requests = 0, input = 0;
  for (const [method, params] of run.events) { const step = usageStep(cursor, method, params); if (step) { cursor = step.cursor; requests += step.delta.requests; input += step.delta.inputTokens; } }
  assert.equal(requests, 3); assert.equal(input, 5600);

  // The context meter still shows what the latest request held, not the sum.
  const meter = run.events.reduce((snapshot, [method, params]) => applyProviderEvent(snapshot, method, params) ?? snapshot, EMPTY_CONTEXT_TELEMETRY);
  assert.equal(meter.usedTokens, 2130);
});

// Spec: MUS-SPEC-17-1297B (docs/spec/clauses/17-usage-cost-and-ledger.md#mus-spec-17-1297b)
test('#1297 the rounds of a Messages turn that later fails are still billed', async t => {
  const cwd = await workspace(t);
  const run = await runTurn(cwd, [() => reply({fresh: 1000, read: 0, write: 0, output: 10}, 'toolu_1'), () => reply({fresh: 200, read: 1000, write: 0, output: 20}, 'toolu_2'), () => new Response(JSON.stringify({error: {message: 'Synthetic upstream failure'}}), {status: 500})]);
  assert.equal(run.result.status, 'failed'); assert.equal(run.requests(), 3);
  assert.equal(run.reports.length, 2, 'the two rounds that finished before the failure');
  const entry = await ledgerEntry(t, cwd, run.events, 'failed');
  assert.deepEqual(entry?.tokens, {input: 2200, cached: 1000, output: 30, reasoning: 0}, 'before #1297 a failed turn recorded nothing');
});

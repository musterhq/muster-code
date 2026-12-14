import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createAgentService} from '../src/runtime/service.ts';
import type {ProviderAdapter, ProviderInput, ProviderResult} from '../src/runtime/provider.ts';
import type {TimelineItem} from '../src/shared/protocol.ts';
import {FORK_DIGEST_BYTES, askLedger, askLedgerBudget, handoverBudget, transcriptDigest} from '../src/runtime/chat-fork.ts';

// #910: what a fresh provider conversation is told about the chat so far (an engine switch, an expired thread, a fork).
// Every request the person made is carried word for word; only tool output is left out.
const item = (n: number, kind: TimelineItem['kind'], text: string): TimelineItem => ({id: `i${n}`, chatId: 'c', kind, text, createdAt: '2026-01-01T00:00:00.000Z', ...(kind === 'tool' ? {status: 'completed', data: {name: text.split('\n')[0], output: 'SECRET TOOL OUTPUT'}} : {})});
const request = (n: number) => `REQ-${String(n).padStart(3, '0')}: please rename widget-${n} to gadget-${n} in src/part-${n}.ts and keep the "legacy" export, then say DONE-${n}.`;
/** A long chat: a request, some tool rows and a reply, repeated. */
function longChat(requests: number, pad = ''): TimelineItem[] {
  const items: TimelineItem[] = [];
  for (let n = 1; n <= requests; n++) {
    items.push(item(n * 10, 'user', request(n) + pad));
    items.push(item(n * 10 + 1, 'tool', `npm test -- part-${n}\nSECRET TOOL OUTPUT`));
    items.push(item(n * 10 + 2, 'assistant', `REPLY-${String(n).padStart(3, '0')}: renamed widget-${n}; tests pass.`));
  }
  return items;
}
const bytes = (text: string) => Buffer.byteLength(text);

// Spec: MUS-SPEC-03-910L (docs/spec/clauses/03-providers-models-and-accounts.md#mus-spec-03-910l)
test('a handover quotes every request in a long chat word for word, in order, with the replies and no tool output', () => {
  const items = longChat(120);
  const digest = transcriptDigest(items, undefined, handoverBudget(128_000));
  let from = 0;
  for (let n = 1; n <= 120; n++) {
    const at = digest.indexOf(`User: ${request(n)}`, from);
    assert.ok(at >= from, `request ${n} is quoted in full, after the one before it`);
    from = at;
  }
  assert.match(digest, /REPLY-120: renamed widget-120/, 'the newest reply is carried');
  assert.match(digest, /Tool \(completed\): npm test -- part-120/, 'recent tool steps appear as labels');
  assert.doesNotMatch(digest, /SECRET TOOL OUTPUT/, 'tool output is never carried');
  assert.doesNotMatch(digest, /\[… /, 'nothing was left out, so no line says so');
  assert.ok(bytes(digest) <= handoverBudget(128_000) + 400, 'inside the budget');
});

// Spec: MUS-SPEC-03-910M (docs/spec/clauses/03-providers-models-and-accounts.md#mus-spec-03-910m)
test('when the budget cannot hold everything, requests are shortened last and the digest says what it left out', () => {
  const budget = FORK_DIGEST_BYTES;
  const paste = (n: number) => `PASTE-HEAD-${n} ` + 'log line that nobody needs twice\n'.repeat(20_000) + `PASTE-TAIL-${n}`;
  // One enormous paste among ordinary requests: the ordinary ones stay whole, the paste keeps its start and its end.
  const mixed = [item(1, 'user', request(1)), item(2, 'assistant', 'ok'), item(3, 'user', paste(1)), item(4, 'assistant', 'ok'), ...Array.from({length: 20}, (_, n) => item(10 + n, 'user', request(100 + n)))];
  const one = transcriptDigest(mixed, undefined, budget);
  for (const n of [1, ...Array.from({length: 20}, (_, k) => 100 + k)]) assert.ok(one.includes(`User: ${request(n)}`), `request ${n} stays whole beside the paste`);
  assert.match(one, /PASTE-HEAD-1/); assert.match(one, /PASTE-TAIL-1/);
  assert.match(one, /\[… \d+ characters left out of this message …\]/, 'a shortened request is marked');
  assert.ok(bytes(one) <= budget + 400, 'inside the budget');
  // More requests than any budget holds: the first and the newest are kept, and the count of the rest is stated.
  const many = Array.from({length: 3000}, (_, n) => item(n, 'user', `ASK-${String(n).padStart(4, '0')} ${'w'.repeat(380)}`));
  const crowd = transcriptDigest(many, undefined, budget);
  assert.match(crowd, /ASK-0000/, 'the first request is kept'); assert.match(crowd, /ASK-2999/, 'the newest request is kept');
  const left = Number(/(\d+) earlier requests? left out/.exec(crowd)?.[1]);
  assert.ok(left > 2000 && left < 3000, 'the digest says how many requests it left out');
  assert.equal((crowd.match(/User: ASK-/g) ?? []).length + left, 3000, 'every request is either quoted or counted');
  assert.ok(bytes(crowd) <= budget + 400, 'inside the budget');
});

// Spec: MUS-SPEC-03-910N (docs/spec/clauses/03-providers-models-and-accounts.md#mus-spec-03-910n)
test('replies fill what the requests leave, newest first and shortened to 4 KB, and the newest reply is always carried', () => {
  const budget = FORK_DIGEST_BYTES;
  const items: TimelineItem[] = [];
  for (let n = 1; n <= 40; n++) { items.push(item(n * 10, 'user', `ASK-${n}`)); items.push(item(n * 10 + 1, 'assistant', `ANSWER-${n} ` + 'detail '.repeat(1500))); }
  const digest = transcriptDigest(items, undefined, budget);
  for (let n = 1; n <= 40; n++) assert.match(digest, new RegExp(`User: ASK-${n}\\b`), `request ${n} is carried`);
  assert.match(digest, /ANSWER-40 /, 'the newest reply is carried');
  assert.ok(!digest.includes('ANSWER-1 '), 'the oldest reply is the first to go when the budget is full');
  assert.match(digest, /\[… \d+ earlier assistant repl(y|ies) left out …\]/, 'the gap is stated');
  for (const reply of digest.split('\n</earlier-conversation>')[0]!.split('\n\n').filter(part => part.startsWith('Assistant: '))) assert.ok(bytes(reply) <= 4 * 1024 + 16, 'each reply is shortened to 4 KB');
  assert.ok(bytes(digest) <= budget + 400, 'inside the budget');
});

// Spec: MUS-SPEC-03-910O (docs/spec/clauses/03-providers-models-and-accounts.md#mus-spec-03-910o)
test('the handover budget follows the new model’s window: a fifth of it at four bytes a token, never under 24 KB or over 256 KB', () => {
  assert.equal(handoverBudget(8_000), FORK_DIGEST_BYTES, 'a small window gets the floor');
  assert.equal(handoverBudget(undefined), FORK_DIGEST_BYTES, 'an unknown window gets the floor');
  assert.equal(handoverBudget(Number.NaN), FORK_DIGEST_BYTES);
  assert.equal(handoverBudget(128_000), 102_400, 'a fifth of the window, at four bytes a token');
  assert.equal(handoverBudget(272_000), 217_600);
  assert.equal(handoverBudget(2_000_000), 256 * 1024, 'a huge window is capped');
});

// ---- Through the service: a provider switch and a thread that went missing ----
const info: ProviderAdapter['info'] = () => [
  {id: 'engine-a', name: 'Engine A', available: true, bindingId: 'acct-a', identityMasked: 'a', models: [{id: 'big-model', name: 'Big', contextWindow: 1_000_000}, {id: 'small-model', name: 'Small', contextWindow: 8_000}]},
  {id: 'engine-b', name: 'Engine B', available: true, bindingId: 'acct-b', identityMasked: 'b', models: [{id: 'big-model', name: 'Big', contextWindow: 1_000_000}, {id: 'small-model', name: 'Small', contextWindow: 8_000}]},
];
async function until(check: () => boolean | Promise<boolean>, label = 'condition') { for (let i = 0; i < 1500; i++) { if (await check()) return; await new Promise(resolve => setTimeout(resolve, 2)); } assert.fail(`${label} not reached`); }
function scripted(options: {resetOnRun?: number; compactOnRun?: number | number[]; failOnRun?: number} = {}) {
  const inputs: ProviderInput[] = [], seeds: Array<string | undefined> = [];
  const provider: ProviderAdapter = {info, stop: async () => true, release: async () => {}, dispose() {},
    async run(input) {
      inputs.push(input);
      const threadId = input.chat.providerThreadId ?? `${input.chat.providerId}-thread-${inputs.length}`;
      if (options.resetOnRun === inputs.length) seeds.push(input.onThreadReset?.(threadId, 'missing-thread'));
      input.onThreadReady?.(threadId);
      // A provider that summarised its own thread in the middle of this turn (Codex thread/compacted, Claude Code compact_boundary).
      if ([options.compactOnRun ?? []].flat().includes(inputs.length)) input.onEvent?.('thread/compacted', {threadId});
      if (options.failOnRun === inputs.length) return {status: 'failed', finalMessage: '', errorMessage: 'the engine stopped', dispatchState: 'dispatched', threadId} as ProviderResult;
      const reply = `reply-${inputs.length}`; input.onDelta?.(reply);
      return {status: 'completed', finalMessage: reply, threadId, turnId: `turn-${inputs.length}`} as ProviderResult;
    }};
  return {provider, inputs, seeds};
}
async function start(t: TestContext, run: ReturnType<typeof scripted>, model: string) {
  const dataDir = await mkdtemp(join(tmpdir(), 'muster-handover-910-')); t.after(() => rm(dataDir, {recursive: true, force: true}));
  const service = createAgentService({dataDir, provider: run.provider, onEvent() {}}); t.after(() => service.dispose());
  const chat = await service.invoke('chat.create', {});
  await service.invoke('chat.selectProvider', {id: chat.id, providerId: 'engine-a', model});
  const send = async (text: string) => {
    const before = (await service.invoke('chat.timeline', {id: chat.id})).items.filter(entry => entry.kind === 'assistant').length;
    await service.invoke('chat.send', {id: chat.id, text, requestId: crypto.randomUUID()});
    await until(async () => (await service.invoke('chat.timeline', {id: chat.id})).items.filter(entry => entry.kind === 'assistant').length > before, `${text.slice(0, 12)} answered`);
  };
  return {service, chat, send};
}

// Spec: MUS-SPEC-03-910P (docs/spec/clauses/03-providers-models-and-accounts.md#mus-spec-03-910p)
test('after an engine switch the first message there carries every earlier request word for word, sized by the new model’s window', async t => {
  const big = scripted(), a = await start(t, big, 'big-model');
  const small = scripted(), b = await start(t, small, 'small-model');
  const heavy = (n: number) => `${request(n)} ${'context '.repeat(299)}context`;
  for (let n = 1; n <= 30; n++) { await a.send(heavy(n)); await b.send(heavy(n)); }
  await a.service.invoke('chat.selectProvider', {id: a.chat.id, providerId: 'engine-b', model: 'big-model'});
  await b.service.invoke('chat.selectProvider', {id: b.chat.id, providerId: 'engine-b', model: 'small-model'});
  await a.send('What did I ask first?'); await b.send('What did I ask first?');
  const roomy = big.inputs.at(-1)!.prompt, cramped = small.inputs.at(-1)!.prompt;
  for (let n = 1; n <= 30; n++) assert.ok(roomy.includes(`User: ${heavy(n)}`), `request ${n} reaches the new engine whole when the model has room`);
  assert.ok(roomy.endsWith('What did I ask first?'));
  assert.ok(bytes(cramped) < bytes(roomy) / 2, 'a model with a small window gets a much smaller handover');
  assert.ok(bytes(cramped) <= FORK_DIGEST_BYTES + 2_000, 'and it stays near the floor budget');
  assert.match(cramped, /REQ-001/, 'the first request is still carried'); assert.match(cramped, /REQ-030/, 'and so is the newest');
});

// Spec: MUS-SPEC-03-910Q (docs/spec/clauses/03-providers-models-and-accounts.md#mus-spec-03-910q)
test('a thread that went missing is reseeded with every earlier request, not the one being sent', async t => {
  const run = scripted({resetOnRun: 41}), {send} = await start(t, run, 'big-model');
  for (let n = 1; n <= 40; n++) await send(request(n));
  await send('and the one after that');
  const seed = run.seeds[0] ?? '';
  for (let n = 1; n <= 40; n++) assert.ok(seed.includes(`User: ${request(n)}`), `request ${n} is in the seed`);
  assert.ok(!seed.includes('and the one after that'), 'the request being sent is not repeated in the seed');
});

// ---- #910: after the provider compacted its own thread, the next message carries every earlier request ----
// Spec: MUS-SPEC-03-910R (docs/spec/clauses/03-providers-models-and-accounts.md#mus-spec-03-910r)
test('the asks ledger quotes every earlier request word for word, in order, with no replies and no tool output, and is empty for a chat with no requests', () => {
  assert.equal(askLedger([], askLedgerBudget(128_000)), '', 'nothing was asked, so nothing is carried');
  assert.equal(askLedger([item(1, 'assistant', 'hello'), item(2, 'tool', 'ls\nSECRET TOOL OUTPUT')], askLedgerBudget(128_000)), '');
  const ledger = askLedger(longChat(60), askLedgerBudget(128_000));
  let from = 0;
  for (let n = 1; n <= 60; n++) { const at = ledger.indexOf(`User: ${request(n)}`, from); assert.ok(at >= from, `request ${n} is quoted in full, after the one before it`); from = at; }
  assert.match(ledger, /^<earlier-requests>\n/); assert.match(ledger, /<\/earlier-requests>$/);
  assert.match(ledger, /compacted/i, 'it says why the requests are repeated');
  assert.doesNotMatch(ledger, /REPLY-|SECRET TOOL OUTPUT|Tool \(/, 'only what the person asked is carried');
  assert.doesNotMatch(ledger, /\[… /, 'nothing was left out, so no line says so');
  // Too many to hold: the first and the newest stay, and the count of the rest is stated, inside the ledger's own budget.
  const many = Array.from({length: 3000}, (_, n) => item(n, 'user', `ASK-${String(n).padStart(4, '0')} ${'w'.repeat(380)}`));
  const crowd = askLedger(many, askLedgerBudget(128_000));
  assert.match(crowd, /ASK-0000/); assert.match(crowd, /ASK-2999/);
  const left = Number(/(\d+) earlier requests? left out/.exec(crowd)?.[1]);
  assert.equal((crowd.match(/User: ASK-/g) ?? []).length + left, 3000, 'every request is either quoted or counted');
  assert.ok(bytes(crowd) <= askLedgerBudget(128_000) + 400, 'inside the budget');
  assert.ok(askLedgerBudget(128_000) < handoverBudget(128_000), 'it adds less than a full handover to the message');
  assert.equal(askLedgerBudget(undefined), 12 * 1024, 'an unknown window gets the floor');
});

// Spec: MUS-SPEC-03-910S (docs/spec/clauses/03-providers-models-and-accounts.md#mus-spec-03-910s)
test('after the provider compacts its own thread the next message carries every earlier request once, and no other message does', async t => {
  const run = scripted({compactOnRun: 6}), {send} = await start(t, run, 'big-model');
  for (let n = 1; n <= 9; n++) await send(request(n));
  const block = (n: number) => /<earlier-requests>[\s\S]*<\/earlier-requests>/.exec(run.inputs[n - 1]!.prompt)?.[0];
  for (const n of [1, 2, 3, 4, 5, 6, 8, 9]) assert.equal(block(n), undefined, `message ${n} carries no ledger`);
  const ledger = block(7) ?? '';
  for (let n = 1; n <= 6; n++) assert.ok(ledger.includes(`User: ${request(n)}`), `request ${n} is carried after the compaction`);
  assert.ok(!ledger.includes(request(7)), 'the request being sent is not repeated inside the ledger');
  assert.ok(run.inputs[6]!.prompt.endsWith(`Current user request:\n${request(7)}`), 'the request itself still ends the message');
});

// Spec: MUS-SPEC-03-910T (docs/spec/clauses/03-providers-models-and-accounts.md#mus-spec-03-910t)
test('the ledger is carried again until a message that carried it completes, and it survives a restart', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'muster-handover-910-')); t.after(() => rm(dataDir, {recursive: true, force: true}));
  const first = scripted({compactOnRun: 3, failOnRun: 4});
  const one = createAgentService({dataDir, provider: first.provider, onEvent() {}});
  const chat = await one.invoke('chat.create', {});
  await one.invoke('chat.selectProvider', {id: chat.id, providerId: 'engine-a', model: 'big-model'});
  const answered = async (service: typeof one, text: string, count: number) => {
    await service.invoke('chat.send', {id: chat.id, text, requestId: crypto.randomUUID()});
    await until(async () => { const snapshot = await service.invoke('app.snapshot', undefined); return snapshot.chats.find(entry => entry.id === chat.id)?.status !== 'running' && (await service.invoke('chat.timeline', {id: chat.id})).items.filter(entry => entry.kind === 'user').length === count; }, `${text.slice(0, 12)} settled`);
  };
  for (let n = 1; n <= 4; n++) await answered(one, request(n), n);
  assert.ok(!/<earlier-requests>/.test(first.inputs[2]!.prompt), 'the message that was running when the provider compacted does not carry it');
  assert.ok(first.inputs[3]!.prompt.includes(`User: ${request(1)}`), 'the next message does, and that one failed');
  await one.dispose();
  // The app was closed in between: the ledger is still owed.
  const second = scripted();
  const two = createAgentService({dataDir, provider: second.provider, onEvent() {}}); t.after(() => two.dispose());
  await answered(two, request(5), 5); await answered(two, request(6), 6);
  const again = second.inputs[0]!.prompt;
  for (let n = 1; n <= 4; n++) assert.ok(again.includes(`User: ${request(n)}`), `request ${n} is carried by the retry after the restart`);
  assert.ok(!/<earlier-requests>/.test(second.inputs[1]!.prompt), 'once a message that carried it has completed, it is not carried again');
});

// Spec: MUS-SPEC-03-910U (docs/spec/clauses/03-providers-models-and-accounts.md#mus-spec-03-910u)
test('after three compactions and a switch of engine the chat can still quote every request, and each reminder is sent once', async t => {
  // The provider compacts during messages 2, 5 and 10: the third leaves a ledger owed just as the person switches engine.
  const run = scripted({compactOnRun: [2, 5, 10]}), {service, chat, send} = await start(t, run, 'big-model');
  for (let n = 1; n <= 10; n++) await send(request(n));
  await service.invoke('chat.selectProvider', {id: chat.id, providerId: 'engine-b', model: 'big-model'});
  await send(request(11)); await send(request(12));
  const prompt = (n: number) => run.inputs[n - 1]!.prompt, ledgerOf = (n: number) => /<earlier-requests>[\s\S]*<\/earlier-requests>/.exec(prompt(n))?.[0];
  for (const [n, earlier] of [[3, 2], [6, 5]] as const) for (let k = 1; k <= earlier; k++) assert.ok(ledgerOf(n)?.includes(`User: ${request(k)}`), `message ${n} reminds the engine of request ${k}`);
  for (const n of [1, 2, 4, 5, 7, 8, 9, 10, 12]) assert.equal(ledgerOf(n), undefined, `message ${n} carries no ledger`);
  for (let k = 1; k <= 10; k++) assert.ok(prompt(11).includes(`User: ${request(k)}`), `the new engine is told request ${k} word for word`);
  assert.equal(ledgerOf(11), undefined, 'the handover already carries every request, so the ledger is not added on top of it');
  assert.ok(!prompt(12).includes('<earlier-conversation>'), 'and neither is repeated on the message after');
});

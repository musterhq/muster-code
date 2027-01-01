/** #1323: the asks ledger no longer cuts a long request to a few hundred bytes. A request over 4 KB is kept whole in a file
 *  stored with the chat; the ledger carries its path and a quoted extract, and short requests stay inline as before. */
import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createAgentService} from '../src/runtime/service.ts';
import type {ProviderAdapter, ProviderInput, ProviderResult} from '../src/runtime/provider.ts';
import type {TimelineItem} from '../src/shared/protocol.ts';
import {LONG_ASK_BYTES, askLedger, askLedgerBudget} from '../src/runtime/chat-fork.ts';

/** A 70 KB requirements paste: numbered sections with headings, and a question after it. */
function requirement(): string {
  const sections = Array.from({length: 90}, (_, n) => `## ${n + 1}. Requirement area ${n + 1}\n${Array.from({length: 9}, (_, k) => `- R${n + 1}.${k + 1}: the widget-${n + 1} service must keep field ${k + 1} exactly as stored and log every change to it.`).join('\n')}\n`);
  return `Build the settlement service to this spec. Follow every numbered requirement.\n\n${sections.join('\n')}\nFinal question: which requirements conflict with R7.3?`;
}
const bytes = (text: string) => Buffer.byteLength(text);
const pathIn = (ledger: string) => /saved word for word in (\S+) — read that file/.exec(ledger)?.[1];

// Spec: MUS-SPEC-03-1323E (docs/spec/clauses/03-providers-models-and-accounts.md#mus-spec-03-1323e)
test('a long request is kept whole outside the ledger, which carries its path and a quoted extract; short requests stay inline', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'muster-asks-1323-')); t.after(() => rm(dir, {recursive: true, force: true, maxRetries: 5}));
  const long = requirement();
  assert.ok(bytes(long) >= 70 * 1024, 'the paste is at least 70 KB');
  const items: TimelineItem[] = [long, 'Now start with section 3.', 'Also keep the legacy export.'].map((text, n) => ({id: `u${n}`, chatId: 'c', kind: 'user', text, createdAt: '2027-01-01T00:00:00.000Z'}));
  const kept = new Map<string, string>();
  const keep = (item: TimelineItem, text: string) => { kept.set(item.id, text); return join(dir, `ask-${item.id}.md`); };
  for (const window of [8_000, 1_000_000]) {
    const ledger = askLedger(items, askLedgerBudget(window), keep);
    assert.equal(pathIn(ledger), join(dir, 'ask-u0.md'), `window ${window}: the ledger names the file`);
    assert.ok(ledger.includes('User: Now start with section 3.') && ledger.includes('User: Also keep the legacy export.'), 'short requests are quoted whole');
    assert.ok(ledger.includes('Build the settlement service to this spec.'), 'the extract keeps the start');
    assert.ok(ledger.includes('Final question: which requirements conflict with R7.3?'), 'and the end');
    assert.ok(ledger.includes('## 30. Requirement area 30'), 'and the outline in between');
    assert.ok(bytes(ledger) <= askLedgerBudget(window) + 400, 'the ledger stays inside its budget');
    assert.ok(bytes(ledger) < 8 * 1024, 'the long request does not ride in the prompt');
  }
  assert.equal(kept.get('u0')?.trim(), long.trim(), 'what is stored is the whole request');
  assert.ok(!kept.has('u1') && !kept.has('u2'), 'short requests are not stored');
  assert.equal(LONG_ASK_BYTES, 4 * 1024);
  // Without a place to keep it (no chat storage) the ledger shortens it as before.
  assert.equal(pathIn(askLedger(items, askLedgerBudget(8_000))), undefined);
});

function scripted(compactOnRun: number[]) {
  const inputs: ProviderInput[] = [];
  const provider: ProviderAdapter = {info: () => [{id: 'engine', name: 'Engine', available: true, bindingId: 'acct', identityMasked: 'a', models: [{id: 'model', name: 'Model', contextWindow: 200_000}]}],
    stop: async () => true, release: async () => {}, dispose() {},
    async run(input) {
      inputs.push(input);
      const threadId = input.chat.providerThreadId ?? 'thread-1';
      input.onThreadReady?.(threadId);
      if (compactOnRun.includes(inputs.length)) input.onEvent?.('thread/compacted', {threadId});
      input.onDelta?.(`reply-${inputs.length}`);
      return {status: 'completed', finalMessage: `reply-${inputs.length}`, threadId, turnId: `turn-${inputs.length}`} as ProviderResult;
    }};
  return {provider, inputs};
}
async function until(check: () => Promise<boolean>) { for (let i = 0; i < 1500; i++) { if (await check()) return; await new Promise(resolve => setTimeout(resolve, 2)); } assert.fail('not answered'); }

// Spec: MUS-SPEC-03-1323F (docs/spec/clauses/03-providers-models-and-accounts.md#mus-spec-03-1323f)
test('a 70 KB requirement survives several compactions: each ledger points at the same stored file, which reads back whole', async (t: TestContext) => {
  const dataDir = await mkdtemp(join(tmpdir(), 'muster-asks-1323-')); t.after(() => rm(dataDir, {recursive: true, force: true, maxRetries: 5}));
  const run = scripted([2, 4, 6]);
  const service = createAgentService({dataDir, provider: run.provider, onEvent() {}}); t.after(() => service.dispose());
  const chat = await service.invoke('chat.create', {});
  await service.invoke('chat.selectProvider', {id: chat.id, providerId: 'engine', model: 'model'});
  const send = async (text: string) => {
    const before = (await service.invoke('chat.timeline', {id: chat.id})).items.filter(entry => entry.kind === 'assistant').length;
    await service.invoke('chat.send', {id: chat.id, text, requestId: crypto.randomUUID()});
    await until(async () => (await service.invoke('chat.timeline', {id: chat.id})).items.filter(entry => entry.kind === 'assistant').length > before);
  };
  const long = requirement();
  await send(long);
  for (let n = 2; n <= 7; n++) await send(`Step ${n}: carry on with section ${n}.`);
  const ledgerOf = (n: number) => /<earlier-requests>[\s\S]*<\/earlier-requests>/.exec(run.inputs[n - 1]!.prompt)?.[0];
  const paths = new Set<string>();
  for (const n of [3, 5, 7]) {
    const ledger = ledgerOf(n);
    assert.ok(ledger, `message ${n} carries the ledger after the compaction before it`);
    const path = pathIn(ledger!);
    assert.ok(path, `message ${n}: the ledger points at the stored request`);
    paths.add(path!);
    assert.ok(ledger!.includes('Final question: which requirements conflict with R7.3?'));
    assert.ok(bytes(ledger!) < 8 * 1024, `message ${n}: the 70 KB request is not pasted into the prompt again`);
    for (let k = 2; k < n; k++) assert.ok(ledger!.includes(`User: Step ${k}: carry on with section ${k}.`), `message ${n}: short request ${k} is quoted whole`);
  }
  assert.equal(paths.size, 1, 'every compaction reuses the one stored file');
  const [path] = [...paths];
  assert.ok(path!.startsWith(join(dataDir, 'attachments', chat.id)), 'it is stored with the chat, next to its attachments');
  assert.equal((await readFile(path!, 'utf8')).trim(), long.trim(), 'the full text reads back word for word');
  await service.invoke('chat.delete', {id: chat.id});
  assert.equal(existsSync(path!), false, 'and it goes when the chat is deleted');
});

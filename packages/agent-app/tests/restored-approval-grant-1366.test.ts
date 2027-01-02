/**
 * #1366: approving a card restored after a restart grants that one request. The agent, continuing its chat, asks for the same
 * command again (the old provider request ended with the old process); Muster answers it at once from the grant instead of
 * raising a second card, and the command runs once. While the restored card waits, the chat reads only as needing the person,
 * and the carry-on message never renames the chat.
 * Local fakes only: a scripted provider that re-asks like a CLI agent does, and the real service on a scratch data directory,
 * closed and opened again on the same directory. No model or provider CLI is called.
 */
import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {createAgentService} from '../src/runtime/service.ts';
import type {ProviderAdapter, ProviderInput} from '../src/runtime/provider.ts';
import {displayStatus} from '../src/renderer/components/runStatus.ts';

type Service = ReturnType<typeof createAgentService>;
type Item = Record<string, any>;
async function until<T>(check: () => T | Promise<T>, label: string): Promise<Exclude<NonNullable<T>, false>> {
  for (let i = 0; i < 2000; i++) { const v = await check(); if (v) return v as Exclude<NonNullable<T>, false>; await new Promise(r => setTimeout(r, 3)); }
  assert.fail(`${label} not reached`);
}

/**
 * The provider is a CLI agent on an in-process route (its work dies with Muster). Every turn it starts the command's tool row,
 * asks to run it, and runs it only when accepted; `ran` counts the runs. So after a restart, continuing the chat asks again.
 */
async function bench(t: TestContext, command = 'python3 -m pytest -q') {
  let releaseCarryOn: () => void = () => {}, holdCarryOn = false;
  const carryOnGate = new Promise<void>(resolve => { releaseCarryOn = resolve; });
  const dataDir = await mkdtemp(join(tmpdir(), 'muster-1366-'));
  const folder = await mkdtemp(join(tmpdir(), 'muster-1366-folder-'));
  const calls: ProviderInput[] = [];
  let ran = 0, toolSeq = 0;
  const provider: ProviderAdapter = {
    info: () => [{id: 'local-cli', name: 'Local CLI', available: true, identityMasked: 'configured', models: [{id: 'cli-model', name: 'CLI model'}]}],
    stop: async () => true, dispose() {},
    async run(input) {
      calls.push(input);
      if (holdCarryOn && calls.length === 2) await carryOnGate;
      input.onTurnAccepted?.({threadId: `thr-${input.chat.id}`, turnId: `turn-${calls.length}`, dispatchState: 'dispatched'});
      // Told the person declined, the agent does not ask again.
      if (/declined/i.test(input.prompt)) return {status: 'completed', finalMessage: 'Understood, not running it.', dispatchState: 'dispatched'};
      const itemId = `tool-${++toolSeq}`;
      input.onEvent('item/started', {item: {id: itemId, type: 'commandExecution', command}});
      const answer = await input.onRequest('item/commandExecution/requestApproval', {command, cwd: input.cwd, itemId});
      const accepted = (answer as {decision?: string} | undefined)?.decision?.startsWith('accept');
      if (accepted) ran++;
      input.onEvent('item/completed', {item: {id: itemId, type: 'commandExecution', command, status: accepted ? 'completed' : 'declined', exitCode: accepted ? 0 : null}});
      return {status: 'completed', finalMessage: accepted ? '3 passed.' : 'Not run.', dispatchState: 'dispatched'};
    },
  };
  let current: Service | undefined;
  const open = () => { current = createAgentService({dataDir, provider, onEvent() {}}); return current; };
  const close = async () => { const s = current; current = undefined; await s?.dispose(); };
  /** kill -9: the instance is dropped without disposing it, so nothing is settled. */
  const crash = () => { current = undefined; };
  t.after(async () => { await close(); await rm(dataDir, {recursive: true, force: true, maxRetries: 5}); await rm(folder, {recursive: true, force: true}); });
  return {folder, calls, open, close, crash, ran: () => ran, holdCarryOn: () => { holdCarryOn = true; }, releaseCarryOn: () => releaseCarryOn()};
}
const items = async (s: Service, chatId: string) => (await s.invoke('chat.timeline', {id: chatId})).items as unknown as Item[];
const cards = async (s: Service, chatId: string) => (await items(s, chatId)).filter(i => i.kind === 'approval');
const chatOf = async (s: Service, chatId: string) => (await s.invoke('app.snapshot', undefined)).chats.find(c => c.id === chatId)!;
/** A chat on the in-process route, waiting on its command's card; then Muster quits and starts again. */
async function restoredCard(b: Awaited<ReturnType<typeof bench>>, how: 'quit' | 'crash' = 'quit') {
  let s = b.open();
  const folder = await s.invoke('folder.add', {path: b.folder});
  const chat = await s.invoke('chat.create', {folderId: folder.id});
  await s.invoke('chat.selectProvider', {id: chat.id, providerId: 'local-cli', model: 'cli-model'});
  await s.invoke('chat.setPermissionMode', {id: chat.id, permissionMode: 'workspace'});
  await s.invoke('chat.send', {id: chat.id, text: 'Run `python3 -m pytest -q` in a shell and tell me the result.', requestId: randomUUID()});
  const card = await until(async () => (await cards(s, chat.id)).find(i => i.status === 'pending'), 'the approval card');
  const title = (await chatOf(s, chat.id)).title;
  if (how === 'crash') b.crash(); else await b.close();
  s = b.open();
  await until(async () => (await cards(s, chat.id)).find(i => i.id === card.id && i.status === 'pending'), 'the restored card');
  return {s, chatId: chat.id, card, title};
}

// Spec: MUS-SPEC-05-1366A (docs/spec/clauses/05-access-modes-and-approvals.md#mus-spec-05-1366a)
test('#1366 approving a restored card runs the command once, with no second card', async t => {
  const b = await bench(t);
  const {s, chatId, card} = await restoredCard(b);
  assert.equal(b.ran(), 0, 'nothing ran before the approval');
  await s.invoke('approval.respond', {id: card.id, approved: true});
  await until(() => b.calls.length === 2, 'the chat to continue');
  await until(async () => (await chatOf(s, chatId)).status === 'completed', 'the carry-on turn to finish');
  assert.equal(b.ran(), 1, 'the approved command ran once');
  const all = await cards(s, chatId);
  assert.equal(all.length, 1, `one card, no second one: ${all.map(i => i.status).join(', ')}`);
  assert.equal(all[0]!.status, 'approved');
  // The grant is used up: a later identical request asks again.
  await s.invoke('chat.send', {id: chatId, text: 'Run it once more.', requestId: randomUUID()});
  await until(async () => (await cards(s, chatId)).filter(i => i.status === 'pending').length === 1, 'a new card for the next identical request');
  assert.equal(b.ran(), 1, 'and it waits for the person');
});

// Spec: MUS-SPEC-05-1366B (docs/spec/clauses/05-access-modes-and-approvals.md#mus-spec-05-1366b)
test('#1366 while a restored card waits, the chat reads only as needing the person', async t => {
  const b = await bench(t);
  const {s, chatId, card} = await restoredCard(b);
  const chat = await chatOf(s, chatId), timeline = await items(s, chatId);
  assert.equal(displayStatus(chat, timeline as never), 'waiting', `header and sidebar status: ${displayStatus(chat, timeline as never)}`);
  assert.equal(chat.error ?? null, null, 'no "Muster closed while this was running" banner');
  assert.deepEqual(timeline.filter(i => i.kind === 'notice').map(i => i.text), [], 'and no such notice in the chat');
  const row = timeline.find(i => i.kind === 'tool');
  assert.equal(row?.status, 'running', 'the tool row is not Stopped');
  assert.equal(row?.data?.awaitingApproval, card.id, 'it reads Waiting for approval, blocked on the restored card');
  assert.equal((await s.invoke('app.snapshot', undefined) as unknown as {attention: {totalRequests: number}}).attention.totalRequests, 1, 'Needs you · 1');
  // Once the card is answered (declined here), the old row is settled, and the chat no longer reads as waiting.
  await s.invoke('approval.respond', {id: card.id, approved: false});
  await until(() => b.calls.length === 2, 'the agent to hear the answer');
  await until(async () => (await chatOf(s, chatId)).status === 'completed', 'the carry-on turn to finish');
  const after = await items(s, chatId);
  assert.notEqual(after.find(i => i.id === row!.id)?.status, 'running', 'the restored row does not spin forever');
});

// Spec: MUS-SPEC-05-1366D (docs/spec/clauses/05-access-modes-and-approvals.md#mus-spec-05-1366d)
test('#1366 after a crash, a restored card also reads only as needing the person, and approving it runs the command once', async t => {
  const b = await bench(t);
  const {s, chatId, card} = await restoredCard(b, 'crash');
  const chat = await chatOf(s, chatId), timeline = await items(s, chatId);
  assert.equal(displayStatus(chat, timeline as never), 'waiting', `header and sidebar status: ${displayStatus(chat, timeline as never)}`);
  assert.equal(chat.error ?? null, null, 'no "Muster closed while this was running" banner');
  assert.deepEqual(timeline.filter(i => i.kind === 'notice').map(i => i.text), [], 'and no such notice in the chat');
  assert.equal(timeline.find(i => i.kind === 'tool')?.data?.awaitingApproval, card.id, 'the tool row reads Waiting for approval, not Stopped');
  await s.invoke('approval.respond', {id: card.id, approved: true});
  await until(async () => (await chatOf(s, chatId)).status === 'completed', 'the carry-on turn to finish');
  assert.equal(b.ran(), 1, 'the approved command ran once');
  assert.deepEqual((await cards(s, chatId)).map(i => i.status), ['approved'], 'no second card');
});

// Spec: MUS-SPEC-05-1366C (docs/spec/clauses/05-access-modes-and-approvals.md#mus-spec-05-1366c)
test('#1366 the carry-on message after a restored approval does not rename the chat', async t => {
  const b = await bench(t);
  b.holdCarryOn();
  t.after(() => b.releaseCarryOn());
  const {s, chatId, card, title} = await restoredCard(b);
  await s.invoke('approval.respond', {id: card.id, approved: true});
  await until(() => b.calls.length === 2, 'the chat to continue');
  // While the carry-on turn runs (the chat is renamed, if at all, when that message is recorded).
  const during = (await chatOf(s, chatId)).title;
  b.releaseCarryOn();
  assert.equal(during, title, `the title is not taken from the carry-on message: ${during}`);
  await until(async () => (await chatOf(s, chatId)).status === 'completed', 'the carry-on turn to finish');
  const after = (await chatOf(s, chatId)).title;
  assert.doesNotMatch(after, /restarted|waiting for approval/i, `nor after it: ${after}`);
});

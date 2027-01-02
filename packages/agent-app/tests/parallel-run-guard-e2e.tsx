/**
 * CHAT-06 end to end: the real runtime and the real renderer store. A new chat, or a chat whose edits do not
 * overlap, just runs in a checkout where another chat is working (#1355). Only a chat that edited the same
 * uncommitted file as the running one is asked: queue waits for the other run, cancel sends nothing, run anyway
 * sends now, and "Run in a worktree" opens a new chat on its own branch and checkout.
 */
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {appendFile, mkdtemp, mkdir, realpath, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {createAgentService} from '../src/runtime/service';
import type {ProviderAdapter, ProviderResult} from '../src/runtime/provider';
import type {AgentEvent} from '../src/shared/protocol';

const root = await realpath(await mkdtemp(join(tmpdir(), 'muster-parallel-e2e-')));
const repo = join(root, 'repo'); await mkdir(repo);
const git = (...args: string[]) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], {cwd: repo});
git('init', '-q'); git('config', 'gc.auto', '0'); await writeFile(join(repo, 'a.ts'), 'a\n'); git('add', '.'); git('commit', '-qm', 'init');
const listeners = new Set<(event: AgentEvent) => void>();
const gates = new Map<string, (result: ProviderResult) => void>();
const dispatched: string[] = [];
const provider: ProviderAdapter = {
  info: () => [{id: 'hybrow', name: 'Hybrow', available: true, identityMasked: 'Hidden', bindingId: 'gateway', models: [{id: 'claude/claude-fable-5', name: 'Fable'}]}],
  dispose() {},
  async stop(id) { gates.get(id)?.({status: 'failed', finalMessage: '', recovery: {kind: 'cancelled', retryable: false, reason: 'Stopped.'}}); return true; },
  async run(input) {
    dispatched.push(input.chat.id);
    // A message that says "edit" changes a.ts (left uncommitted), as an agent's file edit would.
    if (input.prompt.includes('edit')) {
      await appendFile(join(input.cwd, 'a.ts'), `${input.chat.id}\n`);
      input.onEvent('item/completed', {item: {id: `edit-${dispatched.length}`, type: 'fileChange', status: 'completed', changes: [{path: 'a.ts', kind: {type: 'update'}}]}});
    }
    return new Promise(resolve => gates.set(input.chat.id, resolve));
  },
};
const service = createAgentService({dataDir: join(root, 'state'), provider, onEvent: event => { for (const listener of listeners) listener(event); }});
const saved = new Map<string, string>();
Object.assign(globalThis, {
  localStorage: {getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, value: string) => void saved.set(key, value), removeItem: (key: string) => void saved.delete(key)},
  window: {setTimeout, clearTimeout, addEventListener() {}, removeEventListener() {}, dispatchEvent() { return true; }, innerWidth: 1400, muster: {
    subscribe(listener: (event: AgentEvent) => void) { listeners.add(listener); return () => listeners.delete(listener); },
    invoke: (command: string, input: unknown) => (service.invoke as (c: string, i: unknown) => Promise<unknown>)(command, input),
  }},
});
const until = async (label: string, check: () => boolean, ms = 5000) => { const end = Date.now() + ms; while (!check()) { if (Date.now() > end) throw new Error(`timed out: ${label}`); await sleep(10); } };
let failed = false;
try {
  const folder = await service.invoke('folder.add', {path: repo});
  const store = await import('../src/renderer/store');
  const guard = await import('../src/renderer/components/ParallelRunGuard');
  await store.boot();
  const status = (id: string) => store.getState().snapshot?.chats.find(chat => chat.id === id)?.status;
  const settle = async (id: string) => { await until(`run ${id} dispatched`, () => gates.has(id)); gates.get(id)!({status: 'completed', finalMessage: 'done'}); gates.delete(id); };
  const a = await service.invoke('chat.create', {folderId: folder.id});
  const b = await service.invoke('chat.create', {folderId: folder.id});
  const d = await service.invoke('chat.create', {folderId: folder.id});
  const other = await service.invoke('chat.create', {});
  const hasUserTurn = (id: string) => (store.getState().timelines[id]?.value ?? []).some(item => item.kind === 'user');

  // No sibling running → no question, straight send.
  assert.equal(await guard.sendWithCheckoutGuard(a.id, {hasAttachments: false}, target => store.sendMessage(target, 'first run, edit a.ts')), true);
  await until('A is running', () => status(a.id) === 'running');
  assert.equal(guard.pendingParallelRun(), null, 'the first run in a checkout never asks');
  // A chat without a folder never collides.
  assert.equal(await guard.sendWithCheckoutGuard(other.id, {hasAttachments: false}, target => store.sendMessage(target, 'no folder')), true);
  await settle(other.id);

  // #1355: a new chat in the busy checkout just starts here. No queue / continue / worktree question.
  await store.selectChat(b.id);
  assert.equal(await guard.sendWithCheckoutGuard(b.id, {hasAttachments: false}, target => store.sendMessage(target, 'new chat, edit a.ts too')), true);
  assert.equal(guard.pendingParallelRun(), null, 'a new chat never asks, even while another chat runs in its checkout');
  await until('B dispatched without a question', () => dispatched.includes(b.id));
  await settle(b.id);
  await until('B has history', () => hasUserTurn(b.id) && status(b.id) !== 'running');

  // A chat with history but no edits in common with the running chat does not ask either.
  await store.selectChat(d.id);
  assert.equal(await guard.sendWithCheckoutGuard(d.id, {hasAttachments: false}, target => store.sendMessage(target, 'look around')), true);
  await settle(d.id);
  await until('D has history', () => hasUserTurn(d.id) && status(d.id) !== 'running');
  assert.equal(await guard.sendWithCheckoutGuard(d.id, {hasAttachments: false}, target => store.sendMessage(target, 'look again')), true);
  assert.equal(guard.pendingParallelRun(), null, 'no shared edit, no question');
  await settle(d.id);
  await store.selectChat(b.id);

  // B and the running A both edited a.ts (uncommitted): the real collision asks. Cancel: nothing starts.
  const dispatchedBefore = dispatched.filter(id => id === b.id).length;
  let result = guard.sendWithCheckoutGuard(b.id, {hasAttachments: false}, target => store.sendMessage(target, 'cancelled'));
  await until('B is asked', () => guard.pendingParallelRun()?.chatId === b.id);
  assert.deepEqual(guard.pendingParallelRun()!.siblingIds, [a.id], 'the question names the chat working here');
  guard.answerParallelRun('cancel');
  assert.equal(await result, false);
  assert.equal(dispatched.filter(id => id === b.id).length, dispatchedBefore, 'cancel sends nothing');

  // Queue: waits for A, then starts by itself.
  result = guard.sendWithCheckoutGuard(b.id, {hasAttachments: false}, target => store.sendMessage(target, 'queued run'));
  await until('B is asked again', () => guard.pendingParallelRun()?.chatId === b.id);
  guard.answerParallelRun('queue');
  await until('B is queued', () => guard.isCheckoutQueued(b.id));
  await sleep(50);
  assert.equal(dispatched.filter(id => id === b.id).length, dispatchedBefore, 'a queued run does not start while A works');
  await settle(a.id);
  assert.equal(await result, true, 'A finishing releases the queue');
  assert.equal(guard.isCheckoutQueued(b.id), false);
  await until('B dispatched', () => dispatched.filter(id => id === b.id).length === dispatchedBefore + 1);

  // Run anyway: B is now the running sibling; A sends immediately.
  await until('B running', () => status(b.id) === 'running');
  result = guard.sendWithCheckoutGuard(a.id, {hasAttachments: false}, target => store.sendMessage(target, 'run anyway'));
  await until('A is asked', () => guard.pendingParallelRun()?.chatId === a.id);
  guard.answerParallelRun('run');
  assert.equal(await result, true);
  await until('A dispatched again', () => dispatched.filter(id => id === a.id).length === 2);

  for (const id of [...gates.keys()]) await settle(id);

  // #591: a chat with history moves to a NEW chat in the worktree, which keeps the original's access.
  await service.invoke('chat.setPermissionMode', {id: a.id, permissionMode: 'read-only'});
  await until('A read-only in snapshot', () => store.getState().snapshot?.chats.find(chat => chat.id === a.id)?.permissionMode === 'read-only');
  await store.selectChat(a.id);
  assert.equal(await guard.sendWithCheckoutGuard(b.id, {hasAttachments: false}, target => store.sendMessage(target, 'busy')), true);
  await until('B running again', () => status(b.id) === 'running');
  const before = new Set((await service.invoke('app.snapshot', undefined)).chats.map(chat => chat.id));
  result = guard.sendWithCheckoutGuard(a.id, {hasAttachments: false}, target => store.sendMessage(target, 'into a worktree'));
  await until('A is asked to move', () => guard.pendingParallelRun()?.chatId === a.id);
  guard.answerParallelRun('worktree');
  assert.equal(await result, true, (store.getState().notices ?? []).map((n: {message: string}) => n.message).join(' | '));
  const spawned = (await service.invoke('app.snapshot', undefined)).chats.find(chat => !before.has(chat.id))!;
  assert.ok(spawned, 'a new chat was opened in the worktree');
  assert.notEqual(spawned.folderId, folder.id);
  assert.equal(spawned.permissionMode, 'read-only', 'the worktree chat keeps the original chat\'s access');
  for (const id of [...gates.keys()]) await settle(id);

  // #591: the branch picker's "new worktree chat" inherits only from the chat in the folder being branched.
  const picker = await import('../src/renderer/components/BranchPicker');
  await service.invoke('chat.setPermissionMode', {id: other.id, permissionMode: 'full', acknowledgeFullAccess: true});
  await store.selectChat(other.id);
  await until('other selected with Full access', () => store.getState().activeChatId === other.id && store.getState().snapshot?.chats.find(chat => chat.id === other.id)?.permissionMode === 'full');
  const unrelated = await (async () => { const ids = new Set(store.getState().snapshot!.chats.map(chat => chat.id)); assert.equal(await picker.startWorktreeChat(folder.id, 'opus-unrelated'), true); return (await service.invoke('app.snapshot', undefined)).chats.find(chat => !ids.has(chat.id))!; })();
  assert.notEqual(unrelated.permissionMode, 'full', 'a chat from another folder never passes on its Full access');
  await store.selectChat(a.id);
  await until('A selected', () => store.getState().activeChatId === a.id);
  const related = await (async () => { const ids = new Set((await service.invoke('app.snapshot', undefined)).chats.map(chat => chat.id)); assert.equal(await picker.startWorktreeChat(folder.id, 'opus-related'), true); return (await service.invoke('app.snapshot', undefined)).chats.find(chat => !ids.has(chat.id))!; })();
  assert.equal(related.permissionMode, 'read-only', 'the branched folder\'s chat passes on its access');
  console.log('PASS: new chats and non-overlapping chats run without a question; a shared edit asks, and cancel, queue, run anyway and worktree each behave; worktree chats inherit only from their own chat');
} catch (error) {
  failed = true; console.error(error instanceof Error ? error.stack : error);
} finally {
  for (const resolve of gates.values()) resolve({status: 'completed', finalMessage: ''});
  await service.dispose();
  // Dispose waits for the runtime's own Git work (turn snapshots write into the repository's objects); none may outlive it.
  const children = (process as unknown as {_getActiveHandles(): unknown[]})._getActiveHandles().filter((handle): handle is {spawnargs: string[]} => (handle as {constructor?: {name?: string}})?.constructor?.name === 'ChildProcess');
  if (children.length) { failed = true; console.error(`still running after dispose: ${children.map(child => child.spawnargs.join(' ')).join(' | ')}`); }
  await rm(root, {recursive: true, force: true, maxRetries: 5, retryDelay: 100});
}
process.exit(failed ? 1 : 0);

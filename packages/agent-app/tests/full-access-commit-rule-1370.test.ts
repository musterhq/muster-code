/** #1370: Full access means the agent need not ask, not that it should commit or push on its own. Approvals are unchanged:
 *  Full access still answers every request without a card. Fake providers only; no network. */
import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {createAgentService} from '../src/runtime/service.ts';
import {FULL_ACCESS_NO_ASKING_RULE, createProviderAdapter, runInstructions, type ProviderAdapter} from '../src/runtime/provider.ts';
import {toolInstructions} from '../src/runtime/adapters/http-tools.ts';

// Spec: MUS-SPEC-05-1370A (docs/spec/clauses/05-access-modes-and-approvals.md#mus-spec-05-1370a)
test('#1370 the Full access rule lets the agent run, install and restart freely but commit or push only when asked', async () => {
  // The rule every Full access agent turn carries.
  assert.doesNotMatch(FULL_ACCESS_NO_ASKING_RULE, /Commit, push/i, 'no instruction to commit or push on its own');
  assert.doesNotMatch(FULL_ACCESS_NO_ASKING_RULE, /should I push/i, 'no example that reads as pushing being expected');
  assert.match(FULL_ACCESS_NO_ASKING_RULE, /Install, restart and run commands yourself\./);
  assert.match(FULL_ACCESS_NO_ASKING_RULE, /Commit or push only when the user asked for it or the task is about committing or publishing\./);
  assert.match(FULL_ACCESS_NO_ASKING_RULE, /Never ask the user for permission or confirmation to proceed with a task/, 'Full access still never asks to proceed');
  assert.match(FULL_ACCESS_NO_ASKING_RULE, /This is about permission, not conversation\./);
  assert.ok(FULL_ACCESS_NO_ASKING_RULE.length <= 400, `sent on every Full access turn, so short: ${FULL_ACCESS_NO_ASKING_RULE.length}`);
  assert.ok(runInstructions('agent', undefined, true, 'full')!.includes(FULL_ACCESS_NO_ASKING_RULE));
  // An API-key route's tool note says the same.
  const note = toolInstructions('full', '/w');
  assert.doesNotMatch(note, /commit, push/i);
  assert.match(note, /commit or push only when the user asked for it or the task is about committing or publishing/);
  assert.match(note, /Do not ask for permission to proceed/);
  // What the route is actually sent on a Full access turn.
  const seen: {instructions?: string}[] = [];
  const adapter = {kind: 'http' as const, run: async (input: {instructions?: string}) => { seen.push(input); return {status: 'completed' as const, finalMessage: 'done', dispatchState: 'dispatched' as const}; }};
  const provider = createProviderAdapter({instances: () => [{info: {id: 'local-x', name: 'X', available: true, identityMasked: 'x', models: [{id: 'm', name: 'M'}]}, command: '', env: {}, sessionsRoot: '', adapter}] as never});
  const noop = () => {};
  await provider.run({chat: {id: 'c', mode: 'agent', providerId: 'local-x', model: 'm', permissionMode: 'full'}, cwd: tmpdir(), prompt: 'fix the bug', onDelta: noop, onReasoning: noop, onEvent: noop, onRequest: async () => ({decision: 'accept'})} as never);
  assert.doesNotMatch(seen[0]!.instructions!, /Commit, push/i, 'the turn is not told to commit or push');
  assert.match(seen[0]!.instructions!, /Commit or push only when the user asked for it/);
});

const info: ProviderAdapter['info'] = () => [{id: 'codex', name: 'Codex', driver: 'codex-app-server', available: true, identityMasked: 'Hidden', models: []}];
type Ask = {method: string; params: Record<string, unknown>; started?: Record<string, unknown>};
async function fullAccessRig(t: TestContext, asks: (cwd: string) => Ask[]) {
  const dataDir = await mkdtemp(join(tmpdir(), 'muster-1370-'));
  const answers = new Map<string, unknown>();
  let finish!: () => void; const done = new Promise<void>(resolve => { finish = resolve; });
  const provider: ProviderAdapter = {info, run: async input => {
    await Promise.all(asks(input.cwd).map(async (ask, index) => {
      const itemId = `item-${index}`;
      if (ask.started) input.onEvent('item/started', {item: {id: itemId, ...ask.started}});
      answers.set(itemId, await input.onRequest(ask.method, {...ask.params, itemId}));
    }));
    finish();
    return {status: 'completed', finalMessage: 'done'};
  }, stop: async () => true, dispose() {}};
  const service = createAgentService({dataDir, provider, onEvent() {}});
  t.after(async () => { await service.dispose(); await rm(dataDir, {recursive: true, force: true, maxRetries: 5, retryDelay: 100}); });
  const chat = await service.invoke('chat.create', {});
  await service.invoke('chat.setPermissionMode', {id: chat.id, permissionMode: 'full', acknowledgeFullAccess: true});
  await service.invoke('chat.send', {id: chat.id, text: 'fix the bug', requestId: randomUUID()});
  return {service, chat, answers, done};
}
const command = (text: string): Ask => ({method: 'item/commandExecution/requestApproval', params: {command: text}, started: {type: 'commandExecution', command: text}});

// Spec: MUS-SPEC-05-1370B (docs/spec/clauses/05-access-modes-and-approvals.md#mus-spec-05-1370b)
test('#1370 Full access still answers commit, push, install and edit requests without an approval card', async t => {
  const risky = ['git commit -am "fix"', 'git push origin main', 'npm install left-pad', 'sudo systemctl restart nginx'];
  const r = await fullAccessRig(t, () => [...risky.map(command), {method: 'item/fileChange/requestApproval', params: {changes: [{path: '/etc/hosts', kind: 'update'}]}, started: {type: 'fileChange', changes: [{path: '/etc/hosts', kind: 'update', diff: '+x'}]}}]);
  await r.done;
  assert.equal(r.answers.size, risky.length + 1, 'every request was answered');
  for (const [id, answer] of r.answers) assert.deepEqual(answer, {decision: 'accept'}, `${id} is accepted`);
  const items = await r.service.invoke('chat.select', {id: r.chat.id});
  assert.equal(items.filter(item => item.kind === 'approval').length, 0, 'no approval card');
});

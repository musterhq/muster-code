/* #1301: a Project's goal reaches a run only inside the Project context block: masked, bounded, and not for an archived Project. */
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {createAgentService} from '../src/runtime/service.ts';
import {PROMPT_CONTRIBUTION_MAX_BYTES} from '../src/runtime/domains/hooks.ts';
import type {ProviderAdapter,ProviderInput} from '../src/runtime/provider.ts';

const FAKE_KEY = `sk-ant-api03-${'Ab1'.repeat(12)}`;

// Spec: MUS-SPEC-11-1301D (docs/spec/clauses/11-memory.md#mus-spec-11-1301d)
test('a 20 KB goal with a key reaches the run masked, within the block cap and inside <context>; an archived Project adds no goal', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'muster-project-goal-'));
  t.after(() => rm(dataDir, {recursive: true, force: true}));
  const inputs: ProviderInput[] = [];
  // A mocked model only: no provider CLI is started.
  const provider: ProviderAdapter = {info: () => [{id: 'fixture', name: 'Fixture', available: true, identityMasked: 'fixture', models: [{id: 'mock/model', name: 'Mock', toolSearch: false}]}],
    async run(input) { inputs.push(input); return {status: 'completed', finalMessage: 'ok', threadId: 'thread-1', turnId: `turn-${inputs.length}`, dispatchState: 'dispatched'}; }, stop: async () => true, dispose() {}};
  const service = createAgentService({dataDir, provider, onEvent() {}}); t.after(() => service.dispose());
  const folder = await service.invoke('folder.add', {path: dataDir});
  const goal = `Ship the billing rewrite. Deploy key ${FAKE_KEY}. ${'Keep every invoice exact to the cent. '.repeat(560)}GOAL-TAIL`;
  assert.ok(goal.length >= 20_000);
  const project = await service.invoke('project.create', {name: 'Billing', goal, folderIds: [folder.id]});
  const chat = await service.invoke('chat.create', {folderId: folder.id, projectId: project.id});
  const settled = async () => { for (let i = 0; i < 2000; i++) { const status = (await service.invoke('app.snapshot', undefined)).chats.find(entry => entry.id === chat.id)?.status; if (status !== 'running' && status !== 'stopping') return; await new Promise(resolve => setImmediate(resolve)); } assert.fail('run did not settle'); };
  const send = async (text: string) => { const before = inputs.length; await service.invoke('chat.send', {id: chat.id, text, requestId: randomUUID()}); for (let i = 0; i < 2000 && inputs.length <= before; i++) await new Promise(resolve => setTimeout(resolve, 2)); await settled(); return inputs.at(-1)!.prompt; };

  const prompt = await send('What is the plan?');
  assert.doesNotMatch(prompt, new RegExp(FAKE_KEY), 'the key never reaches the prompt');
  assert.match(prompt, /Shared goal: Ship the billing rewrite\. Deploy key/);
  assert.doesNotMatch(prompt, /GOAL-TAIL/, 'the goal is cut to its bound');
  const block = /<context source="Project context[^"]*">\n[\s\S]*?\n<\/context>/.exec(prompt)?.[0] ?? '';
  assert.match(block, /Shared goal: Ship the billing rewrite/, 'the goal sits inside the Project context block');
  assert.equal(prompt.split('Shared goal: ').length, 2, 'the goal appears once, nowhere outside the block');
  assert.ok(Buffer.byteLength(block) <= PROMPT_CONTRIBUTION_MAX_BYTES + 200, `the block is ${Buffer.byteLength(block)} bytes`);
  assert.ok(Buffer.byteLength(prompt) < PROMPT_CONTRIBUTION_MAX_BYTES * 2, `the whole prompt stays bounded (${Buffer.byteLength(prompt)} bytes)`);

  await service.invoke('project.archive', {id: project.id});
  const archived = await send('Anything left?');
  assert.doesNotMatch(archived, /Ship the billing rewrite|Keep every invoice/, 'an archived Project adds no goal text');
  assert.doesNotMatch(archived, /Shared goal: /);
  assert.match(archived, /<context source="Project context[^"]*">[\s\S]*This Project is archived\./, 'the changed packet went out, without the goal');
});

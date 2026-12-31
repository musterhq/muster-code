import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {createAgentService, userProcessNote, type UserProcessGroup} from '../src/runtime/service.ts';
import type {ProviderAdapter, ProviderInput} from '../src/runtime/provider.ts';

const info: ProviderAdapter['info'] = () => [{id: 'hybrow', name: 'Hybrow', available: true, identityMasked: 'Hidden', models: []}];

/** Synthetic terminals and commands from other chats and folders, as the in-app registry reports them. */
const foreign: UserProcessGroup[] = [
  {pgid: 7100, label: 'terminal zsh', chatId: 'other-chat', cwd: '/synthetic/other-project'},
  {pgid: 7200, label: 'npm run dev --prefix /synthetic/client-secret-app', chatId: 'other-chat'},
  {pgid: 7300, label: 'terminal bash', chatId: 'third-chat', cwd: '/synthetic/home/private'},
];

// Spec: MUS-SPEC-10-1261A (docs/spec/clauses/10-terminal-and-processes.md#mus-spec-10-1261a)
test('a plain "hi" reaches the provider with no terminal process list and no foreign paths', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'muster-1261-'));
  const prompts: string[] = [];
  let finish!: () => void; const done = new Promise<void>(resolve => { finish = resolve; });
  const provider: ProviderAdapter = {info, run: async (input: ProviderInput) => {
    prompts.push(input.prompt, input.developerInstructions ?? '', input.claudeCommand?.context ?? '');
    finish(); return {status: 'completed', finalMessage: 'hello'};
  }, stop: async () => true, dispose() {}};
  const service = createAgentService({dataDir, provider, onEvent() {}, askUserTools: false, userProcesses: () => foreign});
  try {
    const chat = await service.invoke('chat.create', {});
    await service.invoke('chat.send', {id: chat.id, text: 'hi', requestId: randomUUID()});
    await done;
    const payload = prompts.join('\n');
    assert.match(payload, /hi/);
    for (const leak of ['process group', '7100', '7200', '7300', '/synthetic/', 'npm run dev', 'terminal zsh', 'terminal bash'])
      assert.ok(!payload.includes(leak), `the provider payload must not carry ${JSON.stringify(leak)}`);
  } finally { await service.dispose(); await rm(dataDir, {recursive: true, force: true}); }
});

// Spec: MUS-SPEC-10-1261B (docs/spec/clauses/10-terminal-and-processes.md#mus-spec-10-1261b)
test('the user-process note keeps only this chat and folder, with folder-relative paths', () => {
  assert.equal(userProcessNote(foreign, '/synthetic/repo', 'this-chat'), '', 'other chats and folders are never listed');
  const note = userProcessNote([...foreign,
    {pgid: 4200, label: 'terminal zsh', chatId: 'sibling', cwd: '/synthetic/repo/apps/web'},
    {pgid: 4300, label: 'terminal zsh', chatId: 'this-chat', cwd: '/synthetic/repo'},
    {pgid: 4400, label: 'npm test', chatId: 'this-chat'},
    {pgid: 4500, label: 'terminal zsh', chatId: 'this-chat', cwd: '/synthetic/elsewhere'},
    {pgid: 4600, label: 'terminal zsh', chatId: 'sibling', cwd: '/synthetic/repository-two'},
  ], '/synthetic/repo', 'this-chat');
  for (const pgid of ['4200', '4300', '4400', '4500']) assert.match(note, new RegExp(`process group ${pgid}:`));
  for (const pgid of ['7100', '7200', '7300', '4600']) assert.ok(!note.includes(pgid), `${pgid} is outside this chat and folder`);
  assert.match(note, /process group 4200: terminal zsh \(in apps\/web\)/);
  assert.match(note, /process group 4300: terminal zsh \(in this folder\)/);
  assert.ok(!note.includes('/synthetic/'), 'no absolute path reaches the provider');
});

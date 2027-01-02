// Round 2 preview polish: the pure parts (sub-agent rows listed once, rail marks, file-type families, short model names,
// the Open-in app). Compares text and counts only.
import test from 'node:test';
import assert from 'node:assert/strict';
import type {TimelineItem} from '../src/shared/protocol';

const at = (s: number) => new Date(Date.UTC(2027, 0, 2, 10, 0, s)).toISOString();
const collab = (id: string, agent: string, name: string, status: string, s: number): TimelineItem => ({id, chatId: 'c', kind: 'tool', text: '', status: status === 'running' ? 'running' : 'completed', createdAt: at(s),
  data: {type: 'collabAgentToolCall', tool: 'spawnAgent', senderThreadId: 'p', receiverThreadIds: [agent], agentNickname: name, model: 'gpt-6', prompt: 'x', agentsStates: {[agent]: {status, message: status === 'completed' ? `${name} done` : 'working', startedAt: at(s), ...(status === 'completed' ? {endedAt: at(s + 5)} : {})}}}} as TimelineItem);

test('a finished sub-agent is listed once, on its start row, with its final state', async () => {
  const {segmentActivity, collapseSubagentRows} = await import('../src/renderer/components/activityGrouping.ts');
  const items = [collab('a', 't1', 'Test writer', 'completed', 1), collab('b', 't2', 'Reviewer', 'completed', 2), collab('c', 't3', 'Linter', 'completed', 3)];
  const raw = segmentActivity(items);
  const rawRows = raw.filter(segment => segment.kind === 'subagents').flatMap(segment => segment.kind === 'subagents' ? segment.agents.map(agent => agent.name) : []);
  assert.ok(rawRows.length > 3, 'the lifecycle alone names each agent more than once');
  const rows = collapseSubagentRows(raw);
  const names = rows.flatMap(segment => segment.kind === 'subagents' ? segment.agents.map(agent => `${agent.name}:${agent.state}`) : []);
  assert.deepEqual(names, ['Test writer:done', 'Reviewer:done', 'Linter:done']);
  assert.equal(rows.filter(segment => segment.kind === 'subagents').length, 1, 'the starts join one group again');
});

test('a running sub-agent keeps its working row; nothing is dropped while it runs', async () => {
  const {segmentActivity, collapseSubagentRows} = await import('../src/renderer/components/activityGrouping.ts');
  const rows = collapseSubagentRows(segmentActivity([collab('a', 't1', 'Test writer', 'running', 1), collab('b', 't2', 'Reviewer', 'running', 2)]));
  assert.deepEqual(rows.flatMap(segment => segment.kind === 'subagents' ? segment.agents.map(agent => `${agent.name}:${agent.state}`) : []), ['Test writer:working', 'Reviewer:working']);
});

test('rail marks: a reply, failed work and sub-agent runs inside each turn', async () => {
  const {summarizeRailMarks, railMarkRow} = await import('../src/renderer/components/timeline-navigation-model.ts');
  const {groupActivity} = await import('../src/renderer/components/activityGrouping.ts');
  const items: TimelineItem[] = [
    {id: 'u1', chatId: 'c', kind: 'user', text: 'Run the tests', status: 'completed', createdAt: at(0)},
    {id: 't1', chatId: 'c', kind: 'tool', text: '', status: 'failed', createdAt: at(1), data: {type: 'commandExecution', command: 'pytest', exitCode: 1}},
    {id: 'a1', chatId: 'c', kind: 'assistant', text: 'One test fails.', status: 'completed', createdAt: at(2)},
    {id: 'a1b', chatId: 'c', kind: 'assistant', text: 'And here is why.', status: 'completed', createdAt: at(3)},
    {id: 'u2', chatId: 'c', kind: 'user', text: 'Use sub-agents', status: 'completed', createdAt: at(4)},
    collab('s1', 't9', 'Helper', 'completed', 5),
    {id: 'a2', chatId: 'c', kind: 'assistant', text: 'Done.', status: 'completed', createdAt: at(9)},
  ];
  const marks = summarizeRailMarks(groupActivity(items));
  assert.deepEqual((marks.get('u1') ?? []).map(mark => mark.kind), ['failed', 'reply'], 'consecutive replies make one mark');
  assert.deepEqual((marks.get('u2') ?? []).map(mark => mark.kind), ['subagents', 'reply']);
  assert.equal(railMarkRow(marks.get('u1')![0]!), 't1', 'a failed mark jumps to its activity row');
  const again = summarizeRailMarks(groupActivity(items), marks);
  assert.equal(again.get('u1'), marks.get('u1'), 'an unchanged turn keeps its marks array');
});

test('file-type families: code by language, then config, docs, data, shell, lock files and archives', async () => {
  const {fileFamily} = await import('../src/renderer/components/filePresentation.ts');
  const cases: Array<[string, string]> = [['src/App.tsx', 'ts'], ['index.mjs', 'js'], ['pricing.py', 'py'], ['main.rs', 'rs'], ['server.go', 'go'], ['config.yaml', 'config'], ['pyproject.toml', 'config'],
    ['package.json', 'json'], ['README.md', 'docs'], ['logo.png', 'image'], ['prices.csv', 'data'], ['deploy.sh', 'shell'], ['pnpm-lock.yaml', 'lock'], ['Cargo.lock', 'lock'], ['release.zip', 'archive'],
    ['Dockerfile', 'config'], ['Makefile', 'shell'], ['.env.local', 'config'], ['LICENSE', 'docs'], ['notes', 'plain']];
  for (const [path, family] of cases) assert.equal(fileFamily(path), family, path);
});

test('a model beside its logo drops the vendor word only', async () => {
  const {shortModelName} = await import('../src/renderer/components/modelNames.ts');
  assert.equal(shortModelName('Claude Sonnet 5.5'), 'Sonnet 5.5');
  assert.equal(shortModelName('Claude Opus 5.5'), 'Opus 5.5');
  assert.equal(shortModelName('OpenAI GPT-6'), 'GPT-6');
  assert.equal(shortModelName('GPT-6.1 Sol'), 'GPT-6.1 Sol');
  assert.equal(shortModelName('Gemini 3 Pro'), 'Gemini 3 Pro');
  assert.equal(shortModelName('qwen3-coder:30b'), 'qwen3-coder:30b');
  assert.equal(shortModelName('Claude 4'), 'Claude 4', 'a bare version keeps the vendor');
});

test('Open in: the remembered editor when installed, else the first app that opens the file', async () => {
  const {defaultOpenApp} = await import('../src/renderer/components/fileOpenApps.ts');
  const apps = [{id: 'cursor', name: 'Cursor'}, {id: 'vscode', name: 'VS Code'}, {id: 'finder', name: 'Finder'}];
  assert.equal(defaultOpenApp(apps, 'vscode')?.name, 'VS Code');
  assert.equal(defaultOpenApp(apps, 'zed')?.name, 'Cursor');
  assert.equal(defaultOpenApp([{id: 'finder', name: 'Finder'}], 'vscode'), undefined, 'Finder is Reveal, not Open in');
});

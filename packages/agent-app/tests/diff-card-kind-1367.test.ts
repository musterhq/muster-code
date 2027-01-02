/** #1367: a Claude Code edit card says what happened to the file (Created or Edited) with the applied counts, each parallel
 *  result keeps its own patch, and the edit's before and after texts travel with the item so old cards never depend on
 *  today's files. A fake `claude` process speaks stream-json to the real agent service; no model or CLI is called. */
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import type {ChildProcess} from 'node:child_process';
import {claudeCodeAdapter, type Spawn} from '../src/runtime/adapters/claude-code.ts';
import {createProviderAdapter} from '../src/runtime/provider.ts';
import {createAgentService} from '../src/runtime/service.ts';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {collectFileChanges} from '../src/renderer/turnFileChanges.ts';
import type {TimelineItem} from '../src/shared/protocol.ts';

/** Runs one turn of a fake `claude` process in `cwd` through the real agent service and returns the chat's stored tool rows. */
async function run(cwd: string, lines: unknown[]): Promise<TimelineItem[]> {
  const dataDir = await mkdtemp(join(tmpdir(), 'muster-1367-data-'));
  const child = new EventEmitter() as EventEmitter & {stdout: PassThrough; stderr: PassThrough; stdin: PassThrough; kill(): boolean};
  child.stdout = new PassThrough(); child.stderr = new PassThrough(); child.stdin = new PassThrough();
  let started = false;
  const spawn: Spawn = () => { started = true; return child as unknown as ChildProcess; };
  const close = (code: number) => { child.stdout.end(); child.stderr.end(); setImmediate(() => child.emit('close', code)); };
  child.kill = () => { close(130); return true; };
  const route = {info: {id: 'claude-code', name: 'Claude Code', driver: 'claude-code-cli', available: true, bindingId: 'b1', identityMasked: 'x', models: [{id: 'claude-code/opus', name: 'Opus'}]}, command: '', env: {}, sessionsRoot: '', adapter: claudeCodeAdapter({binary: '/bin/claude', spawn})};
  const provider = createProviderAdapter({instances: () => [route]});
  const service = createAgentService({dataDir, provider, onEvent() {}});
  try {
    const folder = await service.invoke('folder.add', {path: cwd});
    const chat = await service.invoke('chat.create', {folderId: folder.id});
    await service.invoke('chat.selectProvider', {id: chat.id, providerId: 'claude-code', model: 'claude-code/opus'});
    await service.invoke('chat.setPermissionMode', {id: chat.id, permissionMode: 'full', acknowledgeFullAccess: true});
    await service.invoke('chat.send', {id: chat.id, text: 'go', requestId: randomUUID()});
    for (let i = 0; i < 400 && !started; i++) await delay(5);
    assert.ok(started, 'the Claude Code process started');
    for (const line of [{type: 'system', subtype: 'init', session_id: 's'}, ...lines, {type: 'result', subtype: 'success', is_error: false, result: 'Done'}]) child.stdout.write(JSON.stringify(line) + '\n');
    close(0);
    for (let i = 0; i < 400; i++) { if ((await service.invoke('app.snapshot', undefined)).chats.find(c => c.id === chat.id)?.status === 'completed') break; await delay(5); }
    return ((await service.invoke('chat.timeline', {id: chat.id})).items as TimelineItem[]).filter(item => item.kind === 'tool');
  } finally { await service.dispose(); provider.dispose(); await rm(dataDir, {recursive: true, force: true, maxRetries: 5}); }
}
const change = (item: TimelineItem | undefined) => ((item?.data?.changes as Record<string, unknown>[] | undefined) ?? [])[0] ?? {};

const before = 'def parse_price(text):\n    return float(text.replace("$",""))\n\n\ndef apply_discount(price, percent):\n    return price - price*percent/100\n';
const after = 'def parse_price(text: str) -> float:\n    return float(text.replace("$",""))\n\n\ndef apply_discount(price: float, percent: float) -> float:\n    return price - price*percent/100\n';
const rewrite = [
  {oldStart: 1, oldLines: 2, newStart: 1, newLines: 2, lines: ['-def parse_price(text):', '+def parse_price(text: str) -> float:', '     return float(text.replace("$",""))']},
  {oldStart: 4, oldLines: 3, newStart: 4, newLines: 3, lines: [' ', '-def apply_discount(price, percent):', '+def apply_discount(price: float, percent: float) -> float:', '     return price - price*percent/100']},
];

// Spec: MUS-SPEC-08-1367A (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1367a)
test('#1367 a Write to an existing file is an edit with the applied counts and its before and after texts', async t => {
  const cwd = await mkdtemp(join(tmpdir(), 'muster-1367-')); t.after(() => rm(cwd, {recursive: true, force: true}));
  const path = join(cwd, 'pricing.py');
  await writeFile(path, before);
  const items = await run(cwd, [
    {type: 'assistant', message: {content: [{type: 'tool_use', id: 'w1', name: 'Write', input: {file_path: path, content: after}}]}},
    {type: 'user', message: {content: [{type: 'tool_result', tool_use_id: 'w1', content: 'The file has been updated.'}]}, tool_use_result: {type: 'update', filePath: path, content: after, structuredPatch: rewrite, originalFile: before}},
  ]);
  const entry = collectFileChanges(items)[0]!;
  assert.equal(entry.kind, 'update', 'the card says Edited, not Created');
  assert.deepEqual([entry.adds, entry.dels], [2, 2]);
  assert.equal(change(items[0]).before, before, 'the file as it was before the edit travels with the item');
  assert.equal(change(items[0]).after, after, 'and as the edit left it');
  // A Write whose result does not say its type still reads as an edit when the file was there before.
  const untyped = await run(cwd, [
    {type: 'assistant', message: {content: [{type: 'tool_use', id: 'w2', name: 'Write', input: {file_path: path, content: after}}]}},
    {type: 'user', message: {content: [{type: 'tool_result', tool_use_id: 'w2', content: 'ok'}]}, tool_use_result: {filePath: path, content: after, structuredPatch: rewrite, originalFile: before}},
  ]);
  assert.equal(collectFileChanges(untyped)[0]!.kind, 'update');
  // A new file is still Created, with an empty before.
  const fresh = join(cwd, 'new.py');
  const created = await run(cwd, [
    {type: 'assistant', message: {content: [{type: 'tool_use', id: 'w3', name: 'Write', input: {file_path: fresh, content: 'x = 1\n'}}]}},
    {type: 'user', message: {content: [{type: 'tool_result', tool_use_id: 'w3', content: 'File created'}]}, tool_use_result: {type: 'create', filePath: fresh, content: 'x = 1\n', structuredPatch: [], originalFile: null}},
  ]);
  assert.equal(collectFileChanges(created)[0]!.kind, 'add');
  assert.equal(change(created[0]).before, '');
  assert.equal(change(created[0]).after, 'x = 1\n');
});

// Spec: MUS-SPEC-08-1367B (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1367b)
test('#1367 parallel edit results in one message each keep their own patch', async t => {
  const cwd = await mkdtemp(join(tmpdir(), 'muster-1367-')); t.after(() => rm(cwd, {recursive: true, force: true}));
  const a = join(cwd, 'a.py'), b = join(cwd, 'b.py');
  await writeFile(a, 'a = 1\n'); await writeFile(b, 'head\nb = 1\ntail\n');
  const items = await run(cwd, [
    {type: 'assistant', message: {content: [
      {type: 'tool_use', id: 'ea', name: 'Edit', input: {file_path: a, old_string: 'a = 1', new_string: 'a = 2'}},
      {type: 'tool_use', id: 'eb', name: 'Edit', input: {file_path: b, old_string: 'b = 1', new_string: 'b = 2'}},
    ]}},
    // One message carrying both results; its tool_use_result describes b.py's edit.
    {type: 'user', message: {content: [{type: 'tool_result', tool_use_id: 'ea', content: 'ok'}, {type: 'tool_result', tool_use_id: 'eb', content: 'ok'}]},
      tool_use_result: {filePath: b, oldString: 'b = 1', newString: 'b = 2', originalFile: 'head\nb = 1\ntail\n', structuredPatch: [{oldStart: 1, oldLines: 3, newStart: 1, newLines: 3, lines: [' head', '-b = 1', '+b = 2', ' tail']}]}},
  ]);
  const byId = new Map(items.map(item => [String(item.data?.providerItemId ?? item.id), item]));
  assert.equal(change(byId.get('eb')).diff, '@@ -1,3 +1,3 @@\n head\n-b = 1\n+b = 2\n tail', 'b.py gets the applied patch it belongs to');
  assert.equal(change(byId.get('eb')).after, 'head\nb = 2\ntail\n');
  assert.doesNotMatch(String(change(byId.get('ea')).diff), /b = /, 'a.py never takes b.py’s patch');
  assert.match(String(change(byId.get('ea')).diff), /-a = 1\n\+a = 2/, 'it keeps its own');
});

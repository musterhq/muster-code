/** #1263: the inline edit card, Changes and every line counter read the same, true change. Synthetic files only. */
import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {execFileSync} from 'node:child_process';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {executeTool, type ToolContext} from '../src/runtime/adapters/http-tools.ts';
import {itemPatches} from '../src/renderer/patchModel.ts';
import {editorFromPatch} from '../src/renderer/diffEditorModel.ts';
import {buildDiff} from '../src/renderer/diffModel.ts';
import {collectFileChanges} from '../src/renderer/turnFileChanges.ts';
import {computeHunks} from '../src/shared/review-hunks.ts';
import {createAgentService} from '../src/runtime/service.ts';
import type {ProviderAdapter} from '../src/runtime/provider.ts';
import type {TimelineItem} from '../src/shared/protocol.ts';

/** A generated constants file; `changed` rewrites every tenth line: 60 scattered changes in 600 lines, past the old 200-line cut. */
const constants = (changed: boolean) => Array.from({length: 600}, (_, i) => changed && i % 10 === 0 ? `export const value${i} = computeNext(${i}); // changed by agent` : `export const value${i} = compute(${i});`).join('\n') + '\n';
const NOTES = "export const notes = ['plan', 'review'];\nexport function count(): number {\n  return notes.length;\n}\n";

async function workspace(t: TestContext): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'muster-1263-'));
  t.after(() => rm(root, {recursive: true, force: true, maxRetries: 5, retryDelay: 100}));
  return root;
}
/** Runs one HTTP-route tool and returns the fileChange item it finished with. */
async function fileChange(cwd: string, name: string, args: object): Promise<Record<string, unknown>> {
  let finished: Record<string, unknown> | undefined;
  const ctx: ToolContext = {cwd, access: 'workspace', signal: new AbortController().signal, threadId: 't', turnId: 'u', authorize: async () => 'allow',
    emit: (method, params) => { if (method === 'item/completed') finished = params.item as Record<string, unknown>; }};
  const result = await executeTool({id: randomUUID(), name, arguments: JSON.stringify(args)}, ctx);
  assert.equal(result.ok, true, result.content);
  assert.equal(finished?.type, 'fileChange');
  return finished!;
}
/** Reads a file in the same chat first, as an agent must before it overwrites an existing file (#1275). */
async function readFirst(cwd: string, path: string): Promise<void> {
  const ctx: ToolContext = {cwd, access: 'workspace', signal: new AbortController().signal, threadId: 't', turnId: 'u', authorize: async () => 'allow', emit: () => {}};
  const result = await executeTool({id: randomUUID(), name: 'read_file', arguments: JSON.stringify({path})}, ctx);
  assert.equal(result.ok, true, result.content);
}
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-C', cwd, ...args], {encoding: 'utf8'});
/** Git's own count for one path in the working tree, the number Changes shows. */
const numstat = (cwd: string, path: string) => { git(cwd, 'add', '-N', path); const [adds, dels] = git(cwd, 'diff', '--numstat', '--', path).split('\t'); return {adds: Number(adds), dels: Number(dels)}; };
function repo(root: string): void {
  git(root, 'init', '-q'); git(root, 'config', 'user.email', 't@example.com'); git(root, 'config', 'user.name', 'T'); git(root, 'config', 'commit.gpgsign', 'false');
}

// Spec: MUS-SPEC-08-1263A (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1263a)
test('an HTTP-route rewrite of a file records only its changed lines, every one of them, and unchanged lines stay context', async t => {
  const root = await workspace(t);
  repo(root);
  await writeFile(join(root, 'generated.ts'), constants(false));
  git(root, 'add', '-A'); git(root, 'commit', '-qm', 'init');
  await readFirst(root, 'generated.ts');
  const item = await fileChange(root, 'write_file', {path: 'generated.ts', content: constants(true)});
  assert.equal(await readFile(join(root, 'generated.ts'), 'utf8'), constants(true));
  const [change] = itemPatches(item);
  assert.equal(change.kind, 'update');
  // Every change, as Git counts it: not the first 200 lines, not the whole file as added.
  assert.deepEqual({adds: change.adds, dels: change.dels}, {adds: 60, dels: 60});
  assert.deepEqual({adds: change.adds, dels: change.dels}, numstat(root, 'generated.ts'));
  const model = editorFromPatch(change.patch);
  const added = model.lines.filter(line => line.kind === 'line' && line.added).map(line => line.kind === 'line' ? line.text : '');
  assert.equal(added.length, 60);
  assert.ok(added.every(text => text.includes('computeNext(')), 'only changed lines are marked added');
  const unchanged = model.lines.find(line => line.kind === 'line' && line.text === 'export const value1 = compute(1);');
  assert.ok(unchanged && unchanged.kind === 'line' && !unchanged.added && unchanged.line === 2, 'an unchanged line is context at its own line number');

  // edit_file records the edit in place too, with its line numbers and Git's count.
  await writeFile(join(root, 'board.ts'), "export const TITLE = 'Taskboard';\n\nexport class Board {}\n");
  git(root, 'add', '-A'); git(root, 'commit', '-qm', 'board');
  const edit = itemPatches(await fileChange(root, 'edit_file', {path: 'board.ts', old_string: "export const TITLE = 'Taskboard';\n", new_string: "export const TITLE = 'Taskboard (beta)';\nexport const MAX_ITEMS = 500;\n"}))[0];
  assert.deepEqual({adds: edit.adds, dels: edit.dels}, numstat(root, 'board.ts'));
  const editModel = editorFromPatch(edit.patch);
  assert.deepEqual(editModel.lines.filter(line => line.kind === 'line' && line.added).map(line => line.kind === 'line' ? line.line : null), [1, 2]);
  assert.ok(editModel.lines.some(line => line.kind === 'line' && !line.added && line.text === 'export class Board {}' && line.line === 4));
});

// Spec: MUS-SPEC-08-1263B (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1263b)
test('when the editor review has every hunk, Changes shows the same complete diff instead of sending the user back to the file', () => {
  // A stub the agent replaced with 2,500 generated lines: the preview's own line diff gives up past 2,000 edits.
  const lines = (prefix: string, count: number) => Array.from({length: count}, (_, i) => `export const ${prefix}${i} = compute(${i});\n`).join('');
  const before = lines('head', 50) + 'export const value = stub();\n' + lines('tail', 50);
  const after = lines('head', 50) + lines('generated', 2500) + lines('tail', 50);
  const hunks = computeHunks(before, after);
  assert.ok(hunks && hunks.length === 1, 'the editor review has the change (and points to Changes for the complete diff)');
  const {rows} = buildDiff(before, after);
  const adds = rows.filter(row => row.type === 'add'), dels = rows.filter(row => row.type === 'del'), context = rows.filter(row => row.type === 'context');
  assert.deepEqual(dels.map(row => row.type === 'del' ? [row.oldNo, row.text] : []), [[51, 'export const value = stub();']]);
  assert.equal(adds.length, 2500);
  assert.deepEqual([adds[0], adds.at(-1)].map(row => row?.type === 'add' ? row.newNo : 0), [hunks[0].newStart, hunks[0].newStart + hunks[0].newLines - 1], 'the same lines as the editor review');
  assert.equal(context.length, 100, 'the unchanged lines are context, not changes');
  assert.ok(context.every(row => row.type === 'context' && !row.text.includes('generated')));
});

// Spec: MUS-SPEC-08-1263C (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1263c)
test('a created file and a large rewrite count the same in the tool row, the turn, the Summary and Git', async t => {
  const root = await workspace(t);
  repo(root);
  await writeFile(join(root, 'generated.ts'), constants(false));
  git(root, 'add', '-A'); git(root, 'commit', '-qm', 'init');
  const created = await fileChange(root, 'write_file', {path: 'notes.ts', content: NOTES});
  await readFirst(root, 'generated.ts');
  const rewrite = await fileChange(root, 'write_file', {path: 'generated.ts', content: constants(true)});
  const [notes] = itemPatches(created);
  assert.equal(notes.kind, 'add');
  // A final newline ends the last line; it is not a fifth line.
  assert.deepEqual({adds: notes.adds, dels: notes.dels}, {adds: 4, dels: 0});
  assert.deepEqual({adds: notes.adds, dels: notes.dels}, numstat(root, 'notes.ts'));
  const items = [created, rewrite].map((data, index): TimelineItem => ({id: `i${index}`, chatId: 'c', kind: 'tool', text: '', status: 'completed', createdAt: '2027-01-01T00:00:00.000Z', data}) as TimelineItem);
  const entries = collectFileChanges(items);
  assert.deepEqual(entries.map(entry => [entry.kind, entry.adds, entry.dels]), [['add', 4, 0], ['update', 60, 60]]);
});

const until = async <T>(read: () => Promise<T> | T, what: string): Promise<NonNullable<T>> => {
  for (let i = 0; i < 400; i++) { const value = await read(); if (value) return value as NonNullable<T>; await new Promise(resolve => setTimeout(resolve, 25)); }
  throw new Error(`timed out waiting for ${what}`);
};

// Spec: MUS-SPEC-08-1263D (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1263d)
test('a model that writes the moment its turn starts still gets a baseline from before the write, so the created file is in the turn', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'muster-1263-svc-'));
  const folderPath = join(dataDir, 'taskboard');
  execFileSync('git', ['init', '-q', folderPath]); repo(folderPath);
  await writeFile(join(folderPath, 'board.ts'), "export const TITLE = 'Taskboard';\n");
  git(folderPath, 'add', '-A'); git(folderPath, 'commit', '-qm', 'init');
  // A local model answers at once: no network round trip stands between the turn start and its first write.
  const provider: ProviderAdapter = {
    info: () => [{id: 'local', name: 'Local', available: true, identityMasked: 'configured', models: [{id: 'local-model', name: 'Local model'}]}],
    stop: async () => true, dispose() {},
    async run(input) {
      const path = join(input.cwd, 'notes.ts');
      const answer = await input.onRequest('item/fileChange/requestApproval', {itemId: 'w1', changes: [{path, kind: 'add'}]}, {policyOnly: true}) as {decision?: string} | undefined;
      if (answer?.decision === 'accept') await writeFile(path, NOTES);
      return {status: 'completed', finalMessage: 'Created notes.ts'};
    },
  };
  const service = createAgentService({dataDir, provider, onEvent() {}});
  t.after(async () => { await service.dispose(); await rm(dataDir, {recursive: true, force: true, maxRetries: 5, retryDelay: 100}); });
  const folder = await service.invoke('folder.add', {path: folderPath});
  const chat = await service.invoke('chat.create', {folderId: folder.id});
  await service.invoke('chat.send', {id: chat.id, text: 'Add a notes module', requestId: randomUUID()});
  await until(async () => (await readFile(join(folderPath, 'notes.ts'), 'utf8').catch(() => '')) === NOTES, 'the write');
  const [baseline] = await until(async () => { const list = await service.invoke('review.baselines', {chatId: chat.id}); return list.length && list[0].treeSha ? list : undefined; }, 'the baseline');
  assert.equal(git(folderPath, 'ls-tree', '--name-only', baseline.treeSha!).split('\n').includes('notes.ts'), false, 'the baseline is from before the write');
  const turn = await service.invoke('review.changes', {folderId: folder.id, baseline: {runId: baseline.runId}});
  assert.deepEqual(turn.files.map(file => [file.path, file.status, file.adds, file.dels]), [['notes.ts', 'added', 4, 0]]);
});

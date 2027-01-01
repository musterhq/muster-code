import assert from 'node:assert/strict';
import {test} from 'node:test';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {build} from 'esbuild';
import {structuredPatch} from 'diff';
import {fileChanges, MAX_CHANGE_DIFF} from '../src/runtime/tool-event-details.ts';
import {collectFileChanges, changeTotals} from '../src/renderer/turnFileChanges.ts';
import {createdFileModel, fileEditorModel} from '../src/renderer/diffEditorModel.ts';
import {computeHunks, MAX_REVIEW_CHANGED_LINES} from '../src/shared/review-hunks.ts';
import {buildCumulativeFileDiff} from '../src/renderer/inlineFileDiffModel.ts';
import {computeDiffModel} from '../src/renderer/diffModel.ts';
import {findMatches, FIND_MATCH_LIMIT} from '../src/renderer/components/fileFind.ts';
import {MAX_HIGHLIGHT_SOURCE} from '../src/renderer/components/highlightProtocol.ts';
import type {TimelineItem} from '../src/shared/protocol.ts';

/*
 * Big files, measured for real: the real syntax-highlight worker with its real grammars, the real Find scan, and the real diff pipeline
 * (tool-event cut -> patch model -> turn pill -> complete inline model). Sizes are file sizes: 64 KB, 256 KB, the 512 KB read limit, and one
 * line past it. Budgets are generous on purpose; the numbers measured on the author's Mac are in the spec cases.
 */
const SIZES = [64, 256, 512, 513] as const;
const times: Record<string, number> = {};
const measure = <T,>(label: string, fn: () => T): T => { const at = performance.now(); const value = fn(); times[label] = Math.round(performance.now() - at); return value; };
const report = () => console.log('MEASURED', JSON.stringify(times));
test.after(report);

/** TypeScript-looking lines, one per `n`, until the text is at least `kb` KB (513 means 512 KB plus a line). */
function lines(kb: number): string[] {
  const bytes = kb === 513 ? 512 * 1024 + 1 : kb * 1024, out: string[] = []; let size = 0;
  for (let n = 0; size < bytes; n++) { const line = `export const value${n} = compute(${n}, "item ${n}"); // line ${n}`; out.push(line); size += line.length + 1; }
  return out;
}

// --- highlighting: the real worker ---------------------------------------------------------------------------------
interface Row { content: string; color?: string }
const replies = new Map<number, (reply: Record<string, unknown>) => void>();
const scope = {postMessage(reply: Record<string, unknown>) { replies.get(reply.id as number)?.(reply); }, onmessage: undefined as undefined | ((event: {data: unknown}) => void)};
Object.assign(globalThis, {self: scope});
const bundled = fileURLToPath(new URL('../dist/tests/syntax-highlight-worker-1278.mjs', import.meta.url));
await build({entryPoints: [fileURLToPath(new URL('../src/renderer/syntax-highlight-worker.ts', import.meta.url))], outfile: bundled, bundle: true, platform: 'node', format: 'esm', packages: 'external', logLevel: 'error'});
await import(pathToFileURL(bundled).href);
let next = 0;
const ask = (message: Record<string, unknown>) => new Promise<Record<string, unknown>>(resolve => { const id = ++next; replies.set(id, resolve); scope.onmessage!({data: {id, ...message}}); });

// Spec: MUS-SPEC-07-1278A (docs/spec/clauses/07-files-editor-and-search.md#mus-spec-07-1278a)
// Protected: syntax highlighting
test('syntax colours: 64 KB, 256 KB, 512 KB and one line past the read limit are coloured on every line; only past 1 MB does the worker decline', async () => {
  for (const kb of SIZES) {
    const source = lines(kb).join('\n') + '\n';
    const at = performance.now();
    const reply = await ask({source, language: 'typescript'});
    times[`highlight${kb}`] = Math.round(performance.now() - at);
    const rows = reply.rows as Row[][];
    assert.equal(rows.length, source.split('\n').length, `${kb} KB: one row of tokens per line`);
    assert.ok(rows.slice(0, -1).every(row => row.some(token => token.color)), `${kb} KB: every line carries colour, not just the first block`);
    assert.equal(rows.map(row => row.map(token => token.content).join('')).join('\n'), source, `${kb} KB: the tokens spell the file back exactly`);
    assert.ok(times[`highlight${kb}`]! < 30_000, `${kb} KB highlights within budget (${times[`highlight${kb}`]} ms)`);
  }
  const over = await ask({source: 'x'.repeat(MAX_HIGHLIGHT_SOURCE + 1), language: 'typescript'});
  assert.equal(over.rows, null, 'past 1 MB the worker declines (the file view says so in words; see 07-1278C)');
});

// --- Find: the real scan -------------------------------------------------------------------------------------------
// Spec: MUS-SPEC-07-1278B (docs/spec/clauses/07-files-editor-and-search.md#mus-spec-07-1278b)
test('Find finds every match at 64 KB, 256 KB, 512 KB and past it, ignores case, and says when it stopped counting at its limit', () => {
  for (const kb of SIZES) {
    const rows = lines(kb);
    const text = rows.join('\n') + '\n';
    assert.deepEqual(findMatches(text, 'NEEDLE'), [], `${kb} KB: no match, no result`);
    const planted = rows.map((row, i) => i % 40 === 7 ? `${row} Needle` : row);
    const source = planted.join('\n') + '\n', expected = planted.filter((_, i) => i % 40 === 7).length;
    const found = measure(`find${kb}`, () => findMatches(source, 'nEEdle'));
    assert.equal(found.length, expected, `${kb} KB: every planted match, ignoring case`);
    for (const at of found) assert.equal(source.slice(at, at + 6).toLowerCase(), 'needle', `${kb} KB: each position is the match itself`);
    assert.deepEqual(found, [...source.matchAll(/needle/gi)].map(m => m.index), `${kb} KB: same positions as a regular expression scan`);
    assert.ok(times[`find${kb}`]! < 1_000, `${kb} KB scans within budget (${times[`find${kb}`]} ms)`);
    // A word on every line is more than Find marks: it stops at the limit, and the limit is a number the bar can say.
    const many = findMatches(source, 'compute');
    assert.equal(many.length, Math.min(FIND_MATCH_LIMIT, rows.length), `${kb} KB: capped at ${FIND_MATCH_LIMIT}, never fewer`);
  }
});

// --- complete inline diff ------------------------------------------------------------------------------------------
const item = (change: Record<string, unknown>): TimelineItem => ({id: 'edit-1', kind: 'tool', status: 'completed', data: {type: 'fileChange', changes: [change]}} as unknown as TimelineItem);
const patchOf = (before: string, after: string) => structuredPatch('a', 'b', before, after, '', '', {context: 3}).hunks.map(h => [`@@ -${h.oldStart},${h.oldLines} +${h.newStart},${h.newLines} @@`, ...h.lines].join('\n')).join('\n');

// Spec: MUS-SPEC-08-1278A (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1278a)
// Protected: complete inline diff
test('an edited file of 64 KB to 512 KB and past: the pill, every hunk, every kept line and every removed line are all there', () => {
  for (const kb of SIZES) {
    const after = lines(kb);
    const before = after.map((row, i) => i % 50 === 0 ? `${row} // old` : row).filter((_, i) => i % 97 !== 5); // edits, and removals
    const modified = after.filter((_, i) => i % 50 === 0 && i % 97 !== 5).length;
    const removedLines = after.length - before.length; // (none were removed from "after"; these were inserted into it)
    const afterText = after.join('\n') + '\n', beforeText = before.join('\n') + '\n';
    const patch = patchOf(beforeText, afterText);
    const change = fileChanges([{path: 'big.ts', kind: {type: 'update'}, diff: patch}])[0]!;
    assert.equal(change.diff, patch, `${kb} KB: the tool event keeps the whole patch`);
    assert.equal(change.diffTruncated, undefined, `${kb} KB: nothing was cut`);
    const entry = collectFileChanges([item(change)])[0]!;
    const truth = measure(`model${kb}`, () => fileEditorModel(afterText, [patch]))!;
    assert.ok(truth?.complete, `${kb} KB: the complete file model exists`);
    const kept = truth.lines.filter(row => row.kind === 'line'), deleted = truth.lines.filter(row => row.kind === 'deleted');
    assert.deepEqual(kept.map(row => row.text), after, `${kb} KB: every line of the file is shown, in order`);
    const expectedDeleted = [...(structuredPatch('a', 'b', beforeText, afterText, '', '', {context: 0}).hunks.flatMap(h => h.lines.filter(l => l.startsWith('-')).map(l => l.slice(1))))];
    assert.deepEqual(deleted.map(row => row.text), expectedDeleted, `${kb} KB: every removed line is shown`);
    assert.equal(entry.adds, truth.hunks.reduce((n, h) => n + h.adds, 0), `${kb} KB: the pill's added count is the sum of the hunks`);
    assert.equal(entry.dels, deleted.length, `${kb} KB: the pill's removed count is the removed lines shown`);
    assert.equal(changeTotals([entry]).files, 1);
    assert.ok(truth.hunks.length > 1 && modified > 0 && removedLines >= 0, `${kb} KB: several hunks`);
    assert.ok(times[`model${kb}`]! < 2_000, `${kb} KB model builds within budget (${times[`model${kb}`]} ms)`);
  }
});

// Spec: MUS-SPEC-08-1278B (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1278b)
// Protected: complete inline diff
test('a new file of more than 4,000 lines opens complete (it was "changed too much" before); past the 512 KB patch budget the cut is on a line and is flagged', () => {
  for (const kb of [64, 256]) {
    const after = lines(kb), text = after.join('\n') + '\n';
    const change = fileChanges([{path: 'new.ts', kind: {type: 'add'}, diff: text}])[0]!;
    assert.equal(change.diffTruncated, undefined, `${kb} KB: the whole new file is in the patch`);
    const entry = collectFileChanges([item(change)])[0]!;
    assert.equal(entry.adds, after.length, `${kb} KB: the pill counts every added line`);
    const model = createdFileModel(entry.patches.map(p => p.diff));
    assert.ok(model, `${kb} KB (${after.length} lines): the inline diff is available`);
    assert.deepEqual(model!.lines.filter(row => row.kind === 'line').map(row => row.text), after, `${kb} KB: every line of the new file`);
    assert.equal(model!.hunks.length, 1);
  }
  for (const kb of [512, 513]) {
    const after = lines(kb), text = after.join('\n') + '\n';
    const change = fileChanges([{path: 'new.ts', kind: {type: 'add'}, diff: text}])[0]!;
    assert.equal(change.diffTruncated, true, `${kb} KB: the cut is flagged`);
    assert.ok((change.diff as string).length <= MAX_CHANGE_DIFF, `${kb} KB: the patch stays in budget`);
    const entry = collectFileChanges([item(change)])[0]!;
    assert.equal(entry.patches[0]!.truncated, true, `${kb} KB: the flag reaches the view, which says "Partial preview"`);
    const shown = (change.diff as string).split('\n');
    assert.deepEqual(shown, after.slice(0, shown.length), `${kb} KB: what is kept is the first lines of the file, whole lines, none half cut`);
    assert.equal(entry.adds, shown.length, `${kb} KB: the pill counts what is shown (the flag says it is partial)`);
    assert.ok(entry.adds >= after.length - 20, `${kb} KB: at most a few lines are missing`);
  }
});

// Spec: MUS-SPEC-08-1278C (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1278c)
// Protected: complete inline diff
test('only-added, only-removed, a block insert and a file rewritten line by line show inline; only past 40,000 changed lines does the editor fall back to Changes, which still shows every line', () => {
  const body = lines(256);
  const joined = (rows: string[]) => rows.join('\n') + '\n';
  const added = computeHunks('', joined(body))!;
  assert.deepEqual([added.length, added[0]!.newLines, added[0]!.oldLines], [1, body.length, 0], 'a new file is one added hunk');
  const removed = computeHunks(joined(body), '')!;
  assert.deepEqual([removed.length, removed[0]!.oldLines, removed[0]!.newLines], [1, body.length, 0], 'a deleted file is one removed hunk');
  const block = [...body, ...body.slice(0, 500)].map(row => `${row} // inserted`), middle = [...body.slice(0, 2000), ...block, ...body.slice(2000)];
  const inserted = measure('insert5000', () => computeHunks(joined(body), joined(middle)))!;
  assert.deepEqual([inserted.length, inserted[0]!.newStart, inserted[0]!.newLines, inserted[0]!.oldLines], [1, 2001, block.length, 0], 'a block of more than 4,000 lines inserted mid-file is one hunk at the right place');
  const rewritten = measure('rewrite256', () => computeHunks(joined(body), joined(body.map(row => `${row} // changed`))));
  assert.ok(rewritten, 'a 256 KB file with every line different is reviewed inline (it fell back to Changes before)');
  assert.deepEqual([rewritten.length, rewritten[0]!.oldLines, rewritten[0]!.newLines], [1, body.length, body.length], 'every line removed and re-added, in one hunk');
  // Past the cap: a file rewritten line by line with more than 40,000 changed lines (removed plus added).
  const huge = Array.from({length: MAX_REVIEW_CHANGED_LINES / 2 + 1}, (_, n) => `export const value${n} = ${n};`), changed = huge.map(row => `${row} // changed`);
  assert.equal(measure('rewritePastCap', () => computeHunks(joined(huge), joined(changed))), null, 'past 40,000 changed lines the editor review has no hunks');
  const review = buildCumulativeFileDiff(joined(huge), joined(changed));
  assert.equal(review.state, 'unavailable');
  assert.match(review.reason ?? '', /Open Changes to review the complete diff/, 'the view says so and points to Changes');
  const changes = measure('changesPastCap', () => computeDiffModel(joined(huge), joined(changed)));
  assert.deepEqual([changes.limited, changes.stats.adds, changes.stats.dels], [false, huge.length, huge.length], 'the Changes view it points to shows every line');
  assert.ok(times.insert5000! < 1_000, `the insert diff is fast (${times.insert5000} ms)`);
  assert.ok(times.rewrite256! < 1_000, `the rewrite diff is fast (${times.rewrite256} ms)`);
});

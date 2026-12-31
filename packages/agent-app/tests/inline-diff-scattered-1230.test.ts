import assert from 'node:assert/strict';
import {test} from 'node:test';
import {monitorEventLoopDelay} from 'node:perf_hooks';
import * as diffModel from '../src/renderer/diffModel.ts';
import * as reviewHunks from '../src/shared/review-hunks.ts';
import {buildCumulativeFileDiff} from '../src/renderer/inlineFileDiffModel.ts';
import * as totals from '../src/renderer/turnChangeTotals.ts';
const {netChangeCounts} = totals;
import {canvasDiffRows} from '../src/renderer/canvasDiff.ts';

/*
 * Big agent edits spread through one file (a rename, a codemod, a reformat). Every changed line must reach the inline diff,
 * the editor review and the "N files changed" pill, and the heavy diff must never hold the page for more than 50 ms at a time.
 * The file is code-like: every line is different, and an edit rewrites one line in place, spread evenly so the shared head and
 * tail cannot hide it.
 */
const hash = (i: number) => ((Math.imul(i + 1, 2654435761) >>> 0) % 60466176).toString(36);
const line = (i: number) => `  const value${i} = compute(${i}, "${hash(i)}");`;
function scattered(lines: number, edits: number): {before: string; after: string; changed: number[]} {
  const changed = new Set<number>();
  for (let k = 0; k < edits; k++) changed.add(Math.floor(((k + 0.5) * lines) / edits));
  const rows = Array.from({length: lines}, (_, i) => line(i));
  const before = rows.join('\n') + '\n', after = rows.map((row, i) => changed.has(i) ? row.replace('compute(', 'computeFast(') : row).join('\n') + '\n';
  return {before, after, changed: [...changed].sort((a, b) => a - b)};
}
const times: Record<string, number> = {};
const timed = <T,>(label: string, fn: () => T): T => { const at = performance.now(); const value = fn(); times[label] = Math.round(performance.now() - at); return value; };
test.after(() => console.log('MEASURED', JSON.stringify(times)));

const SIZES = [{lines: 12_000, edits: 5_000}, {lines: 20_000, edits: 3_000}] as const;

// Spec: MUS-SPEC-08-1230A (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1230a)
// Protected: complete inline diff
test('a file with 5,000 scattered changed lines shows every change in the Changes view and the editor review, with no fallback', () => {
  for (const {lines, edits} of SIZES) {
    const {before, after, changed} = scattered(lines, edits);
    const label = `${lines}/${edits}`;
    const model = timed(`changes${label}`, () => diffModel.computeDiffModel(before, after));
    assert.equal(model.limited, false, `${label}: the Changes view shows the whole file, not a partial preview`);
    assert.deepEqual(model.stats, {adds: edits, dels: edits}, `${label}: every changed line is counted`);
    assert.deepEqual(model.all.filter(row => row.type === 'add').map(row => row.type === 'add' ? row.newNo : 0), changed.map(i => i + 1), `${label}: every added line is shown once, in order, at its line number`);
    assert.deepEqual(model.all.filter(row => row.type === 'del').map(row => row.type === 'del' ? row.oldNo : 0), changed.map(i => i + 1), `${label}: every removed line is shown once, in order`);
    const review = timed(`review${label}`, () => buildCumulativeFileDiff(before, after));
    assert.equal(review.state, 'decorated', `${label}: the editor review decorates the file instead of sending it to Changes (${review.reason ?? ''})`);
    assert.equal(review.hunks.length, edits, `${label}: one Keep/Undo hunk per changed line`);
    assert.deepEqual([review.hunks.reduce((n, h) => n + h.adds, 0), review.hunks.reduce((n, h) => n + h.dels, 0)], [edits, edits], `${label}: the hunks cover every change`);
    assert.equal(review.rows.filter(row => row.kind === 'deleted').length, edits, `${label}: every removed line is back in place`);
    assert.deepEqual(review.rows.flatMap(row => row.kind === 'source' && row.added ? [row.line] : []), changed.map(i => i + 1), `${label}: every added line is tinted`);
  }
});

// Spec: MUS-SPEC-08-1230B (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1230b)
test('the heavy diff runs in short chunks: the page is never blocked for more than 50 ms while 5,000 changed lines are diffed', async () => {
  type Slices = {onSlice: (ms: number) => void};
  const chunkedHunks = (reviewHunks as Record<string, unknown>).computeHunksChunked as undefined | ((before: string, after: string, options: Slices) => Promise<reviewHunks.ReviewHunk[] | null>);
  const chunkedModel = (diffModel as Record<string, unknown>).computeDiffModelChunked as undefined | ((before: string, after: string, ignoreWhitespace: boolean, options: Slices) => Promise<ReturnType<typeof diffModel.computeDiffModel>>);
  assert.equal(typeof chunkedHunks, 'function', 'the review hunks have a chunked, yielding path for the page');
  assert.equal(typeof chunkedModel, 'function', 'the Changes model has a chunked, yielding path for the page');
  const {before, after} = scattered(12_000, 5_000);
  // Each synchronous slice is measured in this thread's CPU time (process.threadCpuUsage between the moments the diff hands the thread back), so
  // a busy CI machine that deschedules the process does not count against the code. Wall time and the event loop's own delay
  // (sampled every millisecond) are recorded too.
  const cpu: number[] = [], wall: number[] = [];
  let mark = process.threadCpuUsage();
  const onSlice = (ms: number) => { const used = process.threadCpuUsage(mark); cpu.push((used.user + used.system) / 1000); wall.push(ms); mark = process.threadCpuUsage(); };
  const probe = monitorEventLoopDelay({resolution: 1});
  probe.enable();
  const hunks = await chunkedHunks!(before, after, {onSlice});
  mark = process.threadCpuUsage();
  const model = await chunkedModel!(before, after, false, {onSlice});
  probe.disable();
  Object.assign(times, {slices: cpu.length, longestSliceCpuMs: Math.round(Math.max(...cpu)), longestSliceWallMs: Math.round(Math.max(...wall)), eventLoopMaxDelayMs: Math.round(probe.max / 1e6)});
  // The slice count depends on how fast the machine is (a fast CI Mac needs only a handful), so only require that the work was split; the
  // guarantee itself is the longest-slice bound below.
  assert.ok(cpu.length > 1, `the work is split into slices (${cpu.length})`);
  assert.ok(times.longestSliceCpuMs! < 50, `no slice held the page for 50 ms (longest ${times.longestSliceCpuMs} ms of CPU)`);
  assert.deepEqual(hunks, reviewHunks.computeHunks(before, after), 'the chunked hunks are the same hunks the host computes (Keep/Undo ids match)');
  assert.deepEqual(model.stats, {adds: 5_000, dels: 5_000});
  assert.deepEqual(model.all, diffModel.computeDiffModel(before, after).all, 'the chunked model is the same model the worker computes');
});

// Spec: MUS-SPEC-08-1230C (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1230c)
// Protected: complete inline diff
test('the "N files changed" pill and the canvas history count 3,000 scattered changes exactly; on the page a big count runs in the background', () => {
  const {before, after} = scattered(20_000, 3_000);
  const counts = timed('turnTotals', () => netChangeCounts([{diff: '', before, after}]));
  assert.deepEqual(counts, {adds: 3_000, dels: 3_000}, 'the pill counts the real diff of the full texts, not a give-up');
  const canvas = timed('canvasDiff', () => canvasDiffRows(before, after));
  assert.deepEqual([canvas.added, canvas.removed], [3_000, 3_000], 'the canvas history counts every change');
  assert.ok(times.turnTotals! < 1_000 && times.canvasDiff! < 1_000, `neither takes seconds any more (${times.turnTotals} ms, ${times.canvasDiff} ms)`);
  // The page registers a background counter: a big pair is handed to it, and the pill shows the patch's own counts meanwhile.
  const {countLargeDiffsWith, rememberLineDiffCounts} = totals;
  assert.equal(typeof countLargeDiffsWith, 'function', 'the page can hand big counts to a background counter');
  const asked: string[][] = [];
  countLargeDiffsWith((b, a) => asked.push([b, a]));
  try {
    const next = scattered(20_000, 2_999), patch = '@@ -1 +1 @@\n-a\n+b\n';
    const meanwhile = timed('turnTotalsPage', () => netChangeCounts([{diff: patch, before: next.before, after: next.after}]));
    assert.deepEqual(meanwhile, {adds: 1, dels: 1}, 'until the background count lands, the pill keeps the patch counts');
    assert.equal(asked.length, 1, 'the big pair goes to the background counter');
    assert.ok(times.turnTotalsPage! < 50, `the page is not held while it counts (${times.turnTotalsPage} ms)`);
    rememberLineDiffCounts(next.before, next.after, {adds: 2_999, dels: 2_999});
    assert.deepEqual(netChangeCounts([{diff: patch, before: next.before, after: next.after}]), {adds: 2_999, dels: 2_999}, 'then the real count');
    assert.deepEqual(netChangeCounts([{diff: '@@ -1 +1 @@\n-x\n+y\n', before: 'x\n', after: 'y\n'}]), {adds: 1, dels: 1}, 'a small pair is still counted in place');
    assert.equal(asked.length, 1);
  } finally { countLargeDiffsWith(undefined); }
});

import {diffArrays} from 'diff';

/**
 * One line-diff engine for every diff surface (the Changes view, the editor review and its host, the change counts and the
 * canvas history), so they all agree on what changed.
 *
 * It has no edit-length cap. Lines are interned to integers; the shared head and tail are peeled off; a small gap gets an exact
 * minimal diff (Myers, via jsdiff); a large gap is split on the lines that occur exactly once on each side (their longest
 * increasing run), and each piece is solved the same way. When the work budget runs out, or a piece has no such anchor, the
 * piece is shown as removed-then-added: the diff loses minimality there, never completeness. Budgets count steps, not time,
 * so the result is the same on every machine and in every thread (the review host and the editor must name the same hunks).
 *
 * The engine is a generator that pauses between bounded steps: `diffLineArrays` runs it to the end (a worker, the host);
 * `diffLineArraysChunked` gives the event loop a turn whenever a slice has run `sliceMs`, so the page stays responsive.
 */
export type LineDiffKind = 'equal' | 'removed' | 'added';
/** `equal`: a[aStart..] equals b[bStart..]; `removed`: a[aStart..] (before b[bStart]); `added`: b[bStart..] (before a[aStart]). */
export interface LineDiffPart { kind: LineDiffKind; aStart: number; bStart: number; count: number }
export interface LineDiffOptions {
  /** Comparison key per line (for example, trimmed to ignore whitespace). Defaults to the line itself. */
  key?: (line: string) => string;
}
export interface ChunkOptions {
  /** Longest synchronous slice before the event loop gets a turn. */
  sliceMs?: number;
  /** Told how long each synchronous slice held the thread (measurement). */
  onSlice?: (ms: number) => void;
}

/** Lines per side every diff surface accepts. Past it the Changes view shows a partial preview and the editor review points to Changes. */
export const MAX_DIFF_LINES = 50_000;
/** Most edit steps one exact (Myers) call may take; larger gaps are split on anchors first. */
const MAX_EDIT = 256;
/** Ceiling on one exact call's work, about (n + m) x D steps, so no single step holds a thread for long. */
const CALL_STEPS = 1_500_000;
/** Ceiling on all exact calls of one diff; past it the remaining pieces are shown as removed-then-added. */
const TOTAL_STEPS = 40_000_000;
/** A gap with more lines than this (both sides) is split on anchors before any exact attempt: an exact diff of it rarely fits the budget. */
const EXACT_FIRST_LINES = 2_000;
/** Lines of work between pauses. */
const PAUSE_EVERY = 4_096;
/** Gaps between anchors up to this many lines are solved in place, without a nested step. */
const SMALL_GAP = 64;
/** Anchor splits nest at most this deep. */
const MAX_DEPTH = 48;
/** Lines interned between pauses. */
const INTERN_SLICE = 2_048;
export const DEFAULT_SLICE_MS = 8;

const sameKey = (line: string) => line;

function* engine(a: readonly string[], b: readonly string[], options: LineDiffOptions = {}): Generator<void, LineDiffPart[], void> {
  const key = options.key ?? sameKey;
  const ids = new Map<string, number>();
  const intern = (lines: readonly string[]) => {
    const out = new Int32Array(lines.length);
    for (let i = 0; i < lines.length; i++) {
      const k = key(lines[i]!);
      let id = ids.get(k);
      if (id === undefined) { id = ids.size; ids.set(k, id); }
      out[i] = id;
    }
    return out;
  };
  const A = new Int32Array(a.length), B = new Int32Array(b.length);
  for (let i = 0; i < a.length; i += INTERN_SLICE) { A.set(intern(a.slice(i, i + INTERN_SLICE)), i); yield; }
  for (let i = 0; i < b.length; i += INTERN_SLICE) { B.set(intern(b.slice(i, i + INTERN_SLICE)), i); yield; }
  const countA = new Int32Array(ids.size), countB = new Int32Array(ids.size), posB = new Int32Array(ids.size);
  let budget = TOTAL_STEPS;
  const raw: LineDiffPart[] = [];
  const push = (kind: LineDiffKind, aStart: number, bStart: number, count: number) => {
    if (count <= 0) return;
    const last = raw[raw.length - 1];
    if (kind === 'equal' && last?.kind === 'equal' && last.aStart + last.count === aStart && last.bStart + last.count === bStart) last.count += count;
    else raw.push({kind, aStart, bStart, count});
  };

  /** An exact diff of one gap, or false when it would cost more than its share of the budget. */
  function exact(a0: number, a1: number, b0: number, b1: number): boolean {
    const size = a1 - a0 + b1 - b0;
    // Both sides differ at both ends (the caller trimmed them), so a 1 x 1 gap is one replaced line.
    if (size === 2) { push('removed', a0, b0, 1); push('added', a1, b0, 1); return true; }
    const maxEdit = Math.min(MAX_EDIT, Math.floor(CALL_STEPS / size));
    if (maxEdit < 1 || maxEdit < Math.abs(a1 - a0 - (b1 - b0)) || budget < size * maxEdit) return false;
    budget -= size * maxEdit;
    const found = diffArrays(Array.from(A.subarray(a0, a1)), Array.from(B.subarray(b0, b1)), {maxEditLength: maxEdit});
    if (!found) return false;
    let ia = a0, ib = b0;
    for (const part of found) {
      const count = part.count ?? part.value.length;
      if (part.added) { push('added', ia, ib, count); ib += count; }
      else if (part.removed) { push('removed', ia, ib, count); ia += count; }
      else { push('equal', ia, ib, count); ia += count; ib += count; }
    }
    return true;
  }

  /** Lines that occur exactly once on each side of the gap, as the longest run in order on both sides. */
  function anchors(a0: number, a1: number, b0: number, b1: number): number[] {
    for (let i = a0; i < a1; i++) countA[A[i]!]++;
    for (let j = b0; j < b1; j++) { countB[B[j]!]++; posB[B[j]!] = j; }
    const fromA: number[] = [], fromB: number[] = [];
    for (let i = a0; i < a1; i++) { const id = A[i]!; if (countA[id] === 1 && countB[id] === 1) { fromA.push(i); fromB.push(posB[id]!); } }
    for (let i = a0; i < a1; i++) countA[A[i]!] = 0;
    for (let j = b0; j < b1; j++) countB[B[j]!] = 0;
    // Longest strictly increasing run of b positions (patience sorting), as flat [a, b, a, b, ...] pairs.
    const tails: number[] = [], prev = new Int32Array(fromB.length);
    for (let k = 0; k < fromB.length; k++) {
      let lo = 0, hi = tails.length;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (fromB[tails[mid]!]! < fromB[k]!) lo = mid + 1; else hi = mid; }
      prev[k] = lo > 0 ? tails[lo - 1]! : -1;
      tails[lo] = k;
    }
    const out = new Array<number>(tails.length * 2);
    for (let k = tails.length ? tails[tails.length - 1]! : -1, at = tails.length - 1; k >= 0; k = prev[k]!, at--) { out[at * 2] = fromA[k]!; out[at * 2 + 1] = fromB[k]!; }
    return out;
  }

  /** Trim the shared head and tail of a gap; returns the trimmed bounds and pushes the head (the caller pushes the tail). */
  const trim = (a0: number, a1: number, b0: number, b1: number): [number, number, number, number, number] => {
    let head = 0;
    while (a0 + head < a1 && b0 + head < b1 && A[a0 + head] === B[b0 + head]) head++;
    push('equal', a0, b0, head);
    a0 += head; b0 += head;
    let tail = 0;
    while (a1 - tail > a0 && b1 - tail > b0 && A[a1 - 1 - tail] === B[b1 - 1 - tail]) tail++;
    return [a0, a1 - tail, b0, b1 - tail, tail];
  };
  const oneSided = (a0: number, a1: number, b0: number, b1: number) => {
    if (a0 === a1) push('added', a0, b0, b1 - b0);
    else if (b0 === b1) push('removed', a0, b0, a1 - a0);
    else return false;
    return true;
  };
  const block = (a0: number, a1: number, b0: number, b1: number) => { push('removed', a0, b0, a1 - a0); push('added', a1, b0, b1 - b0); };
  /** A small gap, solved without pausing: always exact while the budget lasts. */
  const solveSmall = (a0: number, a1: number, b0: number, b1: number) => {
    const [s0, s1, t0, t1, tail] = trim(a0, a1, b0, b1);
    if (!oneSided(s0, s1, t0, t1) && !exact(s0, s1, t0, t1)) block(s0, s1, t0, t1);
    push('equal', s1, t1, tail);
  };

  let work = 0;
  function* solve(a0: number, a1: number, b0: number, b1: number, depth: number): Generator<void, void, void> {
    const [s0, endA, t0, endB, tail] = trim(a0, a1, b0, b1);
    const size = endA - s0 + endB - t0;
    if (oneSided(s0, endA, t0, endB)) { /* done */ }
    else if (size > EXACT_FIRST_LINES || !exact(s0, endA, t0, endB)) {
      const pairs = depth < MAX_DEPTH ? anchors(s0, endA, t0, endB) : [];
      work += size;
      if (work > PAUSE_EVERY) { work = 0; yield; }
      if (pairs.length) {
        let pa = s0, pb = t0;
        for (let k = 0; k <= pairs.length; k += 2) {
          const last = k === pairs.length, ia = last ? endA : pairs[k]!, ib = last ? endB : pairs[k + 1]!;
          const gap = ia - pa + ib - pb;
          if (gap > SMALL_GAP) yield* solve(pa, ia, pb, ib, depth + 1);
          else if (gap > 0) { solveSmall(pa, ia, pb, ib); work += gap * 8; }
          work += 1;
          if (work > PAUSE_EVERY) { work = 0; yield; }
          if (last) break;
          push('equal', ia, ib, 1);
          pa = ia + 1; pb = ib + 1;
        }
      } else block(s0, endA, t0, endB);
    } else { work += size * 4; if (work > PAUSE_EVERY) { work = 0; yield; } }
    push('equal', endA, endB, tail);
  }

  yield* solve(0, A.length, 0, B.length, 0);
  return yield* normalize(raw);
}

/** Merge touching parts; every run of changes becomes one removed part followed by one added part. */
function* normalize(raw: readonly LineDiffPart[]): Generator<void, LineDiffPart[], void> {
  const out: LineDiffPart[] = [];
  for (let i = 0, pause = 0; i < raw.length;) {
    if (++pause % 4_096 === 0) yield;
    const part = raw[i]!;
    if (part.kind === 'equal') {
      const last = out[out.length - 1];
      if (last?.kind === 'equal') last.count += part.count; else out.push({...part});
      i++;
      continue;
    }
    let removed = 0, added = 0;
    const aStart = part.aStart, bStart = part.bStart;
    for (; i < raw.length && raw[i]!.kind !== 'equal'; i++) { if (raw[i]!.kind === 'removed') removed += raw[i]!.count; else added += raw[i]!.count; }
    if (removed) out.push({kind: 'removed', aStart, bStart, count: removed});
    if (added) out.push({kind: 'added', aStart: aStart + removed, bStart, count: added});
  }
  return out;
}

/** Lines of `text` with their terminators ('' gives []), pausing every few thousand lines. */
export function* splitLinesSteps(text: string): Generator<void, string[], void> {
  const lines: string[] = [];
  let start = 0;
  for (let end = text.indexOf('\n'); end >= 0; end = text.indexOf('\n', start)) {
    lines.push(text.slice(start, end + 1));
    start = end + 1;
    if (lines.length % 4_096 === 0) yield;
  }
  if (start < text.length) lines.push(text.slice(start));
  return lines;
}

/** Run a paced computation to the end in one go (a worker, the review host, a small input). */
export function runToEnd<T>(steps: Generator<void, T, void>): T {
  for (;;) { const step = steps.next(); if (step.done) return step.value; }
}

const yieldToLoop = () => new Promise<void>(resolve => setTimeout(resolve, 0));

/** Run a paced computation in slices of at most about `sliceMs`, giving the event loop a turn between them. */
export async function runInSlices<T>(steps: Generator<void, T, void>, {sliceMs = DEFAULT_SLICE_MS, onSlice}: ChunkOptions = {}): Promise<T> {
  let start = performance.now();
  for (;;) {
    const step = steps.next();
    const held = performance.now() - start;
    if (step.done) { onSlice?.(held); return step.value; }
    if (held >= sliceMs) { onSlice?.(held); await yieldToLoop(); start = performance.now(); }
  }
}

/** The paced engine itself, for callers that add their own steps around it. */
export function lineDiffSteps(a: readonly string[], b: readonly string[], options?: LineDiffOptions): Generator<void, LineDiffPart[], void> {
  return engine(a, b, options);
}

export function diffLineArrays(a: readonly string[], b: readonly string[], options?: LineDiffOptions): LineDiffPart[] {
  return runToEnd(engine(a, b, options));
}

export function diffLineArraysChunked(a: readonly string[], b: readonly string[], options: LineDiffOptions & ChunkOptions = {}): Promise<LineDiffPart[]> {
  return runInSlices(engine(a, b, options), options);
}

/** Line counts of the real diff of two texts as paced steps, or null when a side has more than MAX_DIFF_LINES lines. */
export function* lineCountSteps(before: string, after: string): Generator<void, {adds: number; dels: number} | null, void> {
  const a = yield* splitLinesSteps(before), b = yield* splitLinesSteps(after);
  if (a.length > MAX_DIFF_LINES || b.length > MAX_DIFF_LINES) return null;
  return countChanges(yield* engine(a, b));
}

/** Inputs this small (both texts together) are diffed right away on the page: a few milliseconds at most. */
export const SYNC_DIFF_LINES = 4_000;

/** True when the two texts together have at most `limit` lines (stops counting at the limit). */
export function smallEnough(before: string, after: string, limit = SYNC_DIFF_LINES): boolean {
  let lines = 0;
  for (const text of [before, after]) {
    for (let at = text.indexOf('\n'); at >= 0; at = text.indexOf('\n', at + 1)) if (++lines > limit) return false;
  }
  return true;
}

/** Added and removed line counts of a diff. */
export function countChanges(parts: readonly LineDiffPart[]): {adds: number; dels: number} {
  let adds = 0, dels = 0;
  for (const part of parts) { if (part.kind === 'added') adds += part.count; else if (part.kind === 'removed') dels += part.count; }
  return {adds, dels};
}

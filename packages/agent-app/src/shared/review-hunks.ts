import {countChanges, lineDiffSteps, MAX_DIFF_LINES, runInSlices, runToEnd, splitLinesSteps, type ChunkOptions} from './line-diff.ts';

/**
 * Line hunks shared by the review host and the renderer, so a hunk the user
 * acts on in the UI is the exact hunk the host reverse-applies. Lines keep
 * their terminators, so applying and reversing is byte exact (final newline,
 * CRLF). A hunk id is content based (removed + added text, plus an occurrence
 * count for identical hunks), never positional: undoing one hunk does not
 * rename the others, and a Keep mark survives edits elsewhere in the file.
 */
export interface ReviewHunk {
  id: string;
  /** 1-based first line of the removed block in `before` (the insertion point when nothing is removed). */
  oldStart: number;
  oldLines: number;
  /** 1-based first line of the added block in `after` (the removal point when nothing is added). */
  newStart: number;
  newLines: number;
  removed: string[];
  added: string[];
}

/** Lines with their terminators; '' yields []. */
export function splitLines(text: string): string[] {
  return text ? text.match(/[^\n]*\n|[^\n]+$/g) ?? [] : [];
}

function fnv(text: string, seed = 0x811c9dc5): number {
  let hash = seed;
  for (let i = 0; i < text.length; i++) { hash ^= text.charCodeAt(i); hash = Math.imul(hash, 0x01000193) >>> 0; }
  return hash;
}

/** Lines per side the review diffs (it was 20,000); past it the editor points to the Changes view. */
export const HUNK_LINE_LIMIT = MAX_DIFF_LINES;
/**
 * Changed lines (added plus removed) the editor review shows inline (it gave up at about 1,200 replaced lines before). A diff
 * past it is still computed in full, but the editor points to the Changes view, which pages through any size.
 */
export const MAX_REVIEW_CHANGED_LINES = 40_000;

/**
 * Hunks of `after` against `before`, as paced steps (see shared/line-diff.ts), or null when a side has more than
 * HUNK_LINE_LIMIT lines or more than MAX_REVIEW_CHANGED_LINES lines changed. There is no time limit: the same texts give the
 * same hunks in the host, the worker and the page.
 */
export function* hunkSteps(before: string, after: string): Generator<void, ReviewHunk[] | null, void> {
  const a = yield* splitLinesSteps(before), b = yield* splitLinesSteps(after);
  if (a.length > HUNK_LINE_LIMIT || b.length > HUNK_LINE_LIMIT) return null;
  const parts = yield* lineDiffSteps(a, b);
  const {adds, dels} = countChanges(parts);
  if (adds + dels > MAX_REVIEW_CHANGED_LINES) return null;
  const hunks: ReviewHunk[] = [], seen = new Map<string, number>();
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]!;
    if (part.kind === 'equal') continue;
    // A run of changes is one removed part then one added part (see normalize in line-diff.ts).
    const next = part.kind === 'removed' && parts[i + 1]?.kind === 'added' ? parts[++i]! : undefined;
    const removedPart = part.kind === 'removed' ? part : undefined, addedPart = part.kind === 'added' ? part : next;
    const removed = removedPart ? a.slice(removedPart.aStart, removedPart.aStart + removedPart.count) : [];
    const added = addedPart ? b.slice(addedPart.bStart, addedPart.bStart + addedPart.count) : [];
    const base = (fnv(removed.join(''), fnv('-')) ^ Math.imul(fnv(added.join(''), fnv('+')), 31)) >>> 0;
    const key = base.toString(16).padStart(8, '0') + removed.length.toString(36) + '.' + added.length.toString(36);
    const occurrence = (seen.get(key) ?? 0) + 1;
    seen.set(key, occurrence);
    hunks.push({id: occurrence === 1 ? key : `${key}#${occurrence}`, oldStart: part.aStart + 1, oldLines: removed.length, newStart: part.bStart + 1, newLines: added.length, removed, added});
    if (hunks.length % 500 === 0) yield;
  }
  return hunks;
}

/** Hunks in one go (the review host, a worker, a small file). */
export function computeHunks(before: string, after: string): ReviewHunk[] | null {
  return runToEnd(hunkSteps(before, after));
}

/** The same hunks in short slices that give the event loop a turn, for the page when no worker is available. */
export function computeHunksChunked(before: string, after: string, options?: ChunkOptions): Promise<ReviewHunk[] | null> {
  return runInSlices(hunkSteps(before, after), options);
}

/** `after` with one hunk reverted to its `before` lines. */
export function reverseHunk(after: string, hunk: ReviewHunk): string {
  const lines = splitLines(after);
  lines.splice(hunk.newStart - 1, hunk.newLines, ...hunk.removed);
  return lines.join('');
}

/** `before` with one hunk applied (used to stage a single hunk into the index). */
export function applyHunk(before: string, hunk: ReviewHunk): string {
  const lines = splitLines(before);
  lines.splice(hunk.oldStart - 1, hunk.oldLines, ...hunk.added);
  return lines.join('');
}

/**
 * Three-way fallback for a stale undo: when the hunk's added block (with the
 * line on each side when there is one) occurs exactly once in `current`, the
 * revert can still be placed without guessing. Returns the new text or null.
 */
export function relocateReverse(current: string, hunk: ReviewHunk, before: string): string | null {
  const lines = splitLines(current), prior = splitLines(before);
  const lead = hunk.oldStart > 1 ? prior[hunk.oldStart - 2] : undefined;
  const trail = prior[hunk.oldStart - 1 + hunk.oldLines];
  const needle = [...(lead === undefined ? [] : [lead]), ...hunk.added, ...(trail === undefined ? [] : [trail])];
  if (!needle.length) return null;
  let found = -1;
  for (let start = 0; start + needle.length <= lines.length; start++) {
    if (needle.every((line, offset) => lines[start + offset] === line)) {
      if (found >= 0) return null;
      found = start;
    }
  }
  if (found < 0) return null;
  lines.splice(found + (lead === undefined ? 0 : 1), hunk.added.length, ...hunk.removed);
  return lines.join('');
}

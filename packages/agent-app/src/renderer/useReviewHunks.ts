import {useEffect, useMemo, useState} from 'react';
import {computeHunks, computeHunksChunked, type ReviewHunk} from '../shared/review-hunks.ts';
import {smallEnough} from '../shared/line-diff.ts';
import {DiffWorkerError, requestHunks} from './diffWorkerClient.ts';

/**
 * The editor review's Keep/Undo hunks without blocking the page. A small file (both sides together under SYNC_DIFF_LINES
 * lines, a few milliseconds of work) is diffed right away, as before. A bigger one goes to the diff worker; when the worker
 * is unavailable it is diffed here in slices of a few milliseconds that give the page a turn between them. While a new diff
 * is in flight the last result stays (with the texts it belongs to), so the view keeps its tint instead of flashing plain
 * source. Results are cached by exact contents: Keep re-filters the same hunks and never diffs again.
 */
const CACHE_SIZE = 8;
const cache = new Map<string, Map<string, ReviewHunk[] | null>>();

export interface ReviewHunksResult { before: string; after: string; hunks: ReviewHunk[] | null }

function cached(before: string, after: string): ReviewHunk[] | null | undefined {
  return cache.get(before)?.get(after);
}

function remember(before: string, after: string, hunks: ReviewHunk[] | null): void {
  if (!cache.has(before) && cache.size >= CACHE_SIZE) cache.delete(cache.keys().next().value!);
  const byAfter = cache.get(before) ?? new Map<string, ReviewHunk[] | null>();
  if (byAfter.size >= CACHE_SIZE) byAfter.delete(byAfter.keys().next().value!);
  byAfter.set(after, hunks);
  cache.set(before, byAfter);
}

/** Hunks off the page's thread: the worker, else slices on the page. Never rejects for a missing worker. */
export function hunksInBackground(before: string, after: string): {promise: Promise<ReviewHunk[] | null>; cancel: () => void} {
  const handle = requestHunks(before, after);
  let cancelled = false;
  const promise = handle.promise.catch(cause => {
    if (!(cause instanceof DiffWorkerError) || cancelled) throw cause;
    return computeHunksChunked(before, after);
  }).then(hunks => { remember(before, after, hunks); return hunks; });
  return {promise, cancel: () => { cancelled = true; handle.cancel(); }};
}

/**
 * `value` is the latest finished diff (possibly of earlier texts while `pending`); undefined until the first one finishes or
 * when either text is undefined.
 */
export function useReviewHunks(before: string | undefined, after: string | undefined): {value?: ReviewHunksResult; pending: boolean} {
  const immediate = useMemo<ReviewHunksResult | undefined>(() => {
    if (before === undefined || after === undefined) return undefined;
    const hit = cached(before, after);
    if (hit !== undefined) return {before, after, hunks: hit};
    if (!smallEnough(before, after)) return undefined;
    const hunks = computeHunks(before, after);
    remember(before, after, hunks);
    return {before, after, hunks};
  }, [before, after]);
  const [background, setBackground] = useState<ReviewHunksResult>();
  useEffect(() => {
    if (immediate || before === undefined || after === undefined) return;
    let live = true;
    const job = hunksInBackground(before, after);
    job.promise.then(hunks => { if (live) setBackground({before, after, hunks}); }, () => { if (live) setBackground({before, after, hunks: null}); });
    return () => { live = false; job.cancel(); };
  }, [before, after, immediate]);
  if (before === undefined || after === undefined) return {pending: false};
  if (immediate) return {value: immediate, pending: false};
  return {value: background, pending: background?.before !== before || background.after !== after};
}

import {useSyncExternalStore} from 'react';
import {lineCountSteps, runInSlices} from '../shared/line-diff.ts';
import {DiffWorkerError, requestCounts} from './diffWorkerClient.ts';
import {countLargeDiffsWith, rememberLineDiffCounts} from './turnChangeTotals.ts';

/**
 * The "N files changed" pill without main-thread stalls: a big pair of texts is counted in the diff worker (or, without a
 * worker, in short slices on the page). Until the count lands the pill shows the patches' own counts; then every view that
 * counts turn changes recomputes once (useTurnCountsVersion).
 */
let version = 0;
const listeners = new Set<() => void>();
const inFlight = new Map<string, Set<string>>();

function settle(before: string, after: string, counts: {adds: number; dels: number} | null): void {
  inFlight.get(before)?.delete(after);
  if (!inFlight.get(before)?.size) inFlight.delete(before);
  rememberLineDiffCounts(before, after, counts);
  version++;
  for (const listener of listeners) listener();
}

countLargeDiffsWith((before, after) => {
  if (inFlight.get(before)?.has(after)) return;
  inFlight.set(before, (inFlight.get(before) ?? new Set()).add(after));
  requestCounts(before, after).promise
    .catch(cause => { if (cause instanceof DiffWorkerError) return runInSlices(lineCountSteps(before, after)); throw cause; })
    .then(counts => settle(before, after, counts), () => settle(before, after, null));
});

const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
const snapshot = () => version;

/** Changes whenever a background count lands; add it to the dependencies of a memo that calls collectFileChanges. */
export function useTurnCountsVersion(): number {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

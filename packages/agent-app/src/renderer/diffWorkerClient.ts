import type {DiffModel} from './diffModel';
import type {ReviewHunk} from '../shared/review-hunks';

/**
 * A small shared pool of diff workers (PER-15), used by every DiffView. Workers are created lazily, one
 * more only while every existing worker is busy and the pool is under its cap, so a single diff never
 * pays for a second thread. Requests carry an id; a superseded request is cancelled in its worker. Each
 * worker is terminated after DIFF_WORKER_IDLE_MS without work (the next request recreates one). A
 * worker that cannot load or crashes rejects its pending requests with DiffWorkerError so callers fall
 * back to the main thread.
 */
export const DIFF_WORKER_IDLE_MS = 60_000;
export const DIFF_WORKER_NAME = 'muster-diff';
/** Hard ceiling: diffs are bursty (opening a review), never worth more than two background threads. */
export const DIFF_WORKER_POOL_MAX = 2;

export class DiffWorkerError extends Error {
  constructor(message = 'Diff worker unavailable') { super(message); this.name = 'DiffWorkerError'; }
}

export interface DiffRequest { before: string; after: string; ignoreWhitespace?: boolean }
export interface DiffHandle<T = DiffModel> { promise: Promise<T>; cancel: () => void }
type Pending = {resolve: (value: unknown) => void; reject: (error: Error) => void; slot: Slot; kind: 'model' | 'hunks' | 'counts'};
type Slot = {worker: Worker; load: number; idleTimer?: ReturnType<typeof setTimeout>};

const slots: Slot[] = [];
let nextId = 0;
let poolLimit = defaultPoolLimit();
const pending = new Map<number, Pending>();

function defaultPoolLimit(): number {
  const cores = typeof navigator !== 'undefined' && navigator.hardwareConcurrency ? navigator.hardwareConcurrency : 2;
  return Math.max(1, Math.min(DIFF_WORKER_POOL_MAX, cores - 1));
}

/** Cap the pool (tests, low-memory hosts). Existing extra workers drain and idle out normally. */
export function setDiffWorkerPoolLimit(limit: number): void {
  poolLimit = Math.max(1, Math.min(DIFF_WORKER_POOL_MAX, Math.floor(limit) || 1));
}

function releaseSlot(slot: Slot): void {
  if (slot.idleTimer) clearTimeout(slot.idleTimer);
  slot.idleTimer = undefined;
  const index = slots.indexOf(slot);
  if (index >= 0) slots.splice(index, 1);
  slot.worker.terminate();
}

function failSlot(slot: Slot, error: Error): void {
  for (const [id, task] of pending) if (task.slot === slot) { pending.delete(id); task.reject(error); }
  releaseSlot(slot);
}

function scheduleIdleRelease(slot: Slot): void {
  if (slot.idleTimer) clearTimeout(slot.idleTimer);
  slot.idleTimer = undefined;
  if (slot.load > 0 || !slots.includes(slot)) return;
  slot.idleTimer = setTimeout(() => { slot.idleTimer = undefined; if (slot.load === 0) releaseSlot(slot); }, DIFF_WORKER_IDLE_MS);
}

function createSlot(): Slot {
  // Bundled beside renderer/main.js; esbuild flattens the source directory.
  const worker = new Worker(new URL('./diff-worker.js', document.baseURI), {type: 'module', name: DIFF_WORKER_NAME});
  const slot: Slot = {worker, load: 0};
  worker.onmessage = (event: MessageEvent<{id: number; error?: string; hunks?: ReviewHunk[] | null; counts?: {adds: number; dels: number} | null} & Partial<DiffModel>>) => {
    const task = pending.get(event.data.id);
    if (!task) return;
    pending.delete(event.data.id);
    task.slot.load = Math.max(0, task.slot.load - 1);
    if (event.data.error !== undefined) task.reject(new Error(event.data.error));
    else if (task.kind === 'hunks') task.resolve(event.data.hunks ?? null);
    else if (task.kind === 'counts') task.resolve(event.data.counts ?? null);
    else { const {id: _id, error: _error, ...model} = event.data; task.resolve(model as DiffModel); }
    scheduleIdleRelease(task.slot);
  };
  worker.onerror = event => { event.preventDefault?.(); failSlot(slot, new DiffWorkerError('Diff worker could not load')); };
  slots.push(slot);
  return slot;
}

/** The least-loaded worker; a new one only when all are busy and the pool has room. */
function pickSlot(): Slot {
  const idle = slots.find(slot => slot.load === 0);
  if (idle) return idle;
  if (slots.length < poolLimit) return createSlot();
  return slots.reduce((best, slot) => slot.load < best.load ? slot : best, slots[0]!);
}

/** Terminate every pooled worker now (worker failure, tests). */
export function releaseDiffWorker(): void {
  for (const slot of [...slots]) releaseSlot(slot);
}

export function diffWorkerActive(): boolean { return slots.length > 0; }
export function diffWorkerCount(): number { return slots.length; }
export function pendingDiffRequests(): number { return pending.size; }

export function requestDiff(input: DiffRequest): DiffHandle {
  return post<DiffModel>('model', {before: input.before, after: input.after, ignoreWhitespace: input.ignoreWhitespace});
}

/** The editor review's Keep/Undo hunks (null past its limits), computed in the worker so a big file never blocks the page. */
export function requestHunks(before: string, after: string): DiffHandle<ReviewHunk[] | null> {
  return post<ReviewHunk[] | null>('hunks', {kind: 'hunks', before, after});
}

/** Net added/removed lines of two texts (null past the line limit), for the "N files changed" pill. */
export function requestCounts(before: string, after: string): DiffHandle<{adds: number; dels: number} | null> {
  return post<{adds: number; dels: number} | null>('counts', {kind: 'counts', before, after});
}

function post<T>(kind: Pending['kind'], message: Record<string, unknown>): DiffHandle<T> {
  const id = ++nextId;
  let settled = false;
  let slot: Slot | undefined;
  const promise = new Promise<T>((resolve, reject) => {
    try {
      slot = pickSlot();
      if (slot.idleTimer) { clearTimeout(slot.idleTimer); slot.idleTimer = undefined; }
      pending.set(id, {slot, kind, resolve: value => {settled = true; resolve(value as T);}, reject: error => {settled = true; reject(error);}});
      slot.load++;
      slot.worker.postMessage({id, ...message});
    } catch (error) {
      pending.delete(id);
      settled = true;
      if (slot) { slot.load = Math.max(0, slot.load - 1); scheduleIdleRelease(slot); }
      reject(new DiffWorkerError(error instanceof Error ? error.message : 'Diff worker could not start'));
    }
  });
  const cancel = () => {
    const task = pending.get(id);
    if (settled || !task) return;
    pending.delete(id);
    settled = true;
    task.slot.load = Math.max(0, task.slot.load - 1);
    try { task.slot.worker.postMessage({id, cancel: true}); } catch { /* worker already gone */ }
    scheduleIdleRelease(task.slot);
  };
  return {promise, cancel};
}

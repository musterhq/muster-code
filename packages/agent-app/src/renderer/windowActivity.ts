import {useEffect, useState} from 'react';

/**
 * Idle work gate (#356). A window the user is not looking at (hidden, minimized, or visible but without focus) must cost
 * ~nothing: CSS animations pause (styles.css, `:root[data-window-active='false']`), and polling or clock timers started through
 * `startActiveInterval` keep no timer while inactive and catch up once when the window is active again.
 */
export function windowActive(doc: Pick<Document, 'visibilityState' | 'hasFocus'> | undefined = typeof document === 'undefined' ? undefined : document): boolean {
  if (!doc) return true;
  if (doc.visibilityState === 'hidden') return false;
  return typeof doc.hasFocus === 'function' ? doc.hasFocus() : true;
}

const listeners = new Set<(active: boolean) => void>();
let installed = 0, last = true, detach: (() => void) | undefined;

function sync(): void {
  const next = windowActive();
  if (typeof document !== 'undefined') document.documentElement.dataset.windowActive = String(next);
  if (next === last) return;
  last = next;
  for (const listener of [...listeners]) listener(next);
}

/** Starts mirroring activity onto `<html data-window-active>`; returns a disposer. Idempotent (ref-counted). */
export function installWindowActivity(): () => void {
  if (typeof document === 'undefined' || typeof window === 'undefined') return () => {};
  if (!installed++) {
    last = windowActive();
    document.documentElement.dataset.windowActive = String(last);
    document.addEventListener('visibilitychange', sync);
    window.addEventListener('focus', sync);
    window.addEventListener('blur', sync);
    detach = () => { document.removeEventListener('visibilitychange', sync); window.removeEventListener('focus', sync); window.removeEventListener('blur', sync); };
  }
  return () => { if (!--installed) { detach?.(); detach = undefined; } };
}

export function isWindowActive(): boolean { return installed ? last : windowActive(); }
export function onWindowActivity(listener: (active: boolean) => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Whether the window is on screen at all (it may be behind another app's window). */
export function windowVisible(): boolean { return typeof document === 'undefined' || document.visibilityState !== 'hidden'; }

/**
 * A repeating timer that runs only while the window is in use (#1240). While the window is hidden or in the background
 * no timer is armed at all, so it costs no wake-ups. When the window is back, a run that came due meanwhile happens at
 * once (only one, however long it was away), and the rhythm continues from there.
 * `gate: 'visible'` keeps a live feed, such as a chat's messages, updating while the window is visible but unfocused;
 * it pauses only while the window is hidden or minimized.
 */
export function startActiveInterval(run: () => void, ms: number, gate: 'active' | 'visible' = 'active'): () => void {
  // Read the document directly: this listener may run before installWindowActivity's own one updates its cache.
  const open = gate === 'visible' ? windowVisible : () => windowActive();
  let lastRun = Date.now(), stopped = false, timer: ReturnType<typeof setTimeout> | undefined;
  const fire = () => { lastRun = Date.now(); run(); };
  const arm = (delay: number) => {
    timer = setTimeout(() => {
      timer = undefined;
      if (stopped || !open()) return;
      fire();
      if (!stopped && timer === undefined) arm(ms);
    }, delay);
    (timer as {unref?: () => void}).unref?.();
  };
  const sync = () => {
    if (stopped) return;
    if (!open()) { if (timer !== undefined) { clearTimeout(timer); timer = undefined; } return; }
    if (timer !== undefined) return;
    const due = lastRun + ms - Date.now();
    if (due > 0) { arm(due); return; }
    fire();
    if (!stopped && timer === undefined) arm(ms);
  };
  // The raw events, not onWindowActivity: this also works in a window that never called installWindowActivity.
  const doc = typeof document === 'undefined' ? undefined : document, win = typeof window === 'undefined' ? undefined : window;
  doc?.addEventListener('visibilitychange', sync); win?.addEventListener('focus', sync); win?.addEventListener('blur', sync);
  if (open()) arm(ms);
  return () => {
    stopped = true;
    if (timer !== undefined) clearTimeout(timer);
    doc?.removeEventListener('visibilitychange', sync); win?.removeEventListener('focus', sync); win?.removeEventListener('blur', sync);
  };
}

/** A one-shot startActiveInterval: runs once after `ms` of window use, waiting for the window to return if needed. */
export function startActiveTimeout(run: () => void, ms: number, gate: 'active' | 'visible' = 'active'): () => void {
  const stop = startActiveInterval(() => { stop(); run(); }, ms, gate);
  return stop;
}

/** `Date.now()` refreshed every `ms` (30-60 s for relative-time labels), only while the window is active. */
export function useActiveNow(ms = 60_000, enabled = true): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!enabled) return;
    setNow(Date.now());
    return startActiveInterval(() => setNow(Date.now()), ms);
  }, [ms, enabled]);
  return now;
}

// Idle window (#1240): after startup only the two screens people open most are loaded ahead of time, and no poll timer
// wakes up while the window is hidden or in the background.
import assert from 'node:assert/strict';
import {mock, test} from 'node:test';
import {readdirSync, readFileSync, statSync} from 'node:fs';
import {join} from 'node:path';

const src = new URL('../src/', import.meta.url).pathname;
const walk = (dir: string): string[] => readdirSync(dir).flatMap(name => { const p = join(dir, name); return statSync(p).isDirectory() ? walk(p) : [p]; });

/** A fake window: a document and window that dispatch the same events Chromium does. */
function fakeWindow() {
  const state = {focused: true, hidden: false};
  const doc = Object.defineProperties(new EventTarget(), {
    visibilityState: {get: () => state.hidden ? 'hidden' : 'visible'},
    hidden: {get: () => state.hidden},
    hasFocus: {value: () => state.focused && !state.hidden},
    documentElement: {value: {dataset: {} as Record<string, string>}},
  });
  const win = new EventTarget();
  Object.assign(globalThis, {document: doc, window: win});
  return {
    blur() { state.focused = false; win.dispatchEvent(new Event('blur')); },
    focus() { state.focused = true; win.dispatchEvent(new Event('focus')); },
    hide() { state.hidden = true; state.focused = false; doc.dispatchEvent(new Event('visibilitychange')); win.dispatchEvent(new Event('blur')); },
    show() { state.hidden = false; state.focused = true; doc.dispatchEvent(new Event('visibilitychange')); win.dispatchEvent(new Event('focus')); },
    dispose() { delete (globalThis as Record<string, unknown>).document; delete (globalThis as Record<string, unknown>).window; },
  };
}

/** Counts every timer callback that fires: a wake-up costs CPU even when the callback then decides to skip its work. */
function countWakeups() {
  const counter = {wakeups: 0};
  const realTimeout = globalThis.setTimeout, realInterval = globalThis.setInterval;
  globalThis.setTimeout = ((fn: (...args: unknown[]) => void, ms?: number, ...args: unknown[]) => realTimeout((...a: unknown[]) => { counter.wakeups++; fn(...a); }, ms, ...args)) as typeof setTimeout;
  globalThis.setInterval = ((fn: (...args: unknown[]) => void, ms?: number, ...args: unknown[]) => realInterval((...a: unknown[]) => { counter.wakeups++; fn(...a); }, ms, ...args)) as typeof setInterval;
  return {counter, restore() { globalThis.setTimeout = realTimeout; globalThis.setInterval = realInterval; }};
}

// Spec: MUS-SPEC-20-1240A (docs/spec/clauses/20-performance.md#mus-spec-20-1240a)
test('after startup only Settings and Projects are loaded ahead of time, and the other screens load on first open', async () => {
  const {screenLoaders, preloadScreens} = await import('../src/renderer/screenPreload.ts');
  const loaded: string[] = [];
  const spies = Object.fromEntries(Object.keys(screenLoaders).map(name => [name, () => { loaded.push(name); return Promise.resolve({}); }])) as unknown as typeof screenLoaders;
  let idleRun: (() => void) | undefined;
  preloadScreens({loaders: spies, schedule: run => { idleRun = run; }});
  assert.deepEqual(loaded, [], 'nothing loads before the window is idle');
  idleRun?.();
  assert.deepEqual(loaded.sort(), ['projects', 'settings']);
  assert.ok(Object.keys(screenLoaders).length >= 10, 'the other screens are still lazy screens that load on first open');
});

// Spec: MUS-SPEC-20-1240B (docs/spec/clauses/20-performance.md#mus-spec-20-1240b)
test('a poll wakes no timer while the window is unfocused or hidden, and runs at once when it is back', async () => {
  mock.timers.enable({apis: ['setTimeout', 'setInterval', 'Date']});
  const win = fakeWindow();
  const timers = countWakeups();
  try {
    const {installWindowActivity, startActiveInterval} = await import('../src/renderer/windowActivity.ts');
    const dispose = installWindowActivity();
    let runs = 0;
    const stop = startActiveInterval(() => { runs++; }, 2_000);
    mock.timers.tick(2_000);
    assert.equal(runs, 1, 'it polls while the window is in use');

    win.blur();
    timers.counter.wakeups = 0;
    mock.timers.tick(10 * 60_000);
    assert.equal(timers.counter.wakeups, 0, 'no timer wakes up in ten minutes in the background');
    assert.equal(runs, 1);
    win.focus();
    assert.equal(runs, 2, 'it runs at once when the window has focus again');
    mock.timers.tick(2_000);
    assert.equal(runs, 3, 'and keeps its rhythm');

    win.hide();
    timers.counter.wakeups = 0;
    mock.timers.tick(10 * 60_000);
    assert.equal(timers.counter.wakeups, 0, 'no timer wakes up while the window is hidden');
    win.show();
    assert.equal(runs, 4, 'it runs at once when the window is shown');

    stop(); dispose();
    timers.counter.wakeups = 0;
    mock.timers.tick(60_000);
    assert.equal(timers.counter.wakeups, 0, 'a stopped poll leaves no timer behind');
    assert.equal(runs, 4);
  } finally {
    timers.restore(); mock.timers.reset(); win.dispose();
  }
});

// Spec: MUS-SPEC-20-1240C (docs/spec/clauses/20-performance.md#mus-spec-20-1240c)
test('a live feed keeps polling while the window is visible but unfocused, and stops while it is hidden', async () => {
  mock.timers.enable({apis: ['setTimeout', 'setInterval', 'Date']});
  const win = fakeWindow();
  const timers = countWakeups();
  try {
    const {installWindowActivity, startActiveInterval} = await import('../src/renderer/windowActivity.ts');
    const dispose = installWindowActivity();
    let runs = 0;
    const stop = startActiveInterval(() => { runs++; }, 5_000, 'visible');
    win.blur();
    for (let i = 0; i < 3; i++) mock.timers.tick(5_000); // the mock clock runs one round of timers per tick
    assert.equal(runs, 3, 'messages still arrive while you look at the window from another app');
    win.hide();
    timers.counter.wakeups = 0;
    mock.timers.tick(10 * 60_000);
    assert.equal(timers.counter.wakeups, 0, 'nothing wakes up while the window is hidden');
    win.show();
    assert.equal(runs, 4, 'it reads again at once when the window is shown');
    stop(); dispose();
  } finally {
    timers.restore(); mock.timers.reset(); win.dispose();
  }
});

// Spec: MUS-SPEC-20-1240D (docs/spec/clauses/20-performance.md#mus-spec-20-1240d)
test('no window code polls with a raw setInterval', () => {
  // Every repeating timer in the window goes through startActiveInterval (windowActivity.ts), which keeps no timer
  // while the window is hidden or in the background. Add an entry here only with a reason it must keep ticking.
  const allowed = new Set<string>(['renderer/windowActivity.ts']);
  const raw = [...walk(join(src, 'renderer')), ...walk(join(src, 'enterprise'))]
    .filter(file => /\.tsx?$/.test(file) && !allowed.has(file.slice(src.length)))
    .flatMap(file => readFileSync(file, 'utf8').split('\n').map((line, i) => /\bsetInterval\(/.test(line) ? `${file.slice(src.length)}:${i + 1}` : '').filter(Boolean));
  assert.deepEqual(raw, [], 'use startActiveInterval (or startActiveTimeout) from renderer/windowActivity.ts');
});

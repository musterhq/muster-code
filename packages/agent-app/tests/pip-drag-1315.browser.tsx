/**
 * #1315: dragging the live-view stack while several apps send frames. The real ComputerPip and its styles run in headless Chrome with a
 * stubbed bridge (no server, no model, synthetic frames). Mouse and key input is trusted: tests/run-pip-drag-1315.mjs dispatches it through
 * the DevTools protocol, so pointer capture, hit testing and click targeting are Chrome's own (nothing is stubbed).
 */
import React from 'react';
import {createRoot} from 'react-dom/client';
import {check as domCheck} from './dom-check.ts';
import {installSweepFixture, snapshot} from './ui-sweep-fixture';
import '../src/renderer/styles.css';
installSweepFixture();
// A running chat is what makes the live preview appear; the fixture's chats are finished.
const baseInvoke = window.muster.invoke.bind(window.muster);
const live = {...snapshot, activeChatId: 'c0', chats: snapshot.chats.map((chat: any, i: number) => i === 0 ? {...chat, status: 'running'} : chat)};
window.muster.invoke = (async (command: string, input: any) => command === 'app.snapshot' ? live : (baseInvoke as any)(command, input)) as typeof window.muster.invoke;
const {ComputerPip} = await import('../src/renderer/components/ComputerPip');
const ui = await import('../src/renderer/computerUse');
const store = await import('../src/renderer/store');
await store.boot();
store.setResourcesHidden(true);

const failures: {name: string; error: string}[] = [], passed: string[] = [], metrics: Record<string, unknown> = {};
const check = (name: string, body: () => unknown | Promise<unknown>) => domCheck(name, body).then(() => { passed.push(name); }).catch(error => { failures.push({name, error: String(error?.message ?? error)}); });
const expect = (ok: unknown, message: string) => { if (!ok) throw new Error(message); };
const frame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
const settle = async () => { await frame(); await frame(); };
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

// --- Trusted input through the runner ------------------------------------------------------------
let seq = 0;
const waiting = new Map<number, {resolve: () => void; reject: (error: Error) => void}>();
(globalThis as any).__musterInputDone = (id: number, error: string) => { const wait = waiting.get(id); waiting.delete(id); if (error) wait?.reject(new Error(error)); else wait?.resolve(); };
const input = (events: unknown[]) => new Promise<void>((resolve, reject) => {
  const id = ++seq; waiting.set(id, {resolve, reject});
  const bridge = (globalThis as any).__musterInput;
  if (typeof bridge !== 'function') { waiting.delete(id); reject(new Error('no trusted input bridge: run this page with tests/run-pip-drag-1315.mjs')); return; }
  bridge(JSON.stringify({seq: id, events}));
});
const mouse = (type: 'mousePressed' | 'mouseMoved' | 'mouseReleased', x: number, y: number, held = type !== 'mouseReleased') =>
  ({method: 'Input.dispatchMouseEvent', params: {type, x, y, button: type === 'mouseMoved' ? (held ? 'left' : 'none') : 'left', buttons: held ? 1 : 0, clickCount: type === 'mouseMoved' ? 0 : 1, pointerType: 'mouse'}});
const key = (name: string, code: number) => [
  {method: 'Input.dispatchKeyEvent', params: {type: 'rawKeyDown', key: name, code: name, windowsVirtualKeyCode: code}},
  {method: 'Input.dispatchKeyEvent', params: {type: 'keyUp', key: name, code: name, windowsVirtualKeyCode: code}},
];

// --- Synthetic apps ----------------------------------------------------------------------------------
const APPS = ['invoices', 'ledger', 'mail', 'calendar'];
const picture = (app: string) => 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200"><rect width="320" height="200" fill="#dde"/><text x="20" y="100" font-size="28">${app}</text></svg>`);
let clock = Date.now();
const send = (app: string) => ui.applyComputerEvent({type: 'computerFrame', frame: {chatId: 'c0', owner: '', profileId: 'personal', dataUrl: picture(app), width: 320, height: 200, url: `https://${app}.example.test/`, title: app, action: `Working in ${app}`, at: clock = Math.max(clock + 1, Date.now())}});
const stack = () => document.querySelector<HTMLElement>('.pip-stack:not(.is-empty)');
const front = () => document.querySelector<HTMLElement>('.pip-stack .pip-card.is-front .pip-card-main');
const frontApp = () => front()?.closest<HTMLElement>('.pip-card')?.dataset.session?.split('|browser:')[1]?.split('.')[0];

/** Presses the front card, moves the pointer in `steps` trusted moves toward `to`, sends a frame every `every` moves (rotating through
 * `apps`, so each frame brings a different app to the front), then releases (or presses Escape). Returns how many moves the stack followed. */
async function drag(apps: string[], to: {x: number; y: number}, {steps = 120, every = 3, escape = false} = {}) {
  const grabbed = front()!.getBoundingClientRect(), start = stack()!.getBoundingClientRect();
  const from = {x: grabbed.left + grabbed.width / 2, y: grabbed.top + grabbed.height / 2};
  let followed = 0, snapBack = 0, frames = 0, reorders = 0, app = 0;
  await input([mouse('mousePressed', from.x, from.y)]);
  try {
    for (let step = 1; step <= steps; step++) {
      if (step % every === 0) { const before = frontApp(); send(apps[app++ % apps.length]!); frames++; await settle(); if (frontApp() !== before) reorders++; }
      const x = from.x + (to.x - from.x) * step / steps, y = from.y + (to.y - from.y) * step / steps;
      await input([mouse('mouseMoved', x, y)]);
      await settle();
      const box = stack()?.getBoundingClientRect();
      const miss = box ? Math.hypot(box.left - (start.left + x - from.x), box.top - (start.top + y - from.y)) : Infinity;
      snapBack = Math.max(snapBack, miss);
      if (miss <= 2) followed++;
    }
  } finally {
    const last = {x: to.x, y: to.y};
    await input(escape ? key('Escape', 27) : [mouse('mouseReleased', last.x, last.y)]);
    if (escape) await input([mouse('mouseReleased', last.x, last.y)]);
  }
  await settle();
  return {steps, followed, snapBack: Math.round(snapBack), frames, reorders, start: start.toJSON() as DOMRect, from, to};
}
const expected = (run: Awaited<ReturnType<typeof drag>>) => ({left: run.start.left + run.to.x - run.from.x, top: run.start.top + run.to.y - run.from.y});
const at = (box: DOMRect | undefined, spot: {left: number; top: number}) => !!box && Math.abs(box.left - spot.left) <= 2 && Math.abs(box.top - spot.top) <= 2;

async function run() {
  const host = document.getElementById('root')!;
  createRoot(host).render(<div style={{display: 'flex', height: '100vh'}}><main className="center" style={{flex: 1, minWidth: 0, position: 'relative'}}><div className="chat"/></main><ComputerPip/></div>);
  send(APPS[0]!); await sleep(120); await settle();
  expect(stack(), 'no live preview for a running chat');

  // Spec: MUS-SPEC-09-1315B (docs/spec/clauses/09-browser-and-previews.md#mus-spec-09-1315b)
  await check('with one app sending frames the dragged preview follows every move and stays where it is dropped', async () => {
    const result = await drag([APPS[0]!], {x: 420, y: 520});
    metrics.oneApp = result;
    expect(result.followed === result.steps, `followed ${result.followed} of ${result.steps} moves, off by up to ${result.snapBack}px`);
    const spot = expected(result);
    expect(at(stack()?.getBoundingClientRect(), spot), `dropped at ${JSON.stringify(stack()?.getBoundingClientRect())}, released at ${JSON.stringify(spot)}`);
    expect(stack()!.classList.contains('is-placed') && !stack()!.classList.contains('is-dragging'), 'not placed after the drop');
    for (let i = 0; i < 3; i++) { send(APPS[0]!); await sleep(300); }
    expect(at(stack()?.getBoundingClientRect(), spot), 'moved after the drop');
  });

  // Spec: MUS-SPEC-09-1315A (docs/spec/clauses/09-browser-and-previews.md#mus-spec-09-1315a)
  await check('with three apps sending frames during a drag the preview follows every move and stays where it is dropped', async () => {
    send(APPS[1]!); await settle(); send(APPS[2]!); await sleep(120); await settle();
    expect(document.querySelectorAll('.pip-stack .pip-card:not(.is-docked)').length === 3, 'expected three cards');
    const result = await drag(APPS.slice(0, 3), {x: innerWidth - 260, y: 160});
    metrics.threeApps = result;
    expect(result.reorders >= 10, `frames did not change the front card during the drag (${result.reorders} reorders)`);
    expect(result.followed === result.steps, `followed ${result.followed} of ${result.steps} moves, snapped back up to ${result.snapBack}px`);
    const spot = expected(result);
    expect(at(stack()?.getBoundingClientRect(), spot), `dropped at ${JSON.stringify(stack()?.getBoundingClientRect())}, released at ${JSON.stringify(spot)}`);
    for (let i = 0; i < 6; i++) { send(APPS[i % 3]!); await sleep(150); }
    expect(at(stack()?.getBoundingClientRect(), spot), 'moved after the drop');
  });

  // Spec: MUS-SPEC-09-1315C (docs/spec/clauses/09-browser-and-previews.md#mus-spec-09-1315c)
  await check('frames from other apps never move the card elements, and Escape is the only key that ends a drag early', async () => {
    const cards = () => [...document.querySelectorAll('.pip-stack .pip-card')];
    const order = cards();
    for (let i = 0; i < 6; i++) { send(APPS[(i + 1) % 3]!); await settle(); }
    expect(cards().every((card, i) => card === order[i]), 'a frame reordered the card elements');
    const before = stack()!.getBoundingClientRect();
    const result = await drag(APPS.slice(0, 3), {x: before.left - 200, y: before.top + 240}, {steps: 30, escape: true});
    metrics.escape = {followed: result.followed, steps: result.steps};
    expect(result.followed === result.steps, `followed ${result.followed} of ${result.steps} moves before Escape`);
    expect(at(stack()?.getBoundingClientRect(), before) && !stack()!.classList.contains('is-dragging'), `Escape did not put it back: ${JSON.stringify(stack()?.getBoundingClientRect())}`);
  });

  // Spec: MUS-SPEC-09-1315D (docs/spec/clauses/09-browser-and-previews.md#mus-spec-09-1315d)
  await check('a click without a drag still raises a back card and opens the front one', async () => {
    const back = [...document.querySelectorAll<HTMLElement>('.pip-stack .pip-card:not(.is-front):not(.is-docked)')].sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top)[0]!;
    const sessionKey = back.dataset.session!, box = back.getBoundingClientRect(), place = stack()!.getBoundingClientRect();
    await input([mouse('mousePressed', box.left + box.width * 0.3, box.top + 5), mouse('mouseReleased', box.left + box.width * 0.3, box.top + 5)]);
    await settle();
    expect(ui.computerUi().raised[0] === sessionKey, `the back card was not raised (raised ${JSON.stringify(ui.computerUi().raised)})`);
    expect(at(stack()?.getBoundingClientRect(), place), 'a click moved the preview');
    const main = front()!, rect = main.getBoundingClientRect(), session = main.closest<HTMLElement>('.pip-card')!.dataset.session!;
    await input([mouse('mousePressed', rect.left + rect.width / 2, rect.top + rect.height / 2), mouse('mouseReleased', rect.left + rect.width / 2, rect.top + rect.height / 2)]);
    await sleep(60);
    expect(session === sessionKey && store.getState().tabs.length === 1, `the front card did not open its tab (${JSON.stringify(store.getState().tabs.map(tab => tab.id))})`);
  });

  (globalThis as any).testResult = {ok: failures.length === 0 && passed.length === 4, passed: passed.length, failures, metrics};
}
run().catch(error => { (globalThis as any).testResult = {ok: false, failures, metrics, error: String(error?.stack ?? error)}; });

import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';

const require = createRequire(import.meta.url);
const { parseHTML } = require('linkedom');
const { window } = parseHTML('<html><body><div id="root"></div></body></html>');
Object.assign(globalThis, {
  IS_REACT_ACT_ENVIRONMENT: true,
  window,
  document: window.document,
  HTMLElement: window.HTMLElement,
  Element: window.Element,
  Node: window.Node,
  MutationObserver: window.MutationObserver,
  CustomEvent: window.CustomEvent,
  Event: window.Event,
  requestAnimationFrame: (cb: any) => setTimeout(cb, 0),
  cancelAnimationFrame: clearTimeout,
});
Object.defineProperty(window.document, 'visibilityState', { value: 'visible', configurable: true });
const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = React;
const { ProjectBoard } = await import('../src/enterprise/ProjectBoard.tsx');
const root = createRoot(document.getElementById('root')!);
const opened: string[] = [];
const project = { id: 'P1', title: 'Delivery' };
const task = { id: 'T1', title: 'Build', status: 'Working', dependencies: '[]', priority: 'Medium' };
const waiting = { ...task, id: 'T2', title: 'Inspect', status: 'Client review' };
const render = async (rows: Record<string,string>[]) => act(async () => {
  root.render(<ProjectBoard rows={rows} busy={false} open={r => opened.push(r.task)}
    change={() => assert.fail('Read-only tasks cannot be changed')} />);
});
const click = async (name: string) => {
  const b = Array.from(document.querySelectorAll('button')).find(el => el.textContent?.trim() === name);
  assert.ok(b,name);
  await act(async () => b.click());
};
const lane = (name: string) => document.querySelector('[data-lane="'+name+'"]');
await render([project,task,waiting]);
await click('Kanban');
assert.ok(lane('Working')?.textContent?.includes('T1'));
assert.ok(lane('Client review')?.textContent?.includes('T2'));
assert.equal(document.querySelectorAll('select').length,0);
await click('Open task');
assert.deepEqual(opened,['T1']);
await render([project,{ ...task, status: 'Completed' }]);
assert.equal(document.querySelectorAll('.hw-ticket').length,1);
assert.equal(lane('Working')?.querySelectorAll('.hw-ticket').length,0);
assert.ok(lane('Completed')?.textContent?.includes('T1'));
assert.equal(lane('Client review'),null);
await render([{ ...project,focus:'T1' },task]);
assert.equal(lane('Working'),null);
await render([project,task]);
await click('Stages');
assert.match(document.body.textContent ?? '', /Stage 1/);
await act(async () => root.unmount());

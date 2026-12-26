// One live read of a project for everything on screen that shows it (13-1310): the Dashboard, the settings card, a plan in the conversation.
// linkedom DOM, stubbed bridge. No network, no Electron.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {setTimeout as delay} from 'node:timers/promises';
import {check} from './dom-check.ts';

const {parseHTML} = createRequire(import.meta.url)('linkedom');
const {window} = parseHTML('<html><body><div id="root"></div></body></html>');
Object.assign(globalThis, {IS_REACT_ACT_ENVIRONMENT: true, window, document: window.document, HTMLElement: window.HTMLElement, Element: window.Element,
  CustomEvent: window.CustomEvent, Event: window.Event, localStorage: {getItem: () => null, setItem() {}, removeItem() {}},
  requestAnimationFrame: (cb: () => void) => setTimeout(cb, 0), cancelAnimationFrame: clearTimeout});
Object.defineProperty(globalThis, 'navigator', {configurable: true, value: {platform: 'MacIntel', userAgent: 'linkedom'}});
const React = await import('react');
const {createRoot} = await import('react-dom/client');
const {act} = await import('react');
const settle = async (ms = 40) => { await act(async () => { await delay(ms); }); };

const listeners = new Set<(e: any) => void>();
const server = {seq: 5, title: 'before', reads: 0, slow: 0};
(window as any).muster = {host: 'web', subscribe: (l: (e: any) => void) => { listeners.add(l); return () => { listeners.delete(l); }; },
  async invoke(command: string) {
    if (command !== 'project.work') return undefined;
    server.reads++; const seen = {title: server.title, seq: server.seq};
    if (server.slow) await delay(server.slow);
    return {tasks: {items: [{id: 't', title: seen.title}], truncated: false}, eventSeq: seen.seq};
  }};
const change = async (title: string) => { server.title = title; server.seq++; await act(async () => { for (const l of [...listeners]) l({type: 'projectChanged', projectId: 'p', taskId: 't', seq: server.seq}); }); };

const {useProjectWork} = await import('../src/renderer/components/ProjectTasks');
function View({id}: {id: string}) { const {work} = useProjectWork('p'); return <p id={id}>{work ? work.tasks.items[0]!.title : 'loading'}</p>; }
const root = createRoot(document.getElementById('root')!);
const shown = (id: string) => document.getElementById(id)?.textContent;

// Spec: MUS-SPEC-13-1311A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1311a)
await check('one change reaches every part of the screen that shows the project, with one read', async () => {
  await act(async () => { root.render(<><View id="a"/><View id="b"/><View id="c"/></>); }); await settle();
  assert.deepEqual([shown('a'), shown('b'), shown('c')], ['before', 'before', 'before']);
  assert.equal(server.reads, 1, 'three views of one project read it once');
  await change('after'); await settle();
  assert.deepEqual([shown('a'), shown('b'), shown('c')], ['after', 'after', 'after'], 'no view is left showing the old board');
  assert.equal(server.reads, 2);
});

// Spec: MUS-SPEC-13-1311B (docs/spec/clauses/13-muster-server.md#mus-spec-13-1311b)
await check('a burst of changes during a slow read costs one more read and ends on the newest board', async () => {
  server.slow = 60; const before = server.reads;
  await change('one'); await change('two'); await change('three'); await change('four'); await settle(250);
  assert.equal(shown('a'), 'four'); assert.equal(shown('b'), 'four');
  assert.ok(server.reads - before <= 2, `${server.reads - before} reads for four changes`);
  server.slow = 0;
});

await act(async () => { root.unmount(); });
process.exit(process.exitCode ?? 0);

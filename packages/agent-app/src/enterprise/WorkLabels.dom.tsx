// Plain-words labels on the project and 24/7 agent screens. Built and run by WorkLabels.test.ts, one part per run.
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
const require = createRequire(process.cwd() + '/package.json');
const { parseHTML } = require('linkedom');
const { window } = parseHTML('<html><body><div id="root"></div></body></html>');
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, window, document: window.document, HTMLElement: window.HTMLElement, Element: window.Element, Node: window.Node, Event: window.Event });
const replies: { op: string; args: any; resolve: (v: unknown) => void }[] = [];
(window as any).entry = { run: (op: string, args: any) => new Promise((resolve) => replies.push({ op, args, resolve })) };
const { act } = await import('react');
const { createRoot } = await import('react-dom/client');
const { renderToStaticMarkup } = await import('react-dom/server');
const part = process.argv[2];
const text = (node: Element) => node.textContent!.replace(/\s+/g, ' ');

if (part === 'times') {
  const { ProjectBoard } = await import('./ProjectBoard.tsx');
  const { Residents } = await import('./Residents.tsx');
  const { roomTime } = await import('./WorkspaceRoom.tsx');
  // Frappe sends server times with microseconds and no zone.
  const updated = '2027-01-02 12:34:18.471152', next = '2027-01-03 13:03:04.561121';
  const host = document.createElement('div');
  host.innerHTML = renderToStaticMarkup(<ProjectBoard startOnBoard busy={false} change={() => {}} rows={[
    { id: 'P1', title: 'Synthetic board' },
    { id: 'MT-00002', title: 'Inspect', status: 'Open', dependencies: '[]', priority: 'Medium', base: updated },
  ]} />);
  const card = text(host);
  assert.match(card, new RegExp('Updated ' + roomTime(updated).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), 'the Kanban card reads "Updated" and a readable time');
  assert.doesNotMatch(card, /\.471152|12:34:18|2027-01-02/, 'no raw server timestamp on the card');
  assert.ok([...host.querySelectorAll('time')].some((t: any) => t.getAttribute('datetime') === updated || t.getAttribute('dateTime') === updated), 'the exact server value stays in the markup');
  host.innerHTML = renderToStaticMarkup(<Residents site="s" onHome={() => {}} space={{ id: 'w', name: 'North', agent: true, resident_limit: 1, resident_remaining: 0,
    residents: [{ id: 'RES-1', name: 'Night watch', avatar: 'owl', task: 'Check orders', interval: '6', next_check: next, paused: false, updated }] } as any} />);
  const meta = text(host.querySelector('.work-resident-meta')!);
  assert.equal(meta, 'Every 6 hours · next ' + roomTime(next), meta);
  assert.doesNotMatch(meta, /\.561121|13:03:04|2027-01-03/, 'no raw next-run time');
  console.log('work times ok');
} else if (part === 'orchestrator') {
  const { WorkspaceRoom } = await import('./WorkspaceRoom.tsx');
  const blank = { name: '', role: '', manager: '', avatar: '', state: '', task: '', actor: '', recipient: '', phase: '', body: '', at: '', conversation: '' };
  const host = document.getElementById('root')!;
  const root = createRoot(host);
  const headline = () => text(host.querySelector('.room-panel .catalog-line strong')!);
  const show = async (states: string[]) => {
    await act(async () => root.render(<WorkspaceRoom key={states.join()} workspace="w1" initialView="Orchestrator" board={<div />} openTask={() => {}} />));
    await act(async () => replies.shift()!.resolve({ site_id: 's', rows: [
      { ...blank, kind: 'member', id: 'lead', name: 'Lead' },
      ...states.map((state, i) => ({ ...blank, kind: 'task', id: 'T-' + i, name: 'Task ' + i, state })),
    ] }));
  };
  await show(['Accepted', 'Done']);
  assert.equal(headline(), '0 agents working');
  await show(['Working', 'Done']);
  assert.equal(headline(), '1 agent working');
  await show(['Working', 'Queued', 'Ready for review']);
  assert.equal(headline(), '3 agents working');
  assert.doesNotMatch(text(host), /Agensh/, 'no engine name on screen');
  await act(async () => root.unmount());
  console.log('orchestrator label ok');
} else throw new Error('Unknown part ' + part);
// React's scheduler keeps a MessagePort open in Node; this file runs in its own subprocess.
process.exit(0);

// DXF and DWG files attached to an ERP record, listed beside its PDF plans. Built and run by RecordDrawings.test.ts.
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
const require = createRequire(process.cwd() + '/package.json');
const { parseHTML } = require('linkedom');
const { window } = parseHTML('<html><body><div id="root"></div></body></html>');
Object.assign(globalThis, {
  IS_REACT_ACT_ENVIRONMENT: true, window, document: window.document, HTMLElement: window.HTMLElement, Element: window.Element,
  Node: window.Node, Event: window.Event, MutationObserver: window.MutationObserver, CustomEvent: window.CustomEvent,
  requestAnimationFrame: (cb: any) => setTimeout(cb, 0), cancelAnimationFrame: clearTimeout,
});
const calls: string[] = [];
(window as any).entry = { async run(op: string, args: Record<string, string>) {
  calls.push(op);
  if (op === 'record') return { rows: [{ kind: 'record', title: args.record, updated: '1', columns: '[]', values: '[]', editor: '[]' }] };
  if (op === 'attachments') return { site_id: 'site', rows: ['plan.pdf', 'site.dxf', 'floor.DWG'].map((title) => ({ id: 'F-' + title, title })) };
  return { rows: [] };
} };
const { act } = await import('react');
const { createRoot } = await import('react-dom/client');
const { DocumentPane } = await import('./Documents.tsx');
const root = createRoot(document.getElementById('root')!);
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)); });
const item = { kind: 'record' as const, id: 'PROJ-7', title: 'PROJ-7', doctype: 'Project' };
const space = { id: 'north', drawings: true, record_types: ['Project'] } as any;
const opened: unknown[] = [];
const props = (openDrawing?: (target: unknown) => Promise<boolean>) => ({ item, space, close() {}, toggle() {}, expanded: false, openDrawing });
const options = () => [...document.querySelectorAll('.pm-strip select option')].map((o: any) => o.textContent);
const button = (label: string) => [...document.querySelectorAll('.pm-strip button')].find((b: any) => b.textContent.trim() === label) as any;
const pick = async (id: string) => act(async () => {
  const select = document.querySelector('.pm-strip select') as any;
  const reactProps = select[Object.keys(select).find((key) => key.startsWith('__reactProps'))!];
  reactProps.onChange({ target: { value: id } });
});

await act(async () => root.render(<DocumentPane {...props(async (target) => { opened.push(target); return true; })} />));
await settle();
assert.deepEqual(options(), ['plan.pdf', 'site.dxf', 'floor.DWG'], 'CAD drawings are listed beside the PDF plan');
assert.ok(button('Trace in 3D'), 'a PDF keeps the 3D tracing action');
await pick('F-site.dxf');
assert.equal(button('Trace in 3D'), undefined, 'a DXF is not traced in 3D');
await act(async () => button('Open drawing').click());
assert.deepEqual(opened, [{ workspace: 'north', doctype: 'Project', record: 'PROJ-7', attachment: 'F-site.dxf' }]);
await pick('F-floor.DWG');
assert.ok(button('Open drawing'), 'a DWG opens in the CAD pane too');

await act(async () => root.render(<DocumentPane key="plain" {...props()} />));
await settle();
assert.equal(document.querySelector('.pm-strip select'), null, 'without a CAD pane only the PDF is listed');
assert.match(document.querySelector('.pm-strip')!.textContent!, /plan\.pdf/);
assert.doesNotMatch(document.querySelector('.pm-strip')!.textContent!, /site\.dxf|floor\.DWG/);
assert.ok(calls.every((op) => ['record', 'attachments'].includes(op)), calls.join());
await act(async () => root.unmount());
console.log('record drawings ok');
// React's scheduler keeps a MessagePort open in Node; this file runs in its own subprocess.
process.exit(0);

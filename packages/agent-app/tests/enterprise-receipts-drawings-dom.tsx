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
const { Inbox } = await import('../src/enterprise/Inbox.tsx');
const { DocumentPane } = await import('../src/enterprise/Documents.tsx');
const host = createRoot(document.getElementById('root')!);
const calls: string[] = [];
let source = 'Gmail';
let linked = true;
const open = (item: { id: string }) => opened.push(item.id);
const opened: string[] = [];
const noop = () => {};
const settle = async () => act(async () => { await delay(10); });
(window as any).entry = {
  async run(method: string, args: Record<string,string>) {
    calls.push(method);
    if (method === 'inbox' || method === 'mark') return { rows: [{
      id: 'event-1', source: 'Agent', origin: source, title: 'Review', detail: 'Ready',
      creation: '2026-12-27 10:00:00', read: method === 'mark' ? args.read : '0', record_type: linked ? 'Task' : '', record_id: linked ? 'TASK-15' : '',
    }] };
    if (method === 'record') return { rows: [{
      kind: 'record', title: args.record, updated: '1', columns: '[]', values: '[]', editor: '[]',
    }] };
    if (method === 'attachments') return { site_id: 'site', rows: [{id: args.record, title: args.record+'.pdf'}] };
    return { rows: [] };
  },
};
const click = async (selector: string) => {
  const button = document.querySelector<HTMLElement>(selector);
  assert.ok(button, selector);
  await act(async () => button.click());
};

// Channel receipts
async function receipts() {
  for (source of ['Mattermost · Completed', 'WhatsApp · For review', 'Gmail · For review', 'Gmail']) {
    linked = source !== 'Gmail';
    for (const permitted of [true, false]) {
      opened.length = 0;
      calls.length = 0;
      const space = {id: 'site', record_types: permitted ? ['Task'] : [], agent_avatar: 'robot', inbox: true, projects: true, agent: true} as any;
      const props = {space, open, observe: noop, workspaces: [space], go: noop};
      await act(async () => host.render(<Inbox key={source+permitted} {...props}/>));
      await settle();
      await click('.inbox-open');
      assert.deepEqual(opened, permitted && linked ? ['TASK-15'] : []);
      assert.equal(document.querySelector('.inbox-open')!.getAttribute('aria-expanded'), String(!linked), source);
      if (linked) assert.ok(!calls.includes('inbox_task'), source);
    }
  }
}

// Drawing review
async function drawings() {
  const proto = window.HTMLElement.prototype;
  Object.assign(proto, {
    showModal(this: HTMLElement) { this.setAttribute('open',''); },
    close(this: HTMLElement) { this.removeAttribute('open'); },
  });
  const view = async (id: string) => {
    const item = { kind: 'record' as const, id, title: id, doctype: id === 'unit' ? 'Unit Inspection' : 'Project' };
    const space = {id: 'site', drawings: true, record_types: ['Project','Unit Inspection']} as any;
    await act(async () => host.render(<DocumentPane item={item} space={space} close={noop} expanded={false} toggle={noop}/>));
    await settle();
  };
  calls.length = 0;
  await view('unit');
  for (let i=0; i<4; i++) await view('project');
  const control = '[aria-label="Open 3D workspace"]';
  assert.equal(document.querySelectorAll(control).length,1);
  assert.ok(!document.body.textContent?.includes('unit.pdf'));
  assert.ok(document.body.textContent?.includes('project.pdf'));
  await click(control);
  assert.equal(document.querySelectorAll('dialog[open]').length,1);
  assert.ok(document.querySelector('dialog')?.textContent?.includes('project.pdf'));
  await click('[aria-label="Close plan model"]');
  assert.equal(document.querySelectorAll('dialog[open]').length,0);
  assert.ok(calls.every(method => ['record','attachments','drawing'].includes(method)));
}

try {
  for (const scenario of [receipts,drawings]) {
    try { await scenario(); }
    catch (err) { console.error(scenario.name,err); process.exitCode = 1; }
  }
} finally {
  await act(async () => host.unmount());
}

import assert from 'node:assert/strict';
import test from 'node:test';
import { parseHTML } from 'linkedom';

const { window } = parseHTML('<!doctype html><html><body><div id="root"></div></body></html>');
const g = globalThis as Record<string, unknown>;
for (const key of ['window', 'document', 'navigator', 'HTMLElement', 'HTMLInputElement', 'Node', 'Event', 'MutationObserver']) if (!(key in g) || key === 'window' || key === 'document') Object.defineProperty(g, key, { configurable: true, writable: true, value: (window as unknown as Record<string, unknown>)[key] });
g.IS_REACT_ACT_ENVIRONMENT = true;
g.requestAnimationFrame = (cb: () => void) => setTimeout(cb, 0);

type Call = { command: string; input: Record<string, unknown> };
const calls: Call[] = [];
let fail = '';
const work = () => ({ scheduler: { paused: false, autoDispatch: true }, dispatching: [], tasks: { items: [
  { id: 't1', title: 'Write intro', state: 'running', owner: { kind: 'agent', id: 'a1' } },
  { id: 't2', title: 'Pick a font', state: 'ready', owner: { kind: 'none' } },
  { id: 't3', title: 'Old task', state: 'verified', owner: { kind: 'agent', id: 'a1' } },
] }, activity: { items: [{ id: 'e1', summary: 'Ada started Write intro', actor: 'Ada', createdAt: '2026-12-01T00:00:00Z' }] } });
(window as unknown as { muster: unknown }).muster = {
  subscribe: () => () => undefined,
  invoke: async (command: string, input: Record<string, unknown>) => {
    calls.push({ command, input });
    if (fail && command === fail) throw new Error('Scheduler unavailable');
    if (command === 'project.members.list') return { members: [{ id: 'me', kind: 'human', name: 'You' }, { id: 'a1', kind: 'agent', name: 'Ada', revokedAt: null }, { id: 'a2', kind: 'agent', name: 'Gone', revokedAt: '2026-01-01' }] };
    if (command === 'project.work') return work();
    if (command === 'project.scheduler.set' || command === 'project.members.pause') return {};
    if (command === 'chat.timeline') return { items: [{ id: 'i1', chatId: input.id, kind: 'assistant', text: 'Launch reply', createdAt: '2026-12-01T00:00:00Z' }], revision: 1 };
    throw new Error(`unexpected ${command}`);
  },
};

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { ProjectOrchestrator } = await import('./ProjectOrchestrator');

const flush = async () => { for (let i = 0; i < 5; i++) await act(async () => { await new Promise(r => setTimeout(r, 0)); }); };
const opened: string[] = [];
async function mount() {
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const chats = [{ id: 'c1', projectId: 'p1', title: 'Launch plan', archived: false, updatedAt: '2026-02-01' }, { id: 'c2', projectId: 'p1', title: 'Old', archived: true, updatedAt: '2026-03-01' }] as never;
  await act(async () => { root.render(React.createElement(ProjectOrchestrator, { projectId: 'p1', archived: false, chats, onOpenChat: id => opened.push(id), onStartChat: () => undefined })); });
  await flush();
  return { host, root };
}
const button = (host: Element, text: string) => [...host.querySelectorAll('button')].find(b => b.textContent?.trim() === text) as HTMLButtonElement | undefined;
const click = async (el: Element | undefined) => { assert.ok(el, 'control exists'); await act(async () => { el!.dispatchEvent(new window.Event('click', { bubbles: true })); }); await flush(); };

// Spec: MUS-SPEC-13-1200A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1200a)
test('MUS-SPEC-13-1200A orchestrator shows the real team, open assignments, activity and run state', async () => {
  const { host, root } = await mount();
  const ada = host.querySelector('[aria-label="Worker Ada"]');
  assert.ok(ada, 'agent worker listed');
  assert.match(ada!.textContent ?? '', /Write intro \(running\)/);
  assert.doesNotMatch(ada!.textContent ?? '', /Old task/);
  assert.equal(host.querySelector('[aria-label="Worker Gone"]'), null, 'revoked worker hidden');
  assert.equal(host.querySelector('[aria-label="Worker You"]'), null, 'humans are not workers');
  assert.match(host.textContent ?? '', /Pick a font/);
  assert.match(host.textContent ?? '', /Ada started Write intro/);
  assert.equal(host.querySelector('[role="status"]')?.textContent, 'Auto-dispatch on');
  await act(async () => root.unmount()); host.remove();
});

// Spec: MUS-SPEC-13-1200B (docs/spec/clauses/13-muster-server.md#mus-spec-13-1200b)
test('MUS-SPEC-13-1200A state controls call project.scheduler.set and project.members.pause', async () => {
  calls.length = 0;
  const { host, root } = await mount();
  await click(button(host, 'Pause runs'));
  assert.deepEqual(calls.find(c => c.command === 'project.scheduler.set')?.input, { projectId: 'p1', paused: true });
  await click(button(host, 'Pause Ada'));
  assert.deepEqual(calls.find(c => c.command === 'project.members.pause')?.input, { projectId: 'p1', id: 'a1', paused: true });
  fail = 'project.scheduler.set';
  await click(button(host, 'Pause runs'));
  assert.match(host.querySelector('[role="alert"]')?.textContent ?? '', /Scheduler unavailable/);
  fail = '';
  await act(async () => root.unmount()); host.remove();
});

// Spec: MUS-SPEC-13-1200C (docs/spec/clauses/13-muster-server.md#mus-spec-13-1200c)
test('MUS-SPEC-13-1200B discussion alongside is off by default and toggles a separate column', async () => {
  const { host, root } = await mount();
  const toggle = button(host, 'Discussion alongside');
  assert.equal(toggle?.getAttribute('aria-pressed'), 'false');
  assert.equal(host.querySelector('aside[aria-label="Discussion"]'), null);
  await click(toggle);
  const side = host.querySelector('aside[aria-label="Discussion"]');
  assert.ok(side, 'discussion column shown');
  assert.ok(host.querySelector('.po-main') && side!.parentElement === host.querySelector('.po'), 'side is a sibling grid column, not overlaid');
  assert.equal(side!.querySelector('[data-chat-id]')?.getAttribute('data-chat-id'), 'c1', 'MUS-SPEC-13-1207D the project Discussion, not an archived chat');
  assert.match(side!.textContent ?? '', /Launch reply/);
  assert.ok(side!.querySelector('textarea'), 'working input alongside');
  await click(button(side!, 'Open full chat'));
  assert.deepEqual(opened, ['c1']);
  await act(async () => root.unmount()); host.remove();
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { parseHTML } from 'linkedom';

const { window } = parseHTML('<!doctype html><html><body></body></html>');
const g = globalThis as Record<string, unknown>;
for (const key of ['window', 'document', 'navigator', 'HTMLElement', 'HTMLTextAreaElement', 'Node', 'Event', 'MutationObserver']) if (!(key in g) || key === 'window' || key === 'document') Object.defineProperty(g, key, { configurable: true, writable: true, value: (window as unknown as Record<string, unknown>)[key] });
g.IS_REACT_ACT_ENVIRONMENT = true;
g.requestAnimationFrame = (cb: () => void) => setTimeout(cb, 0);

const calls: Array<{ command: string; input: Record<string, unknown> }> = [];
const listeners: Array<(event: unknown) => void> = [];
let items = [{ id: 'i1', chatId: 'c1', kind: 'user', text: 'Plan the launch', createdAt: '2026-12-01T00:00:00Z' }, { id: 'i2', chatId: 'c1', kind: 'assistant', text: 'Here is a plan', createdAt: '2026-12-01T00:00:01Z' }];
(window as unknown as { muster: unknown }).muster = {
  subscribe: (listener: (event: unknown) => void) => { listeners.push(listener); return () => undefined; },
  invoke: async (command: string, input: Record<string, unknown>) => {
    calls.push({ command, input });
    if (command === 'chat.timeline') return { items: items.filter(i => i.chatId === input.id), revision: items.length };
    if (command === 'chat.update' || command === 'chat.send') return { runId: 'r1' };
    if (command === 'chat.create') return { id: 'c9', projectId: input.projectId, title: 'Discussion', archived: false, updatedAt: '2026-12-02' };
    if (command === 'project.members.list') return { members: [] };
    throw new Error(`unexpected ${command}`);
  },
};

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { ProjectDiscussion, discussionFor } = await import('./ProjectDiscussion');
const flush = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise(r => setTimeout(r, 0)); }); };
const chat = (id: string, projectId: string, updatedAt: string, archived = false) => ({ id, projectId, title: id, archived, updatedAt }) as never;

// Spec: MUS-SPEC-13-1207A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1207a)
test('MUS-SPEC-13-1207A one Discussion per project: newest unarchived chat of that project only', () => {
  const chats = [chat('old', 'p1', '2026-01-01'), chat('c1', 'p1', '2026-02-01'), chat('arch', 'p1', '2026-03-01', true), chat('other', 'p2', '2026-04-01')];
  assert.equal(discussionFor(chats, 'p1')?.id, 'c1');
  assert.equal(discussionFor(chats, 'p3'), undefined);
});

// Spec: MUS-SPEC-13-1207B (docs/spec/clauses/13-muster-server.md#mus-spec-13-1207b)
test('MUS-SPEC-13-1207B opens the real transcript with a working input, keeps draft and chat on new replies', async () => {
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  let chats = [chat('c1', 'p1', '2026-02-01')];
  const render = () => root.render(React.createElement(ProjectDiscussion, { projectId: 'p1', archived: false, chats }));
  await act(async () => render()); await flush();
  assert.match(host.textContent ?? '', /Plan the launch/);
  assert.match(host.textContent ?? '', /Here is a plan/);
  assert.ok(!/Settings/.test(host.textContent ?? ''), 'no pointer to Settings');
  assert.deepEqual(calls.find(c => c.command === 'chat.timeline')?.input, { id: 'c1', select: false });
  const box = host.querySelector('textarea') as HTMLTextAreaElement;
  assert.ok(box, 'input present');
  await act(async () => { box.value = 'Draft in progress'; box.dispatchEvent(new window.Event('input', { bubbles: true }) as never); }); await flush();
  items = [...items, { id: 'i3', chatId: 'c1', kind: 'assistant', text: 'A new reply', createdAt: '2026-12-01T00:00:02Z' }];
  chats = [chat('c1', 'p1', '2026-02-01'), chat('newer', 'p1', '2026-05-01')];
  await act(async () => { listeners.forEach(l => l({ type: 'timelinePatch', chatId: 'c1', patch: {} })); render(); }); await flush();
  assert.match(host.textContent ?? '', /A new reply/);
  assert.equal((host.querySelector('textarea') as HTMLTextAreaElement).value, 'Draft in progress', 'draft kept');
  assert.equal(host.querySelector('[data-chat-id]')?.getAttribute('data-chat-id'), 'c1', 'stays on the same discussion');
  await act(async () => { (host.querySelector('form') as HTMLFormElement).dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }) as never); }); await flush();
  const send = calls.find(c => c.command === 'chat.send');
  assert.equal(send?.input.id, 'c1'); assert.equal(send?.input.text, 'Draft in progress');
  await act(async () => root.unmount());
});

// Spec: MUS-SPEC-13-1207C (docs/spec/clauses/13-muster-server.md#mus-spec-13-1207c)
test('MUS-SPEC-13-1207C a project with no discussion starts one scoped to it; archived is read-only', async () => {
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(React.createElement(ProjectDiscussion, { projectId: 'p2', archived: false, chats: [] }))); await flush();
  const draft=host.querySelector('textarea')!;
  assert.ok(draft,'the first message has a composer without a setup step');
  await act(async()=>{draft.value='Start the project';draft.dispatchEvent(new window.Event('input',{bubbles:true}))});
  await act(async()=>{host.querySelector('form')!.dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}))});await flush();
  assert.deepEqual(calls.find(c => c.command === 'chat.create')?.input, { projectId: 'p2' });
  assert.equal(host.querySelector('[data-chat-id]')?.getAttribute('data-chat-id'), 'c9');
  await act(async () => root.render(React.createElement(ProjectDiscussion, { projectId: 'p1', archived: true, chats: [chat('c1', 'p1', '2026-02-01')] }))); await flush();
  assert.equal(host.querySelector('textarea'), null, 'archived project has no input');
  await act(async () => root.unmount());
});

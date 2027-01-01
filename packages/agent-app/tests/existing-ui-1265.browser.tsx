// #1265 layout in a real browser (driven by tests/run-existing-ui-1265.mjs): the new-chat goal box is styled exactly
// like the chat's goal editor, and the floating Keep/Undo pill never covers a line of code.
import React from 'react';
import {createRoot} from 'react-dom/client';
import {check} from './dom-check.ts';
import {applyThemeTokens, MUSTER_DARK, MUSTER_LIGHT} from '../src/shared/theme';
import '../src/renderer/styles.css';

const params = new URLSearchParams(location.search);
const html = document.documentElement;
html.dataset.theme = params.get('theme') ?? 'dark';
applyThemeTokens(html, html.dataset.theme === 'dark' ? MUSTER_DARK : MUSTER_LIGHT);
const listeners = new Set<(event: unknown) => void>();
(window as any).muster = {
  subscribe: (listener: (event: unknown) => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
  async invoke(command: string) {
    if (command === 'app.snapshot') return {version: 1, chats: [], folders: [], projects: []};
    if (command === 'providers.list') return [{id: 'local', name: 'Local', available: true, models: [{id: 'm', name: 'Model M'}]}];
    if (command === 'plugins.list' || command === 'plugins.inventory' || command === 'attachments.list' || command === 'providers.usage' || command === 'mcp.servers.list') return [];
    return undefined;
  },
};
const failures: string[] = [];
const wait = async (test: () => unknown, label: string) => {
  const end = performance.now() + 12000;
  while (!test()) { if (performance.now() > end) throw Error('timed out: ' + label); await new Promise(requestAnimationFrame); }
};
const textRects = (element: Element) => { const range = document.createRange(); range.selectNodeContents(element); return [...range.getClientRects()].filter(rect => rect.width > 0); };
const overlaps = (a: DOMRect, b: DOMRect) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

async function run() {
  const store = await import('../src/renderer/store');
  const draft = await import('../src/renderer/newChatDraft');
  const {NewChatScreen} = await import('../src/renderer/components/NewChatScreen');
  const {GoalEditor} = await import('../src/renderer/components/GoalStrip');
  const {DiffEditorView} = await import('../src/renderer/components/FileDiffEditor');
  const {editorFromFile} = await import('../src/renderer/diffEditorModel');
  await store.boot();
  draft.openNewChat({});
  // A first changed line long enough to run under the pill at this width; it also wraps.
  const model = editorFromFile([
    {kind: 'deleted', line: 1, text: "export const TITLE = 'Taskboard service for the synthetic release review team';", hunkId: 'h1'},
    {kind: 'source', line: 1, text: "export const TITLE = 'Taskboard service for the synthetic beta release review team';", added: true, hunkId: 'h1'},
    {kind: 'source', line: 2, text: 'export const MAX_ITEMS = 500;', added: true, hunkId: 'h1'},
    ...Array.from({length: 6}, (_, i) => ({kind: 'source' as const, line: i + 3, text: `export const value${i} = compute(${i});`, added: false})),
  ]);
  const review = {busy: false, onKeep() {}, onUndo() {}, onUndoAll() {}};
  createRoot(document.getElementById('root')!).render(<main style={{display: 'flex', flexDirection: 'column', gap: 40, padding: 40, background: 'var(--bg)', color: 'var(--text)', minHeight: '100%'}}>
    <section id="diff" style={{width: 520}}><DiffEditorView model={model} path="src/board.ts" review={review} fold={false}/></section>
    <section id="chat-goal" style={{width: 720, position: 'relative'}}><GoalEditor chatId="chat" initial="" onDone={() => {}}/></section>
    <section id="new-chat" style={{width: 720, height: 560, position: 'relative', display: 'flex', flexDirection: 'column'}}><NewChatScreen/></section>
  </main>);

  // Spec: MUS-SPEC-08-1265A (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1265a)
  await check('the Keep/Undo pill floats above the change block and covers no line of code', async () => {
    await wait(() => document.querySelector('#diff .fde-hunk-actions'), 'the pill');
    const pill = document.querySelector('#diff .fde-hunk-actions')!.getBoundingClientRect();
    const first = document.querySelector('#diff .fde-hunk-actions')!.closest('.inline-diff-row')!.getBoundingClientRect();
    const covered = [...document.querySelectorAll('#diff .fde-code')].filter(code => textRects(code).some(rect => overlaps(rect, pill))).map(code => code.textContent);
    if (covered.length) throw Error('The pill covers code: ' + JSON.stringify(covered));
    if (pill.bottom > first.top + 0.5) throw Error(`The pill (bottom ${pill.bottom}) reaches into the first changed line (top ${first.top})`);
    if (Math.abs(first.right - 8 - pill.right) > 1) throw Error(`The pill left the top-right corner: ${pill.right} vs ${first.right}`);
  }).catch(error => failures.push(String(error)));

  // Spec: MUS-SPEC-01-1265B (docs/spec/clauses/01-chat-and-composer.md#mus-spec-01-1265b)
  await check('the new-chat goal box uses the goal editor field, note and buttons of a chat', async () => {
    await wait(() => document.querySelector('#new-chat [data-testid="new-chat"] textarea'), 'the new chat composer');
    const field = document.querySelector<HTMLTextAreaElement>('#new-chat [data-testid="new-chat"] textarea')!;
    field.focus();
    document.execCommand('insertText', false, '/goal');
    await wait(() => document.querySelector('#new-chat [data-testid="new-chat-popover"]'), 'the / menu');
    field.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true, cancelable: true}));
    await wait(() => document.querySelector('#new-chat .new-chat-goal-popover textarea'), 'the goal box');
    const mine = document.querySelector('#new-chat .new-chat-goal-popover textarea')!, theirs = document.querySelector('#chat-goal .goal-editor textarea')!;
    const props = ['fontFamily', 'fontSize', 'lineHeight', 'color', 'backgroundColor', 'borderTopWidth', 'resize', 'paddingLeft'] as const;
    const a = getComputedStyle(mine), b = getComputedStyle(theirs);
    const differ = props.filter(prop => a[prop] !== b[prop]).map(prop => `${prop}: ${a[prop]} vs ${b[prop]}`);
    if (differ.length) throw Error('The goal field differs from the chat goal editor: ' + differ.join('; '));
    if (/monospace/.test(a.fontFamily)) throw Error('Browser default monospace field');
    const box = mine.getBoundingClientRect(), popover = document.querySelector('#new-chat .new-chat-goal-popover')!.getBoundingClientRect();
    if (box.width < popover.width * 0.8) throw Error(`The field is ${box.width}px in a ${popover.width}px box`);
    const buttons = (root: string) => [...document.querySelectorAll<HTMLButtonElement>(`${root} .goal-editor-footer button`)].map(button => { const s = getComputedStyle(button); return [s.height, s.borderRadius, s.fontSize, s.borderTopStyle, button.classList.contains('is-primary') ? s.backgroundColor : ''].join(' '); });
    if (JSON.stringify(buttons('#new-chat')) !== JSON.stringify(buttons('#chat-goal'))) throw Error(`Buttons differ: ${JSON.stringify(buttons('#new-chat'))} vs ${JSON.stringify(buttons('#chat-goal'))}`);
    const note = (root: string) => getComputedStyle(document.querySelector(`${root} .goal-editor-footer > span`)!);
    if (note('#new-chat').fontSize !== note('#chat-goal').fontSize || note('#new-chat').color !== note('#chat-goal').color) throw Error('The note differs from the chat goal editor');
  }).catch(error => failures.push(String(error)));

  (globalThis as any).testResult = {ok: failures.length === 0, failures};
}
run().catch(error => { (globalThis as any).testResult = {ok: false, failures, error: String(error?.stack ?? error)}; });

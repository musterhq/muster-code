// The Inbox approval card, reused for an automatic order's merge request (#1338). Built and run by
// tests/enterprise-budgets-1338.test.ts.
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
const require = createRequire(process.cwd() + '/package.json');
const { parseHTML } = require('linkedom');
const { window } = parseHTML('<html><body><div id="root"></div></body></html>');
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, window, document: window.document, HTMLElement: window.HTMLElement, Element: window.Element, Node: window.Node, Event: window.Event });
type Reply = { resolve: (v: unknown) => void; reject: (e: unknown) => void; op: string; args: any };
const replies: Reply[] = [];
(window as any).entry = { run: (op: string, args: any) => new Promise((resolve, reject) => replies.push({ resolve, reject, op, args })) };
const { act } = await import('react');
const { createRoot } = await import('react-dom/client');
const { FlowApprovals, MERGE_TOOL } = await import('../src/enterprise/FlowApprovals.tsx');
const id = '3f2d9c1e-8a44-4f0e-9b6a-0c1d2e3f4a5b';
const url = 'https://github.com/acme/tool/pull/7';
const row = { request_id: id, tool: MERGE_TOOL, title: 'Merge pull request #7 into main', created: '2027-01-02 09:58:00', status: 'pending',
  details: JSON.stringify({ pull_request: url, repository: 'acme/tool', task: 'T-1', checks: '6 passed in an isolated container', model_review: 'APPROVE the tests cover it' }) };
const root = createRoot(document.getElementById('root')!);
const host = () => document.getElementById('root')!;
const button = (label: string) => [...host().querySelectorAll('button')].find((b: any) => b.textContent.trim() === label) as any;
const click = async (label: string) => {
  assert.ok(button(label), label);
  await act(async () => button(label).dispatchEvent(new window.Event('click', { bubbles: true })));
};
await act(async () => root.render(<FlowApprovals workspace="north" />));
await act(async () => replies[0].resolve({ site_id: 's', rows: [row] }));
const text = host().textContent!;
assert.match(text, /Needs your review/);
assert.match(text, /Merge pull request #7 into main/);
assert.match(text, /Automatic order · 2027-01-02 09:58/);
assert.doesNotMatch(text, /Frappe Flow/);
assert.match(text, /6 passed in an isolated container/);
await click(url);
assert.deepEqual([replies[1].op, replies[1].args], ['openPullRequest', { url }]);
await click('Approve');
assert.match(host().querySelector('[role="alertdialog"]')!.textContent!, /merged into main and released\. The model review already passed\./);
await click('Merge');
assert.deepEqual([replies[2].op, replies[2].args], ['flow_decide', { workspace: 'north', request_id: id, decision: 'approve' }]);
await act(async () => replies[2].resolve({ site_id: 's', rows: [{ ...row, status: 'applied' }] }));
assert.match(host().textContent!, /Applied/);
await act(async () => root.unmount());
console.log('merge approval dom ok');

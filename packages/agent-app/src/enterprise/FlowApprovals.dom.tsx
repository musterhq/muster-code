// Flow approval UI fixture. See flow-approvals.test.ts for the bridge contract.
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
const { FlowApprovals } = await import('./FlowApprovals.tsx');
const id = '0f8fad5b-d9cb-469f-a165-70867728950e';
const row = { request_id: id, tool: 'update_flow', title: 'Change approver', details: 'approver: Asha -> Ravi\nlimit: 5 -> 8', created: '2026-12-27 10:00:00', status: 'pending' };
const root = createRoot(document.getElementById('root')!);
const host = () => document.getElementById('root')!;
const click = async (label: string) => {
  const button = [...host().querySelectorAll('button')].find((b: any) => b.textContent.trim() === label) as any;
  assert.ok(button, label);
  await act(async () => button.dispatchEvent(new window.Event('click', { bubbles: true })));
};
const settle = async (reply: Reply, value: unknown, fail = false) => act(async () => (fail ? reply.reject(value) : reply.resolve(value)));

await act(async () => root.render(<FlowApprovals workspace="w1" />));
assert.equal(replies[0].op, 'flow_pending');
assert.deepEqual(replies[0].args, { workspace: 'w1' });
await settle(replies[0], { site_id: 's', rows: [] });
assert.equal(host().innerHTML, '', 'hidden when none pending');

await act(async () => root.render(<FlowApprovals workspace="w2" />));
await settle(replies[1], new Error('forbidden'), true);
assert.equal(host().innerHTML, '', 'hidden without access');

await act(async () => root.render(<FlowApprovals workspace="w3" />));
const old = replies[2];
await act(async () => root.render(<FlowApprovals workspace="w4" />));
await settle(old, { site_id: 's', rows: [row] });
assert.equal(host().innerHTML, '', 'old workspace reply ignored');
await settle(replies[3], { site_id: 's', rows: [row] });
const text = host().textContent!;
assert.match(text, /Change approver/);
assert.match(text, /approver: Asha -> Ravi/);
assert.match(text, /limit: 5 -> 8/);
assert.match(text, /Pending/);
assert.doesNotMatch(text, new RegExp(id));

await click('Approve');
assert.equal(replies.length, 4, 'no auto-submit before confirmation');
const dialog = host().querySelector('[role="alertdialog"]')!;
assert.ok(dialog?.getAttribute('aria-labelledby'));
await click('Cancel');
assert.equal(replies.length, 4);
await click('Decline');
await click('Decline changes');
assert.equal(replies[4].op, 'flow_decide');
assert.deepEqual(replies[4].args, { workspace: 'w4', request_id: id, decision: 'deny' });
await settle(replies[4], new Error('stale ' + id), true);
const alert = host().querySelector('[role="alert"]')!;
assert.match(alert.textContent!, /changed/i);
assert.doesNotMatch(host().textContent!, new RegExp(id));
assert.equal(replies[5].op, 'flow_pending', 'refreshes after stale error');
await settle(replies[5], { site_id: 's', rows: [row] });
await click('Approve');
await click('Apply changes');
assert.deepEqual(replies[6].args, { workspace: 'w4', request_id: id, decision: 'approve' });
await settle(replies[6], { site_id: 's', rows: [{ ...row, status: 'applied' }] });
assert.match(host().textContent!, /Applied/);
assert.equal(host().querySelector('button'), null, 'settled rows have no actions');
await act(async () => root.unmount());
console.log('flow approvals dom ok');
// React's scheduler keeps a MessagePort open in Node, so the process never exits on its own (it hung for minutes).
// FlowApprovals.test.ts runs this file in its own subprocess.
process.exit(0);

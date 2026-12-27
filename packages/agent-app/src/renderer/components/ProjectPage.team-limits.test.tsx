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
const sets = () => calls.filter(c => c.command === 'project.team.settings.set');
let settings: Record<string, unknown> = { requireHireApproval: true, keyPrefix: null, monthlyBudgetUsd: 50, monthlyBudgetTokens: null, maxAgents: 0, maxActiveAgents: null, allowedAgentTypes: null };
let canAdmin = true;
(window as unknown as { muster: unknown }).muster = {
  subscribe: () => () => undefined,
  invoke: async (command: string, input: Record<string, unknown>) => {
    calls.push({ command, input });
    if (command === 'project.members.list') return { members: [{ id: 'me', local: true, kind: 'human', role: canAdmin ? 'owner' : 'viewer', name: 'You' }, { id: 'a1', local: false, kind: 'agent', role: 'agent', name: 'Ada', title: ' Reviewer ', revokedAt: null }], access: { me: { canAdmin } }, policy: {}, settings };
    if (command === 'project.team.settings.set') { const { projectId: _id, ...patch } = input; settings = { ...settings, ...patch }; return settings; }
    if (command === 'paperclip.snapshot') return { projects: [], tasks: [], agents: [] };
    throw new Error(`unexpected ${command}`);
  },
};

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const page = await import('./ProjectPage');

const flush = async () => { for (let i = 0; i < 5; i++) await act(async () => { await new Promise(r => setTimeout(r, 0)); }); };
async function mount(archived = false) {
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const TeamLimits = (page as Record<string, unknown>).TeamLimits as React.FC<{ projectId: string; archived: boolean }>;
  assert.ok(TeamLimits, 'ProjectPage exposes Team limits under Members');
  await act(async () => { root.render(React.createElement(TeamLimits, { projectId: 'p1', archived })); });
  await flush();
  return { host, root };
}
const byLabel = (host: Element, label: string) => host.querySelector(`[aria-label="${label}"]`) as HTMLInputElement;
const button = (host: Element, text: string) => [...host.querySelectorAll('button')].find(b => b.textContent === text) as HTMLButtonElement;
const radio = (host: Element, text: string, nth = 0) => [...host.querySelectorAll('label')].filter(l => l.textContent === text)[nth].querySelector('input') as HTMLInputElement;
async function type(el: HTMLInputElement, value: string) {
  await act(async () => { const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')?.set; setter ? setter.call(el, value) : (el.value = value); const key = Object.keys(el).find((k) => k.startsWith("__reactProps$")); const props = key ? (el as unknown as Record<string, { onChange?: (e: unknown) => void }>)[key] : undefined; if (props?.onChange) props.onChange({ target: el, currentTarget: el }); else { el.dispatchEvent(new window.Event("input", { bubbles: true })); el.dispatchEvent(new window.Event("change", { bubbles: true })); } });
}
async function click(el: HTMLElement) { await act(async () => { el.click(); }); await flush(); }

test('parsers keep unlimited distinct from zero and trim role titles', () => {
  const { parseLimit, parseTitles, limitLabel } = page as unknown as Record<string, (...a: unknown[]) => unknown>;
  assert.deepEqual(parseLimit(true, '5', 'x'), { ok: true, value: null });
  assert.deepEqual(parseLimit(false, ' 0 ', 'x'), { ok: true, value: 0 });
  assert.equal((parseLimit(false, '', 'x') as { ok: boolean }).ok, false);
  assert.equal((parseLimit(false, '2.5', 'x') as { ok: boolean }).ok, false);
  assert.equal((parseLimit(false, '1001', 'x') as { ok: boolean }).ok, false);
  assert.deepEqual(parseTitles(false, [' QA ', '', 'Designer']), { ok: true, value: ['QA', 'Designer'] });
  assert.deepEqual(parseTitles(true, ['QA']), { ok: true, value: null });
  assert.equal((parseTitles(false, ['QA', ' qa']) as { ok: boolean }).ok, false);
  assert.equal(limitLabel(null), 'Unlimited'); assert.equal(limitLabel(0), 'None allowed (0)');
});

test('an owner sets the agent cap, concurrent jobs and editable role titles through project.team.settings.set', async () => {
  const { host, root } = await mount();
  assert.match(host.textContent ?? '', /named agents None allowed \(0\) · concurrent jobs Unlimited · roles any/);
  assert.equal(byLabel(host, 'Named agents limit').value, '0');
  await click(button(host, 'Save team limits'));
  assert.deepEqual(sets().at(-1)?.input, { projectId: 'p1', maxAgents: 0, maxActiveAgents: null, allowedAgentTypes: null });
  await type(byLabel(host, 'Named agents limit'), '  ');
  await click(button(host, 'Save team limits'));
  assert.match(host.querySelector('[role="alert"]')?.textContent ?? '', /whole number/);
  const before = sets().length;
  await type(byLabel(host, 'Named agents limit'), ' 4 ');
  await click(radio(host, 'Limit to', 1));
  await type(byLabel(host, 'Concurrent jobs limit'), '2');
  await click(radio(host, 'Only these role titles'));
  await click(button(host, 'Add role title'));
  await type(byLabel(host, 'Role title 1'), '  Release manager ');
  await click(button(host, 'Add role title'));
  await type(byLabel(host, 'Role title 2'), 'release MANAGER');
  await click(button(host, 'Save team limits'));
  assert.equal(sets().length, before, 'duplicate titles are refused before saving');
  assert.match(host.querySelector('[role="alert"]')?.textContent ?? '', /listed twice/);
  await type(byLabel(host, 'Role title 2'), 'Reviewer');
  await click(button(host, 'Save team limits'));
  assert.deepEqual(sets().at(-1), { command: 'project.team.settings.set', input: { projectId: 'p1', maxAgents: 4, maxActiveAgents: 2, allowedAgentTypes: ['Release manager', 'Reviewer'] } });
  assert.equal(host.querySelector('[role="alert"]'), null);
  assert.equal(settings.requireHireApproval, true); assert.equal(settings.monthlyBudgetUsd, 50);
  assert.ok(host.querySelector('datalist option[value="Reviewer"]'), 'existing agent titles are suggested, not hardcoded');
  await act(async () => root.unmount());
});

test('a non-owner sees limits read-only with no save', async () => {
  canAdmin = false;
  const { host, root } = await mount();
  assert.match(host.textContent ?? '', /Only a project owner/);
  assert.equal(byLabel(host, 'Named agents limit').disabled, true);
  assert.equal(button(host, 'Save team limits'), undefined);
  await act(async () => root.unmount());
  canAdmin = true;
});

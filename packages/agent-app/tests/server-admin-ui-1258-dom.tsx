// Settings › Server, the administrator's new sections (13-1260): Readiness, API tokens, Tool rules and Backups; and the hosted setup rule (13-1259).
// linkedom DOM, stubbed bridge; no network, no Electron.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {setTimeout as delay} from 'node:timers/promises';
import {check} from './dom-check.ts';

const {parseHTML} = createRequire(import.meta.url)('linkedom');
const {window} = parseHTML('<html><body><div id="root"></div></body></html>');
(window.document as any).oninput = null;
const clipboard: string[] = [];
Object.assign(globalThis, {IS_REACT_ACT_ENVIRONMENT: true, window, document: window.document, HTMLElement: window.HTMLElement, Element: window.Element,
  CustomEvent: window.CustomEvent, Event: window.Event, localStorage: {getItem: () => null, setItem() {}, removeItem() {}},
  requestAnimationFrame: (cb: () => void) => setTimeout(cb, 0), cancelAnimationFrame: clearTimeout});
Object.defineProperty(globalThis, 'navigator', {configurable: true, value: {platform: 'MacIntel', userAgent: 'linkedom', clipboard: {writeText: async (t: string) => { clipboard.push(t); }}}});
const logged: string[] = [];
for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) { const original = console[level].bind(console); console[level] = (...a: unknown[]) => { logged.push(a.map(String).join(' ')); original(...a); }; }
const React = await import('react');
const {createRoot} = await import('react-dom/client');
const {act} = await import('react');
const text = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
const settle = async (ms = 60) => { await act(async () => { await delay(ms); }); };
const click = async (el: Element | null | undefined) => { assert.ok(el, 'click target'); await act(async () => { (el as HTMLElement).click(); await delay(30); }); };
const byText = (root: Element | Document, selector: string, t: string) => [...root.querySelectorAll(selector)].find(e => text(e).includes(t));
const typeInto = async (el: Element | null | undefined, value: string) => {
  assert.ok(el, 'input');
  let proto = Object.getPrototypeOf(el), descriptor: PropertyDescriptor | undefined;
  while (proto && !(descriptor = Object.getOwnPropertyDescriptor(proto, 'value'))) proto = Object.getPrototypeOf(proto);
  await act(async () => { descriptor!.set!.call(el, value); el!.dispatchEvent(new window.Event('input', {bubbles: true})); el!.dispatchEvent(new window.Event('change', {bubbles: true})); await delay(10); });
};


const API_TOKEN = 'mst_NewTokenValue0123456789abcdefghijklmnop';
const people = [
  {id: 'u1', username: 'olivia', displayName: 'Olivia Owner', role: 'owner', status: 'active', activeSessions: 1, projects: [], lastLoginAt: null},
  {id: 'u2', username: 'mel', displayName: 'Mel Member', role: 'member', status: 'active', activeSessions: 0, projects: [], lastLoginAt: null},
  {id: 'u3', username: 'vic', displayName: 'Vic Viewer', role: 'viewer', status: 'active', activeSessions: 0, projects: [], lastLoginAt: null},
];
const future = new Date(Date.now() + 20 * 86_400_000).toISOString(), past = new Date(Date.now() - 86_400_000).toISOString();
let me: any = people[0];
const rpc: Array<{command: string; input: any}> = [];
const runtimeCalls: Array<{command: string; input: any}> = [];
let checks: any[] = [];
let tokens: any[] = [];
const rulesA = [{id: 'no-pay', effect: 'forbid', action: 'pay', note: 'Nobody pays unattended.'}];
let policy: any = {status: 'ok', mode: 'enforce', rules: rulesA, defaults: [{id: 'default:one', text: 'A run nobody is watching may not send, delete, share, pay or run commands.'}, {id: 'default:two', text: 'A handed-off run may not widen its scope.'}], facts: ['action', 'initiator.kind'], actions: ['read', 'write', 'pay']};
let backups: any = {settings: {enabled: true, intervalHours: 24, keep: 7}, backups: [{id: 'b1', createdAt: past, bytes: 2048, trigger: 'schedule'}], nextAt: future, lastAt: past, lastError: null, running: false, pendingRestore: null, lastRestore: null};
const isAdmin = () => me.role === 'owner' || me.role === 'admin';
(window as any).muster = {host: 'web', subscribe: () => () => {}, async invoke(command: string, input: any = {}) {
  runtimeCalls.push({command, input});
  if (command === 'backups.status') return backups;
  return undefined;
}};
(window as any).musterServer = {ready: Promise.resolve(), info: () => ({user: me, server: {version: '0.2.10', name: 'Muster Server'}}), signOut: async () => {},
  async invoke(command: string, input: any = {}) {
    rpc.push({command, input});
    if (command === 'server.readiness' || command.startsWith('server.tokens.') || command.startsWith('server.policy.')) {
      if (!isAdmin() && command !== 'server.tokens.list') throw new Error('Only owners and admins can do this.');
    }
    if (command === 'server.readiness') return {ok: checks.every(c => c.status !== 'fail'), checkedAt: new Date().toISOString(), checks: checks.map(c => ({...c}))};
    if (command === 'server.tokens.list') return tokens.map(t => ({...t}));
    if (command === 'server.tokens.create') {
      const record = {id: `t-${tokens.length + 1}`, userId: 'u1', name: input.name, prefix: API_TOKEN.slice(0, 12), createdAt: new Date().toISOString(), expiresAt: future, lastUsedAt: null, revokedAt: null};
      tokens.push(record); return {token: API_TOKEN, record};
    }
    if (command === 'server.tokens.revoke') { tokens.find(t => t.id === input.id)!.revokedAt = new Date().toISOString(); return {ok: true}; }
    if (command === 'server.policy.get') return JSON.parse(JSON.stringify(policy));
    if (command === 'server.policy.set') {
      if (input.rules !== undefined) {
        if (!Array.isArray(input.rules) || input.rules.some((r: any) => r.effect !== 'forbid' && r.effect !== 'permit')) throw new Error('Rule 1: effect must be forbid or permit.');
        policy = {...policy, rules: input.rules};
      }
      if (input.mode) policy = {...policy, mode: input.mode};
      return JSON.parse(JSON.stringify(policy));
    }
    if (command.startsWith('server.workers.')) return [];
    if (command === 'server.projects.mine') return [];
    if (command === 'server.me') return {user: me, via: 'session'};
    if (command === 'server.users.list') return people;
    if (command === 'server.invites.list') return [];
    if (command === 'server.access.list') return {projects: [], access: []};
    if (command === 'server.cost') return {lines: [], totals: {key: 'total', label: 'Total', turns: 0, inputTokens: 0, outputTokens: 0, costUsd: 0, unpricedTurns: 0}, ledger: {ok: true, entries: 0}};
    if (command === 'server.sessions.list') return [];
    if (command === 'server.connectors.list' || command === 'server.connectors.types') return [];
    if (command === 'server.agents.list') return {invites: [], agents: []};
    if (command === 'server.memory.get') return {engine: 'auto', locked: false};
    if (command === 'server.mcp.status') return {enabled: false, canManage: true};
    return {ok: true};
  }};
const {ServerSettings} = await import('../src/renderer/components/settings/ServerSettings');
const mount = async (as: any) => {
  me = as; rpc.length = 0; runtimeCalls.length = 0;
  const host = document.getElementById('root')!;
  const root = createRoot(host);
  await act(async () => { root.render(<ServerSettings/>); });
  await settle(160);
  return {host, unmount: async () => { await act(async () => root.unmount()); }};
};
/** linkedom does not toggle a checkbox on click, so give the input the `checked` a browser would hold after the click, then click it. */
const flip = async (el: Element | null | undefined, checked: boolean) => {
  assert.ok(el, 'switch');
  Object.defineProperty(el, 'checked', {configurable: true, value: checked}); // linkedom has no `checked` property of its own
  await act(async () => { el!.dispatchEvent(new window.Event('click', {bubbles: true})); await delay(30); });
};
const sec = (host: Element, label: string) => host.querySelector(`section[aria-label="${label}"]`)!;
const SECTIONS = ['Readiness', 'API tokens', 'Tool rules', 'Backups'];
const neverSees = async (label: string, calls: (c: string) => boolean) => {
  for (const person of [people[1], people[2]]) {
    const other = await mount(person);
    assert.equal(sec(other.host, label), null, `${person.role} does not see ${label}`);
    assert.equal(rpc.some(c => calls(c.command)) || runtimeCalls.some(c => calls(c.command)), false, `${person.role}'s browser never asks for ${label}`);
    await other.unmount();
  }
};

// Spec: MUS-SPEC-13-1260A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1260a)
await check('Readiness section: an administrator sees every check with its state and can check again; members never see it', async () => {
  checks = [{id: 'runtime', name: 'Agent runtime', status: 'ok', detail: 'The runtime is running.'}, {id: 'https', name: 'Secure connection', status: 'warn', detail: 'People reach this server without HTTPS.'}, {id: 'audit', name: 'Audit log', status: 'fail', detail: 'The audit chain is broken at entry 4.'}];
  const owner = await mount(people[0]);
  const s = sec(owner.host, 'Readiness');
  assert.ok(s, 'an owner has the Readiness section');
  const row = (id: string) => s.querySelector(`tr[data-check="${id}"]`)!;
  assert.equal(text(row('runtime').querySelector('.ws-chip')), 'Ready');
  assert.equal(text(row('https').querySelector('.ws-chip')), 'Check');
  assert.equal(text(row('audit').querySelector('.ws-chip')), 'Needs attention');
  assert.ok(text(row('audit')).includes('The audit chain is broken at entry 4.'), 'the sentence is shown');
  assert.match(text(s.querySelector('[data-readiness-summary]')), /^1 thing needs attention, 1 to check\.$/);
  const before = rpc.filter(c => c.command === 'server.readiness').length;
  checks = [{id: 'runtime', name: 'Agent runtime', status: 'ok', detail: 'The runtime is running.'}];
  await click(byText(s, 'button', 'Check again')); await settle();
  assert.equal(rpc.filter(c => c.command === 'server.readiness').length, before + 1, 'Check again asks the server again');
  assert.equal(s.querySelectorAll('tr[data-check]').length, 1, 'the new answer replaces the old one');
  assert.equal(text(s.querySelector('[data-readiness-summary]')), 'Everything checked is ready.');
  await owner.unmount();
  await neverSees('Readiness', c => c === 'server.readiness');
});

// Spec: MUS-SPEC-13-1260B (docs/spec/clauses/13-muster-server.md#mus-spec-13-1260b)
await check('API tokens: listed without values, a new one is shown once, revoke asks first; members never see the section', async () => {
  tokens = [{id: 't-a', userId: 'u1', name: 'nightly-report', prefix: 'mst_AbCdEfGh', createdAt: past, expiresAt: future, lastUsedAt: past, revokedAt: null},
    {id: 't-b', userId: 'u2', name: 'old-bot', prefix: 'mst_ZzYyXxWw', createdAt: past, expiresAt: future, lastUsedAt: null, revokedAt: past},
    {id: 't-c', userId: 'u2', name: 'lapsed', prefix: 'mst_QqRrSsTt', createdAt: past, expiresAt: past, lastUsedAt: null, revokedAt: null}];
  const owner = await mount(people[0]);
  const s = () => sec(owner.host, 'API tokens');
  assert.ok(s(), 'an owner has the API tokens section');
  assert.deepEqual(rpc.find(c => c.command === 'server.tokens.list')?.input, {all: true}, 'an administrator lists everyone’s tokens');
  const row = (name: string) => [...s().querySelectorAll('tr')].find(r => text(r).includes(name))!;
  assert.equal(text(row('nightly-report').querySelector('.ws-chip')), 'active');
  assert.equal(text(row('old-bot').querySelector('.ws-chip')), 'revoked');
  assert.equal(text(row('lapsed').querySelector('.ws-chip')), 'expired');
  assert.ok(text(row('old-bot')).includes('@mel'), 'the person is named');
  assert.ok(text(row('nightly-report')).includes('mst_AbCdEfGh…'), 'only the first characters are shown');
  assert.equal(byText(row('old-bot'), 'button', 'Revoke'), undefined, 'a revoked token offers no action');
  // create: shown once
  const create = () => byText(s(), 'button', 'Create token') as HTMLButtonElement;
  assert.equal(create().disabled, true, 'a token needs a name first');
  await typeInto(s().querySelector('input[aria-label="Token name"]'), 'ci-bot');
  await click(create()); await settle();
  assert.deepEqual(rpc.find(c => c.command === 'server.tokens.create')?.input, {name: 'ci-bot', ttl: '90d'});
  const shown = s().querySelector('[data-token-credential]')!;
  assert.ok(shown && text(shown).includes(API_TOKEN), 'the new token is shown');
  assert.match(text(shown), /shown once/i); assert.match(text(shown), /cannot be shown again/i);
  await click(byText(shown, 'button', 'Copy token'));
  assert.deepEqual(clipboard, [API_TOKEN]);
  assert.equal(text(row('ci-bot')).includes(API_TOKEN), false, 'the list row never carries the value');
  await click(byText(s(), 'button', 'I have saved it'));
  assert.equal(text(owner.host).includes(API_TOKEN), false, 'once dismissed the token is gone from the page');
  assert.equal(logged.some(l => l.includes(API_TOKEN)), false, 'the token is never logged');
  // revoke asks first
  await click(byText(row('nightly-report'), 'button', 'Revoke'));
  const ask = s().querySelector('[aria-label="Revoke nightly-report"]')!;
  assert.ok(ask, 'a question appears');
  assert.equal(rpc.some(c => c.command === 'server.tokens.revoke'), false, 'nothing is revoked yet');
  await click(byText(ask, 'button', 'Cancel'));
  assert.equal(s().querySelector('[aria-label="Revoke nightly-report"]'), null);
  assert.equal(rpc.some(c => c.command === 'server.tokens.revoke'), false, 'Cancel changes nothing');
  await click(byText(row('nightly-report'), 'button', 'Revoke'));
  await click(byText(s().querySelector('[aria-label="Revoke nightly-report"]')!, 'button', 'Confirm revoke')); await settle();
  assert.deepEqual(rpc.find(c => c.command === 'server.tokens.revoke')?.input, {id: 't-a'});
  assert.equal(text(row('nightly-report').querySelector('.ws-chip')), 'revoked');
  await owner.unmount();
  const again = await mount(people[0]);
  assert.equal(text(again.host).includes(API_TOKEN), false, 'a reload does not show it');
  await again.unmount();
  await neverSees('API tokens', c => c.startsWith('server.tokens.'));
});

// Spec: MUS-SPEC-13-1260C (docs/spec/clauses/13-muster-server.md#mus-spec-13-1260c)
await check('Tool rules: mode, rules and defaults are shown; dry run saves at once; a refused list shows the reason and changes nothing', async () => {
  const owner = await mount(people[0]);
  const s = () => sec(owner.host, 'Tool rules');
  assert.ok(s(), 'an owner has the Tool rules section');
  assert.ok(text(s().querySelector('.ws-chip')).includes('Enforcing'));
  assert.ok(text(s()).includes('Refuse pay'), 'the owner’s rule is read in plain words');
  assert.ok(text(s()).includes('Nobody pays unattended.'));
  assert.equal(s().querySelectorAll('[data-default]').length, 2, 'both built-in rules are listed');
  // dry run saves at once
  await flip(s().querySelector('input[aria-label="Dry run"]'), true); await settle();
  assert.deepEqual(rpc.filter(c => c.command === 'server.policy.set').map(c => c.input), [{mode: 'dry-run'}], 'dry run sends only the mode');
  assert.ok(text(s().querySelector('.ws-chip')).includes('Dry run'));
  await flip(s().querySelector('input[aria-label="Dry run"]'), false); await settle();
  assert.deepEqual(rpc.filter(c => c.command === 'server.policy.set').map(c => c.input).at(-1), {mode: 'enforce'});
  // a list the server refuses
  const editor = () => s().querySelector('textarea[aria-label="Rules (JSON)"]') as HTMLTextAreaElement;
  const shownRules = () => [...s().querySelectorAll('[data-rule]')].map(li => text(li));
  const before = shownRules();
  const saveCalls = () => rpc.filter(c => c.command === 'server.policy.set' && c.input.rules !== undefined).length;
  assert.equal((byText(s(), 'button', 'Save rules') as HTMLButtonElement).disabled, true, 'nothing to save until the text changes');
  await typeInto(editor(), 'not json');
  await click(byText(s(), 'button', 'Save rules'));
  assert.match(text(s().querySelector('[role="alert"]')), /not valid JSON/);
  assert.equal(saveCalls(), 0, 'text that is not JSON never reaches the server');
  await typeInto(editor(), JSON.stringify([{effect: 'maybe', action: 'pay'}]));
  await click(byText(s(), 'button', 'Save rules')); await settle();
  assert.equal(saveCalls(), 1);
  assert.equal(text(s().querySelector('[role="alert"]')), 'Rule 1: effect must be forbid or permit.', 'the server’s reason is shown');
  assert.deepEqual(shownRules(), before, 'the rules shown are unchanged');
  assert.ok(editor().value.includes('maybe'), 'the draft stays so it can be fixed');
  // a valid list
  await typeInto(editor(), JSON.stringify([{id: 'no-send', effect: 'forbid', action: 'send'}]));
  await click(byText(s(), 'button', 'Save rules')); await settle();
  assert.equal(s().querySelector('[role="alert"]'), null, 'the refusal is cleared');
  assert.equal(shownRules().length, 1);
  assert.ok(shownRules()[0]!.includes('no-send') && shownRules()[0]!.includes('Refuse send'), 'the new list replaces the old');
  await owner.unmount();
  await neverSees('Tool rules', c => c.startsWith('server.policy.'));
});

// Spec: MUS-SPEC-13-1260D (docs/spec/clauses/13-muster-server.md#mus-spec-13-1260d)
await check('Backups section: administrators see backup status and controls worded for the server; members never see it', async () => {
  const owner = await mount(people[0]);
  const s = () => sec(owner.host, 'Backups');
  assert.ok(s(), 'an owner has the Backups section');
  assert.ok(runtimeCalls.some(c => c.command === 'backups.status'));
  assert.ok(byText(s(), 'button', 'Back up now'), 'the controls are the storage page’s');
  assert.ok(s().querySelector('input[aria-label="Back up automatically"]'));
  assert.match(text(s()), /server’s tasks, agents, chats and settings/);
  assert.match(text(s()), /muster-server backup/, 'a note says the server database is backed up with the server command');
  assert.equal(/Quit and reopen|your data/i.test(text(s())), false, 'no desktop wording');
  await click(byText(s(), 'button', 'Restore'));
  assert.ok(text(s()).includes('Restore when the server next starts?'), 'restoring is worded for a server');
  await click(byText(s(), 'button', 'Cancel'));
  assert.equal(runtimeCalls.some(c => c.command === 'backups.restore'), false, 'Cancel restores nothing');
  await flip(s().querySelector('input[aria-label="Back up automatically"]'), false); await settle();
  assert.deepEqual(runtimeCalls.find(c => c.command === 'backups.settings.set')?.input, {enabled: false}, 'the switch changes the real setting');
  await owner.unmount();
  backups = {...backups, pendingRestore: {id: 'b1', createdAt: past}};
  const pending = await mount(people[0]);
  assert.match(text(sec(pending.host, 'Backups')), /will replace the server’s data when the server starts next/);
  backups = {...backups, pendingRestore: null};
  await pending.unmount();
  await neverSees('Backups', c => c.startsWith('backups.'));
});

// Spec: MUS-SPEC-13-1260E (docs/spec/clauses/13-muster-server.md#mus-spec-13-1260e)
await check('Jump list: Readiness, API tokens, Tool rules and Backups each have a link that points at a real section', async () => {
  const owner = await mount(people[0]);
  const nav = owner.host.querySelector('nav[aria-label="Server sections"]')!;
  const links = [...nav.querySelectorAll('a')];
  for (const label of SECTIONS) {
    const a = links.find(l => text(l) === label);
    assert.ok(a, `${label} has a link`);
    const target = owner.host.querySelector(`#${a!.getAttribute('href')!.slice(1)}`);
    assert.ok(target, `${label} points at a section that exists`);
    assert.equal(target!.getAttribute('aria-label'), label, `${label} lands on its own section`);
  }
  await owner.unmount();
});

// Spec: MUS-SPEC-13-1260F (docs/spec/clauses/13-muster-server.md#mus-spec-13-1260f)
await check('New admin sections use plain words: no engine name and no Runs destination', async () => {
  const owner = await mount(people[0]);
  const all = SECTIONS.map(l => text(sec(owner.host, l))).join(' ');
  assert.ok(all.length > 200);
  assert.equal(/agensh|engine|orchestrat/i.test(all), false, 'no engine wording');
  const labels = [...owner.host.querySelectorAll('nav a, button')].map(e => text(e));
  assert.equal(labels.some(l => /^runs?$/i.test(l)), false, 'no Runs destination');
  await owner.unmount();
});

console.log('server-admin-ui-1258: ok');
process.exit(0);

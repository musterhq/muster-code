// Settings › Server, the administrator's console (13-1252, 13-1253): the Workers panel, the jump list, "Add a person" and the Memory link.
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

const TOKEN = 'mw_SecretCredentialValue0123456789abcdef';
const people = [
  {id: 'u1', username: 'olivia', displayName: 'Olivia Owner', role: 'owner', status: 'active', activeSessions: 1, projects: [], lastLoginAt: null},
  {id: 'u2', username: 'mel', displayName: 'Mel Member', role: 'member', status: 'active', activeSessions: 0, projects: [], lastLoginAt: null},
  {id: 'u3', username: 'vic', displayName: 'Vic Viewer', role: 'viewer', status: 'active', activeSessions: 0, projects: [], lastLoginAt: null},
];
const projects = [{id: 'p-fin', name: 'Finance', role: 'owner', canManage: true, permissions: {invite: true}, members: [], invites: []}, {id: 'p-code', name: 'Coding', role: 'owner', canManage: true, permissions: {invite: true}, members: [], invites: []}];
const future = new Date(Date.now() + 20 * 86_400_000).toISOString(), past = new Date(Date.now() - 86_400_000).toISOString();
const base = {createdBy: 'u1', serviceUserId: 'w', serviceUsername: 'worker-x', capabilities: ['dispatch'], prefix: 'mw_Secret12', synthetic: false, createdAt: past};
let workers: any[] = [];
let storage = true;
let me: any = people[0];
const rpc: Array<{command: string; input: any}> = [];
const worker = (over: object) => ({...base, id: `id-${Math.random().toString(16).slice(2, 10)}`, status: 'active', projectIds: ['p-fin'], maxActive: 2, expiresAt: future, revokedAt: null, lastSeen: null, ...over});
(window as any).muster = {host: 'web', subscribe: () => () => {}, async invoke() { return undefined; }};
(window as any).musterServer = {ready: Promise.resolve(), info: () => ({user: me, server: {version: '0.2.10', name: 'Muster Server'}}), signOut: async () => {},
  async invoke(command: string, input: any = {}) {
    rpc.push({command, input});
    if (command.startsWith('server.workers.')) {
      if (me.role !== 'owner' && me.role !== 'admin') throw new Error('Only owners and admins can manage workers.');
      if (!storage) { const e: any = new Error('Workers need PostgreSQL task storage.'); e.code = 'unsupported'; throw e; }
      if (command === 'server.workers.list') return workers.map(w => ({...w}));
      if (command === 'server.workers.create') { const made = worker({name: input.name, projectIds: input.projectIds, maxActive: input.maxActive}); workers.push(made); return {token: TOKEN, worker: made}; }
      const target = workers.find(w => w.id === input.id)!;
      if (command === 'server.workers.pause') target.status = 'paused';
      if (command === 'server.workers.resume') target.status = 'active';
      if (command === 'server.workers.revoke') target.revokedAt = new Date().toISOString();
      return {...target};
    }
    if (command === 'server.projects.mine') return projects;
    if (command === 'server.me') return {user: me, via: 'session'};
    if (command === 'server.users.list') return people;
    if (command === 'server.invites.list') return [];
    if (command === 'server.access.list') return {projects: projects.map(p => ({id: p.id, name: p.name})), access: []};
    if (command === 'server.cost') return {lines: [], totals: {key: 'total', label: 'Total', turns: 0, inputTokens: 0, outputTokens: 0, costUsd: 0, unpricedTurns: 0}, ledger: {ok: true, entries: 0}};
    if (command === 'server.sessions.list') return [];
    if (command === 'server.connectors.list' || command === 'server.connectors.types') return [];
    if (command === 'server.agents.list') return {invites: [], agents: []};
    if (command === 'server.memory.get') return {engine: 'auto', locked: false};
    if (command === 'server.mcp.status') return {enabled: false, canManage: true};
    return {ok: true};
  }};
const {ServerSettings} = await import('../src/renderer/components/settings/ServerSettings');
const store = await import('../src/renderer/store');
const mount = async (as: any) => {
  me = as; rpc.length = 0;
  const host = document.getElementById('root')!;
  const root = createRoot(host);
  await act(async () => { root.render(<ServerSettings/>); });
  await settle(120);
  return {host, unmount: async () => { await act(async () => root.unmount()); }};
};
const workerRow = (host: Element, name: string) => [...host.querySelectorAll('section[aria-label="Workers"] tr')].find(r => text(r).includes(name));

// Spec: MUS-SPEC-13-1252A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1252a)
await check('Workers panel: an administrator sees every worker with its true state; members and viewers never see it', async () => {
  workers = [worker({name: 'live-worker', projectIds: ['p-fin', 'p-code'], lastSeen: past}), worker({name: 'paused-worker', status: 'paused'}),
    worker({name: 'revoked-worker', status: 'active', revokedAt: past}), worker({name: 'old-worker', expiresAt: past})];
  const owner = await mount(people[0]);
  const section = owner.host.querySelector('section[aria-label="Workers"]')!;
  assert.ok(section, 'the Workers section exists for an owner');
  assert.ok(byText(section, 'h3', 'Workers'));
  const state = (name: string) => text(workerRow(owner.host, name)!.querySelector('.ws-chip'));
  assert.equal(state('live-worker'), 'active');
  assert.equal(state('paused-worker'), 'paused');
  assert.equal(state('revoked-worker'), 'revoked', 'a revoked worker is never shown as active, whatever status the list carries');
  assert.equal(state('old-worker'), 'expired');
  const cells = (name: string) => [...workerRow(owner.host, name)!.querySelectorAll('td')].map(td => text(td));
  assert.equal(cells('live-worker')[2], 'Finance, Coding', 'projects are shown by name');
  assert.equal(cells('live-worker')[3], '2', 'max active is shown');
  assert.equal(cells('paused-worker')[4], 'never', 'a worker that never called shows never');
  assert.equal(byText(workerRow(owner.host, 'revoked-worker')!, 'button', 'Revoke'), undefined, 'a revoked worker offers no further action');
  await owner.unmount();
  for (const person of [people[1], people[2]]) {
    const other = await mount(person);
    assert.equal(other.host.querySelector('section[aria-label="Workers"]'), null, `${person.role} does not see Workers`);
    assert.equal(rpc.some(c => c.command.startsWith('server.workers.')), false, `${person.role}'s browser never asks for workers`);
    await other.unmount();
  }
});

// Spec: MUS-SPEC-13-1252B (docs/spec/clauses/13-muster-server.md#mus-spec-13-1252b)
await check('Workers panel: a new worker credential is shown once with a warning and a copy button, and never again', async () => {
  workers = [];
  const owner = await mount(people[0]);
  const section = () => owner.host.querySelector('section[aria-label="Workers"]')!;
  const create = () => byText(section(), 'button', 'Create worker') as HTMLButtonElement;
  assert.equal(create().disabled, true, 'a worker needs a name and a project first');
  await typeInto(section().querySelector('input[aria-label="Worker name"]'), 'finance-runner-1');
  await click(section().querySelector('input[aria-label="Project Finance"]'));
  await typeInto(section().querySelector('input[aria-label="Max active tickets"]'), '3');
  const expiry = section().querySelector('select[aria-label="Worker expiry"]') as HTMLSelectElement;
  assert.ok([...expiry.options].some(o => o.value === '30d'));
  await click(create()); await settle();
  assert.deepEqual(rpc.find(c => c.command === 'server.workers.create')?.input, {name: 'finance-runner-1', projectIds: ['p-fin'], ttl: '30d', maxActive: 3});
  const shown = section().querySelector('[data-worker-credential]')!;
  assert.ok(shown, 'the credential panel appears');
  assert.ok(text(shown).includes(TOKEN), 'the credential is shown');
  assert.match(text(shown), /shown once/i, 'the warning says it is shown once');
  assert.match(text(shown), /cannot be shown again|can’t be shown again/i);
  await click(byText(shown, 'button', 'Copy credential'));
  assert.deepEqual(clipboard, [TOKEN], 'the copy button copies the credential');
  const hint = section().querySelector('[data-worker-command]')!;
  assert.ok(hint, 'a command hint is shown');
  assert.match(text(hint), /muster-server worker run --server https?:\/\/\S+ --command /);
  assert.match(text(hint), /MUSTER_WORKER_TOKEN/);
  assert.equal(text(hint).includes(TOKEN), false, 'the command hint never embeds the credential');
  await click(byText(section(), 'button', 'I have saved it'));
  assert.equal(text(owner.host).includes(TOKEN), false, 'after it is dismissed the credential is gone');
  assert.equal(section().querySelector('[data-worker-credential]'), null);
  assert.ok(workerRow(owner.host, 'finance-runner-1'), 'the new worker is listed');
  assert.equal(text(workerRow(owner.host, 'finance-runner-1')!).includes('mw_Secret'), false, 'the list does not show a credential');
  assert.equal(logged.some(l => l.includes(TOKEN)), false, 'the credential is never logged');
  await owner.unmount();
  const again = await mount(people[0]);
  assert.equal(text(again.host).includes(TOKEN), false, 'a reload does not show it');
  await again.unmount();
});

// Spec: MUS-SPEC-13-1252C (docs/spec/clauses/13-muster-server.md#mus-spec-13-1252c)
await check('Workers panel: pause and resume act at once; revoke asks first and Cancel changes nothing', async () => {
  workers = [worker({name: 'runner-a'})];
  const id = workers[0].id;
  const owner = await mount(people[0]);
  const row = () => workerRow(owner.host, 'runner-a')!;
  await click(byText(row(), 'button', 'Pause')); await settle();
  assert.deepEqual(rpc.find(c => c.command === 'server.workers.pause')?.input, {id});
  assert.equal(text(row().querySelector('.ws-chip')), 'paused');
  await click(byText(row(), 'button', 'Resume')); await settle();
  assert.deepEqual(rpc.find(c => c.command === 'server.workers.resume')?.input, {id});
  assert.equal(text(row().querySelector('.ws-chip')), 'active');
  await click(byText(row(), 'button', 'Revoke'));
  assert.equal(rpc.some(c => c.command === 'server.workers.revoke'), false, 'Revoke only asks');
  assert.match(text(owner.host.querySelector('section[aria-label="Workers"]')), /Revoke runner-a\? It stops at once and its credential cannot be used again\./);
  await click(byText(owner.host.querySelector('section[aria-label="Workers"]')!, 'button', 'Cancel'));
  assert.equal(rpc.some(c => c.command === 'server.workers.revoke'), false, 'Cancel revokes nothing');
  await click(byText(row(), 'button', 'Revoke'));
  await click(byText(owner.host.querySelector('section[aria-label="Workers"]')!, 'button', 'Confirm revoke')); await settle();
  assert.deepEqual(rpc.find(c => c.command === 'server.workers.revoke')?.input, {id});
  assert.equal(text(row().querySelector('.ws-chip')), 'revoked');
  await owner.unmount();
});

// Spec: MUS-SPEC-13-1252D (docs/spec/clauses/13-muster-server.md#mus-spec-13-1252d)
await check('Workers panel: a server without PostgreSQL task storage says so plainly instead of showing an error', async () => {
  storage = false;
  const owner = await mount(people[0]);
  const section = owner.host.querySelector('section[aria-label="Workers"]')!;
  assert.ok(section, 'the section is still there');
  assert.match(text(section), /Workers run hosted tickets and need PostgreSQL task storage\. This server does not have it yet\./);
  assert.equal(section.querySelector('[role=alert]'), null, 'it is an explanation, not an error');
  assert.equal(byText(section, 'button', 'Create worker'), undefined, 'there is nothing to create');
  await owner.unmount();
  storage = true;
});

// Spec: MUS-SPEC-13-1253A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1253a)
await check('Server page: a jump list reaches every section; members do not get one', async () => {
  const owner = await mount(people[0]);
  const nav = owner.host.querySelector('nav[aria-label="Server sections"]')!;
  assert.ok(nav, 'an administrator has a jump list');
  const links = [...nav.querySelectorAll('a')].map(a => text(a));
  assert.deepEqual(links, ['Readiness', 'People', 'Invites', 'Project access', 'Workers', 'Remote agents', 'Usage', 'API tokens', 'Channels', 'Tool rules', 'Backups', 'Audit', 'Memory']);
  for (const a of nav.querySelectorAll('a')) {
    const id = a.getAttribute('href')!.slice(1);
    assert.ok(owner.host.querySelector(`#${id}`), `${text(a)} points at a section that exists`);
  }
  await owner.unmount();
  const member = await mount(people[1]);
  assert.equal(member.host.querySelector('nav[aria-label="Server sections"]'), null);
  await member.unmount();
});

// Spec: MUS-SPEC-13-1253B (docs/spec/clauses/13-muster-server.md#mus-spec-13-1253b)
await check('Server page: adding a person is an invite link, and no screen creates a password for someone else', async () => {
  const owner = await mount(people[0]);
  const section = owner.host.querySelector('section[aria-label="Invites"]')!;
  assert.ok(byText(section, 'h3', 'Add a person: create an invite link'));
  assert.ok(byText(section, 'button', 'Create link'));
  assert.equal([...owner.host.querySelectorAll('input[type=password]')].filter(i => !['Current password', 'New password'].includes(i.getAttribute('aria-label') ?? '')).length, 0, 'the only password fields are for your own password');
  assert.equal(byText(owner.host, 'button', 'Create user'), undefined);
  await owner.unmount();
});

// Spec: MUS-SPEC-13-1253C (docs/spec/clauses/13-muster-server.md#mus-spec-13-1253c)
await check('Server page: organisation memory has a Configure link to Settings › Memory', async () => {
  const owner = await mount(people[0]);
  const section = owner.host.querySelector('section[aria-label="Organisation memory"]')!;
  assert.ok(section, 'the section exists for an administrator');
  assert.match(text(section), /Hindsight/);
  const configure = byText(section, 'button', 'Configure…')!;
  assert.ok(configure);
  await click(configure);
  assert.equal(store.getState().screen, 'settings');
  assert.equal(store.getState().settingsSection, 'memory');
  await owner.unmount();
  const member = await mount(people[1]);
  assert.equal(member.host.querySelector('section[aria-label="Organisation memory"]'), null);
  await member.unmount();
});
console.log('server-admin-ui-1252: ok');
process.exit(0);

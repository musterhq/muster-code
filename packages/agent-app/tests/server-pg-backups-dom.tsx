// Settings › Server › PostgreSQL backups (13-1276): an administrator takes and lists backups and reads how to restore; an employee never sees it.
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
];
let me: any = people[0];
const rpc: Array<{command: string; input: any}> = [];
const SHA = 'ab12cd34ef56'.repeat(5).slice(0, 64);
const KEY_NOTE = 'secret-key-contents-that-must-never-be-shown';
const entry = (name: string, extra: object = {}) => ({name, createdAt: new Date(Date.now() - 3_600_000).toISOString(), bytes: 52_428, sha256: SHA, tables: 31, auditEntries: 12, verified: true, ...extra});
let status: any;
const fresh = () => ({directory: '/srv/muster/backups/postgres', running: false, lastRunAt: null, lastError: null, backups: [] as any[],
  keys: {included: false, saveSeparately: [
    {name: 'keys/secret.key', why: 'Decrypts stored secrets and signs both chains.', present: true},
    {name: 'keys/audit-chain.keyed-from', why: 'Where the signed audit chain starts.', present: true},
    {name: 'keys/receipt-chain.keyed-from', why: 'Where the signed receipt chain starts.', present: false}]},
  restore: {command: 'muster-server restore --from /srv/muster/backups/postgres/<backup name>', stopFirst: 'Stop the Muster Server, then point MUSTER_SERVER_DATABASE_URL at a new, empty PostgreSQL database. Restore refuses a database that already has tables.', restoreWith: ['keys/secret.key']}});
let runBehaviour: () => Promise<any> = async () => { throw new Error('unset'); };
let postgres = true;
const isAdmin = () => me.role === 'owner' || me.role === 'admin';
(window as any).muster = {host: 'web', subscribe: () => () => {}, async invoke(command: string) { if (command === 'backups.status') return {settings: {enabled: false, intervalHours: 24, keep: 7}, backups: [], nextAt: null, lastAt: null, lastError: null, running: false, pendingRestore: null, lastRestore: null}; return undefined; }};
(window as any).musterServer = {ready: Promise.resolve(), info: () => ({user: me, server: {version: '0.2.10', name: 'Muster Server'}}), signOut: async () => {},
  async invoke(command: string, input: any = {}) {
    rpc.push({command, input});
    if (command.startsWith('server.backup.pg.')) {
      if (!isAdmin()) throw new Error('Only owners and admins can manage database backups.');
      if (!postgres) throw new Error('PostgreSQL backups need a PostgreSQL server.');
      if (command === 'server.backup.pg.status') return JSON.parse(JSON.stringify(status));
      return runBehaviour();
    }
    if (command === 'server.readiness') return {ok: true, checkedAt: new Date().toISOString(), checks: []};
    if (command === 'server.tokens.list' || command.startsWith('server.workers.') || command === 'server.projects.mine' || command === 'server.invites.list' || command === 'server.sessions.list' || command === 'server.connectors.list' || command === 'server.connectors.types') return [];
    if (command === 'server.policy.get') return {status: 'ok', mode: 'enforce', rules: [], defaults: [], facts: [], actions: []};
    if (command === 'server.me') return {user: me, via: 'session'};
    if (command === 'server.users.list') return people;
    if (command === 'server.access.list') return {projects: [], access: []};
    if (command === 'server.cost') return {lines: [], totals: {key: 'total', label: 'Total', turns: 0, inputTokens: 0, outputTokens: 0, costUsd: 0, unpricedTurns: 0}, ledger: {ok: true, entries: 0}};
    if (command === 'server.agents.list') return {invites: [], agents: []};
    if (command === 'server.memory.get') return {engine: 'auto', locked: false};
    if (command === 'server.mcp.status') return {enabled: false, canManage: true};
    return {ok: true};
  }};
const {ServerSettings} = await import('../src/renderer/components/settings/ServerSettings');
const mount = async (as: any) => {
  me = as; rpc.length = 0;
  const host = document.getElementById('root')!;
  const root = createRoot(host);
  await act(async () => { root.render(<ServerSettings/>); });
  await settle(160);
  return {host, unmount: async () => { await act(async () => root.unmount()); }};
};
const sec = (host: Element) => host.querySelector('section[aria-label="PostgreSQL backups"]')!;

// Spec: MUS-SPEC-13-1276I (docs/spec/clauses/13-muster-server.md#mus-spec-13-1276i)
await check('PostgreSQL backups: an administrator sees the list and the last result, takes a backup now and sees it listed; an employee never sees the block', async () => {
  postgres = true; status = fresh(); status.backups = [entry('2026-12-22T09-00-00-000Z', {bytes: 2048})]; status.lastRunAt = status.backups[0].createdAt;
  const owner = await mount(people[0]);
  const s = sec(owner.host);
  assert.ok(s, 'an owner has the PostgreSQL backups block');
  assert.equal(rpc.filter(c => c.command === 'server.backup.pg.status').length, 1);
  assert.match(text(s.querySelector('tr[data-backup]')), /2\.0 KB/);
  assert.equal(text(s.querySelector('tr[data-backup] code')), `${SHA.slice(0, 12)}…`);
  assert.equal(s.querySelector('tr[data-backup] code')!.getAttribute('title'), SHA, 'the full checksum is in the tooltip');
  assert.equal(text(s.querySelector('tr[data-backup] .ws-chip')), 'Intact');
  assert.match(text(s), /Last backup/);
  // Back up now: one call, the new backup is listed, the result is said.
  runBehaviour = async () => { status.backups.unshift(entry('2026-12-23T10-00-00-000Z', {bytes: 4096, sha256: 'f'.repeat(64)})); status.lastRunAt = status.backups[0].createdAt; return {...status.backups[0], status: JSON.parse(JSON.stringify(status))}; };
  await click(byText(s, 'button', 'Back up now')); await settle();
  assert.equal(rpc.filter(c => c.command === 'server.backup.pg.run').length, 1);
  assert.equal(sec(owner.host).querySelectorAll('tr[data-backup]').length, 2);
  assert.match(text(sec(owner.host).querySelector('[role="status"]')), /^Backed up 4\.0 KB\. Checksum ffffffffffff…$/);
  await owner.unmount();
  const member = await mount(people[1]);
  assert.equal(sec(member.host), null, 'an employee does not see the block');
  assert.equal(rpc.some(c => c.command.startsWith('server.backup.pg.')), false, 'an employee’s browser never asks for it');
  await member.unmount();
});

// Spec: MUS-SPEC-13-1276J (docs/spec/clauses/13-muster-server.md#mus-spec-13-1276j)
await check('PostgreSQL backups: restore is a command, not a button; the note shows the exact command, what to stop and which key files to restore with it', async () => {
  postgres = true; status = fresh(); status.backups = [entry('b1')];
  const owner = await mount(people[0]);
  const s = sec(owner.host), note = s.querySelector('[data-pg-restore]')!;
  assert.ok(note, 'the restore note is shown');
  assert.match(text(note), /Restoring is a command, not a button/);
  assert.match(text(note), /Stop the Muster Server, then point MUSTER_SERVER_DATABASE_URL at a new, empty PostgreSQL database/);
  assert.equal(text(note.querySelector('p:last-child code')), 'muster-server restore --from /srv/muster/backups/postgres/<backup name>');
  const keys = [...note.querySelectorAll('li')].map(li => text(li));
  assert.equal(keys.length, 3);
  assert.ok(keys[0]!.startsWith('keys/secret.key —'), keys[0]);
  assert.ok(keys[2]!.includes('(not found on this server)'), 'a missing key file is said');
  assert.equal([...s.querySelectorAll('button')].some(b => /restore/i.test(text(b) + (b.getAttribute('aria-label') ?? ''))), false, 'there is no restore button');
  assert.equal(/\bagensh\b/i.test(text(s)), false, 'no engine name');
  assert.equal(text(s).includes(KEY_NOTE), false);
  await owner.unmount();
});

// Spec: MUS-SPEC-13-1276K (docs/spec/clauses/13-muster-server.md#mus-spec-13-1276k)
await check('PostgreSQL backups: a failed or refused backup says why and the list stays; a server without PostgreSQL shows no block; a damaged backup is flagged', async () => {
  postgres = true; status = fresh(); status.backups = [entry('bad', {verified: false})]; status.lastError = 'pg_dump failed: connection refused';
  runBehaviour = async () => { throw new Error('A backup is already running.'); };
  const owner = await mount(people[0]);
  const s = () => sec(owner.host);
  assert.equal(text(s().querySelector('tr[data-backup] .ws-chip')), 'Damaged');
  assert.match(text(s()), /The last attempt failed: pg_dump failed: connection refused/);
  await click(byText(s(), 'button', 'Back up now')); await settle();
  assert.equal(text(s().querySelector('[role="alert"]')), 'A backup is already running.');
  assert.equal(s().querySelectorAll('tr[data-backup]').length, 1, 'the list is still there');
  assert.equal(s().querySelector('button[disabled]'), null, 'the button is usable again');
  await owner.unmount();
  postgres = false;
  const sqlite = await mount(people[0]);
  assert.equal(sec(sqlite.host), null, 'a server without PostgreSQL has nothing to show');
  await sqlite.unmount();
});

console.log('server-pg-backups: ok');
process.exit(0);

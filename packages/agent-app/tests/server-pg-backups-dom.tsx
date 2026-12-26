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
// linkedom does not toggle a checkbox on a synthetic click; a browser does, and React reads the new state on click.
const flip = async (el: Element | null | undefined) => { const i = el as HTMLInputElement; assert.ok(i); i.checked = !i.checked; await act(async () => { i.dispatchEvent(new window.Event('click', {bubbles: true, cancelable: true})); await delay(30); }); };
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
const KEY_WARNING = 'Backups do not include the secret key or the two audit/receipt chain anchor files. Save them somewhere safe and separate.';
const fresh = () => ({directory: '/srv/muster/backups/postgres', running: false, lastRunAt: null, lastError: null, backups: [] as any[], keep: 14, pendingRestore: null as any,
  keys: {included: false, warning: KEY_WARNING, saveSeparately: [
    {name: 'keys/secret.key', why: 'Decrypts stored secrets and signs both chains.', present: true},
    {name: 'keys/audit-chain.keyed-from', why: 'Where the signed audit chain starts.', present: true},
    {name: 'keys/receipt-chain.keyed-from', why: 'Where the signed receipt chain starts.', present: false}]},
  restore: {command: 'muster-server restore --from /srv/muster/backups/postgres/<backup name>', stopFirst: 'Stop the Muster Server, then point MUSTER_SERVER_DATABASE_URL at a new, empty PostgreSQL database. Restore refuses a database that already has tables.', restoreWith: ['keys/secret.key']}});
const handlers: Record<string, (input: any) => any> = {};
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
      if (handlers[command]) return handlers[command](input);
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
await check('PostgreSQL backups: restore happens at the server; the note shows the exact command, what to stop and which key files to restore with it', async () => {
  postgres = true; status = fresh(); status.backups = [entry('b1')];
  const owner = await mount(people[0]);
  const s = sec(owner.host), note = s.querySelector('[data-pg-restore]')!;
  assert.ok(note, 'the restore note is shown');
  assert.match(text(note), /Restoring happens at the server, on purpose/);
  assert.match(text(note), /Stop the Muster Server, then point MUSTER_SERVER_DATABASE_URL at a new, empty PostgreSQL database/);
  assert.equal(text(note.querySelector('p:last-child code')), 'muster-server restore --from /srv/muster/backups/postgres/<backup name>');
  const keys = [...s.querySelectorAll('[data-pg-keys] li')].map(li => text(li));
  assert.equal(keys.length, 3);
  assert.ok(keys[0]!.startsWith('keys/secret.key —'), keys[0]);
  assert.ok(keys[2]!.includes('(not found on this server)'), 'a missing key file is said');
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
  assert.equal(byText(s(), 'button', 'Back up now')!.hasAttribute('disabled'), false, 'the button is usable again');
  await owner.unmount();
  postgres = false;
  const sqlite = await mount(people[0]);
  assert.equal(sec(sqlite.host), null, 'a server without PostgreSQL has nothing to show');
  await sqlite.unmount();
});

// Spec: MUS-SPEC-13-1283I (docs/spec/clauses/13-muster-server.md#mus-spec-13-1283i)
await check('PostgreSQL backups: the block always says key material is not included and names the files; a missing one is flagged', async () => {
  postgres = true; status = fresh(); status.backups = [];
  const owner = await mount(people[0]);
  const note = sec(owner.host).querySelector('[data-pg-keys]')!;
  assert.ok(note, 'the key note is shown even with no backup yet');
  assert.match(text(note), /Key material is not included in a backup\./);
  assert.match(text(note), /Backups do not include the secret key or the two audit\/receipt chain anchor files/);
  assert.match(text(note), /keys\/receipt-chain\.keyed-from \(not found on this server\)/);
  assert.equal(note.getAttribute('data-tone'), 'warn');
  assert.equal(/\bRuns\b/.test(text(sec(owner.host))), false, 'no "Runs" label');
  await owner.unmount();
});

// Spec: MUS-SPEC-13-1283J (docs/spec/clauses/13-muster-server.md#mus-spec-13-1283j)
await check('PostgreSQL backups: Restore asks first; cancelling changes nothing; confirming checks and marks the backup and shows the command with its name', async () => {
  postgres = true; status = fresh(); status.backups = [entry('2026-12-22T09-00-00-000Z')];
  handlers['server.backup.pg.restore.prepare'] = input => { status.pendingRestore = {name: input.name, requestedAt: new Date().toISOString(), requestedBy: 'u1', sha256: SHA}; return {pending: status.pendingRestore, status: JSON.parse(JSON.stringify(status))}; };
  handlers['server.backup.pg.restore.cancel'] = () => { status.pendingRestore = null; return {status: JSON.parse(JSON.stringify(status))}; };
  const owner = await mount(people[0]);
  const s = () => sec(owner.host);
  assert.equal(s().querySelector('[data-pg-restore-confirm]'), null, 'no dialog until asked');
  await click(byText(s(), 'tr[data-backup] button', 'Restore'));
  const dialog = s().querySelector('[role="alertdialog"]')!;
  assert.ok(dialog, 'a confirm dialog opens');
  assert.match(text(dialog), /This does not change the running server or its data/);
  assert.equal(rpc.some(c => c.command.includes('restore')), false, 'nothing is sent before the confirm');
  await click(byText(dialog, 'button', 'Cancel'));
  assert.equal(s().querySelector('[role="alertdialog"]'), null);
  assert.equal(rpc.some(c => c.command.includes('restore')), false, 'cancel sends nothing');
  await click(byText(s(), 'tr[data-backup] button', 'Restore'));
  await click(byText(s().querySelector('[role="alertdialog"]')!, 'button', 'Check and mark for restore')); await settle();
  assert.deepEqual(rpc.filter(c => c.command === 'server.backup.pg.restore.prepare').map(c => c.input), [{name: '2026-12-22T09-00-00-000Z'}]);
  assert.match(text(s().querySelector('[role="status"]')), /Checked and marked for restore\. The running server was not changed\./);
  const pending = s().querySelector('[data-pg-pending]')!;
  assert.ok(pending, 'the pending note is shown');
  assert.equal(text(pending.querySelector('code')), 'muster-server restore --from /srv/muster/backups/postgres/2026-12-22T09-00-00-000Z');
  assert.equal(text(s().querySelector('tr[data-backup] .ws-chip[data-tone="accent"]')), 'Marked for restore');
  await click(byText(pending, 'button', 'Clear the mark')); await settle();
  assert.equal(s().querySelector('[data-pg-pending]'), null);
  assert.equal(rpc.filter(c => c.command === 'server.backup.pg.restore.cancel').length, 1);
  await owner.unmount();
});

// Spec: MUS-SPEC-13-1283K (docs/spec/clauses/13-muster-server.md#mus-spec-13-1283k)
await check('PostgreSQL backups: a damaged or other-key backup has no usable Restore; a refused restore says why; an employee never sees the button', async () => {
  postgres = true; status = fresh();
  status.backups = [entry('b-good'), entry('b-damaged', {verified: false}), entry('b-other', {keyMatches: false})];
  handlers['server.backup.pg.restore.prepare'] = async () => { throw new Error('That backup was made under a different server secret key than this server holds.'); };
  const owner = await mount(people[0]);
  const s = () => sec(owner.host);
  const row = (n: string) => s().querySelector(`tr[data-backup="${n}"]`)!;
  assert.equal(row('b-damaged').querySelector('button')!.hasAttribute('disabled'), true, 'a damaged backup cannot be restored');
  assert.equal(row('b-other').querySelector('button')!.hasAttribute('disabled'), true, 'an other-key backup cannot be restored');
  assert.equal(text(row('b-other').querySelector('.ws-chip')), 'Other key');
  assert.equal(row('b-good').querySelector('button')!.hasAttribute('disabled'), false);
  await click(row('b-good').querySelector('button')); await click(byText(s().querySelector('[role="alertdialog"]')!, 'button', 'Check and mark for restore')); await settle();
  assert.match(text(s().querySelector('[role="alert"]')), /different server secret key/);
  assert.equal(s().querySelector('[data-pg-pending]'), null, 'nothing is marked');
  await owner.unmount();
  const member = await mount(people[1]);
  assert.equal(sec(member.host), null);
  assert.equal(rpc.some(c => c.command.includes('restore')), false, 'an employee’s browser never asks');
  await member.unmount();
});

// Spec: MUS-SPEC-13-1283L (docs/spec/clauses/13-muster-server.md#mus-spec-13-1283l)
await check('PostgreSQL backups: the number of backups to keep is shown and an administrator can change it; a refused value says why', async () => {
  postgres = true; status = fresh(); status.backups = [entry('b1')];
  handlers['server.backup.pg.settings'] = input => { if (input.keep > 365) throw new Error('Keep must be a whole number from 1 to 365.'); status.keep = input.keep; return {keep: input.keep, pruned: input.keep < 2 ? [{name: 'x'}] : [], status: JSON.parse(JSON.stringify(status))}; };
  const owner = await mount(people[0]);
  const s = () => sec(owner.host);
  const input = () => s().querySelector('input[aria-label="Backups to keep"]') as HTMLInputElement;
  assert.equal(input().value, '14');
  const save = () => byText(s(), 'button', 'Save')!;
  assert.equal(save().hasAttribute('disabled'), true, 'nothing to save yet');
  await typeInto(input(), '3'); await click(save()); await settle();
  assert.deepEqual(rpc.filter(c => c.command === 'server.backup.pg.settings').map(c => c.input), [{keep: 3}]);
  assert.match(text(s().querySelector('[role="status"]')), /^Keeping the newest 3\.$/);
  await typeInto(input(), '1'); await click(save()); await settle();
  assert.match(text(s().querySelector('[role="status"]')), /Keeping the newest 1\. Removed 1 older backup\./);
  await typeInto(input(), '999'); await click(save()); await settle();
  assert.match(text(s().querySelector('[role="alert"]')), /whole number from 1 to 365/);
  await owner.unmount();
});

// Spec: MUS-SPEC-13-1284I (docs/spec/clauses/13-muster-server.md#mus-spec-13-1284i)
await check('PostgreSQL backups: Automatic backups shows its state and next backup, an administrator turns it on with an interval, and a refused value says why', async () => {
  postgres = true; status = fresh(); status.backups = [entry('b1')];
  const next = new Date(Date.now() + 5 * 3_600_000).toISOString();
  status.schedule = {enabled: false, intervalHours: 24, atHour: null, source: 'off', nextRunAt: null, lastScheduledAt: null};
  handlers['server.backup.pg.settings'] = input => {
    const sch = input.schedule;
    if (sch.intervalHours > 168) throw new Error('Automatic backups run every 1 to 168 hours.');
    status.schedule = {...status.schedule, enabled: sch.enabled, intervalHours: sch.intervalHours, source: sch.enabled ? 'setting' : 'off', nextRunAt: sch.enabled ? next : null};
    return {keep: status.keep, pruned: [], schedule: status.schedule, status: JSON.parse(JSON.stringify(status))};
  };
  const owner = await mount(people[0]);
  const s = () => sec(owner.host), row = () => s().querySelector('[data-pg-schedule]')!;
  assert.match(text(row()), /Automatic backups\s*Off\./);
  assert.equal(/\bRuns?\b/.test(text(s())), false, 'no "Runs" wording in the hosted admin screen');
  const toggle = () => row().querySelector('input[aria-label="Automatic backups"]') as HTMLInputElement, hours = () => row().querySelector('input[aria-label="Hours between backups"]') as HTMLInputElement, save = () => byText(row(), 'button', 'Save schedule')!;
  assert.equal(toggle().checked, false); assert.equal(hours().value, '24');
  assert.equal(save().hasAttribute('disabled'), true, 'nothing to save yet');
  await flip(toggle()); await typeInto(hours(), '6'); await click(save()); await settle();
  assert.deepEqual(rpc.filter(c => c.command === 'server.backup.pg.settings').map(c => c.input), [{schedule: {enabled: true, intervalHours: 6, atHour: null}}]);
  assert.match(text(s().querySelector('[role="status"]')), /^Automatic backups are on, every 6 hours\.$/);
  assert.match(text(row()), /On: a backup is taken every 6 hours; the next is /);
  assert.equal(toggle().checked, true);
  await typeInto(hours(), '999'); await click(save()); await settle();
  assert.match(text(s().querySelector('[role="alert"]')), /1 to 168 hours/);
  // Turning it off again.
  await typeInto(hours(), '6'); await flip(toggle()); await click(save()); await settle();
  assert.match(text(row()), /Automatic backups\s*Off\./);
  // Turned on by the server's environment: says so.
  status.schedule = {enabled: true, intervalHours: 12, atHour: null, source: 'environment', nextRunAt: new Date(Date.now() - 1000).toISOString(), lastScheduledAt: null};
  await owner.unmount();
  const again = await mount(people[0]);
  assert.match(text(sec(again.host).querySelector('[data-pg-schedule]')), /every 12 hours; the next is due now\. Turned on in the server’s settings/);
  await again.unmount();
});

console.log('server-pg-backups: ok');
process.exit(0);

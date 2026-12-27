import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {setTimeout as delay} from 'node:timers/promises';
import {check} from './dom-check.ts';

const {parseHTML} = createRequire(import.meta.url)('linkedom');
const {window} = parseHTML('<html><body><div id="root"></div></body></html>');
Object.assign(globalThis, {window, document: window.document, HTMLElement: window.HTMLElement, Element: window.Element,
  CustomEvent: window.CustomEvent, Event: window.Event, localStorage: {getItem: () => null, setItem() {}, removeItem() {}},
  requestAnimationFrame: (cb: () => void) => setTimeout(cb, 0), cancelAnimationFrame: clearTimeout});
let role = 'member', engine = 'auto', account: string | null = null, locked = false;
const writes: unknown[] = [];
let configReads = 0;
window.muster = {host: 'web', subscribe: () => () => {}, async invoke(command: string) {
  if (command === 'memory.browse') return {records: [], status: {connection: 'local-only'}};
  if (command === 'memory.deletes.list') return {deletes: []};
  if (command === 'memory.offers') return {offers: []};
  if (command === 'settings.get') return {values: {}};
  if (command === 'memory.config.get') { configReads++; return {endpoint: '', autoRecall: true, autoRetain: 'never'}; }
}};
window.musterServer = {ready: Promise.resolve(), info: () => ({user: {role}}), async invoke(command: string, input: Record<string, unknown>) {
  if (command !== 'server.memory.get') writes.push([command, input]);
  if (command === 'server.memory.account') account = input.engine as string | null;
  if (command === 'server.memory.policy') { engine = String(input.engine); locked = Boolean(input.locked); }
  return {engine, locked, account, effective: locked ? engine : account ?? engine,
    workspaces:[{projectId:'one',name:'Finance',restriction:null,effective:'auto',canManage:role==='lead'}]};
}};
const {openAppSettings} = await import('../src/renderer/store');
openAppSettings('memory');
const {createRoot} = await import('react-dom/client');
const {PreferencesScreen} = await import('../src/renderer/components/PreferencesScreen');
const root = createRoot(document.getElementById('root')!);
const field = (label: string) => document.querySelector<HTMLSelectElement>(`[aria-label="${label}"]`);
async function until(ready: () => unknown, reason: string) {
  for (let i = 0; i < 100 && !ready(); i++) await delay(10);
  assert.ok(Boolean(ready()), reason);
}
async function choose(label: string, value: string) {
  const select = field(label)!;
  assert.ok(Array.from(select.options).some(option => option.value === value));
  Object.defineProperty(select, 'value', {configurable: true, get: () => value});
  select.dispatchEvent(new window.Event('change', {bubbles: true}));
  await delay(20);
}
const mine = 'Account memory engine', policy = 'Organisation memory engine';
const apply = () => Array.from(document.querySelectorAll('button')).find(b => b.textContent === 'Save policy')!.click();

// Spec: MUS-SPEC-11-117D (docs/spec/clauses/11-memory.md#mus-spec-11-117d)
await check('server memory settings respect account overrides and organisation locks', async () => {
  root.render(<PreferencesScreen key={role}/>);
  await until(() => field(mine), 'account engine in Memory settings');
  assert.equal(Boolean(field(policy)), false);
  assert.equal(configReads, 0, 'members do not load host credentials or controls');
  await choose(mine, 'local');
  assert.deepEqual(writes.pop(), ['server.memory.account', {engine: 'local'}]);
  await choose(mine, '');
  assert.deepEqual(writes.pop(), ['server.memory.account', {engine: null}]);
  const {MemoryScreen} = await import('../src/renderer/components/MemoryScreen');
  root.render(<MemoryScreen/>);
  await until(() => document.querySelector('[data-connection="local-only"]'), 'local memory is browsable');
  assert.equal(configReads, 0, 'opening Memory does not fetch server settings for a member');
  assert.doesNotMatch(document.body.textContent!, /unreachable|Recall and Reflect/);
  role = 'admin'; account = 'hindsight';
  root.render(<PreferencesScreen key={role}/>);
  await until(() => field(policy), 'organisation controls for administrators');
  await choose(policy, 'off');
  field('Enforce organisation memory policy')!.click();
  await delay(20);
  assert.equal(writes.length, 0, 'draft changes do not update the organisation');
  apply();
  await until(() => field(mine)?.hasAttribute('disabled'), 'account selection locked');
  assert.deepEqual(writes.pop(), ['server.memory.policy', {engine: 'off', locked: true}]);
  assert.match(document.body.textContent!, /Active: Off/);
  field('Enforce organisation memory policy')!.click();
  await delay(20);
  apply();
  await until(() => !field(mine)?.hasAttribute('disabled'), 'account choice available again');
  assert.match(document.body.textContent!, /Active: Remote engine/);
  assert.deepEqual(writes.pop(), ['server.memory.policy', {engine: 'off', locked: false}]);
});
// Spec: MUS-SPEC-11-1088C (docs/spec/clauses/11-memory.md#mus-spec-11-1088c)
await check('workspace controls follow server grants', async () => {
  role='member'; engine='auto'; account=null;
  root.render(<PreferencesScreen key={role}/>);
  await until(()=>document.body.textContent?.includes('Finance'),'assigned workspace');
  assert.ok(!field('Finance memory'));
  role='lead';
  root.render(<PreferencesScreen key={role}/>);
  await until(()=>field('Finance memory'),'lead restrictions');
  assert.deepEqual(Array.from(field('Finance memory')!.options,o=>o.value),['','local','off']);
  await choose('Finance memory','local');
  assert.deepEqual(writes.pop(),['server.memory.workspace',{projectId:'one',engine:'local'}]);
  root.unmount();
});
process.exit(0);

import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {setTimeout as delay} from 'node:timers/promises';
import {check} from './dom-check.ts';

const {parseHTML} = createRequire(import.meta.url)('linkedom');
const {window} = parseHTML('<html><body><div id="root"></div></body></html>');
Object.assign(globalThis, {window, document: window.document, HTMLElement: window.HTMLElement, Element: window.Element,
  CustomEvent: window.CustomEvent, Event: window.Event, localStorage: {getItem: () => null, setItem() {}, removeItem() {}},
  requestAnimationFrame: (cb: () => void) => setTimeout(cb, 0), cancelAnimationFrame: clearTimeout});
Object.assign(window.HTMLElement.prototype, {attachEvent() {}, detachEvent() {}});
let server = {id: 'calendar', name: 'Calendar', configKey: 'Calendar', url: 'https://calendar.invalid/mcp', transport: 'http',
  auth: {kind: 'bearer', stored: true}, args: [], env: {}, scope: 'user', loadedBy: [], health: {}, enabled: true};
let wait = Promise.withResolvers<void>();
const calls: string[] = [];
const url = 'https://issuer.invalid/authorize';
window.muster = {subscribe: () => () => {}, async invoke(command: string, input: any) {
  if (command === 'mcp.servers.detect') return [server];
  if (command === 'mcp.hooks.list') return [];
  if (command === 'link.open') { assert.deepEqual(input, {url}); calls.push(command); return; }
  if (!command.startsWith('mcp.')) return;
  assert.equal(input.id, server.id);
  calls.push(command);
  switch (command) {
    case 'mcp.servers.update': server = {...server, auth: {...input.auth, stored: false}}; return server;
    case 'mcp.oauth.start': return {url};
    case 'mcp.oauth.wait': await wait.promise; server = {...server, auth: {...server.auth, stored: true}}; return server;
    case 'mcp.oauth.cancel': wait.reject(new Error('Cancelled')); return;
    case 'mcp.servers.test': return {ok: true, stage: 'tools', latencyMs: 5};
    case 'mcp.revoke': server = {...server, enabled: false, auth: {...server.auth, stored: false}}; return {server, chats: [], stopped: []};
  }
}};
const {createRoot} = await import('react-dom/client');
const {McpServers} = await import('../src/renderer/components/McpServers');
const root = createRoot(document.getElementById('root')!);
const button = (text: string) => Array.from(document.querySelectorAll('button')).find(b => b.getAttribute('aria-label') === text || b.textContent === text);
async function until(ready: () => unknown, reason: string) {
  for (let i = 0; i < 100 && !ready(); i++) await delay(10);
  assert.ok(Boolean(ready()), reason);
}
async function click(text: string) {
  await until(() => button(text), text);
  button(text)!.click(); await delay(20);
}
const field = (label: string) => document.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
async function type(label: string, value: string) {
  const input = field(label);
  input.dispatchEvent(new window.Event('focusin', {bubbles: true}));
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value')!.set!.call(input, value);
  input.dispatchEvent(new window.Event('input', {bubbles: true}));
  input.dispatchEvent(new window.Event('keyup', {bubbles: true}));
  await delay(20);
}

// Spec: MUS-SPEC-14-117D (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-117d)
await check('HTTP MCP settings open sign-in and let the user cancel, retry and revoke', async () => {
  root.render(<McpServers/>);
  await click('Edit Calendar');
  const auth = document.querySelector('form select')!;
  assert.ok(Boolean(auth.querySelector('option[value="oauth"]')), 'HTTP offers OAuth');
  Object.defineProperty(auth, 'value', {configurable: true, get: () => 'oauth'});
  auth.dispatchEvent(new window.Event('change', {bubbles: true}));
  await delay(20);
  assert.equal(Boolean(document.querySelector('input[type="password"]')), false);
  await type('OAuth client ID', 'public-id');
  await type('OAuth issuer', 'https://issuer.invalid');
  document.querySelector('form')!.dispatchEvent(new window.Event('submit', {bubbles: true, cancelable: true}));
  await until(() => calls.includes('mcp.oauth.wait'), 'sign-in starts after save');
  assert.deepEqual(server.auth, {kind: 'oauth', clientId: 'public-id', issuer: 'https://issuer.invalid', stored: false});
  assert.deepEqual(calls, ['mcp.servers.update', 'mcp.oauth.start', 'link.open', 'mcp.oauth.wait']);
  await click('Cancel sign-in');
  assert.equal(calls.at(-1), 'mcp.oauth.cancel');
  assert.equal(Boolean(document.querySelector('[role="alert"]')), false);
  wait = Promise.withResolvers<void>();
  await click('Sign in');
  await until(() => calls.filter(c => c === 'mcp.oauth.wait').length === 2, 'second browser wait');
  wait.resolve();
  await until(() => calls.includes('mcp.servers.test') && document.body.textContent?.includes('Signed in'), 'connected and tested');
  await click('Edit Calendar');
  assert.equal(field('OAuth client ID').value, 'public-id');
  assert.equal(field('OAuth issuer').value, 'https://issuer.invalid');
  await click('Cancel');
  await click('Revoke Calendar');
  await click('Revoke');
  await until(() => button('Enable Calendar'), 'revoked server is disabled');
  assert.equal(calls.at(-1), 'mcp.revoke');
  assert.doesNotMatch(document.body.textContent!, /Signed in/);
  await click('Add server');
  assert.equal(Boolean(document.querySelector('option[value="oauth"]')), false, 'no OAuth over stdio');
  window.muster.host = 'web';
  await click('Streamable HTTP');
  assert.equal(Boolean(document.querySelector('option[value="oauth"]')), false, 'loopback sign-in needs desktop');
  root.unmount();
});
process.exit(0);

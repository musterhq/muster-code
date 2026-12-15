import React from 'react';
import {createRoot} from 'react-dom/client';
import {check as domCheck} from './dom-check.ts';
import {applyThemeTokens, MUSTER_DARK, MUSTER_LIGHT} from '../src/shared/theme';
import '../src/renderer/styles.css';

/** #920: the composer's Fast control drawn with the app's real stylesheet in real Chrome. `state` picks what the account says:
 *  `on` (Fast chosen, credits cover it), `paused` (chosen, no credits), `off` (not chosen). `w` is the composer's width. */
const params = new URLSearchParams(location.search);
const capture = params.get('mode') === 'capture';
const state = params.get('state') ?? 'on';
const width = Number(params.get('w') ?? 0);
const html = document.documentElement;
html.dataset.theme = params.get('theme') ?? 'light';
applyThemeTokens(html, html.dataset.theme === 'dark' ? MUSTER_DARK : MUSTER_LIGHT);
const FAST = {tier: 'priority', label: 'Fast', speed: '1.5x', extraUsage: true};
const folder = {id: 'demo', name: 'Studio', path: '/fixture/studio'};
const chat = {title: 'Review the browser flow', id: 'chat-0', folderId: folder.id, status: 'completed', pinned: false, updatedAt: new Date().toISOString(), archived: false, draft: '', model: 'gpt-5.5', mode: 'agent', providerId: 'codex-a'};
if (state !== 'off') try { window.localStorage.setItem('muster.composer.fast.v1', JSON.stringify({[chat.id]: true})); } catch { /* the fixture still renders */ }
const NO_CREDITS = {request: false, status: 'insufficient', reason: 'The account has no credits for Fast. This message uses standard speed.'};
const AVAILABLE = {request: true, status: 'available', reason: 'Fast (1.5x speed) can use more of your credits than standard speed.'};
const models = [
  {id: 'gpt-5.5', name: 'GPT-5.5', efforts: ['low', 'medium', 'high', 'xhigh'], defaultEffort: 'medium', fast: FAST},
  {id: 'gpt-5.4', name: 'GPT-5.4', efforts: ['low', 'medium', 'high'], defaultEffort: 'medium', fast: FAST},
  {id: 'gpt-5.4-mini', name: 'GPT-5.4 mini', efforts: ['low', 'medium', 'high'], defaultEffort: 'medium'},
  {id: 'gpt-5.3-codex', name: 'GPT-5.3 Codex', efforts: ['low', 'medium', 'high'], defaultEffort: 'medium'},
];
window.muster = {
  subscribe: () => () => {},
  invoke: (async (command: string, input: any) => {
    switch (command) {
      case 'app.snapshot': return {version: 1, chats: [chat], folders: [folder], projects: [], activeChatId: chat.id};
      case 'chat.timeline': return {items: [], revision: 0};
      case 'chat.defaults': return {providerId: 'codex-a', model: 'gpt-5.5', source: 'runtime'};
      case 'chat.contextTelemetry': return {usedTokens: 42000, windowTokens: 200000, source: 'provider', compacted: false, updatedAt: null};
      case 'chat.fastStatus': return {enabled: state !== 'off', defaultOn: false, supported: true, tier: FAST, decision: state === 'paused' ? NO_CREDITS : AVAILABLE,
        credits: state === 'paused' ? {kind: 'none'} : {kind: 'balance', balance: '$8.40'}, accountType: 'chatgpt', checkedAt: new Date().toISOString()};
      case 'chat.setFast': return undefined;
      case 'providers.list': return [{id: 'codex-a', name: 'Codex', available: true, bindingId: 'acct-a', models}];
      case 'settings.get': return {values: {}};
      case 'artifacts.sideChat.list': return {sideChats: []};
      case 'checkout.leases': return {leases: []};
      case 'processes.list': case 'processes.attach': return {sessions: []};
      case 'files.list': return [];
      case 'files.search': return {entries: [], truncated: false};
      case 'plugins.list': case 'plugins.inventory': case 'skills.list': return [];
    }
  }) as typeof window.muster.invoke,
};

const frame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
async function settle() { await frame(); await frame(); }
async function atRest() { await settle(); await Promise.all(document.getAnimations().map(animation => animation.finished.catch(() => undefined))); await settle(); }
const until = async (ok: () => unknown, what: string) => { for (let i = 0; i < 300 && !ok(); i++) await new Promise(resolve => setTimeout(resolve, 20)); if (!ok()) throw new Error(what); };
function el(selector: string) { const node = document.querySelector<HTMLElement>(selector); if (!node) throw new Error(`Missing ${selector}`); return node; }
function expect(ok: unknown, message: string) { if (!ok) throw new Error(message); }
const failures: {name: string; error: string}[] = [];
const check = async (name: string, body: () => unknown | Promise<unknown>) => { await domCheck(name, body).catch(error => { failures.push({name, error: String(error?.message ?? error)}); }); };

async function run() {
  const store = await import('../src/renderer/store');
  const {Composer} = await import('../src/renderer/components/Composer');
  await store.boot();
  await store.selectChat(chat.id);
  function Page() {
    return <div className="app" style={{display: 'flex', height: '100vh'}}>
      <main className="center" style={{display: 'flex', flexDirection: 'column', justifyContent: 'flex-end', flex: 1, minWidth: 0}}>
        <div style={{width: width || 760, margin: '0 auto', maxWidth: '100%'}}><Composer chat={store.activeChat() ?? (chat as any)} /></div>
      </main>
    </div>;
  }
  createRoot(document.getElementById('root')!).render(<Page />);
  await until(() => document.querySelector('[data-testid="composer-model"]'), 'the composer did not render');
  await settle();
  if (state !== 'off') await until(() => document.querySelector('[data-testid="composer-fast-label"]') || width && width <= 460, 'the model button did not show Fast');
  const shot = params.get('shot');
  const openPicker = async () => { el('[data-testid="composer-model"]').click(); await until(() => document.querySelector('[data-testid="model-picker-fast"]'), 'the picker did not show the Fast row'); await atRest(); };
  if (capture) {
    if (shot === 'picker') await openPicker();
    if (shot === 'status') { el('[data-testid="composer-input"]').focus(); const {ComposerInfoCard} = await import('../src/renderer/components/ComposerInfoCard'); createRoot(document.getElementById('root')!).render(<div className="app" style={{padding: 24, width: 420}}><ComposerInfoCard view="status" chat={chat as any} modelName="GPT-5.5" accessLabel="Full access" plugins={[]} onClose={() => {}} /></div>); await until(() => document.querySelector('[data-testid="status-credits"]'), 'no credits row'); }
    await atRest();
    (globalThis as any).testResult = {ok: true, capture: shot};
    return;
  }

  // Spec: MUS-SPEC-01-920A (docs/spec/clauses/01-chat-and-composer.md#mus-spec-01-920a)
  await check('the Fast row and the model button fit the composer in the real stylesheet', async () => {
    const toolbar = el('.composer-options');
    expect(toolbar.scrollWidth <= toolbar.clientWidth + 1, `the toolbar overflows sideways (${toolbar.scrollWidth} > ${toolbar.clientWidth})`);
    const label = document.querySelector<HTMLElement>('[data-testid="composer-fast-label"]');
    const trigger = el('[data-testid="composer-model"]');
    for (const attribute of ['aria-label', 'title']) {
      const value = trigger.getAttribute(attribute) ?? '';
      expect(state === 'off' ? !value.includes('Fast') : value.endsWith(state === 'paused' ? 'Fast paused' : 'Fast'), `Missing speed state in ${attribute}: ${value}`);
    }
    const narrow = width > 0 && width <= 460;
    if (state === 'off') expect(!label, 'a chat that did not choose Fast shows a Fast label');
    else if (narrow) expect(!label || getComputedStyle(label).display === 'none', 'the Fast label should give way at a narrow width, like the reasoning label');
    else {
      expect(label && label.getBoundingClientRect().width > 0, 'the model button does not show Fast');
      expect(label!.textContent === (state === 'paused' ? 'Fast paused' : 'Fast'), `the label says "${label!.textContent}"`);
      const effort = el('.composer-effort-label');
      expect(getComputedStyle(label!).color !== getComputedStyle(effort).color, 'Fast looks the same as the reasoning label');
      expect(label!.getBoundingClientRect().height <= parseFloat(getComputedStyle(label!).lineHeight || '20') + 2, 'the Fast label wraps');
      const button = el('[data-testid="composer-model"]').getBoundingClientRect(), box = label!.getBoundingClientRect();
      expect(box.left >= button.left && box.right <= button.right + 0.5, 'the Fast label spills out of the model button');
    }
    await openPicker();
    const popover = el('.composer-model-popover').getBoundingClientRect(), row = el('[data-testid="model-picker-fast"]');
    const rect = row.getBoundingClientRect();
    expect(rect.left >= popover.left - 0.5 && rect.right <= popover.right + 0.5 && rect.top >= popover.top - 0.5 && rect.bottom <= popover.bottom + 0.5, 'the Fast row is cut off by the picker');
    expect(popover.top >= 0 && popover.bottom <= innerHeight, `the picker leaves the window (top ${Math.round(popover.top)}, bottom ${Math.round(popover.bottom)}, window ${innerWidth}x${innerHeight})`);
    for (const node of row.querySelectorAll<HTMLElement>('p, span')) expect(node.scrollWidth <= node.clientWidth + 1 || getComputedStyle(node).display === 'inline', `${node.className} is clipped sideways`);
    const toggle = row.querySelector<HTMLElement>('[role="switch"]')!.getBoundingClientRect();
    expect(Math.round(toggle.width) === 32 && Math.round(toggle.height) === 18, `the switch is ${toggle.width}x${toggle.height}`);
    expect(row.querySelector('[role="switch"]')!.getAttribute('aria-checked') === String(state !== 'off'), 'the switch does not show the choice');
    const list = el('.model-picker-list').getBoundingClientRect();
    expect(list.height >= 96, `the model list is squeezed to ${Math.round(list.height)}px by the Fast and Reasoning rows (window ${innerWidth}x${innerHeight})`);
    const credits = el('[data-testid="model-picker-fast-credits"]').textContent ?? '';
    expect(state === 'paused' ? /none left/.test(credits) : /\$8\.40 left/.test(credits), `the credits line says "${credits}"`);
    const fallback = document.querySelector('[data-testid="model-picker-fast-fallback"]');
    expect(state === 'paused' ? /no credits/.test(fallback?.textContent ?? '') : !fallback, state === 'paused' ? 'no explanation of standard speed' : 'a fallback is shown while credits cover Fast');
  });
  (globalThis as any).testResult = failures.length ? {ok: false, failures} : {ok: true};
}
run().catch(error => { (globalThis as any).testResult = {ok: false, failures: [{name: 'run', error: String(error?.stack ?? error)}]}; });

/**
 * Browser page for the SIMULATED accessibility run (MUS-SPEC-13-1294): the real renderer components and the real styles.css in headless Chrome,
 * with a stubbed bridge (no server, no model). Driven from outside by tests/a11y-sim-1294-driver.mjs, which emulates forced colours, increased
 * contrast, reduced motion and zoom through the DevTools protocol and sends real mouse and key events. Nothing here is the packaged app.
 */
import React, {useEffect, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {installSweepFixture, snapshot, workspace} from './ui-sweep-fixture';
import '../src/renderer/styles.css';
import type {TimelineItem} from '../src/shared/protocol';
installSweepFixture();
// A running chat is what makes the live preview appear; the fixture's chats are finished.
const baseInvoke = window.muster.invoke.bind(window.muster);
const live = {...snapshot, activeChatId: 'c0', chats: snapshot.chats.map((chat: any, i: number) => i === 0 ? {...chat, status: 'running'} : chat)};
window.muster.invoke = (async (command: string, input: any) => command === 'app.snapshot' ? live : (baseInvoke as any)(command, input)) as typeof window.muster.invoke;

const {Sidebar} = await import('../src/renderer/components/Sidebar');
const {MemoryScreen} = await import('../src/renderer/components/MemoryScreen');
const {ProvidersScreen} = await import('../src/renderer/components/ProvidersScreen');
const {ProjectsScreen} = await import('../src/renderer/components/ProjectsScreen');
const {LedgerPage} = await import('../src/renderer/components/HubPages');
const {WorkingTail, Shimmer} = await import('../src/renderer/components/TurnStatus');
const {ToolGlyph} = await import('../src/renderer/components/ToolCard');
const {MessageBody} = await import('../src/renderer/components/MessageBody');
const {ComputerPip} = await import('../src/renderer/components/ComputerPip');
const ui = await import('../src/renderer/computerUse');
const {boot, openMemoryScreen, openProvidersTab, openProjectsScreen, getState} = await import('../src/renderer/store');
const {refreshWorkspace, openHub} = await import('../src/renderer/hubStore');
const {useStore} = await import('../src/renderer/useStore');
const {installResponsiveNav} = await import('../src/renderer/responsiveNav');
const {setNavHidden} = await import('../src/renderer/store');
await boot(); await refreshWorkspace();

const params = new URLSearchParams(location.search), scene = params.get('scene') ?? 'work';
document.documentElement.dataset.theme = params.get('theme') ?? 'light';
if (scene === 'memory') openMemoryScreen(undefined);
else if (scene === 'providers') openProvidersTab();
else if (scene === 'projects') openProjectsScreen();
else if (scene === 'ledger') openHub('ledger');

const PIXEL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const showFrame = () => ui.applyComputerEvent({type: 'computerFrame', frame: {chatId: 'c0', owner: '', profileId: 'personal', dataUrl: PIXEL, width: 16, height: 10, url: 'https://invoices.example.test/', title: 'Invoices', action: 'Opened Invoices', at: Date.now()}});
const tool: TimelineItem = {id: 't1', chatId: 'c0', kind: 'tool', createdAt: '', text: '', status: 'running', data: {type: 'commandExecution', command: 'npm test'}} as TimelineItem;
const STREAM = 'The invoice export is running. Each batch is matched to its purchase order, totals are compared with the ledger, and any difference is held for review before anything is posted. ';

function Work() {
  const [text, setText] = useState(STREAM);
  useEffect(() => { const t = setInterval(() => setText(x => x.length > 1200 ? STREAM : x + 'More matched lines arrive as the run continues. '), 400); return () => clearInterval(t); }, []);
  return <div className="chat"><div className="timeline-shell"><div className="timeline" style={{padding: 24}}>
    <h1 style={{fontSize: 20}}>Month-end invoices</h1>
    <p><ToolGlyph kind="command" running/> <span id="tool-line">Running npm test</span></p>
    <p id="tail"><WorkingTail items={[tool]}/></p>
    <p><Shimmer>Thinking</Shimmer></p>
    <div id="stream"><MessageBody text={text} animate/></div>
    <span className="pip-empty is-starting" id="skeleton" style={{position: 'relative', display: 'block', width: 160, height: 24}}><span className="pip-skeleton" aria-hidden="true"/></span>
    <p id="status-probes" style={{display: 'flex', gap: 12}}>{['live', 'stale', 'disconnected', 'failed'].map(state => <span key={state} style={{position: 'relative', width: 20, height: 20, display: 'inline-block', background: 'var(--bg-raised)'}}><span data-probe={state} className={`pip-card-status is-${state}`} style={{position: 'static', display: 'block'}}/></span>)}</p>
    <label>Reply <input id="reply" placeholder="Reply to the agent"/></label> <button type="button">Send</button> <button type="button">Stop</button>
  </div></div></div>;
}
/** A deliberately broken page: the checks must flag it, which proves they are not vacuous. */
function Control() {
  return <div className="chat" style={{padding: 24}}>
    <span id="control-clip" style={{display: 'block', width: 40, overflow: 'hidden', whiteSpace: 'nowrap'}}>This label is cut off with no ellipsis</span>
    <div id="control-wide" style={{width: 3000, height: 8, background: 'gray'}}/>
    <button type="button" id="control-noring" style={{outline: 'none', boxShadow: 'none'}}>No focus ring</button>
    <p style={{display: 'flex', gap: 8}}>{['live', 'failed'].map(state => <span key={state} data-probe={state} style={{display: 'block', width: 8, height: 8, borderRadius: '50%', background: 'rgb(0, 128, 0)'}}/>)}</p>
    <div id="control-fade" className="md-fade" style={{animation: 'md-fade-in 1s infinite'}}>streaming</div>
  </div>;
}
function Harness() {
  const state = useStore();
  useEffect(() => installResponsiveNav({navHidden: () => getState().navHidden, setNavHidden}), []);
  const body = scene === 'memory' ? <MemoryScreen/> : scene === 'providers' ? <ProvidersScreen/> : scene === 'projects' ? <ProjectsScreen onBack={() => {}} onStartChat={() => {}}/>
    : scene === 'ledger' ? <LedgerPage snapshot={workspace as any} nav={{onOpenTask() {}, onOpenAgent() {}, onOpenChat() {}}}/> : scene === 'control' ? <Control/> : <Work/>;
  return <div style={{display: 'flex', height: '100vh'}}>
    <aside hidden={state.navHidden} className="nav" style={{width: 260, flexShrink: 0}}><Sidebar/></aside>
    <main className="center" style={{flex: 1, minWidth: 0, position: 'relative', overflow: 'auto'}}>{body}</main>
    {scene === 'work' && <ComputerPip/>}
  </div>;
}
createRoot(document.getElementById('root')!).render(<Harness/>);
if (scene === 'work') { showFrame(); setInterval(showFrame, 2000); }

/** Measurements the driver asks for; each is a plain function of the live page, so what is measured is what is rendered. */
let uidCounter = 0;
(globalThis as any).__a11y = {
  navHidden: () => getState().navHidden,
  /** Page-level sideways scroll, and text that an element with overflow hidden cuts off without an ellipsis. */
  reflow() {
    const doc = document.documentElement, clipped: string[] = [];
    const visible = (el: Element) => { const r = el.getBoundingClientRect(), s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
    for (const el of document.querySelectorAll<HTMLElement>('body *')) {
      if (!visible(el) || el.closest('[aria-hidden="true"], svg, .pip-stack, .pip-pill')) continue;
      const s = getComputedStyle(el);
      if (!/hidden|clip/.test(s.overflowX + s.overflowY) || s.textOverflow === 'ellipsis' || s.webkitLineClamp !== 'none' && s.webkitLineClamp !== '') continue;
      const direct = [...el.childNodes].some(n => n.nodeType === 3 && (n.textContent ?? '').trim().length > 0);
      if (!direct) continue;
      if (el.scrollWidth > el.clientWidth + 1 && /hidden|clip/.test(s.overflowX)) clipped.push(`${el.tagName.toLowerCase()}.${String(el.className).slice(0, 40)} ${el.scrollWidth}>${el.clientWidth} "${(el.textContent ?? '').trim().slice(0, 30)}"`);
    }
    const main = document.querySelector<HTMLElement>('main.center');
    return {viewport: innerWidth, scrollWidth: doc.scrollWidth, sideways: doc.scrollWidth > innerWidth + 1, mainSideways: !!main && main.scrollWidth > main.clientWidth + 1, mainWidth: main?.clientWidth ?? 0, navShown: !!document.querySelector('aside.nav:not([hidden])'), clipped};
  },
  /** What shows the focus: the computed outline and shadow of whatever the real Tab key landed on. */
  focus() {
    const el = document.activeElement as HTMLElement | null;
    if (!el || el === document.body) return null;
    const s = getComputedStyle(el), r = el.getBoundingClientRect();
    const w = el as any; w.__a11yUid ??= ++uidCounter;
    return {uid: w.__a11yUid, tag: el.tagName.toLowerCase(), label: (el.getAttribute('aria-label') || el.textContent || el.id || '').trim().slice(0, 40), cls: String(el.className).slice(0, 50),
      outlineStyle: s.outlineStyle, outlineWidth: parseFloat(s.outlineWidth), outlineColor: s.outlineColor, boxShadow: s.boxShadow, onScreen: r.width > 0 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth,
      matchesFocusVisible: el.matches(':focus-visible'), forcedColors: matchMedia('(forced-colors: active)').matches};
  },
  /** Small marks that carry state with a background colour alone: in forced colours the colour is replaced, so they need a border, outline or glyph. */
  forcedMarks() {
    const out: string[] = [];
    for (const el of document.querySelectorAll<HTMLElement>('body *')) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.width > 16 || r.height > 16 || el.children.length || (el.textContent ?? '').trim()) continue;
      const s = getComputedStyle(el);
      if (s.display === 'none' || s.visibility === 'hidden' || s.opacity === '0' || el.closest('[aria-hidden="true"]') && !el.matches('.pip-card-status')) continue;
      const border = ['Top', 'Right', 'Bottom', 'Left'].some(side => parseFloat((s as any)[`border${side}Width`]) > 0 && (s as any)[`border${side}Style`] !== 'none');
      const bg = s.backgroundColor !== 'rgba(0, 0, 0, 0)' || s.backgroundImage !== 'none';
      out.push(`${el.tagName.toLowerCase()}.${String(el.className).slice(0, 36)} bg=${bg} border=${border} outline=${s.outlineStyle !== 'none'} ${Math.round(r.width)}x${Math.round(r.height)} adjust=${(s as any).forcedColorAdjust}`);
    }
    return out;
  },
  /** The four live-preview status marks as the real classes style them: what each one is made of apart from its colour. */
  statusMarks() {
    return Object.fromEntries([...document.querySelectorAll<HTMLElement>('[data-probe]')].map(el => { const s = getComputedStyle(el);
      return [el.dataset.probe, {border: `${s.borderTopStyle} ${s.borderTopWidth}`, radius: s.borderTopLeftRadius, background: s.backgroundColor, image: s.backgroundImage, outline: s.outlineStyle, size: `${s.width}x${s.height}`, clip: s.clipPath}]; }));
  },
  /** Running animations on the page right now, by name. */
  animations() {
    return document.getAnimations().filter(a => a.playState === 'running').map(a => {
      const effect = a.effect as KeyframeEffect | null, timing = effect?.getComputedTiming();
      return {kind: a instanceof CSSAnimation ? 'animation' : a instanceof CSSTransition ? 'transition' : 'other', name: (a as CSSAnimation).animationName ?? (a as CSSTransition).transitionProperty ?? '',
        infinite: timing?.iterations === Infinity, duration: Number(timing?.duration ?? 0), target: effect?.target instanceof Element ? `${effect.target.tagName.toLowerCase()}.${String((effect.target as HTMLElement).className).slice(0, 40)}` : ''};
    });
  },
  /** The streamed words that arrived after the first paint and are still fading. */
  fading: () => [...document.querySelectorAll('.md-fade')].map(el => getComputedStyle(el).animationName),
  media: () => ({reduce: matchMedia('(prefers-reduced-motion: reduce)').matches, forced: matchMedia('(forced-colors: active)').matches, more: matchMedia('(prefers-contrast: more)').matches, dpr: devicePixelRatio, width: innerWidth}),
  pip() {
    const stack = document.querySelector<HTMLElement>('.pip-stack'), r = stack?.getBoundingClientRect();
    return stack && r ? {placed: stack.classList.contains('is-placed'), dragging: stack.classList.contains('is-dragging'), x: r.left, y: r.top, w: r.width, h: r.height, viewport: {w: innerWidth, h: innerHeight}, empty: stack.classList.contains('is-empty')} : null;
  },
  pipGrab() { const c = document.querySelector<HTMLElement>('.pip-card.is-front .pip-card-main'); const r = c?.getBoundingClientRect(); return r ? {x: r.left + r.width / 2, y: r.top + r.height / 2} : null; },
};
(globalThis as any).__ready = true;

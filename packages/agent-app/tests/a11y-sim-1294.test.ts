import assert from 'node:assert/strict';
import test, {before} from 'node:test';
// @ts-expect-error plain JavaScript driver, no declaration file
import {PROFILES, headlessChromePath, runA11ySim} from './a11y-sim-1294-driver.mjs';

/**
 * SIMULATED accessibility run (MUS-SPEC-13-1294). The real renderer components and styles.css run in this test's own headless Chrome (temporary
 * profile, operating-system-chosen debugging port, refused unless it reports HeadlessChrome). Forced colours, increased contrast, reduced motion
 * and 200%/400% zoom are emulated through the DevTools protocol. That is emulation: it is not Windows High Contrast, macOS Increase Contrast, an
 * operating-system setting or the packaged app. A 'control' page that is broken on purpose proves each check can fail.
 */
type Focus = {uid: number; tag: string; cls: string; label: string; outlineStyle: string; outlineWidth: number; boxShadow: string; onScreen: boolean};
type Pip = {placed: boolean; dragging: boolean; x: number; y: number; w: number; h: number; viewport: {w: number; h: number}};
type Anim = {kind: string; name: string; infinite: boolean; target: string};
type Entry = {profile: string; scene: string; zoom: number; media: {reduce: boolean; forced: boolean; more: boolean}; reflow: {sideways: boolean; mainSideways: boolean; clipped: string[]; navShown: boolean};
  focus: Focus[]; statusMarks?: Record<string, Record<string, string>>; animations?: Anim[]; animationsLater?: Anim[]; streamFade?: string[];
  pipBefore?: Pip | null; pipAfter?: Pip | null; pipDuring?: Pip | null; resize?: {before: number; after: number; focus: Focus & {outlineWidth: number}} | null};
type Run = {env: {browser: string; port: number; headless: boolean; profile: string}; results: Entry[]};

const chrome = headlessChromePath();
const skip = chrome ? false : 'no headless Chrome (install Playwright chromium_headless_shell or set MUSTER_SIM_CHROME)';
let main: Run, control: Run;
before(async () => {
  if (skip) return;
  main = await runA11ySim({});
  control = await runA11ySim({profiles: PROFILES.filter((p: {name: string}) => ['baseline', 'forced-colors', 'reduced-motion', 'zoom-200'].includes(p.name)), scenes: ['control'], tabs: 80});
}, {timeout: 600_000});

const reflowProblems = (r: Entry) => [...(r.reflow.sideways ? ['page scrolls sideways'] : []), ...(r.reflow.mainSideways ? ['main scrolls sideways'] : []), ...r.reflow.clipped.map(c => `clipped ${c}`)];
/** Every Tab stop must be on screen and show a ring; with increased contrast or forced colours a drawn ring must be at least 2px (the browser's own 'auto' ring is drawn by the browser, whatever width it reports). */
const focusProblems = (r: Entry) => {
  const strong = r.media.more || r.media.forced;
  return r.focus.flatMap(f => [...(!f.onScreen ? [`${f.tag}.${f.cls} off screen`] : []),
    ...(f.outlineStyle === 'none' || f.outlineStyle !== 'auto' && f.outlineWidth < (strong ? 2 : 1) ? (f.boxShadow !== 'none' && !strong ? [] : [`${f.tag}.${f.cls} "${f.label}" ring ${f.outlineStyle} ${f.outlineWidth}px`]) : [])]);
};
const pipProblems = (r: Entry) => {
  const a = r.pipAfter, b = r.pipBefore, rz = r.resize;
  if (!a || !b) return ['no live preview'];
  return [...(!a.placed ? ['not placed after drag'] : []), ...(a.dragging ? ['still dragging'] : []), ...(a.x === b.x && a.y === b.y ? ['did not move'] : []),
    ...(a.x < -1 || a.y < -1 || a.x + a.w > a.viewport.w + 1 || a.y + a.h > a.viewport.h + 1 ? [`outside the window ${Math.round(a.x)},${Math.round(a.y)} ${Math.round(a.w)}x${Math.round(a.h)} in ${a.viewport.w}x${a.viewport.h}`] : []),
    ...(!rz ? ['no resize handle'] : rz.after <= rz.before ? ['keyboard resize did nothing'] : rz.focus.outlineWidth < 2 ? ['resize handle has no ring'] : [])];
};
const motionProblems = (r: Entry) => {
  const all = [...(r.animations ?? []), ...(r.animationsLater ?? [])];
  return [...all.filter(a => a.infinite).map(a => `infinite ${a.name} on ${a.target}`), ...all.filter(a => a.kind === 'transition' && a.name !== 'opacity').map(a => `transition ${a.name} on ${a.target}`),
    ...(r.streamFade ?? []).filter(n => n !== 'none').map(n => `streamed text still fades with ${n}`)];
};
const markProblems = (r: Entry) => {
  const marks = Object.entries(r.statusMarks ?? {}), sig = new Map<string, string[]>();
  for (const [state, m] of marks) { const key = [m.border, m.radius, m.background, m.image].join('|'); sig.set(key, [...(sig.get(key) ?? []), state]); }
  return [...sig.values()].filter(states => states.length > 1).map(states => `${states.join(' and ')} look the same`);
};
const at = (run: Run, profile: string, scene = 'work') => run.results.find(r => r.profile === profile && r.scene === scene)!;

// Spec: MUS-SPEC-13-1294A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1294a)
test('Simulated accessibility run starts only its own headless Chrome and its checks fail on a page that is broken on purpose', {skip, timeout: 600_000}, () => {
  assert.match(main.env.browser, /^HeadlessChrome\//);
  assert.ok(main.env.headless && main.env.profile === 'temporary' && main.env.port > 1024 && main.env.port !== 9222 && main.env.port !== 9333, JSON.stringify(main.env));
  assert.equal(main.results.length, PROFILES.length * 5);
  const broken = (profile: string) => at(control, profile, 'control');
  assert.ok(reflowProblems(broken('baseline')).some(p => /sideways/.test(p)) && reflowProblems(broken('baseline')).some(p => /clipped/.test(p)), 'the reflow check must flag the wide, clipped control');
  assert.ok(focusProblems(broken('baseline')).some(p => /control-noring|No focus ring/.test(p)), `the focus check must flag the button without a ring: ${focusProblems(broken('baseline'))}`);
  assert.ok(motionProblems(broken('reduced-motion')).some(p => /infinite/.test(p)), 'the motion check must flag an infinite animation under reduced motion');
  assert.ok(markProblems(broken('forced-colors')).length > 0, 'the status-mark check must flag two marks that look the same');
  assert.deepEqual(pipProblems(broken('baseline')), ['no live preview']);
});

// Spec: MUS-SPEC-13-1294B (docs/spec/clauses/13-muster-server.md#mus-spec-13-1294b)
test('Simulated zoom to 200% and 400% reflows every screen without sideways scrolling or clipped text', {skip, timeout: 600_000}, () => {
  for (const profile of ['zoom-200', 'zoom-400', 'zoom-400-forced-colors-reduced-motion']) {
    for (const r of main.results.filter(e => e.profile === profile)) {
      assert.deepEqual(reflowProblems(r), [], `${profile}/${r.scene}`);
      assert.equal(r.reflow.navShown, false, `${profile}/${r.scene}: the sidebar gives way to the content at ${r.zoom * 100}%`);
    }
  }
  for (const r of main.results.filter(e => e.profile === 'baseline')) assert.deepEqual(reflowProblems(r), [], `baseline/${r.scene}`);
});

// Spec: MUS-SPEC-13-1294C (docs/spec/clauses/13-muster-server.md#mus-spec-13-1294c)
test('Simulated keyboard walk shows a focus ring on every Tab stop in every emulated mode', {skip, timeout: 600_000}, () => {
  for (const r of main.results) {
    assert.ok(r.focus.length >= 3, `${r.profile}/${r.scene}: the Tab key reached ${r.focus.length} controls`);
    assert.deepEqual(focusProblems(r), [], `${r.profile}/${r.scene}`);
  }
});

// Spec: MUS-SPEC-13-1294D (docs/spec/clauses/13-muster-server.md#mus-spec-13-1294d)
test('Simulated live preview can be dragged freely and resized from the keyboard in every emulated mode and zoom', {skip, timeout: 600_000}, () => {
  for (const r of main.results.filter(e => e.scene === 'work')) assert.deepEqual(pipProblems(r), [], r.profile);
});

// Spec: MUS-SPEC-13-1294E (docs/spec/clauses/13-muster-server.md#mus-spec-13-1294e)
test('Simulated reduced motion stops streaming fades and looping animations while normal motion still plays them', {skip, timeout: 600_000}, () => {
  const normal = at(main, 'baseline');
  assert.ok((normal.streamFade ?? []).includes('md-fade-in'), 'with normal motion the streamed words fade, so the check can see a fade');
  assert.ok([...(normal.animations ?? []), ...(normal.animationsLater ?? [])].some(a => a.infinite), 'with normal motion something loops, so the check can see a loop');
  for (const profile of ['reduced-motion', 'zoom-400-forced-colors-reduced-motion']) {
    const r = at(main, profile);
    assert.equal(r.media.reduce, true);
    assert.deepEqual(motionProblems(r), [], profile);
  }
});

// Spec: MUS-SPEC-13-1294F (docs/spec/clauses/13-muster-server.md#mus-spec-13-1294f)
test('Simulated forced colours show the four live preview states by shape and border, not by colour alone', {skip, timeout: 600_000}, () => {
  for (const profile of ['forced-colors', 'zoom-400-forced-colors-reduced-motion']) {
    const r = at(main, profile);
    assert.equal(r.media.forced, true);
    assert.deepEqual(Object.keys(r.statusMarks ?? {}).sort(), ['disconnected', 'failed', 'live', 'stale']);
    assert.deepEqual(markProblems(r), [], profile);
    for (const m of Object.values(r.statusMarks ?? {})) assert.ok(parseFloat(m.border.split(' ')[1]) >= 2, `${profile}: every mark has a border (${m.border})`);
  }
  const plain = at(main, 'baseline');
  assert.ok(markProblems(plain).length > 0 || Object.keys(plain.statusMarks ?? {}).length === 4, 'outside forced colours the states differ by colour');
});

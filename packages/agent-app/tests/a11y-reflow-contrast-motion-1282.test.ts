import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {MAX_CHANGE_DIFF} from '../src/runtime/tool-event-details.ts';
import {MAX_HIGHLIGHT_SOURCE} from '../src/renderer/components/highlightProtocol.ts';
import {FIND_MATCH_LIMIT} from '../src/renderer/components/fileFind.ts';

/*
 * Source guards for the 200% / 400% zoom, forced-colours, increased-contrast and reduced-motion fixes. These read the shipped CSS, so they
 * only stop a rule being deleted or loosened; they do not prove how it looks. The looks were measured in headless Chrome against a real
 * Muster Server (see the Environment line of each case), and are not repeated here.
 */
const css = (path: string) => readFileSync(new URL(`../src/renderer/${path}`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
/** The bodies of every rule whose selector list contains `selector` exactly (a renamed or deleted rule fails loudly), joined. */
const rule = (source: string, selector: string): string => {
  const hits = [...source.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(m => m[1].split(',').some(s => s.replace(/^[\s\S]*\{/, '').trim() === selector));
  assert.ok(hits.length, `no rule for ${selector}`);
  return hits.map(m => m[2]).join(' ');
};

// Spec: MUS-SPEC-13-1282A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1282a)
test('Reflow guards: page heads, tabs and the Settings top bar wrap instead of clipping at 400% zoom', () => {
  const hub = css('components/hub.css');
  assert.match(rule(hub, '.ws-page-head'), /flex-wrap:\s*wrap/);
  assert.match(rule(hub, '.ws-page-title'), /flex:\s*1 1 14rem/);
  assert.match(rule(hub, '.ws-page-actions'), /min-width:\s*0/);
  assert.match(rule(hub, '.ws-segmented.is-inline'), /flex-wrap:\s*wrap/);
  assert.match(rule(css('components/workspace.css'), '.pp-head'), /flex-wrap:\s*wrap/);
  const prefs = css('components/preferences-screen.css');
  assert.match(prefs, /@container \(max-width:\s*660px\)\s*\{[^@]*\.server-settings \.server-table\s*\{[^}]*overflow-x:\s*auto/);
  assert.match(rule(prefs, '.settings-topbar .prefs-jump'), /min-width:\s*0/);
  assert.match(css('app-shell.css'), /@media \(max-width:\s*480px\)[^@]*header\.chat-head[^{]*\{[^}]*padding-left:\s*98px/);
  assert.match(rule(css('components/git-tab.css'), '.git-toolbar-summary'), /flex:\s*1 1 auto/);
});

// Spec: MUS-SPEC-13-1282B (docs/spec/clauses/13-muster-server.md#mus-spec-13-1282b)
test('Forced-colours and increased-contrast guards: focus keeps an outline and status keeps a shape', () => {
  const styles = css('styles.css');
  const forced = /@media \(forced-colors:\s*active\)\s*\{([^@]*)\}/.exec(styles)?.[1] ?? '';
  const more = /@media \(prefers-contrast:\s*more\)\s*\{([^@]*)\}/.exec(styles)?.[1] ?? '';
  for (const block of [forced, more]) {
    assert.match(block, /div\.composer:focus-within[^{]*\{[^}]*outline:\s*2px solid/);
    assert.match(block, /input:focus-visible[^{]*\{[^}]*outline:\s*2px solid/);
  }
  assert.match(forced, /Highlight/);
  const hub = css('components/hub.css');
  const hubForced = /@media \(forced-colors:\s*active\)\s*\{([^@]*)\}\s*$/.exec(hub)?.[1] ?? '';
  assert.match(hubForced, /\.ws-tree-glyph\s*\{[^}]*forced-color-adjust:\s*none/);
  assert.match(hubForced, /\.ws-tree-glyph\[data-state='live'\]\s*\{[^}]*background:\s*Highlight/);
  assert.match(hubForced, /\.ws-conn-dot\[data-stale='true'\]\s*\{[^}]*border:\s*2px solid CanvasText/);
});

// Spec: MUS-SPEC-13-1282C (docs/spec/clauses/13-muster-server.md#mus-spec-13-1282c)
test('Reduced-motion guards: pulses and sliding bars stop, transitions stop, spinners slow, all above the component CSS', () => {
  const block = /@media \(prefers-reduced-motion:\s*reduce\)\s*\{([^@]*)\}\s*$/.exec(css('styles.css'))?.[1] ?? '';
  assert.match(block, /:root \.summary-pill-dot\[data-state='running'\][^{]*\{\s*animation:\s*none/);
  assert.match(block, /:root \.clone-bar\[data-indeterminate\] \.clone-bar-fill\s*\{[^}]*animation:\s*none/);
  assert.match(block, /:root \.spinning[^{]*\{\s*animation-duration:\s*2\.4s/);
  assert.match(block, /:root \.pip-resize\s*\{\s*transition:\s*none/);
});

// Spec: MUS-SPEC-13-1282D (docs/spec/clauses/13-muster-server.md#mus-spec-13-1282d)
test('512 KB limits the real-browser run relied on are still the shipped ones', () => {
  // Protected: complete inline diff
  assert.equal(MAX_CHANGE_DIFF, 512 * 1024, 'a file of exactly 512 KB is diffed whole; one past it is cut with a notice');
  // Protected: syntax highlighting
  assert.equal(MAX_HIGHLIGHT_SOURCE, 1024 * 1024, 'a 512 KB file is highlighted; colour switches off, with a notice, only past 1 MB');
  assert.equal(FIND_MATCH_LIMIT, 5000, 'Find counts to 5000+ and says it stopped');
});

import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';

/*
 * Source guards for the #1265 part B defect fixes (chat, transcript, resource pane, window chrome). They read the shipped
 * CSS and TSX, so they only stop a fix being reverted; the looks were checked against the built app under Xvfb with
 * before/after screenshots.
 */
const src = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');
const css = (path: string) => src(path).replace(/\/\*[\s\S]*?\*\//g, '');
/** The bodies of every rule whose selector list contains `selector` exactly, joined. */
const rule = (source: string, selector: string): string => {
  const hits = [...source.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(m => m[1].split(',').some(s => s.replace(/^[\s\S]*\{/, '').trim() === selector));
  assert.ok(hits.length, `no rule for ${selector}`);
  return hits.map(m => m[2]).join(' ');
};

test('D22: the project tab strip scrolls sideways only, so no stray vertical scrollbar appears at its end', () => {
  const body = rule(css('renderer/components/project-home.css'), '.pp .pp-tabs');
  assert.match(body, /overflow-x:\s*auto/);
  assert.match(body, /overflow-y:\s*hidden/);
});

test('D23: the capped inline diff box hands the wheel back to the transcript at its ends (vertical overscroll is not contained)', () => {
  const body = rule(css('renderer/components/file-diff-editor.css'), '.fde-scroll');
  assert.match(body, /overscroll-behavior-x:\s*contain/);
  assert.doesNotMatch(body, /overscroll-behavior(-y)?:\s*contain/);
});

test('D26: a disabled Commit takes the secondary button look, not a faded solid slab', () => {
  const sheet = css('renderer/components/git-actions.css');
  const secondary = rule(sheet, '.git-commit-row button');
  const disabled = rule(sheet, '.git-commit-row .is-primary:disabled');
  for (const property of ['background', 'border-color', 'color']) {
    const value = new RegExp(`(?:^|[;{\\s])${property}:\\s*([^;]+);`).exec(disabled)?.[1];
    assert.ok(value, `${property} set on the disabled primary`);
    if (property !== 'border-color') assert.ok(secondary.includes(`${property}: ${value}`), `${property} matches the secondary button`);
  }
  assert.match(disabled, /border-color:\s*var\(--hairline\)/);
});

test('D29: the Files tab shows the folder ⋯ menu in its header row, and the tree does not add a second row for it', () => {
  const workspace = src('renderer/components/Workspace.tsx');
  const head = /<header className="files-section-head">([\s\S]*?)<\/header>/.exec(workspace)?.[1] ?? '';
  assert.match(head, /<FileActions folderId=\{folderId\} path="" kind="directory" root\/>/);
  assert.match(workspace, /<FileTree folderId=\{folderId\} path="" activePath=\{highlighted\} rootActions=\{false\}\/>/);
  assert.match(src('renderer/components/FileTree.tsx'), /path === '' && rootActions && <div className="file-tree-actions">/);
  assert.match(css('renderer/components/file-actions.css'), /\.files-section-head>\.file-action-trigger\{opacity:1\}|\.files-section-head>\.file-action-trigger[,{][^}]*opacity:1/);
});

test('D48: Muster Light faint text reaches 4.5:1 on the light surfaces it sits on', async () => {
  const {BASE_TOKENS, contrastRatio} = await import('../src/shared/theme.ts');
  const light = BASE_TOKENS.light;
  for (const surface of ['bg', 'bg-raised', 'nav-solid', 'bg-sunken'] as const) {
    const ratio = contrastRatio(light['text-faint'], light[surface]);
    assert.ok(ratio >= 4.5, `text-faint on ${surface}: ${ratio.toFixed(2)}:1`);
  }
  // Still quieter than --text-dim, so the hierarchy holds.
  const alpha = (value: string) => Number(/\/\s*([\d.]+)%/.exec(value)?.[1]);
  assert.ok(alpha(light['text-faint']) < alpha(light['text-dim']));
});

test('D49: the empty-state import link uses the secondary text colour, which clears 4.5:1 in both stock themes', async () => {
  assert.match(rule(css('renderer/components/new-chat.css'), '.new-chat-import'), /color:\s*var\(--text-dim\)/);
  const {BASE_TOKENS, contrastRatio} = await import('../src/shared/theme.ts');
  for (const base of ['dark', 'light'] as const) assert.ok(contrastRatio(BASE_TOKENS[base]['text-dim'], BASE_TOKENS[base].bg) >= 4.5, base);
});

test('D51: a squeezed local-server pill ellipsizes its label and keeps the whole address, port included', () => {
  const sheet = css('renderer/components/local-server-cards.css');
  assert.match(rule(sheet, '.local-server-url'), /flex:\s*none/);
  const label = rule(sheet, '.local-server-label');
  assert.match(label, /min-width:\s*0/);
  assert.match(label, /text-overflow:\s*ellipsis/);
  assert.match(rule(sheet, '.local-server-name'), /flex-shrink:\s*100/, 'the process name gives way before the label');
});

test('D52: Tab reaches the chat header controls before the bottom terminal, and an ended terminal lets Tab through', () => {
  const app = src('renderer/App.tsx');
  const chat = app.indexOf('<ChatView />'), controls = app.indexOf('<WorkControls/>'), terminal = app.indexOf('<TerminalDock ');
  assert.ok(chat > 0 && controls > chat && terminal > controls, 'ChatView, then WorkControls, then TerminalDock in tree order');
  assert.match(src('renderer/components/WorkControls.tsx'), /center=element\?\.closest<HTMLElement>\('\.center'\)/, 'still measures against .center');
  assert.match(src('renderer/components/TerminalView.tsx'), /if\(entry\.readOnly&&event\.key==='Tab'\)return false;/);
});

test('D53: the borderless browser address pill shows a focus edge, and the welcome window ring is 2px like the main window', () => {
  const browser = css('renderer/components/browser-tab.css');
  assert.match(rule(browser, '.browser-tab .browser-address-form'), /border:\s*0/);
  assert.match(rule(browser, '.browser-tab .browser-address-form:focus-within'), /box-shadow:\s*inset 0 0 0 1px color-mix\(in srgb,var\(--accent\) 62%,var\(--hairline\)\)/);
  assert.match(rule(css('enterprise/entry.css'), ':focus-visible'), /outline:\s*2px solid var\(--accent\)/);
  assert.match(rule(css('renderer/styles.css'), 'button:focus-visible'), /outline:\s*2px solid var\(--accent\)/);
});

// #1265 D31: the spreadsheet preview follows a dark theme, and its toolbar fits one row in the default pane.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';

const css = readFileSync(new URL('../src/renderer/components/file-preview.css', import.meta.url), 'utf8');
const sheetRules = css.split('\n').filter(line => /^\.office-sheet\b|^\.workbook-zoom/.test(line) && !line.startsWith('.office-sheet {--sheet-paper'));

test('every sheet colour is a variable, so a dark theme can set it', () => {
  // A light value may stay as the fallback inside var(); a bare colour would stay white in the dark app.
  const bare = sheetRules.flatMap(line => (line.replace(/var\([^()]*\)/g, '').match(/#[0-9a-f]{3,6}\b/gi) ?? []).map(hex => `${hex} in ${line.slice(0, 60)}`));
  assert.deepEqual(bare, []);
});

test('a dark theme maps the sheet onto the app tokens', () => {
  const dark = css.match(/:root:not\(\[data-theme='light'\]\) \.office-sheet \{([^}]*)\}/)?.[1] ?? '';
  assert.ok(dark, 'a dark-theme rule for .office-sheet');
  assert.match(dark, /--sheet-paper:var\(--bg\)/);
  assert.match(dark, /--sheet-ink:var\(--text\)/);
  assert.match(dark, /color-scheme:dark/);
  const used = new Set([...sheetRules.join('\n').matchAll(/var\((--sheet-[a-z-]+)/g)].map(m => m[1]).filter(name => name !== '--sheet-scale'));
  const set = new Set([...dark.matchAll(/(--sheet-[a-z-]+):/g)].map(m => m[1]));
  assert.deepEqual([...used].filter(name => !set.has(name)), [], 'every sheet variable has a dark value');
});

test('Find shrinks before the toolbar wraps', () => {
  assert.match(css, /\.office-sheet \.workbook-find \{min-width:80px;\}/);
});

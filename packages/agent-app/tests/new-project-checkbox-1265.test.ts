// #1265 D35: both checkboxes on the New project form share one style (accent colour, no stray margin).
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';

test('the "Guide me through setup" checkbox uses the source checkbox rule', () => {
  const css = readFileSync(new URL('../src/renderer/components/project-surface.css', import.meta.url), 'utf8');
  const rule = css.split('\n').find(line => line.includes('accent-color: var(--accent)') && line.includes('.new-project-source input'));
  assert.ok(rule, 'the source checkbox rule');
  assert.match(rule!, /\.new-project-guided input/);
});

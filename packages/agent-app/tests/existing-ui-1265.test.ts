/** #1265: the welcome window paints in the saved theme, and search snippets read as plain words. */
import assert from 'node:assert/strict';
import {mkdirSync, mkdtempSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {applyThemeSource, savedThemePreference} from '../src/main/theme.ts';
import {removeTmp} from './fixtures/tmp-dir.ts';
import {wave3} from './wave3-harness.ts';

// Spec: MUS-SPEC-15-1265A (docs/spec/clauses/15-settings-and-themes.md#mus-spec-15-1265a)
test('the welcome window paints in the saved theme, and in the dark default on a first run', async t => {
  const userData = mkdtempSync(join(tmpdir(), 'muster-1265-theme-'));
  t.after(() => removeTmp(userData));
  // First run: nothing saved. The welcome window gets the theme the main window opens in, never the OS light theme.
  const native = {themeSource: 'system' as 'system' | 'dark' | 'light'};
  assert.equal(savedThemePreference(userData), undefined);
  applyThemeSource(native, savedThemePreference(userData));
  assert.equal(native.themeSource, 'dark');
  // A saved choice is used before the runtime starts, whichever it is.
  mkdirSync(join(userData, 'agent-data'));
  for (const theme of ['light', 'system', 'dark'] as const) {
    writeFileSync(join(userData, 'agent-data', 'settings.json'), JSON.stringify({version: 1, values: {'appearance.theme': theme}}));
    applyThemeSource(native, savedThemePreference(userData));
    assert.equal(native.themeSource, theme);
  }
  // A damaged file falls back to the default rather than failing startup.
  writeFileSync(join(userData, 'agent-data', 'settings.json'), '{"values":');
  applyThemeSource(native, savedThemePreference(userData));
  assert.equal(native.themeSource, 'dark');
});

// Spec: MUS-SPEC-07-1265B (docs/spec/clauses/07-files-editor-and-search.md#mus-spec-07-1265b)
test('search snippets read as plain words, without the Markdown marks of a reply or document', async t => {
  const h = await wave3(t);
  const cto = await h.member('CTO');
  const task = await h.addTask('Fix the login redirect', {kind: 'agent', id: cto.id});
  await h.s.invoke('work.docs.save', {projectId: h.project.id, taskId: task.id, key: 'plan', text: '# Plan\n\n- **Replace** the [session cookie](https://example.invalid/c) before the `redirect`.'});
  h.sayWhen(/Fix the login redirect/, '## Findings\n\n1. A **stale cookie** loops the `redirect` ([trace](https://example.invalid/t)).\n> Fixed in snake_case_name.');
  await h.start(task.id); await h.settled(task.id);
  const all = await h.s.invoke('search.workspace', {query: 'cookie'});
  const doc = all.rows.find(row => row.kind === 'documents')!, comment = all.rows.find(row => row.kind === 'comments')!;
  assert.ok(doc && comment, `rows: ${all.rows.map(row => row.kind)}`);
  assert.equal(doc.snippet, 'Plan Replace the session cookie before the redirect.');
  assert.match(comment.snippet, /^Findings A stale cookie loops the redirect \(trace\)\. Fixed in snake_case/, "underscores inside a word stay");
  for (const row of [doc, comment]) {
    assert.doesNotMatch(row.snippet, /[#*`>]|\]\(|https:/, row.snippet);
    // The highlight still lands on the word.
    assert.ok(row.snippetRanges.some(([start, end]) => row.snippet.slice(start, end).toLowerCase() === 'cookie'), JSON.stringify(row.snippetRanges));
  }
});

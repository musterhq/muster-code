// #1265 D30: Fit width on a converted Office document never shrinks its text below its point size.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {fitZoom} from '../src/renderer/components/pdfFit.ts';

test('a converted document fits the pane down to 100% and no further', () => {
  assert.equal(fitZoom(416, 595, true), 1, 'the default ~420 px pane keeps 10 pt text at 10 px, not ~7 px');
  assert.equal(fitZoom(892, 595, true), 892 / 595, 'a wide pane still fits the page');
  assert.equal(fitZoom(1400, 595, true), 1100 / 595, 'a maximized pane stops at paper width');
});

test('a PDF still fits the pane at any width', () => {
  assert.equal(fitZoom(416, 595, false), 416 / 595);
  assert.equal(fitZoom(1400, 842, false), 1100 / 842);
});

test('the loading line has no background of its own over the grey desk', () => {
  const css = readFileSync(new URL('../src/renderer/components/file-preview.css', import.meta.url), 'utf8');
  const rule = css.match(/\.document-loading \{[^}]*\}/)?.[0] ?? '';
  assert.ok(rule, 'the .document-loading rule');
  assert.doesNotMatch(rule, /background/);
});

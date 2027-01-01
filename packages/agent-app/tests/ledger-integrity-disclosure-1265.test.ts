// #1265 D38: "Record integrity · details" uses the app's disclosure (chevron, no native triangle), as the review tree does.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';

test('the integrity summary has a chevron and no native marker', () => {
  const tsx = readFileSync(new URL('../src/renderer/components/HubPages.tsx', import.meta.url), 'utf8');
  assert.match(tsx, /<details className="ws-chain-details"[^>]*><summary><ChevronRight size=\{13\} aria-hidden="true"\/>/);
  const css = readFileSync(new URL('../src/renderer/components/hub.css', import.meta.url), 'utf8');
  assert.match(css, /\.ws-chain-details > summary \{[^}]*list-style: none;/);
  assert.match(css, /\.ws-chain-details > summary::-webkit-details-marker \{ display: none; \}/);
  assert.match(css, /\.ws-chain-details\[open\] > summary > svg \{ transform: rotate\(90deg\); \}/);
});

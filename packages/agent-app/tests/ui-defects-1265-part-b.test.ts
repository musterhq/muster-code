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

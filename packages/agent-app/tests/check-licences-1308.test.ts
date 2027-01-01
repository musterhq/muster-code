// The copyleft licence check (decision F09b): production dependencies of the shipped lockfiles must not be AGPL, GPL, LGPL,
// SSPL, EUPL or OSL unless the allowlist records why.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {join, resolve} from 'node:path';
import {test} from 'node:test';
// @ts-expect-error plain ESM script without type declarations
import {checkLicences, classify} from '../../../scripts/check-licences.mjs';

const repo = resolve(import.meta.dirname, '../../..');
const lock = (packages: Record<string, Record<string, unknown>>) => ({file: 'packages/x/package-lock.json', lock: {lockfileVersion: 3, packages: {'': {name: 'x'}, ...packages}}});

// Spec: MUS-SPEC-18-1308A (docs/spec/clauses/18-updates-release-and-packaging.md#mus-spec-18-1308a)
test('a copyleft production package fails the licence check until the allowlist records a reason for it', () => {
  const locks = [lock({
    'node_modules/gpl-lib': {version: '1.0.0', license: 'GPL-3.0-only'},
    'node_modules/a/node_modules/agpl-lib': {version: '2.0.0', license: 'AGPL-3.0-or-later'},
    'node_modules/lgpl-exc': {version: '1.0.0', license: 'LGPL-2.1-only WITH GCC-exception-3.1'},
    'node_modules/both': {version: '1.0.0', license: '(MIT AND GPL-2.0-only)'},
    'node_modules/fine': {version: '1.0.0', license: 'MIT'},
  })];
  const failing = checkLicences(locks, '');
  assert.equal(failing.ok, false);
  assert.deepEqual(failing.failures.map((f: string) => f.split(' ')[0]), ['gpl-lib@1.0.0', 'agpl-lib@2.0.0', 'lgpl-exc@1.0.0', 'both@1.0.0']);
  assert.match(failing.failures[0], /GPL-3\.0-only.*copyleft.*scripts\/licence-allowlist\.txt/);

  const noReason = checkLicences(locks, 'gpl-lib\n');
  assert.ok(noReason.failures.some((f: string) => /needs a reason/.test(f)), 'an entry without a reason is refused');

  const allowed = checkLicences(locks, [
    '# comment',
    'gpl-lib@1.0.0 TODO: review - separate executable',
    'agpl-lib reviewed in #1',
    'lgpl-exc@1.0.0 runtime library exception',
    'both@1.0.0 TODO: review',
    'stale-lib@9.9.9 no longer used',
  ].join('\n'));
  assert.equal(allowed.ok, true, allowed.failures.join('\n'));
  assert.equal(allowed.counts.allowed, 4);
  assert.ok(allowed.warnings.some((w: string) => /stale-lib@9\.9\.9 matched no copyleft package/.test(w)), 'an unused entry is reported');
  assert.equal(checkLicences(locks, 'gpl-lib@0.9.0 other version\n').failures.some((f: string) => f.startsWith('gpl-lib@1.0.0')), true, 'a pinned entry covers only its version');
});

// Spec: MUS-SPEC-18-1308B (docs/spec/clauses/18-updates-release-and-packaging.md#mus-spec-18-1308b)
test('a dual licence with a permissive option passes, dev-only packages are skipped, and a missing licence only warns', () => {
  assert.equal(classify('(MIT OR GPL-3.0-or-later)'), 'ok');
  assert.equal(classify('(MIT OR EUPL-1.1+)'), 'ok');
  assert.equal(classify('MIT/X11'), 'ok');
  assert.equal(classify('EPL-2.0 OR GPL-3.0-or-later'), 'weak');
  assert.equal(classify('SSPL-1.0'), 'copyleft');
  assert.equal(classify('OSL-3.0'), 'copyleft');
  assert.equal(classify([{type: 'MIT'}, {type: 'GPL-2.0'}]), 'ok', 'a legacy licence array is read as a choice');
  assert.equal(classify(undefined), 'unknown');
  assert.equal(classify('SEE LICENSE IN LICENSE.md'), 'unknown');
  const result = checkLicences([lock({
    'node_modules/dual': {version: '1.0.0', license: '(MIT OR GPL-3.0-or-later)'},
    'node_modules/devtool': {version: '1.0.0', license: 'GPL-3.0-only', dev: true},
    'node_modules/opt': {version: '1.0.0', license: 'GPL-2.0-only', optional: true},
    'node_modules/nolicence': {version: '0.1.0'},
  })]);
  assert.deepEqual(result.failures.map((f: string) => f.split(' ')[0]), ['opt@1.0.0'], 'an optional production package still ships and is checked; a dev-only one is not');
  assert.ok(result.warnings.some((w: string) => /nolicence@0\.1\.0 .*no licence field/.test(w)));
  assert.equal(result.counts.ok, 1);
});

// Spec: MUS-SPEC-18-1308C (docs/spec/clauses/18-updates-release-and-packaging.md#mus-spec-18-1308c)
test('the shipped desktop app and Muster Server lockfiles pass the copyleft licence check', () => {
  const output = execFileSync(process.execPath, [join(repo, 'scripts/check-licences.mjs')], {encoding: 'utf8'});
  assert.match(output, /packages\/agent-app\/package-lock\.json, packages\/server\/package-lock\.json/);
  assert.match(output, /check-licences: OK/);
});

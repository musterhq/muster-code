/** #1218: the built-in browser's HTTP and code caches are kept under a limit; cookies, sign-ins and site storage are never touched. */
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { test, type TestContext } from 'node:test';
import { applyBrowserCacheTrim, BROWSER_CACHE_LIMITS, emptyBrowserCacheTrash, markBrowserCacheTrim, planCacheTrim } from '../src/main/browser-cache.ts';

const MiB = 1024 * 1024;

// Spec: MUS-SPEC-20-1218A (docs/spec/clauses/20-performance.md#mus-spec-20-1218a)
test('only over-limit HTTP and code caches of built-in browser partitions are planned for clearing', () => {
  const { httpBytes, codeBytes } = BROWSER_CACHE_LIMITS;
  assert.ok(httpBytes >= 64 * MiB && httpBytes <= 256 * MiB, 'room for a working HTTP cache, well under the 393 MB seen in #1218');
  assert.ok(codeBytes >= 32 * MiB && codeBytes <= 128 * MiB);
  const plan = planCacheTrim([
    { partition: 'muster-browser-project-a', httpBytes: 393 * MiB, codeBytes: 154 * MiB },
    { partition: 'muster-browser-b', httpBytes: 10 * MiB, codeBytes: codeBytes + 1 },
    { partition: 'muster-browser-at-limit', httpBytes, codeBytes },
    { partition: 'muster-browser-small', httpBytes: 0, codeBytes: 0 },
    { partition: 'some-other-partition', httpBytes: 900 * MiB, codeBytes: 900 * MiB },
    { partition: 'muster-browser-../../escape', httpBytes: 900 * MiB, codeBytes: 900 * MiB },
    { partition: 'Muster-Browser-Upper', httpBytes: 900 * MiB, codeBytes: 900 * MiB },
  ]);
  assert.deepEqual(plan, [
    { partition: 'muster-browser-project-a', folders: ['Cache', 'Code Cache'] },
    { partition: 'muster-browser-b', folders: ['Code Cache'] },
  ]);
  assert.deepEqual(planCacheTrim([{ partition: 'muster-browser-a', httpBytes: 5000, codeBytes: 10 }], { httpBytes: 4096, codeBytes: 4096 }), [{ partition: 'muster-browser-a', folders: ['Cache'] }], 'limits can be passed in');
});

async function userData(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'muster-1218-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  const put = (rel: string, bytes: number | string) => { const file = join(root, rel); mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, typeof bytes === 'string' ? bytes : Buffer.alloc(bytes, 7)); };
  const p = 'Partitions/muster-browser-site';
  put(`${p}/Cache/Cache_Data/index`, 3000); put(`${p}/Cache/Cache_Data/f_000001`, 3000);
  put(`${p}/Code Cache/js/index`, 2000); put(`${p}/Code Cache/wasm/index`, 2000);
  put(`${p}/Cookies`, 'session=kept'); put(`${p}/Local Storage/leveldb/000003.log`, 'local storage kept');
  put(`${p}/IndexedDB/https_example.test_0.indexeddb.leveldb/LOG`, 'indexeddb kept'); put(`${p}/Service Worker/Database/LOG`, 'service worker kept');
  put(`${p}/GPUCache/data_0`, 9000);
  put('Partitions/muster-browser-quiet/Cache/Cache_Data/index', 100); put('Partitions/muster-browser-quiet/Cookies', 'quiet kept');
  put('Partitions/other/Cache/Cache_Data/f', 9000); put('Partitions/other/Code Cache/js/f', 9000);
  put('Cache/Cache_Data/f', 9000);
  return root;
}
/** Every file under the root with its content, except the trash. */
function snapshot(root: string, dir = root, out: Record<string, string> = {}) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) { if (name !== 'browser-cache-trash') snapshot(root, full, out); } else out[relative(root, full)] = readFileSync(full).toString('base64');
  }
  return out;
}

// Spec: MUS-SPEC-20-1218B (docs/spec/clauses/20-performance.md#mus-spec-20-1218b)
test('a marked cache is moved away at the next start before any session opens, and cookies and storage stay', async t => {
  const root = await userData(t), limits = { httpBytes: 4096, codeBytes: 2048 };
  const before = snapshot(root);
  const plan = await markBrowserCacheTrim(root, limits);
  assert.deepEqual(plan, [{ partition: 'muster-browser-site', folders: ['Cache', 'Code Cache'] }]);
  const marked = snapshot(root);
  assert.ok(marked['browser-cache-trim.json'], 'the plan is written down for the next start');
  delete marked['browser-cache-trim.json'];
  assert.deepEqual(marked, before, 'measuring moves nothing');

  const moved = applyBrowserCacheTrim(root);
  assert.deepEqual(moved.sort(), ['muster-browser-site/Cache', 'muster-browser-site/Code Cache']);
  const after = snapshot(root);
  const gone = Object.keys(before).filter(k => !(k in after));
  assert.deepEqual(gone.sort(), [
    'Partitions/muster-browser-site/Cache/Cache_Data/f_000001', 'Partitions/muster-browser-site/Cache/Cache_Data/index',
    'Partitions/muster-browser-site/Code Cache/js/index', 'Partitions/muster-browser-site/Code Cache/wasm/index',
  ], 'only the two cache folders are gone');
  for (const [k, v] of Object.entries(after)) assert.equal(v, before[k], `${k} is byte-for-byte as it was`);
  assert.ok(!existsSync(join(root, 'browser-cache-trim.json')), 'the mark is used once');
  assert.deepEqual(applyBrowserCacheTrim(root), [], 'no mark: nothing to do');

  await emptyBrowserCacheTrash(root);
  assert.ok(!existsSync(join(root, 'browser-cache-trash')) || readdirSync(join(root, 'browser-cache-trash')).length === 0, 'the trash is emptied');

  // A forged mark moves nothing: only the two cache folders of a built-in partition are ever touched.
  const kept = snapshot(root);
  writeFileSync(join(root, 'browser-cache-trim.json'), JSON.stringify({ partitions: [
    { partition: 'muster-browser-site', folders: ['Cookies', 'Local Storage', 'IndexedDB', 'Service Worker', '../other', 'GPUCache'] },
    { partition: '../../outside', folders: ['Cache'] }, { partition: 'other', folders: ['Cache', 'Code Cache'] },
    { partition: 'muster-browser-site/../other', folders: ['Cache'] },
  ] }));
  assert.deepEqual(applyBrowserCacheTrim(root), []);
  assert.deepEqual(snapshot(root), kept);
  writeFileSync(join(root, 'browser-cache-trim.json'), '{not json');
  assert.deepEqual(applyBrowserCacheTrim(root), [], 'an unreadable mark is dropped');
  assert.ok(!existsSync(join(root, 'browser-cache-trim.json')));
});

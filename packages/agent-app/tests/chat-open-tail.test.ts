/** F07: opening a long chat reads its latest page, not its whole history. On a 100,000-row chat the whole read blocked
 *  the main process for about 210 ms and sent 47 MB to the renderer; the latest 300 rows take under a millisecond. */
import test, {type TestContext} from 'node:test';
import {StatementSync} from 'node:sqlite';
import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {build} from 'esbuild';
import {createAgentService} from '../src/runtime/service.ts';
import {AgentStore} from '../src/runtime/store.ts';
import {TimelineReplica} from '../src/renderer/timeline-replica.ts';
import type {ProviderAdapter, ProviderResult} from '../src/runtime/provider.ts';
import type {TimelineItem} from '../src/shared/protocol.ts';

const info: ProviderAdapter['info'] = () => [{id: 'hybrow', name: 'Hybrow', available: true, identityMasked: 'Hidden', bindingId: 'gateway', models: [{id: 'fixture-model', name: 'Fixture'}]}];
const idle: ProviderAdapter = {info, async run() { return {status: 'completed', finalMessage: 'ok'} as ProviderResult; }, async stop() { return true; }, dispose() {}};
const ROWS = 100_000;

/** A 100,000-row chat. One SQL statement writes the rows through the store's own table and triggers (a JS loop takes a minute). */
function seedLongChat(dataDir: string): {chatId: string; ids: string[]} {
  const store = new AgentStore(dataDir);
  const chat = store.createChat({model: 'fixture-model', mode: 'agent'});
  const db = (store as unknown as {db: {prepare(sql: string): {run(...values: unknown[]): void}}}).db;
  db.prepare(`WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < ${ROWS - 1})
    INSERT INTO timeline (id, chat_id, kind, text, status, created_at, data)
    SELECT printf('row-%06d', i), ?, CASE i % 2 WHEN 0 THEN 'user' ELSE 'assistant' END, printf('message %d', i), NULL,
      strftime('%Y-%m-%dT%H:%M:%fZ', '2026-01-01', printf('+%d seconds', i)), NULL
    FROM n`).run(chat.id);
  store.close();
  return {chatId: chat.id, ids: Array.from({length: ROWS}, (_, i) => `row-${String(i).padStart(6, '0')}`)};
}

/** Rows SQLite hands back from statements on the `timeline` table while `body` runs. */
async function countTimelineRows<T>(t: TestContext, body: () => Promise<T>): Promise<{rows: number; result: T}> {
  let rows = 0;
  const onTimeline = (statement: StatementSync) => /\btimeline\b/.test(statement.sourceSQL);
  const proto = StatementSync.prototype as unknown as Record<'all' | 'get' | 'iterate', (...args: unknown[]) => unknown>;
  const all = proto.all, get = proto.get, iterate = proto.iterate;
  const mocks = [
    t.mock.method(proto, 'all', function (this: StatementSync, ...args: unknown[]) { const out = all.apply(this, args) as unknown[]; if (onTimeline(this)) rows += out.length; return out; }),
    t.mock.method(proto, 'get', function (this: StatementSync, ...args: unknown[]) { const out = get.apply(this, args); if (out !== undefined && onTimeline(this)) rows++; return out; }),
    t.mock.method(proto, 'iterate', function* (this: StatementSync, ...args: unknown[]) { const counted = onTimeline(this); for (const row of iterate.apply(this, args) as Iterable<unknown>) { if (counted) rows++; yield row; } }),
  ];
  try { return {result: await body(), rows}; } finally { for (const mock of mocks) mock.mock.restore(); }
}

// Spec: MUS-SPEC-20-1245A (docs/spec/clauses/20-performance.md#mus-spec-20-1245a)
test('opening a 100k-item chat reads at most 300 rows, and scrolling to the top shows all 100k in order', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'muster-open-tail-'));
  t.after(() => rm(dataDir, {recursive: true, force: true, maxRetries: 5, retryDelay: 200}));
  const {chatId, ids} = seedLongChat(dataDir);
  const service = createAgentService({dataDir, provider: idle, onEvent() {}});
  t.after(() => service.dispose());

  // Every row that crosses to the renderer, per history read.
  const reads: number[] = [];
  const whole = t.mock.method(AgentStore.prototype, 'timeline');
  const saved = new Map<string, string>();
  Object.assign(globalThis, {
    window: {addEventListener() {}, removeEventListener() {}, setTimeout, clearTimeout, muster: {
      invoke: async (command: string, input: never) => {
        const result = await service.invoke(command as never, input);
        if (command === 'chat.timeline') reads.push((result as {items: unknown[]}).items.length);
        return result;
      },
      subscribe: () => () => {},
    }},
    localStorage: {getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, value: string) => saved.set(key, value), removeItem: (key: string) => saved.delete(key)},
  });
  t.after(() => { delete (globalThis as {window?: unknown}).window; delete (globalThis as {localStorage?: unknown}).localStorage; });
  // The renderer store is browser code (extensionless imports): bundle it the way the renderer suites do.
  const here = dirname(fileURLToPath(import.meta.url)), outfile = join(here, '../dist/tests/chat-open-tail-store.mjs');
  await build({entryPoints: [join(here, '../src/renderer/store.ts')], outfile, bundle: true, platform: 'node', format: 'esm', packages: 'external', logLevel: 'silent'});
  const store = await import(pathToFileURL(outfile).href) as typeof import('../src/renderer/store.ts');

  const opened = await countTimelineRows(t, () => store.selectChat(chatId));
  assert.ok(opened.rows <= 300, `opening the chat reads at most 300 timeline rows from the database (read ${opened.rows})`);
  const shown = () => store.getState().timelines[chatId]?.value ?? [];
  assert.equal(whole.mock.callCount(), 0, 'opening the chat never reads its whole history');
  assert.deepEqual(reads, [300], 'opening the chat reads one page of at most 300 rows');
  assert.deepEqual(shown().map(item => item.id), ids.slice(-300), 'the chat opens on its latest 300 rows, in order');
  assert.equal(store.getState().timelineEarlier[chatId], 'more', 'and knows older rows exist');

  // Scrolling to the top loads older pages, one at a time, until the first row.
  let pages = 0;
  while (store.getState().timelineEarlier[chatId]) {
    assert.ok(++pages <= Math.ceil(ROWS / 300), 'paging up ends');
    assert.equal(store.getState().timelineEarlier[chatId], 'more', 'between pages the chat is ready for the next scroll, not stuck loading');
    const page = await countTimelineRows(t, () => store.loadEarlierTimeline(chatId));
    assert.equal(page.result, true, 'each page adds rows');
    assert.ok(page.rows <= 300, `a page reads at most 300 rows (read ${page.rows})`);
  }
  assert.ok(reads.every(count => count <= 300), 'no page reads more than 300 rows');
  assert.equal(whole.mock.callCount(), 0, 'paging never reads the whole history');
  const all = shown().map(item => item.id);
  assert.equal(all.length, ROWS, 'every row is shown once the top is reached');
  assert.equal(new Set(all).size, ROWS, 'no row is shown twice');
  assert.deepEqual(all, ids, 'rows keep their order');
  assert.equal(await store.loadEarlierTimeline(chatId), false, 'nothing is left to load');
});

// Spec: MUS-SPEC-20-1245B (docs/spec/clauses/20-performance.md#mus-spec-20-1245b)
test('a changed row older than the loaded page waits for its page, and a new row joins the end', () => {
  const row = (id: string, text = id): TimelineItem => ({id, chatId: 'c', kind: 'assistant', text, createdAt: '2026-01-01T00:00:00Z'});
  const replica = new TimelineReplica();
  replica.snapshot({items: [row('c3'), row('c4')], revision: 10, startSeq: 30, hasEarlier: true});
  // An old row's status changes and a new row arrives in the same patch.
  replica.patch({after: 10, revision: 11, items: [row('c1', 'c1 changed'), row('c5')], seqs: [10, 50]});
  assert.deepEqual(replica.value!.items.map(item => item.id), ['c3', 'c4', 'c5'], 'the old row is not appended at the end');
  // The page was read before that change reached the store: the newer copy wins.
  assert.equal(replica.prepend({items: [row('c1'), row('c2')], revision: 9, startSeq: 10, hasEarlier: false}), true);
  assert.deepEqual(replica.value!.items.map(item => `${item.id}:${item.text}`), ['c1:c1 changed', 'c2:c2', 'c3:c3', 'c4:c4', 'c5:c5']);
  replica.patch({after: 11, revision: 12, items: [row('c2', 'c2 changed')], seqs: [20]});
  assert.equal(replica.value!.items[1]!.text, 'c2 changed', 'a paged-in row updates in place');
  assert.equal(replica.hasEarlier, false);
});

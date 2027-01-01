/**
 * Performance budgets that run in CI (#1238). Each check counts work (rows read, bytes sent, characters parsed) on
 * synthetic data, never wall-clock time, so a slow or busy runner gives the same answer as a fast one.
 *
 * A budget the app does not meet yet is marked as a known failure with the issue that fixes it. The check still runs
 * and prints its measure. While the measure stays over the limit the test passes; once it is under the limit the test
 * fails and asks the fix PR to delete the mark, so the budget guards the fix from then on.
 * Run with MUSTER_PERF_STRICT=1 to ignore the marks and see every budget as a plain pass or fail.
 */
import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {StatementSync} from 'node:sqlite';
import {serialize} from 'node:v8';
import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import {unified} from 'unified';
import {createAgentService} from '../src/runtime/service.ts';
import {AgentStore} from '../src/runtime/store.ts';
import type {ProviderAdapter, ProviderResult} from '../src/runtime/provider.ts';
import type {AgentEvent} from '../src/shared/protocol.ts';
import type {Root, RootContent} from 'mdast';
import {createMarkdownSplitter} from '../src/renderer/markdown-blocks.ts';
import {createTimelineDeltaEncoder} from '../src/main/timeline-deltas.ts';

/** Known failures: budget name -> the issue whose fix brings the measure under the limit. Delete an entry in that fix. */
const KNOWN_OVER: Partial<Record<'chatOpenRows' | 'chatOpenBytes' | 'streamBytesPerToken' | 'markdownParseRatio', string>> = {
  chatOpenRows: 'https://github.com/musterhq/muster-code/issues/1245',
  chatOpenBytes: 'https://github.com/musterhq/muster-code/issues/1245',
};
const strict = process.env.MUSTER_PERF_STRICT === '1';

/** Prints each measure, then fails on the first budget that is broken (or on a known failure that is now fixed). */
function checkBudgets(t: TestContext, measures: {name: keyof typeof KNOWN_OVER; measured: number; limit: number; unit: string}[]): void {
  for (const {name, measured, limit, unit} of measures) {
    const known = strict ? undefined : KNOWN_OVER[name];
    t.diagnostic(`${name}: ${Math.round(measured * 100) / 100} ${unit} (limit ${limit})${known ? `; known failure, fixed by ${known}` : ''}`);
  }
  for (const {name, measured, limit, unit} of measures) {
    const known = strict ? undefined : KNOWN_OVER[name];
    if (!known) assert.ok(measured <= limit, `${name}: ${measured} ${unit} is over the limit of ${limit}`);
    else assert.ok(measured > limit, `${name} is now within its limit (${measured} ${unit} <= ${limit}). Delete its KNOWN_OVER entry (${known}) so this budget guards the fix.`);
  }
}

const info: ProviderAdapter['info'] = () => [{id: 'fx', name: 'Fixture', available: true, identityMasked: 'fx', models: [{id: 'm', name: 'M'}]}];
const idle: ProviderAdapter = {info, async run() { return {status: 'completed', finalMessage: 'ok'} as ProviderResult; }, async stop() { return true; }, dispose() {}};

/** Rows SQLite hands back from statements on the `timeline` table while `body` runs. */
async function countTimelineRows<T>(t: TestContext, body: () => Promise<T>): Promise<{rows: number; result: T}> {
  let rows = 0;
  const onTimeline = (statement: StatementSync) => /\btimeline\b/.test(statement.sourceSQL);
  const proto = StatementSync.prototype as unknown as Record<'all' | 'get' | 'iterate', (...args: unknown[]) => unknown>;
  const all = proto.all, get = proto.get, iterate = proto.iterate;
  t.mock.method(proto, 'all', function (this: StatementSync, ...args: unknown[]) { const out = all.apply(this, args) as unknown[]; if (onTimeline(this)) rows += out.length; return out; });
  t.mock.method(proto, 'get', function (this: StatementSync, ...args: unknown[]) { const out = get.apply(this, args); if (out !== undefined && onTimeline(this)) rows++; return out; });
  t.mock.method(proto, 'iterate', function* (this: StatementSync, ...args: unknown[]) { const counted = onTimeline(this); for (const row of iterate.apply(this, args) as Iterable<unknown>) { if (counted) rows++; yield row; } });
  try { return {result: await body(), rows}; } finally { t.mock.restoreAll(); }
}

// Spec: MUS-SPEC-20-1238A (docs/spec/clauses/20-performance.md#mus-spec-20-1238a)
test('opening a 100,000-item chat reads at most 300 timeline rows and sends at most 1 MB', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'muster-perf-open-'));
  t.after(() => rm(dataDir, {recursive: true, force: true, maxRetries: 5, retryDelay: 200}));
  const store = new AgentStore(dataDir);
  const chat = store.createChat({model: 'm', mode: 'agent'});
  // One SQL statement writes the rows through the store's own table and triggers; a JS loop would take a minute.
  const db = (store as unknown as {db: {prepare(sql: string): {run(...args: unknown[]): unknown}}}).db;
  db.prepare(`WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < 99999)
    INSERT INTO timeline (id, chat_id, kind, text, status, created_at, data)
    SELECT printf('perf-%06d', i), ?, CASE i % 2 WHEN 0 THEN 'user' ELSE 'assistant' END,
      CASE i % 2 WHEN 0 THEN printf('Question %d: why does the login test fail on CI only?', i)
        ELSE printf('Answer %d: the CI runner sets a different time zone, so the token expiry check is off by one hour.', i) END,
      CASE i % 2 WHEN 0 THEN NULL ELSE 'completed' END, strftime('%Y-%m-%dT%H:%M:%fZ', '2026-12-01', printf('+%d seconds', i)), NULL
    FROM n`).run(chat.id);
  store.close();

  const service = createAgentService({dataDir, provider: idle, onEvent() {}});
  t.after(() => service.dispose());
  // The same request the renderer makes when you click the chat (renderer/store.ts readTimeline).
  const {rows, result} = await countTimelineRows(t, () => service.invoke('chat.timeline', {id: chat.id, select: true, compact: true}));
  assert.ok(result.items.length > 0, 'the chat opens with its latest messages');
  assert.match(result.items.at(-1)!.text, /^Answer 99999:/, 'the newest message is on screen');
  checkBudgets(t, [
    {name: 'chatOpenRows', measured: rows, limit: 300, unit: 'rows'},
    {name: 'chatOpenBytes', measured: serialize(result).byteLength, limit: 1_000_000, unit: 'bytes'},
  ]);
});

// Spec: MUS-SPEC-20-1238B (docs/spec/clauses/20-performance.md#mus-spec-20-1238b)
test('streaming a 3,000-token reply sends at most 32 bytes to the window per token', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'muster-perf-stream-'));
  t.after(() => rm(dataDir, {recursive: true, force: true, maxRetries: 5, retryDelay: 200}));
  const batches = 60, perBatch = 50;
  let sent = 0, streaming = false, wake: (() => void) | undefined;
  // What main hands to the window (main/index.ts): a streaming reply crosses as appends (#1229).
  const toWindow = createTimelineDeltaEncoder();
  const onEvent = (event: AgentEvent) => {
    if (event.type === 'snapshot') return;
    const wire = toWindow.encode(event);
    if (!streaming) return;
    // Everything else the runtime sends to the window while the reply streams is reply traffic.
    sent += Buffer.byteLength(JSON.stringify(wire));
    wake?.();
  };
  /** One window update per batch, as a provider streams about 50 tokens per 33 ms publish. Counting a fixed number
   *  of batches, not a time span, keeps the measure the same on any machine. */
  const nextUpdate = () => new Promise<void>(resolve => { const timer = setTimeout(() => { wake = undefined; resolve(); }, 1_000); wake = () => { clearTimeout(timer); wake = undefined; resolve(); }; });
  let text = '';
  const provider: ProviderAdapter = {info, stop: async () => false, dispose() {}, run: async input => {
    input.onThreadReady?.('th'); input.onTurnAccepted?.({threadId: 'th', turnId: 'tu', dispatchState: 'dispatched'});
    streaming = true;
    for (let b = 0; b < batches; b++) {
      const update = nextUpdate();
      for (let i = 0; i < perBatch; i++) { const token = `w${(b * perBatch + i) % 1000} `; text += token; input.onDelta(token); }
      await update;
    }
    streaming = false;
    return {status: 'completed', finalMessage: '', threadId: 'th', turnId: 'tu', dispatchState: 'dispatched'};
  }};
  const service = createAgentService({dataDir, provider, onEvent});
  t.after(() => service.dispose());
  const chat = await service.invoke('chat.create', {});
  await service.invoke('chat.send', {id: chat.id, text: 'go', requestId: 'r1'});
  for (let i = 0; i < 500 && (await service.invoke('app.snapshot', undefined)).chats[0]!.status === 'running'; i++) await new Promise(resolve => setTimeout(resolve, 10));
  const reply = (await service.invoke('chat.timeline', {id: chat.id})).items.find(item => item.kind === 'assistant');
  assert.equal(reply?.text, text, 'the whole reply arrives');
  checkBudgets(t, [{name: 'streamBytesPerToken', measured: sent / (batches * perBatch), limit: 32, unit: 'bytes per token'}]);
});

/** About 4,000 words of ordinary prose: headings, paragraphs and lists, no code. */
function proseReply(): string {
  const sentence = (n: number) => `The release check ${n} reads the saved settings, compares them with the defaults and reports each difference in plain words. `;
  const parts: string[] = [];
  for (let section = 0; section < 12; section++) {
    parts.push(`## Section ${section + 1}\n\n`);
    for (let p = 0; p < 3; p++) parts.push(`${Array.from({length: 4}, (_, s) => sentence(section * 100 + p * 10 + s)).join('')}\n\n`);
    parts.push(`${Array.from({length: 4}, (_, i) => `- Step ${i + 1}: ${sentence(section * 100 + 50 + i)}`).join('\n')}\n\n`);
  }
  return parts.join('');
}

// Spec: MUS-SPEC-20-1238C (docs/spec/clauses/20-performance.md#mus-spec-20-1238c)
test('streaming a 4,000-word prose reply parses at most 3 characters of markdown per character of the reply', t => {
  const reply = proseReply();
  const processor = unified().use(remarkParse).use(remarkGfm);
  let parsed = 0;
  const split = createMarkdownSplitter(source => { parsed += source.length; return processor.parse(source) as Root; });
  const updates = 50;
  let tree: RootContent[] = [];
  for (let u = 1; u <= updates; u++) {
    const source = reply.slice(0, Math.round(reply.length * u / updates));
    const segments = split(source);
    assert.ok(segments, 'the prose reply is split into blocks, not rendered whole');
    tree = segments.flatMap(segment => segment.children);
  }
  assert.ok(reply.split(/\s+/).length >= 3_900, 'the reply is about 4,000 words');
  assert.deepEqual(tree, (processor.parse(reply) as Root).children, 'the streamed tree matches a full parse of the finished reply');
  checkBudgets(t, [{name: 'markdownParseRatio', measured: parsed / reply.length, limit: 3, unit: 'characters parsed per character'}]);
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fetchWorkers, parseArgs } from '../src/cli.ts';

// A fake server that pages exactly like `server.workers.list`: oldest first, `after` is the id of the last worker already received, 200 by default and 500 at most.
const fleet = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `w${String(i).padStart(5, '0')}`, name: `worker ${i}` }));
const server = (all: Array<{ id: string }>) => {
  const asked: Array<{ limit?: number; after?: string }> = [];
  const call = async (_command: string, input: { limit?: number; after?: string }) => {
    asked.push(input);
    const start = input.after ? all.findIndex(w => w.id === input.after) + 1 : 0;
    return all.slice(start, start + (input.limit ?? 200));
  };
  return { call, asked };
};

// Spec: MUS-SPEC-13-1266A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1266a)
test('worker list pages through every worker, and --limit stops early', async () => {
  const s = server(fleet(1234));
  const everything = await fetchWorkers(s.call, parseArgs(['worker', 'list']));
  assert.equal(everything.rows.length, 1234, 'a fleet of more than 200 is listed in full, not cut at the first page');
  assert.equal(everything.truncated, false);
  assert.equal(new Set(everything.rows.map(w => w.id)).size, 1234, 'no worker is listed twice');
  assert.ok(s.asked.length >= 3, 'it asked for more than one page');
  assert.ok(s.asked.every(a => a.limit === undefined || (a.limit >= 1 && a.limit <= 500)), 'every page size is one the server accepts');

  const few = server(fleet(1234));
  const first = await fetchWorkers(few.call, parseArgs(['worker', 'list', '--limit', '30']));
  assert.equal(first.rows.length, 30); assert.equal(first.truncated, true, 'it says there are more');
  assert.equal(few.asked.length, 1, 'it stops asking once --limit is reached');
  const exact = await fetchWorkers(server(fleet(30)).call, parseArgs(['worker', 'list', '--limit', '30']));
  assert.equal(exact.rows.length, 30); assert.equal(exact.truncated, false, 'exactly --limit workers is not "more"');
  assert.equal((await fetchWorkers(server(fleet(700)).call, parseArgs(['worker', 'list', '--all']))).rows.length, 700);
  await assert.rejects(() => fetchWorkers(server(fleet(3)).call, parseArgs(['worker', 'list', '--limit', 'many'])), /--limit/);
  await assert.rejects(() => fetchWorkers(server(fleet(3)).call, parseArgs(['worker', 'list', '--limit', '0'])), /--limit/);
});

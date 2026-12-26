import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { OutcomeReport } from '../src/store/cost-outcomes.ts';
import { CommandExecutor, type Job } from '../src/worker/executor.ts';
import { inProcess, scratch, skip, until, workspace } from './worker-harness.ts';

const job = (workDir: string): Job => ({ runId: randomUUID(), taskId: randomUUID(), projectId: 'p', title: 'Prüfung ✓', acceptance: '', workDir,
  signal: new AbortController().signal, budget: { wallMs: 5_000, bytes: 1_000_000 } });
const dirOf = (t: { after: (f: () => void) => void }) => { const dir = mkdtempSync(join(tmpdir(), 'usage ✓ ')); t.after(() => rmSync(dir, { recursive: true, force: true })); return dir; };
/** A program that writes the given text to usage.json (a single-quoted heredoc: nothing is expanded) and exits 0. */
const writes = (text: string, extra = '') => ({ w: { file: '/bin/sh', args: ['-c', `${extra}cat > usage.json <<'EOF'\n${text}\nEOF\necho done`] } });

// Spec: MUS-SPEC-13-1247A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1247a)
test('Command usage: a command may write usage.json next to its result; the executor reads it bounded and validated, and anything wrong means no usage, never an error', async t => {
  const run = async (spec: ReturnType<typeof writes>) => new CommandExecutor(spec, 'w').run(job(dirOf(t)));
  const good = await run(writes('{"inputTokens":1200,"outputTokens":300,"costMicro":4500,"model":"claude-sonnet-5-5"}'));
  assert.equal(good.ok, true);
  assert.equal(good.usage?.inputTokens, 1200); assert.equal(good.usage?.outputTokens, 300);
  assert.equal(good.usage?.costUsd, 0.0045, 'whole millionths of a dollar become dollars');
  assert.equal(good.usage?.model, 'claude-sonnet-5-5');
  assert.equal(good.usage?.synthetic, undefined, 'a command cannot label its own spend synthetic');
  assert.ok(Number.isInteger(good.usage?.durationMs) && good.usage!.durationMs >= 0, 'the wall time is measured by the executor, not claimed by the command');

  // Garbage of every shape: not JSON, wrong types, negative, fractional, unknown extra fields do not break the run and give no usage.
  for (const text of ['not json at all', '[1,2,3]', '{"inputTokens":"12","outputTokens":1,"costMicro":1,"model":"m"}', '{"inputTokens":-1,"outputTokens":1,"costMicro":1,"model":"m"}',
    '{"inputTokens":1.5,"outputTokens":1,"costMicro":1,"model":"m"}', '{"inputTokens":1,"outputTokens":1,"costMicro":1e99,"model":"m"}', '{"inputTokens":1,"outputTokens":1,"costMicro":1}',
    '{"inputTokens":1,"outputTokens":1,"costMicro":1,"model":"bad\\u0000model"}', '{"inputTokens":1,"outputTokens":1,"costMicro":1,"model":"m","accepted":true}']) {
    const r = await run(writes(text));
    assert.equal(r.ok, true, `the command still succeeded for ${text}`); assert.equal(r.usage, undefined, `no usage for ${text}`);
  }
  // No file at all, a directory in its place, and a file over the size cap.
  assert.equal((await new CommandExecutor({ w: { file: '/bin/sh', args: ['-c', 'echo done'] } }, 'w').run(job(dirOf(t)))).usage, undefined);
  assert.equal((await new CommandExecutor({ w: { file: '/bin/sh', args: ['-c', 'mkdir usage.json'] } }, 'w').run(job(dirOf(t)))).usage, undefined);
  const huge = await new CommandExecutor({ w: { file: '/bin/sh', args: ['-c', `printf '{"inputTokens":1,"outputTokens":1,"costMicro":1,"model":"m"}' > usage.json; head -c 100000 /dev/zero | tr '\\0' ' ' >> usage.json`] } }, 'w').run(job(dirOf(t)));
  assert.equal(huge.ok, true); assert.equal(huge.usage, undefined, 'a usage file over 4 KB is ignored');
  // A command that failed after writing the file still reports what it spent: the money is gone either way (the cost report counts it as wasted).
  const failed = await new CommandExecutor({ w: { file: '/bin/sh', args: ['-c', `echo '{"inputTokens":1,"outputTokens":1,"costMicro":1,"model":"m"}' > usage.json; exit 2`] } }, 'w').run(job(dirOf(t)));
  assert.equal(failed.ok, false);
  assert.equal(failed.usage?.inputTokens, 1, 'spend before a failure is still reported: it was spent');
});

// Spec: MUS-SPEC-13-1247B (docs/spec/clauses/13-muster-server.md#mus-spec-13-1247b)
test('Command usage: a real command worker reports usage.json through the gateway; the cost report counts it as real spend, and an oversized cost is clamped', async t => {
  if (skip(t)) return;
  const w = await workspace(t), dir = scratch(t);
  const projectId = await w.project('Finance');
  const lead = await w.person('lead', 'member'); await w.grant(projectId, lead, 'editor');
  const asLead = await w.session('lead');
  const { token, worker } = await w.createWorker('Command worker', [projectId], { maxActive: 2 });
  const owner = { id: worker.serviceUserId };
  const honest = await w.add(projectId, asLead, 'Honest cost [honest]', owner);
  const greedy = await w.add(projectId, asLead, 'Absurd cost [greedy]', owner);
  const silent = await w.add(projectId, asLead, 'No usage file [silent]', owner);
  // One program, three behaviours picked by the task title in task.json (the task text is data; the program is fixed by the operator).
  const program = join(dir, 'worker.sh');
  writeFileSync(program, `#!/bin/sh
if grep -q honest task.json; then printf '{"inputTokens":1000,"outputTokens":200,"costMicro":3000,"model":"m-1"}' > usage.json; fi
if grep -q greedy task.json; then printf '{"inputTokens":10,"outputTokens":10,"costMicro":900000000,"model":"m-1"}' > usage.json; fi
echo "Update: delivery note DN-77 lists 46 chairs received. 4 outstanding (46 of 50)."
`, { mode: 0o755 });
  const { runtime } = inProcess(w, token, dir, { lanes: 1, executor: new CommandExecutor({ main: { file: program, args: [] } }, 'main') });
  assert.equal(await runtime.run(), 'idle');
  await until(async () => (await Promise.all([honest, greedy, silent].map(x => w.task(projectId, x.id)))).every(x => x.state === 'review'), 15_000, 'all three tickets in review');
  for (const x of [honest, greedy, silent]) await w.call('project.tasks.verify', { projectId, id: x.id, revision: (await w.task(projectId, x.id)).revision, kind: 'review', notes: 'Checked against the delivery note.', requestId: randomUUID() }, w.adminSession);

  const rows = (await w.db.query('SELECT task_id, payload FROM hosted_task_usage ORDER BY reported_at')).rows as { task_id: string; payload: any }[];
  const of = (id: string) => rows.filter(r => r.task_id === id).map(r => r.payload);
  assert.equal(of(honest.id).length, 1); assert.equal(of(honest.id)[0].costMicro, 3000); assert.equal(of(honest.id)[0].synthetic, false);
  assert.equal(of(greedy.id).length, 1);
  assert.equal(of(greedy.id)[0].costMicro, (10 + 10) * 150 + 50_000, 'clamped to what 20 tokens can cost');
  assert.equal(of(greedy.id)[0].reportedCostMicro, 900_000_000, 'what the command claimed is kept beside it');
  assert.equal(of(silent.id).length, 0, 'a command that wrote no usage.json recorded none');

  const report = await w.call('server.cost.outcomes', {}, w.adminSession) as OutcomeReport;
  assert.equal(report.synthetic, false, 'a real command worker is not synthetic');
  assert.equal(report.totals.acceptedTickets, 3);
  assert.equal(report.totals.reports, 2);
  assert.equal(report.totals.acceptedWithoutUsage, 1, 'the silent ticket is accepted without any usage and the report says so');
  assert.equal(report.totals.totalUsd, 0.056, 'honest 3000 + clamped 53000 micro-dollars');
});

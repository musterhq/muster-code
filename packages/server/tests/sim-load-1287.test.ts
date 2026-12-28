import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { skip } from './worker-harness.ts';
import { renderReport, Sim, type SimReport } from './sim-harness.ts';

// SIMULATED load, soak and cost harness (see sim-harness.ts). The default run is a small smoke that CI can afford; the big runs are opt-in:
//   MUSTER_SIM_LOAD=1  [MUSTER_SIM_WORKERS=2000]            one wave of that many accounts, workers and tickets
//   MUSTER_SIM_SOAK=1  [MUSTER_SIM_SOAK_WORKERS=150] [MUSTER_SIM_SOAK_HOURS=8]   compressed soak with three kill drills
// Reports go to MUSTER_SIM_REPORT_DIR (default: ~/.muster-work/review/sim-b), never into the repository.
const reportDir = () => process.env.MUSTER_SIM_REPORT_DIR || join(process.env.HOME ?? '/tmp', '.muster-work', 'review', 'sim-b');
function save(name: string, report: SimReport) {
  const dir = reportDir(); mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${name}.json`), JSON.stringify(report, null, 2)); writeFileSync(join(dir, `${name}.md`), renderReport(report));
}
const failed = (r: SimReport) => r.invariants.filter(i => !i.ok).map(i => `${i.name}: ${i.detail}`);
/** MUSTER_SIM_VERBOSE=<file> appends a timestamped progress line there (the test runner holds console output until the test ends). */
const verbose = (m: string) => { if (process.env.MUSTER_SIM_VERBOSE) appendFileSync(process.env.MUSTER_SIM_VERBOSE, `${new Date().toISOString().slice(11, 23)} ${m}\n`); };
const pause = (ms: number) => new Promise(r => setTimeout(r, ms));

// Spec: MUS-SPEC-13-1287A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1287a)
test('Simulated load smoke: workers, reviewers and phones on the real server and PostgreSQL finish every ticket, with the caps, chains and cost report intact', { timeout: 300_000 }, async t => {
  if (skip(t)) return;
  // Keep both first-pass approvals and rework in every run, regardless of which worker finishes first.
  const sendBackWorkers = new Set([0, 5, 10, 15, 20]);
  const sim = new Sim({ sendBackWorkers, workers: 24, projects: 4, phones: 12, reviewers: 4, workMs: [40, 150], crashRate: 0, ledgerTurns: true, log: verbose });
  t.after(() => sim.close());
  await sim.setup(); await sim.seedPeople(); await sim.seedLedger(); await sim.connectPhones();
  sim.startActors(); await sim.addTasks(24); sim.releaseWorkers();
  assert.ok(await sim.waitUntil(() => sim.openTasks() === 0, 120_000, 'smoke tickets'), 'every ticket is accepted in time');
  await sim.checkpoint('end');
  const report = await sim.finish();
  assert.equal(report.simulated, true);
  assert.match(renderReport(report), /^# SIMULATED/);
  assert.deepEqual(failed(report), []);
  assert.equal(report.lifecycle.accepted, 24);
  assert.equal(report.lifecycle.sentBack, sendBackWorkers.size, 'each selected ticket was sent back and redone once');
  assert.equal((report.cost as { sentBackRounds: number }).sentBackRounds, sendBackWorkers.size);
  assert.ok((report.cost as { rejectedUsd: number }).rejectedUsd > 0);
  assert.ok(report.phones.delivery.decision && report.phones.delivery.decision.delivered > 0, 'phones heard decisions');
});

// Spec: MUS-SPEC-13-1287B (docs/spec/clauses/13-muster-server.md#mus-spec-13-1287b)
test('Simulated recovery: the server and PostgreSQL killed mid-work lose no accepted outcome and create no duplicate lease', { timeout: 300_000 }, async t => {
  if (skip(t)) return;
  const sim = new Sim({ workers: 16, projects: 3, phones: 6, reviewers: 3, workMs: [200, 500], crashRate: 0, log: verbose });
  t.after(() => sim.close());
  await sim.setup(); await sim.seedPeople(); await sim.connectPhones();
  sim.startActors(); await sim.addTasks(16); sim.releaseWorkers();
  await pause(600);
  await sim.killServer();
  await pause(400);
  await sim.crashDatabase();
  assert.ok(await sim.waitUntil(() => sim.openTasks() === 0, 150_000, 'tickets after the drills'), 'every ticket is accepted after both drills');
  await sim.checkpoint('after drills');
  const report = await sim.finish();
  assert.equal(report.chaos.length, 2);
  assert.deepEqual(failed(report), []);
});

// Spec: MUS-SPEC-13-1287C (docs/spec/clauses/13-muster-server.md#mus-spec-13-1287c)
test('Simulated load at scale (opt-in): thousands of accounts, workers and tickets, with latency, fairness and cost reported', { timeout: 3_600_000, skip: process.env.MUSTER_SIM_LOAD ? false : 'set MUSTER_SIM_LOAD=1' }, async t => {
  if (skip(t)) return;
  const workers = Number(process.env.MUSTER_SIM_WORKERS) || 2000;
  const sim = new Sim({ workers, phones: Math.min(workers, Number(process.env.MUSTER_SIM_PHONES) || 400), crashRate: 0.01, workMs: [200, 1500], ledgerTurns: true, log: m => console.log(m) });
  t.after(() => sim.close());
  const t0 = Date.now();
  await sim.setup(); await sim.seedPeople(); await sim.seedLedger(); await sim.connectPhones(); await sim.checkpoint('before');
  console.log(`seeded in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  sim.startActors(); await sim.addTasks(workers); sim.releaseWorkers();
  const ff = sim.ffLoop(() => sim.openTasks() === 0);
  const done = await sim.waitUntil(() => sim.openTasks() === 0, 3_000_000, 'load tickets');
  await sim.checkpoint('after'); const report = await sim.finish(); await ff;
  save('load', report); console.log(renderReport(report));
  assert.ok(done, 'all tickets reached a decision');
  assert.deepEqual(failed(report), []);
});

// Spec: MUS-SPEC-13-1287D (docs/spec/clauses/13-muster-server.md#mus-spec-13-1287d)
test('Simulated eight-hour soak (opt-in): hourly bursts on a fake backup clock with the server and PostgreSQL killed along the way', { timeout: 7_200_000, skip: process.env.MUSTER_SIM_SOAK ? false : 'set MUSTER_SIM_SOAK=1' }, async t => {
  if (skip(t)) return;
  const workers = Number(process.env.MUSTER_SIM_SOAK_WORKERS) || 150, hours = Number(process.env.MUSTER_SIM_SOAK_HOURS) || 8;
  const drills: Record<number, 'server' | 'database' | 'both'> = { 3: 'server', 5: 'database', 7: 'both' };
  const sim = new Sim({ workers, phones: Math.min(workers, 60), crashRate: 0.03, workMs: [150, 900], ledgerTurns: false, log: m => console.log(m) });
  t.after(() => sim.close());
  await sim.setup(); await sim.seedPeople(); await sim.connectPhones(); sim.startActors(); sim.releaseWorkers();
  await sim.checkpoint('hour 0');
  let allDone = true, soaking = true; const ff = sim.ffLoop(() => !soaking);
  for (let h = 1; h <= hours; h++) {
    const before = sim.acceptedCount(), added = (await sim.addTasks(workers)).length;
    const drill = drills[h];
    if (drill) { await pause(1500); if (drill === 'server') await sim.killServer(); else if (drill === 'database') await sim.crashDatabase(); else await sim.crashBoth(); }
    const ok = await sim.waitUntil(() => sim.acceptedCount() >= before + added, 900_000, `hour ${h}`); allDone &&= ok;
    await sim.checkpoint(`hour ${h}`, { advanceBackup: true });
    console.log(`hour ${h}: ${added} tickets${drill ? `, drill: ${drill}` : ''}, accepted ${sim.acceptedCount()}`);
  }
  const report = await sim.finish(); soaking = false; await ff;
  save('soak', report); console.log(renderReport(report));
  assert.ok(allDone, 'every hour finished');
  assert.deepEqual(failed(report), []);
});

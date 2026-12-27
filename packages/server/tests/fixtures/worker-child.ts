// A real worker process for crash tests. argv[2] is JSON; the worker token comes from the environment, as it does in production.
import { join } from 'node:path';
import { FakeExecutor } from '../../src/worker/executor.ts';
import { ReceiptJournal } from '../../src/worker/journal.ts';
import { WorkerRuntime } from '../../src/worker/runtime.ts';
import { HttpTransport } from '../../src/worker/transport.ts';

const o = JSON.parse(process.argv[2]!) as { gateway: string; stateDir: string; effectsFile: string; killAt?: string; killAfter?: number; lanes?: number;
  heartbeatMs?: number; taskWallMs?: number; wallSkewMs?: number; maxIdleMs?: number; abortGraceMs?: number };
let seen = 0;
const clock = { wallMs: () => Date.now() + (o.wallSkewMs ?? 0), monoMs: () => Number(process.hrtime.bigint() / 1000n) / 1000,
  sleep: (ms: number, signal?: AbortSignal) => new Promise<void>(resolve => { if (signal?.aborted) return resolve(); const done = () => { clearTimeout(t); signal?.removeEventListener('abort', done); resolve(); }; const t = setTimeout(done, ms); signal?.addEventListener('abort', done, { once: true }); }) };
const runtime = new WorkerRuntime({
  transport: new HttpTransport(o.gateway, process.env.MUSTER_WORKER_TOKEN!), executor: new FakeExecutor(o.effectsFile),
  journal: new ReceiptJournal(join(o.stateDir, 'journal')), workRoot: join(o.stateDir, 'work'), clock,
  lanes: o.lanes ?? 1, idleExit: true, heartbeatMs: o.heartbeatMs ?? 1_000, taskWallMs: o.taskWallMs ?? 60_000, maxIdleMs: o.maxIdleMs ?? 200, abortGraceMs: o.abortGraceMs ?? 300,
  // kill -9 at a named point: the process gets no chance to flush, close or clean up.
  fault: point => { if (point === o.killAt && ++seen > (o.killAfter ?? 0)) process.kill(process.pid, 'SIGKILL'); },
  log: (event, detail) => process.stdout.write(JSON.stringify({ event, ...detail }) + '\n'),
});
process.stdout.write(JSON.stringify({ event: 'exit', reason: await runtime.run() }) + '\n');
process.exit(0);

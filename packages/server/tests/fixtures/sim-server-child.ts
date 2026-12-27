/**
 * SIMULATION ONLY. A real MusterServer on PostgreSQL in its own OS process, so the harness can read its memory, kill it without warning and start it again.
 * argv[2] = JSON { dataDir, runtimeDir, port, first }. Environment: MUSTER_SERVER_DATABASE_URL and the usual MUSTER_SERVER_* variables.
 * Commands on stdin (one per line): `advance <ms>` moves the backup timer's clock, `mem` replies with the memory and clock, `gc` forces a collection first.
 * Output on stdout: `READY {json}` once, then `MEM {json}` for each `mem`.
 */
import { defaultConfig } from '../../src/config.ts';
import { MusterServer } from '../../src/server.ts';
import { createInterface } from 'node:readline';

const o = JSON.parse(process.argv[2]!) as { dataDir: string; runtimeDir: string; port: number; first: boolean; backupTickMs?: number; clock0?: number };
const clock = { t: o.clock0 ?? Date.now() };
const server = new MusterServer({ dataDir: o.dataDir, runtimeDir: o.runtimeDir, log: () => undefined,
  config: { ...defaultConfig(), host: '127.0.0.1', port: o.port, database: 'postgres' as const }, backupClock: () => clock.t, backupTickMs: o.backupTickMs ?? 250 });
await server.open(true);
if (o.first) await server.accounts.initOwner({ username: 'owner', password: 'correct horse battery' });
const url = await server.start();
const stop = async () => { await server.stop().catch(() => undefined); process.exit(0); };
process.on('SIGTERM', () => { void stop(); });
// The harness holds stdin open for the life of the run; if it dies, the server must not outlive it.
process.stdin.on('end', () => process.exit(0));
createInterface({ input: process.stdin }).on('line', line => {
  const [cmd, arg] = line.trim().split(/\s+/);
  if (cmd === 'advance') clock.t += Number(arg);
  if (cmd === 'gc') (globalThis as { gc?: () => void }).gc?.();
  if (cmd === 'mem' || cmd === 'gc') { const m = process.memoryUsage(); console.log(`MEM ${JSON.stringify({ rss: m.rss, heapUsed: m.heapUsed, external: m.external, clock: clock.t, handles: (process as unknown as { _getActiveHandles?: () => unknown[] })._getActiveHandles?.().length ?? null })}`); }
});
console.log(`READY ${JSON.stringify({ url, pid: process.pid })}`);

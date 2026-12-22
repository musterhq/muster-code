/** `muster-server worker run`: the long-running worker process. Reads its credential from the environment or a 0600 file, never argv. */
import { readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { flag, flagList, type Parsed } from '../cli.ts';
import { CommandExecutor, reapOrphans } from './executor.ts';
import { ReceiptJournal } from './journal.ts';
import { WorkerRuntime } from './runtime.ts';
import { HttpTransport } from './transport.ts';

export class WorkerUsage extends Error {}

export async function runWorkerProcess(p: Parsed): Promise<void> {
  const server = flag(p, 'server');
  if (!server || !/^https?:\/\/[^/]+/.test(server)) throw new WorkerUsage('--server must be the Muster Server URL.');
  const tokenFile = flag(p, 'token-file');
  let token = process.env.MUSTER_WORKER_TOKEN ?? '';
  if (!token && tokenFile) {
    if (process.platform !== 'win32' && (statSync(tokenFile).mode & 0o077)) throw new WorkerUsage(`${tokenFile} must be readable by its owner only (chmod 600).`);
    token = readFileSync(tokenFile, 'utf8').trim();
  }
  if (!token) throw new WorkerUsage('Set MUSTER_WORKER_TOKEN or pass --token-file. The credential is never accepted on the command line.');
  const stateDir = resolve(flag(p, 'state-dir') ?? join(process.env.HOME ?? '.', '.muster-worker'));
  const command = flag(p, 'command');
  if (!command) throw new WorkerUsage('--command <absolute path> is required: the one program this worker may run. Task text is passed as task.json, never as arguments.');
  const executor = new CommandExecutor({ main: { file: command, args: flagList(p, 'arg') } }, 'main');
  // A previous process of this worker may have died with a command still running: stop it before taking work.
  const stopped = await reapOrphans(join(stateDir, 'work'));
  if (stopped.length) process.stdout.write(JSON.stringify({ at: new Date().toISOString(), event: 'orphans-stopped', pids: stopped }) + '\n');
  const runtime = new WorkerRuntime({
    transport: new HttpTransport(server, token), executor,
    journal: new ReceiptJournal(join(stateDir, 'journal')), workRoot: join(stateDir, 'work'),
    lanes: Number(flag(p, 'lanes') ?? 1), idleExit: p.bools.has('once'),
    taskWallMs: Number(flag(p, 'task-minutes') ?? 25) * 60_000,
    taskBytes: Number(flag(p, 'task-megabytes') ?? 256) * 1024 * 1024,
    log: (event, detail) => process.stdout.write(JSON.stringify({ at: new Date().toISOString(), event, ...detail }) + '\n'),
  });
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => runtime.stop('stopped'));
  const reason = await runtime.run();
  process.stdout.write(JSON.stringify({ at: new Date().toISOString(), event: 'exit', reason }) + '\n');
  if (reason === 'revoked') process.exitCode = 3;
}

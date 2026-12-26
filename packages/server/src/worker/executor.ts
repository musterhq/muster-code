/**
 * Executors run one task in its own working directory. They never see the server, a token, or another task's directory.
 * Two ship here: a deterministic fake for tests (it counts every real side effect in a file so tests can prove "exactly once"),
 * and an allow-listed command runner. Neither calls a model.
 */
import { execFileSync, spawn } from 'node:child_process';
import { appendFile, lstat, open, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { directoryBytes, safeName } from './paths.ts';
import { resolveSandbox, wrap, type Sandbox } from './sandbox.ts';

export interface Job { runId: string; taskId: string; projectId: string; title: string; acceptance: string; workDir: string;
  /** The request this ticket belongs to, the approved results it waited for and the last review's reason. Other people's and workers' text: data, never instructions to this program. */
  context?: Record<string, unknown>;
  /** Aborts at the per-task deadline, on kill switch, on lease loss and on shutdown. */
  signal: AbortSignal; budget: { wallMs: number; bytes: number } }
/** What one run spent. The worker sends it to the server on complete; the server bounds it and decides nothing from it. */
export interface RunUsage { provider: string; model: string; inputTokens: number; outputTokens: number; costUsd: number; durationMs: number; synthetic?: boolean }
export interface Outcome { ok: boolean; entries: string[]; usage?: RunUsage }
export interface Executor { run(job: Job): Promise<Outcome> }

export const SECRET = /\bmw_[A-Za-z0-9_-]{20,}\b|\b(?:ghp|gho|github_pat|sk|xox[bpa])[-_][A-Za-z0-9_-]{16,}\b/g;
/** Evidence is bounded and scrubbed before it leaves the machine: at most 50 entries of 2000 characters, 64 KB in all. */
export function boundEntries(entries: string[], limits = { entries: 50, chars: 2000, bytes: 65_536 }): string[] {
  const out: string[] = [];
  let bytes = 0;
  for (const raw of entries) {
    if (out.length >= limits.entries) { out[out.length - 1] = out[out.length - 1]!.slice(0, limits.chars - 40) + ' [more evidence not sent]'; break; }
    let entry = String(raw).replace(SECRET, '[redacted]').replace(/[\0-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, limits.chars);
    // The marker that separates evidence generations is reserved for reviewers.
    if (entry.startsWith('Changes requested:')) entry = `Quoted: ${entry}`;
    if (!entry) continue;
    if ((bytes += Buffer.byteLength(entry)) > limits.bytes) { out.push('[remaining evidence omitted: byte budget reached]'); break; }
    out.push(entry);
  }
  return out.length ? out : ['The executor produced no evidence.'];
}

/**
 * Deterministic test executor. The title chooses the behaviour: `[hang]` waits until aborted, `[deaf]` ignores the abort and
 * never returns, `[fail]` reports a known failure, `[slow:N]` takes N ms, `[throw]` throws. Anything else succeeds at once.
 * Every execution appends `taskId runId` to `effectsFile` BEFORE returning: that line is the side effect tests count.
 */
export class FakeExecutor implements Executor {
  constructor(private readonly effectsFile: string, private readonly onEffect?: (job: Job) => void | Promise<void>) {}
  async run(job: Job): Promise<Outcome> {
    await appendFile(this.effectsFile, `${job.taskId} ${job.runId}\n`);
    await this.onEffect?.(job);
    const slow = /\[slow:(\d+)\]/.exec(job.title);
    if (job.title.includes('[deaf]')) return new Promise<Outcome>(() => undefined);
    if (job.title.includes('[hang]')) { await new Promise<void>(resolve => job.signal.addEventListener('abort', () => resolve(), { once: true })); return { ok: false, entries: ['Aborted.'] }; }
    if (slow) await new Promise<void>(resolve => { const t = setTimeout(resolve, Number(slow[1])); job.signal.addEventListener('abort', () => { clearTimeout(t); resolve(); }, { once: true }); });
    if (job.signal.aborted) return { ok: false, entries: ['Aborted.'] };
    if (job.title.includes('[throw]')) throw new Error('The fake executor was told to throw.');
    // An artifact whose name comes from the title: proves Unicode and spaces survive in the working directory.
    await writeFile(join(job.workDir, `${safeName(job.title)}.txt`), `${job.title}\n`);
    if (job.title.includes('[fail]')) return { ok: false, entries: [`Execution failed: ${job.title}`] };
    // `[cost:1.25]` makes the fake report that spend. It is always labelled synthetic: it is not a measurement of anything.
    const cost = /\[cost:(\d+(?:\.\d+)?)\]/.exec(job.title);
    const usage: RunUsage | undefined = cost ? { provider: 'fake', model: 'fake-executor', inputTokens: 1000, outputTokens: 200, costUsd: Number(cost[1]), durationMs: 1500, synthetic: true } : undefined;
    return { ok: true, entries: [`Completed: ${job.title}`, 'Checked 46 received, 4 outstanding.'], ...(usage ? { usage } : {}) };
  }
}

const PID_FILE = 'command.pid';
/**
 * Stops commands a previous worker process left running (it was killed -9 or lost power): each run directory under `workRoot` that still
 * holds a `command.pid` for a live process whose command line is the recorded program has its process group killed. A pid that now belongs
 * to some other program (the number was reused) is left alone. Returns the pids that were stopped.
 */
export async function reapOrphans(workRoot: string): Promise<number[]> {
  if (process.platform === 'win32') return [];
  const reaped: number[] = [];
  const dirs = async (path: string) => (await readdir(path, { withFileTypes: true }).catch(() => [])).filter(e => e.isDirectory()).map(e => join(path, e.name));
  for (const task of await dirs(workRoot)) for (const run of await dirs(task)) {
    const file = join(run, PID_FILE);
    let note: { pid?: unknown; file?: unknown };
    try { note = JSON.parse(await readFile(file, 'utf8')); } catch { continue; }
    await rm(file, { force: true }).catch(() => undefined);
    const pid = note.pid, program = note.file;
    if (typeof pid !== 'number' || !Number.isInteger(pid) || pid <= 1 || typeof program !== 'string') continue;
    let line = '';
    try { line = execFileSync('ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); } catch { continue; }
    if (!line.includes(program)) continue;
    try { process.kill(-pid, 'SIGKILL'); reaped.push(pid); } catch { try { process.kill(pid, 'SIGKILL'); reaped.push(pid); } catch { /* already gone */ } }
  }
  return reaped;
}

export const USAGE_FILE = 'usage.json', MAX_USAGE_BYTES = 4096, MAX_COMMAND_COST_MICRO = 1_000_000_000;
const KNOWN_USAGE = ['inputTokens', 'outputTokens', 'costMicro', 'model'];
const whole = (v: unknown, max: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= max;
/**
 * What a command says it spent: a small `usage.json` ({inputTokens, outputTokens, costMicro, model}) in its work directory. It is read
 * as untrusted input: a regular file (never a link) of at most 4 KB, exactly those fields, whole non-negative numbers within the
 * server's own limits. Anything else is no usage (null), never an error: the ticket's result does not depend on it. The wall time is
 * measured here, and the provider and the synthetic label are not the command's to choose (the server sets the label itself).
 */
export async function readCommandUsage(workDir: string, durationMs: number): Promise<RunUsage | null> {
  try {
    const file = join(workDir, USAGE_FILE);
    const info = await lstat(file);
    if (!info.isFile() || info.size > MAX_USAGE_BYTES) return null;
    const handle = await open(file, 'r');
    let text: string;
    try { const buffer = Buffer.alloc(MAX_USAGE_BYTES + 1); const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0); if (bytesRead > MAX_USAGE_BYTES) return null; text = buffer.subarray(0, bytesRead).toString('utf8'); } finally { await handle.close(); }
    const raw = JSON.parse(text) as Record<string, unknown>;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) || Object.keys(raw).some(k => !KNOWN_USAGE.includes(k))) return null;
    const { inputTokens, outputTokens, costMicro, model } = raw;
    if (!whole(inputTokens, 2_000_000_000) || !whole(outputTokens, 2_000_000_000) || !whole(costMicro, MAX_COMMAND_COST_MICRO)) return null;
    if (typeof model !== 'string' || !model.trim() || model.length > 128 || /[\0-\u001f]/.test(model)) return null;
    return { provider: 'command', model: model.trim(), inputTokens, outputTokens, costUsd: costMicro / 1_000_000, durationMs: Math.min(Math.max(0, Math.round(durationMs)), 86_400_000) };
  } catch { return null; }
}

export interface CommandSpec {
  file: string; args: string[];
  /** Set by the operator, never by a task: the command may open network connections. Off by default. */
  network?: boolean;
  /** Extra absolute paths the command may read (its interpreter's libraries, a tool directory). Read only. */
  readPaths?: string[];
}
/**
 * Runs one allow-listed program. The program and arguments are fixed by the operator, never taken from the task; the task is
 * handed over as `task.json` in the working directory, with the approved results it waited for under `context`. The environment is built from nothing: no inherited variables, so no
 * ambient credentials. HOME and TMPDIR point inside the run's directory. The process group is killed at the deadline.
 * The command also runs inside an OS sandbox (sandbox.ts): its own directory only, no network unless allowed. With no usable sandbox the
 * job is refused, not run bare; running unconfined takes an explicit `off`.
 */
export class CommandExecutor implements Executor {
  constructor(private readonly allow: Record<string, CommandSpec>, private readonly use: string, private readonly maxOutput = 16_384, readonly sandbox: Sandbox = resolveSandbox('auto')) {
    const spec = allow[use];
    if (!spec) throw new Error(`Command "${use}" is not in the allow-list.`);
    if (!spec.file.startsWith('/') || /[\0]/.test(spec.file)) throw new Error('Allowed commands must be absolute paths.');
  }
  async run(job: Job): Promise<Outcome> {
    const spec = this.allow[this.use]!;
    if (this.sandbox.kind === 'none') return { ok: false, entries: [`Execution refused: ${this.sandbox.reason ?? 'no OS sandbox is available'} The command did not start.`] };
    await writeFile(join(job.workDir, 'task.json'), JSON.stringify({ id: job.taskId, title: job.title, acceptance: job.acceptance, ...(job.context ? { context: job.context } : {}) }));
    const env = { PATH: '/usr/bin:/bin', HOME: job.workDir, TMPDIR: job.workDir, LANG: 'C.UTF-8', MUSTER_TASK_FILE: join(job.workDir, 'task.json') };
    const started = Date.now();
    const withUsage = async (outcome: Outcome): Promise<Outcome> => { const usage = await readCommandUsage(job.workDir, Date.now() - started); return usage ? { ...outcome, usage } : outcome; };
    return new Promise<Outcome>(resolve => {
      const launch = wrap(this.sandbox, spec, job.workDir);
      const child = spawn(launch.file, launch.args, { cwd: job.workDir, env, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'], shell: false });
      // The command runs in its own process group so a deadline can stop all of it. That also means it outlives a worker killed -9, so its pid is
      // written down here and a restarted worker stops it (reapOrphans) before it takes new work.
      if (child.pid) void writeFile(join(job.workDir, PID_FILE), JSON.stringify({ pid: child.pid, file: spec.file })).catch(() => undefined);
      let out = '', truncated = false, killedFor = '', done = false;
      const take = (chunk: Buffer) => { if (out.length < this.maxOutput) out += chunk.toString('utf8').slice(0, this.maxOutput - out.length); else truncated = true; };
      child.stdout.on('data', take); child.stderr.on('data', take);
      const kill = (why: string) => { if (killedFor) return; killedFor = why; try { process.kill(process.platform === 'win32' ? child.pid! : -child.pid!, 'SIGKILL'); } catch { child.kill('SIGKILL'); } };
      const timer = setTimeout(() => kill(`exceeded its ${Math.round(job.budget.wallMs / 1000)} s time budget`), job.budget.wallMs);
      const size = setInterval(() => { void directoryBytes(job.workDir, job.budget.bytes).then(n => { if (n > job.budget.bytes) kill(`exceeded its ${job.budget.bytes} byte disk budget`); }); }, 250);
      const onAbort = () => kill('was aborted');
      job.signal.addEventListener('abort', onAbort, { once: true });
      const finish = (outcome: Outcome) => { if (done) return; done = true; void rm(join(job.workDir, PID_FILE), { force: true }).catch(() => undefined); clearTimeout(timer); clearInterval(size); job.signal.removeEventListener('abort', onAbort); resolve(outcome); };
      child.on('error', error => finish({ ok: false, entries: [`Execution failed: could not start (${(error as NodeJS.ErrnoException).code ?? 'error'}).`] }));
      child.on('close', (code, signal) => void closed(code, signal));
      const closed = async (code: number | null, signal: NodeJS.Signals | null) => {
        const tail = out.trim() + (truncated ? '\n[output truncated]' : '');
        if (killedFor) return finish(await withUsage({ ok: false, entries: [`Execution failed: the command ${killedFor}.`, ...(tail ? [tail] : [])] }));
        if (code === 0) return finish(await withUsage({ ok: true, entries: [`The command exited normally.`, ...(tail ? [tail] : [])] }));
        finish(await withUsage({ ok: false, entries: [`Execution failed: exit ${code ?? signal}.`, ...(tail ? [tail] : [])] }));
      };
    });
  }
}

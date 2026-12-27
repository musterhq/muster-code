/**
 * OS sandbox for worker commands. The environment of a command is already built from nothing (executor.ts); this confines what the
 * process can touch on the machine: it may read the system programs it needs, read and write its own work directory, and nothing
 * else (not the person's home, not the server's keys or data, not another task's directory), and it has no network unless the operator
 * allowed it for that command.
 *
 * macOS: /usr/bin/sandbox-exec with a generated profile (deny by default). Linux: bubblewrap (bwrap). Anywhere else, or when the tool is
 * missing or cannot be used, the answer is `none` and the executor REFUSES the job: an unsandboxed run is only ever the operator's explicit
 * choice (`--sandbox off`), reported to the server and shown in the readiness check.
 *
 * Not covered: a sandbox cannot stop a command spending CPU, memory or disk inside its directory (the deadline and the byte budget do), and
 * file metadata (does this path exist) stays visible on macOS because dyld and path resolution need it; file contents do not.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import type { CommandSpec } from './executor.ts';

/** `macos` and `bwrap` confine the command; `off` is the operator's explicit choice; `none` means no tool was usable (jobs are refused). */
export type SandboxKind = 'macos' | 'bwrap' | 'off' | 'none';
export interface Sandbox { kind: SandboxKind; /** Why a job cannot run (kind none) or a note for the log. */ reason?: string }
/** What the worker tells the server about itself. `unavailable` is how `none` is reported. */
export type SandboxReport = 'macos' | 'bwrap' | 'off' | 'unavailable';
export const reportOf = (s: Sandbox): SandboxReport => (s.kind === 'none' ? 'unavailable' : s.kind);
export const SANDBOX_REPORTS: readonly string[] = ['macos', 'bwrap', 'off', 'unavailable'];

export interface Probe { platform: NodeJS.Platform; exists(path: string): boolean; /** Runs a harmless command under the tool: true if the tool works here (it can fail inside another sandbox or a container without user namespaces). */ probe(kind: 'macos' | 'bwrap'): boolean }
const SANDBOX_EXEC = '/usr/bin/sandbox-exec';
const BWRAP_CANDIDATES = ['/usr/bin/bwrap', '/usr/local/bin/bwrap', '/bin/bwrap'];
export const bwrapPath = (exists: (p: string) => boolean = existsSync): string | null => BWRAP_CANDIDATES.find(p => exists(p)) ?? null;

const realProbe: Probe = {
  platform: process.platform, exists: existsSync,
  probe(kind) {
    try {
      if (kind === 'macos') execFileSync(SANDBOX_EXEC, ['-p', '(version 1)(allow default)', '/usr/bin/true'], { stdio: 'ignore', timeout: 5000 });
      else execFileSync(bwrapPath() ?? 'bwrap', ['--ro-bind', '/usr', '/usr', '--symlink', 'usr/bin', '/bin', '--symlink', 'usr/lib', '/lib', '--symlink', 'usr/lib64', '/lib64', '--unshare-all', '/usr/bin/true'], { stdio: 'ignore', timeout: 5000 });
      return true;
    } catch { return false; }
  },
};
let cached: Sandbox | undefined;

/** Picks the sandbox for this machine. `off` is honoured only when asked for by name. `auto` never falls back to running bare. */
export function resolveSandbox(mode: 'auto' | 'off', env: Partial<Probe> = {}): Sandbox {
  if (mode === 'off') return { kind: 'off', reason: 'Worker sandbox is off by choice: commands run with this worker\'s own access to the machine.' };
  const real = Object.keys(env).length === 0;
  if (real && cached) return cached;
  const p = { ...realProbe, ...env };
  let result: Sandbox;
  if (p.platform === 'darwin') result = p.exists(SANDBOX_EXEC) && p.probe('macos') ? { kind: 'macos' }
    : { kind: 'none', reason: 'The macOS sandbox (sandbox-exec) is not usable here, for example because this worker already runs inside another sandbox.' };
  else if (p.platform === 'linux') result = bwrapPath(p.exists) && p.probe('bwrap') ? { kind: 'bwrap' }
    : { kind: 'none', reason: 'No usable OS sandbox: install bubblewrap (bwrap) and allow user namespaces, or start the worker with --sandbox off to accept running commands unconfined.' };
  else result = { kind: 'none', reason: `This operating system (${p.platform}) has no supported worker sandbox.` };
  if (result.kind === 'none' && !/--sandbox off/.test(result.reason!)) result.reason += ' Start the worker with --sandbox off to accept running commands unconfined.';
  if (real) cached = result;
  return result;
}

/** A path goes into a profile or an argument list only if it is absolute and carries no control characters or quotes that could end the string. */
function safePath(path: string): string {
  if (!path.startsWith('/') || /[\0-\u001f"\\]/.test(path)) throw new Error('Refusing an unsafe path in the sandbox profile.');
  return path;
}
const real = (path: string): string => { try { return realpathSync(path); } catch { return path; } };

/** macOS system locations a program needs to start: libraries, frameworks, the dyld cache, timezone and locale data, and the usual command directories. */
const MAC_READ = ['/usr', '/bin', '/sbin', '/System', '/Library/Preferences/Logging', '/Library/Apple', '/private/var/db/dyld', '/private/var/db/timezone', '/private/var/select'];
/** The deny-by-default macOS profile for one run. The work directory is the only place the command may write. */
export function seatbeltProfile(workDir: string, spec: CommandSpec): string {
  const work = safePath(real(workDir));
  const reads = [...new Set([...MAC_READ, real(spec.file), ...(spec.readPaths ?? []).map(p => real(p))])].map(safePath);
  return [
    '(version 1)', '(deny default)',
    // The baseline every system process gets (dyld, libc, logging, locale); it grants no access to user files and no network of its own kind we do not deny below.
    '(import "system.sb")',
    '(allow process-fork)', '(allow process-exec)',
    `(allow file-read* ${reads.map(p => `(subpath "${p}")`).join(' ')})`,
    `(allow file-read* file-write* (subpath "${work}"))`,
    '(allow file-write* (literal "/dev/null") (literal "/dev/dtracehelper"))',
    spec.network ? '(allow network*)' : '(deny network*)',
  ].join('\n');
}

/** The bubblewrap arguments for one run (Linux): the system read-only, the work directory writable, a private /tmp, /proc and /dev, no network unless allowed. */
export function bwrapArguments(workDir: string, spec: CommandSpec): string[] {
  const work = safePath(workDir);
  const args = ['--die-with-parent', '--new-session', '--unshare-pid', '--unshare-ipc', '--unshare-uts', '--unshare-cgroup-try'];
  if (!spec.network) args.push('--unshare-net');
  args.push('--ro-bind', '/usr', '/usr', '--symlink', 'usr/bin', '/bin', '--symlink', 'usr/sbin', '/sbin', '--symlink', 'usr/lib', '/lib', '--symlink', 'usr/lib64', '/lib64');
  args.push('--ro-bind-try', '/etc/ld.so.cache', '/etc/ld.so.cache', '--ro-bind-try', '/etc/localtime', '/etc/localtime', '--ro-bind-try', '/etc/ssl', '/etc/ssl', '--ro-bind-try', '/etc/ca-certificates', '/etc/ca-certificates');
  // On Debian and Ubuntu many programs (nc, editor, java, python3 on some images) are links through /etc/alternatives; without it they do not exist inside.
  args.push('--ro-bind-try', '/etc/alternatives', '/etc/alternatives');
  if (spec.network) args.push('--ro-bind-try', '/etc/resolv.conf', '/etc/resolv.conf', '--ro-bind-try', '/etc/hosts', '/etc/hosts');
  args.push('--proc', '/proc', '--dev', '/dev', '--tmpfs', '/tmp');
  // /bin, /sbin, /lib and /lib64 are symlinks into /usr above (merged-/usr, as on current Debian, Ubuntu and Fedora): bwrap cannot bind onto a symlink, so a program under them is already there.
  for (const extra of [spec.file, ...(spec.readPaths ?? [])].map(safePath)) if (!/^\/(?:usr|bin|sbin|lib|lib64)\//.test(extra) && !work.startsWith(extra + '/')) args.push('--ro-bind-try', extra, extra);
  args.push('--bind', work, work, '--chdir', work);
  return args;
}

/** The program and arguments to actually spawn for one run. Throws for kind none (the executor refuses before getting here). */
export function wrap(sandbox: Sandbox, spec: CommandSpec, workDir: string): { file: string; args: string[] } {
  if (sandbox.kind === 'off') return { file: spec.file, args: spec.args };
  if (sandbox.kind === 'macos') return { file: SANDBOX_EXEC, args: ['-p', seatbeltProfile(workDir, spec), spec.file, ...spec.args] };
  if (sandbox.kind === 'bwrap') return { file: bwrapPath() ?? 'bwrap', args: [...bwrapArguments(workDir, spec), '--', spec.file, ...spec.args] };
  throw new Error(sandbox.reason ?? 'No sandbox is available.');
}

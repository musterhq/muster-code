import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { skip, workspace } from './worker-harness.ts';
import { buildReadiness, type ReadinessInput } from '../src/readiness.ts';
import { CommandExecutor, type CommandSpec, type Job } from '../src/worker/executor.ts';
import { bwrapArguments, resolveSandbox, seatbeltProfile, type Sandbox } from '../src/worker/sandbox.ts';

/** OS sandbox for worker commands (13-1274). These run real commands under the real sandbox of this machine. */
const MAC = process.platform === 'darwin';
const sandboxed = (): Sandbox => resolveSandbox('auto');
const job = (workDir: string): Job => ({ runId: randomUUID(), taskId: randomUUID(), projectId: 'p', title: 'Prüfung ✓', acceptance: '', workDir,
  signal: new AbortController().signal, budget: { wallMs: 10_000, bytes: 1_000_000 } });
/** A work directory with a space and a non-ASCII character in its name, next to a canary file the command must not reach. */
function area(t: TestContext) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'sandbox ✓ ')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const workDir = join(root, 'work', 'task', 'run'); mkdirSync(workDir, { recursive: true });
  const secret = join(root, 'keys-canary.txt'); writeFileSync(secret, 'TOP-SECRET-CANARY');
  const sibling = join(root, 'work', 'other-task'); mkdirSync(sibling, { recursive: true }); writeFileSync(join(sibling, 'theirs.txt'), 'OTHER-WORKER-DATA');
  return { root, workDir, secret, sibling };
}
const sh = (script: string, extra: Partial<CommandSpec> = {}): Record<string, CommandSpec> => ({ w: { file: '/bin/sh', args: ['-c', script], ...extra } });
const listener = (t: TestContext) => new Promise<{ port: number; hits: () => number }>(ok => {
  let hits = 0; const s: Server = createServer(c => { hits++; c.on('error', () => {}); c.end('hello'); });
  s.listen(0, '127.0.0.1', () => { t.after(() => { s.close(); }); ok({ port: (s.address() as { port: number }).port, hits: () => hits }); });
});

// Spec: MUS-SPEC-13-1274A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1274a)
test('Worker sandbox: a command can use its own work directory and nothing else on the machine', { skip: !MAC && !process.env.MUSTER_TEST_SANDBOX && 'no OS sandbox on this machine' }, async t => {
  const sandbox = sandboxed();
  assert.notEqual(sandbox.kind, 'none', 'this machine has an OS sandbox tool');
  const a = area(t);
  const run = (script: string) => new CommandExecutor(sh(script), 'w', 16_384, sandbox).run(job(a.workDir));

  const inside = await run('echo hello > made.txt && cat made.txt && ls . > /dev/null');
  assert.equal(inside.ok, true, inside.entries.join(' | '));
  assert.match(inside.entries.join('\n'), /hello/);
  assert.equal(readFileSync(join(a.workDir, 'made.txt'), 'utf8').trim(), 'hello', 'a file written inside the work directory is really there');

  const outside = join(a.root, 'escaped.txt');
  const write = await run(`echo nope > '${outside}'`);
  // macOS refuses the write. On Linux the sandbox's /tmp is a private tmpfs, so a write under it may succeed inside the sandbox; what matters is that it never reaches the real file system (next line).
  if (MAC) assert.equal(write.ok, false, 'writing outside the work directory fails');
  assert.equal(existsSync(outside), false, 'and nothing was written there');

  const read = await run(`cat '${a.secret}'`);
  assert.equal(read.ok, false, 'reading a file outside the work directory fails');
  assert.doesNotMatch(read.entries.join('\n'), /TOP-SECRET-CANARY/);

  const other = await run(`cat '${join(a.sibling, 'theirs.txt')}'`);
  assert.equal(other.ok, false, "another task's work directory cannot be read");
  assert.doesNotMatch(other.entries.join('\n'), /OTHER-WORKER-DATA/);

  const home = process.env.HOME;
  if (home) { const list = await run(`ls '${home}'`); assert.equal(list.ok, false, "the person's home folder cannot be listed"); }

  const traversal = await run(`cat '${a.workDir}/../../keys-canary.txt'`);
  assert.equal(traversal.ok, false, 'a path that climbs out of the work directory is refused');
});

// Spec: MUS-SPEC-13-1274B (docs/spec/clauses/13-muster-server.md#mus-spec-13-1274b)
test('Worker sandbox: no network unless the operator allowed it for that command', { skip: !MAC && !process.env.MUSTER_TEST_SANDBOX && 'no OS sandbox on this machine' }, async t => {
  const sandbox = sandboxed();
  const a = area(t), server = await listener(t);
  // /usr/bin/nc is on every Mac and most Linux; a TCP connect that succeeds means the command reached the listener.
  const probe = `exec /usr/bin/nc -z -w 2 127.0.0.1 ${server.port}`;
  const denied = await new CommandExecutor(sh(probe), 'w', 16_384, sandbox).run(job(a.workDir));
  assert.equal(denied.ok, false, 'the connection is refused by the sandbox');
  assert.equal(server.hits(), 0, 'the listener never saw it');
  const allowed = await new CommandExecutor(sh(probe, { network: true }), 'w', 16_384, sandbox).run(job(a.workDir));
  assert.equal(allowed.ok, true, allowed.entries.join(' | '));
  assert.ok(server.hits() >= 1, 'with network allowed for that command the same connection works');
});

// Spec: MUS-SPEC-13-1274C (docs/spec/clauses/13-muster-server.md#mus-spec-13-1274c)
test('Worker sandbox: with no sandbox tool a job is refused, never run bare; only an explicit off runs unsandboxed', async t => {
  const none = resolveSandbox('auto', { platform: 'linux', exists: () => false, probe: () => false });
  assert.equal(none.kind, 'none'); assert.match(none.reason ?? '', /sandbox/i);
  const a = area(t), marker = join(a.root, 'ran.txt');
  const refused = await new CommandExecutor(sh(`echo ran > '${marker}'`), 'w', 16_384, none).run(job(a.workDir));
  assert.equal(refused.ok, false);
  assert.match(refused.entries.join('\n'), /refused/i); assert.match(refused.entries.join('\n'), /--sandbox off/);
  assert.equal(existsSync(marker), false, 'the command never started');
  const win = resolveSandbox('auto', { platform: 'win32', exists: () => true, probe: () => true });
  assert.equal(win.kind, 'none', 'Windows has no supported sandbox here');
  const off = resolveSandbox('off');
  assert.equal(off.kind, 'off');
  const ran = await new CommandExecutor(sh(`echo ran > '${marker}'`), 'w', 16_384, off).run(job(a.workDir));
  assert.equal(ran.ok, true, 'an explicit off runs the command as before');
  assert.equal(existsSync(marker), true);
});

// Spec: MUS-SPEC-13-1274D (docs/spec/clauses/13-muster-server.md#mus-spec-13-1274d)
test('Worker sandbox: the macOS profile and the bubblewrap arguments are built from the work directory only', () => {
  const work = '/private/tmp/x ✓/work/task/run', spec: CommandSpec = { file: '/opt/tools/run.sh', args: [], readPaths: ['/opt/tools'] };
  const profile = seatbeltProfile(work, spec);
  assert.match(profile, /\(deny default\)/);
  assert.match(profile, /\(deny network\*\)/, 'network denied by default');
  assert.ok(profile.includes(`(subpath "${work}")`), 'the work directory is writable');
  assert.ok(!/\(allow network/.test(profile));
  assert.match(seatbeltProfile(work, { ...spec, network: true }), /\(allow network\*\)/);
  assert.throws(() => seatbeltProfile('/tmp/bad"\n(allow default)', spec), /unsafe/i, 'a path cannot inject profile rules');
  const bw = bwrapArguments(work, spec);
  assert.ok(bw.includes('--unshare-net') && bw.includes('--die-with-parent'));
  const at = bw.indexOf('--bind'); assert.deepEqual(bw.slice(at, at + 3), ['--bind', work, work]);
  assert.ok(!bwrapArguments(work, { ...spec, network: true }).includes('--unshare-net'));
  assert.ok(!bw.includes('/home') && !bw.some(x => x === '/root'), 'no home directory is mounted');
  // A program under /bin, /sbin or /lib is already inside the sandbox through the /usr symlinks; binding onto a symlink makes bwrap fail (found on a simulated Linux host, 13-1285).
  for (const file of ['/bin/sh', '/sbin/ip', '/lib/x86_64-linux-gnu/ld.so', '/usr/bin/git']) assert.ok(!bwrapArguments(work, { file, args: [] }).includes(file), `${file} is not bound again`);
  assert.ok(bwrapArguments(work, { file: '/opt/tools/run.sh', args: [] }).includes('/opt/tools/run.sh'), 'a program outside the system is still bound read-only');
  assert.ok(bw.join(' ').includes('--ro-bind-try /etc/alternatives /etc/alternatives'), 'programs that are links through /etc/alternatives (nc, editor) exist inside');
});

// Spec: MUS-SPEC-13-1274E (docs/spec/clauses/13-muster-server.md#mus-spec-13-1274e)
test('Worker sandbox: the readiness check says how worker commands are confined, and warns when they are not', () => {
  const NOW = Date.parse('2026-12-23T12:00:00Z'), seen = new Date(NOW - 60_000).toISOString(), later = new Date(NOW + 86_400_000).toISOString();
  const input = (workers: ReadinessInput['workers']): ReadinessInput => ({ store: 'postgres', runtimeRunning: true, tls: true, host: 'h', publicUrl: 'https://x', activeOwners: 1,
    audit: { ok: true, entries: 1, brokenAt: null }, policy: { status: 'ok', mode: 'enforce', rules: 0 }, connectors: [], workers, backups: null, now: NOW });
  const w = (name: string, sandbox: string | null) => ({ name, status: 'active', revokedAt: null, expiresAt: later, lastSeen: seen, sandbox });
  const find = (workers: ReadinessInput['workers']) => buildReadiness(input(workers)).checks.find(c => c.id === 'worker-sandbox');
  const ok = find([w('a', 'macos'), w('b', 'bwrap')]);
  assert.equal(ok?.status, 'ok'); assert.match(ok!.detail, /Worker commands are sandboxed/); assert.match(ok!.detail, /macOS sandbox/);
  const off = find([w('a', 'macos'), w('runner-2', 'off')]);
  assert.equal(off?.status, 'warn'); assert.match(off!.detail, /runner-2/); assert.match(off!.detail, /without a sandbox/);
  assert.equal(find([w('old', null)])?.status, 'warn', 'a worker that has not said how it is confined is a warning');
  assert.equal(find([w('x', 'unavailable')])?.status, 'warn');
  assert.equal(find(null), undefined, 'a server without hosted workers has nothing to say');
  assert.equal(find([]), undefined, 'and neither does one without a live worker (the Workers check already warns)');
});

// Spec: MUS-SPEC-13-1274F (docs/spec/clauses/13-muster-server.md#mus-spec-13-1274f)
test('Worker sandbox: the mode a worker reports is stored, listed to administrators, and an unknown value is ignored', async t => {
  if (skip(t)) return;
  const w = await workspace(t, undefined, 'postgres');
  const projectId = await w.project('Quarterly close');
  const { token, worker } = await w.createWorker('sandbox-runner-1', [projectId]);
  const stored = async () => (await w.db.query('SELECT sandbox FROM hosted_workers WHERE id=$1', [worker.id])).rows[0].sandbox as string | null;
  const send = (mode: string | null) => fetch(`${w.gateway}/worker/v1/rpc`, { method: 'POST', body: JSON.stringify({ command: 'worker.me', input: {} }),
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...(mode ? { 'x-muster-worker-sandbox': mode } : {}) } });
  assert.equal(await stored(), null, 'a worker that has not called has reported nothing');
  assert.equal((await send(null)).status, 200);
  assert.equal(await stored(), null, 'a call without the header leaves it unreported');
  assert.equal((await send('macos')).status, 200);
  assert.equal(await stored(), 'macos');
  await w.db.query(`UPDATE hosted_workers SET last_seen=clock_timestamp() WHERE id=$1`, [worker.id]);
  assert.equal((await send('off')).status, 200);
  assert.equal(await stored(), 'off', 'a changed mode is recorded at once, not only after the ten-second last-seen throttle');
  assert.equal((await send('"; DROP TABLE hosted_workers; --')).status, 200);
  assert.equal(await stored(), 'off', 'a value that is not a known mode is ignored');
  assert.equal((await send(null)).status, 200);
  assert.equal(await stored(), 'off', 'a call without the header keeps what was reported');
  const listed = await w.call('server.workers.list', {}, w.adminSession) as Array<{ id: string; sandbox: string | null }>;
  assert.equal(listed.find(x => x.id === worker.id)?.sandbox, 'off', 'administrators see it in the worker list');
});

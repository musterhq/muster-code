import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:net';
import { networkInterfaces, tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { CommandExecutor, type CommandSpec, type Job } from '../src/worker/executor.ts';
import { reportOf, resolveSandbox } from '../src/worker/sandbox.ts';

/**
 * SIMULATED Linux host for the worker OS sandbox (13-1285). These cases run the real sandbox.ts and the real CommandExecutor under a real
 * bubblewrap, but on a throwaway Docker container (scripts/sim/run-linux-sandbox-tests.sh), not on an operator's own Linux server.
 * They skip everywhere else. MUSTER_TEST_SANDBOX=1 says "bwrap is expected to work here"; MUSTER_TEST_SANDBOX_EXPECT=none says
 * "user namespaces are refused here, so the sandbox must report none".
 */
const LINUX = process.platform === 'linux';
const WORKS = LINUX && Boolean(process.env.MUSTER_TEST_SANDBOX);
const REFUSED = LINUX && process.env.MUSTER_TEST_SANDBOX_EXPECT === 'none';
const job = (workDir: string): Job => ({ runId: randomUUID(), taskId: randomUUID(), projectId: 'p', title: 'simulated linux', acceptance: '', workDir,
  signal: new AbortController().signal, budget: { wallMs: 10_000, bytes: 1_000_000 } });
function area(t: TestContext) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'sim-sandbox-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const workDir = join(root, 'work', 'task', 'run'); mkdirSync(workDir, { recursive: true });
  const canary = join(root, 'keys-canary.txt'); writeFileSync(canary, 'TOP-SECRET-CANARY');
  const sibling = join(root, 'work', 'other-task'); mkdirSync(sibling, { recursive: true }); writeFileSync(join(sibling, 'theirs.txt'), 'OTHER-WORKER-DATA');
  return { root, workDir, canary, sibling };
}
const spec = (script: string, extra: Partial<CommandSpec> = {}): Record<string, CommandSpec> => ({ w: { file: '/bin/sh', args: ['-c', script], ...extra } });
const run = (script: string, workDir: string, extra: Partial<CommandSpec> = {}) => new CommandExecutor(spec(script, extra), 'w', 16_384, resolveSandbox('auto')).run(job(workDir));
const text = (r: { entries: string[] }) => r.entries.join('\n');

// Spec: MUS-SPEC-13-1285A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1285a)
test('Simulated Linux sandbox: every way out of the work directory that bubblewrap is meant to close is closed', { skip: !WORKS && 'simulated Linux host with bwrap only (scripts/sim/run-linux-sandbox-tests.sh)' }, async t => {
  assert.equal(resolveSandbox('auto').kind, 'bwrap', 'this container has a usable bubblewrap');
  process.env.SIM_SECRET_TOKEN = 'ENV-SECRET-CANARY'; t.after(() => { delete process.env.SIM_SECRET_TOKEN; });
  const a = area(t);

  symlinkSync(a.canary, join(a.workDir, 'link-to-canary'));
  const viaLink = await run('cat link-to-canary', a.workDir);
  assert.equal(viaLink.ok, false, 'a symlink inside the work directory that points at a file outside it leads nowhere');
  assert.doesNotMatch(text(viaLink), /TOP-SECRET-CANARY/);

  const viaProc = await run(`cat /proc/1/root'${a.canary}'; cat /proc/self/root'${a.canary}'`, a.workDir);
  assert.doesNotMatch(text(viaProc), /TOP-SECRET-CANARY/, '/proc/<pid>/root shows the sandbox root, not the host');

  const seen = await run(`test -d /proc/${process.pid} && echo HOST-PROCESS-VISIBLE; ls /proc | grep -c '^[0-9]'`, a.workDir);
  assert.doesNotMatch(text(seen), /HOST-PROCESS-VISIBLE/, "the worker's host (this test process) is not in the sandbox's process list");
  assert.ok(Number(text(seen).trim().split('\n').pop()) <= 6, `only the sandbox's own few processes are visible: ${text(seen)}`);

  const environment = await run('env', a.workDir);
  assert.doesNotMatch(text(environment), /ENV-SECRET-CANARY|SIM_SECRET_TOKEN/, "this machine's environment is not passed in");

  assert.equal((await run('mount --version', a.workDir)).ok, true, 'control: the mount program exists inside, so the refusals below come from the sandbox and not from a missing program');
  const ro = await run('touch /usr/escape-marker', a.workDir);
  assert.equal(ro.ok, false, 'the system is read-only'); assert.match(text(ro), /read-only file system/i);
  const denied = /permission denied|not permitted|must be superuser|only root/i;
  const remount = await run('mount -o remount,rw /usr', a.workDir);
  assert.equal(remount.ok, false, 'a command cannot remount the system read-write'); assert.match(text(remount), denied);
  const mounted = await run('mount -t tmpfs none /tmp', a.workDir);
  assert.equal(mounted.ok, false, 'a command cannot mount anything'); assert.match(text(mounted), denied);
  const passwd = await run('cat /etc/passwd', a.workDir);
  assert.equal(passwd.ok, false, 'the host account files are not mounted'); assert.match(text(passwd), /no such file/i);
  const homes = await run('ls /home /root', a.workDir);
  assert.equal(homes.ok, false, 'home folders are not mounted'); assert.match(text(homes), /no such file/i);
  assert.equal((await run(`cat '${join(a.sibling, 'theirs.txt')}'`, a.workDir)).ok, false, "another task's directory is not reachable");

  const caps = await run('grep CapEff /proc/self/status', a.workDir);
  assert.match(text(caps), /CapEff:\s+0{16}/, 'the command holds no capabilities');

  const own = await run('echo mine > /tmp/leak.txt && cat /tmp/leak.txt', a.workDir);
  assert.equal(own.ok, true, text(own));
  assert.equal(existsSync('/tmp/leak.txt'), false, 'a private /tmp: what the command wrote there is not in this machine\'s /tmp');

  const marker = 'sleep 31337';
  const bg = await run(`${marker} & echo started`, a.workDir);
  assert.equal(bg.ok, true, text(bg));
  await new Promise(r => setTimeout(r, 300));
  const alive = readdirSync('/proc').filter(d => /^\d+$/.test(d)).filter(d => { try { return readFileSync(`/proc/${d}/cmdline`, 'utf8').replaceAll('\0', ' ').includes(marker); } catch { return false; } });
  assert.deepEqual(alive, [], 'a process the command left running in the background is gone once the command ends');
});

// Spec: MUS-SPEC-13-1285B (docs/spec/clauses/13-muster-server.md#mus-spec-13-1285b)
test('Simulated Linux sandbox: no network of any kind unless the operator allowed it for that command', { skip: !WORKS && 'simulated Linux host with bwrap only (scripts/sim/run-linux-sandbox-tests.sh)' }, async t => {
  const a = area(t);
  const hits = { n: 0 };
  const servers: Server[] = [];
  const listen = (host: string) => new Promise<number>(ok => { const s = createServer(c => { hits.n++; c.on('error', () => {}); c.end('hello'); }); servers.push(s); s.listen(0, host, () => ok((s.address() as { port: number }).port)); });
  t.after(() => { for (const s of servers) s.close(); });
  const lan = Object.values(networkInterfaces()).flat().find(i => i && i.family === 'IPv4' && !i.internal)?.address;
  const loopPort = await listen('127.0.0.1'), lanPort = lan ? await listen('0.0.0.0') : 0;
  const connect = (host: string, port: number) => `exec /usr/bin/nc -z -w 2 ${host} ${port}`;

  assert.equal((await run(connect('127.0.0.1', loopPort), a.workDir)).ok, false, 'the loopback of the machine is not reachable');
  if (lan) assert.equal((await run(connect(lan, lanPort), a.workDir)).ok, false, "the machine's own network address is not reachable");
  assert.equal(hits.n, 0, 'neither listener saw anything');
  const nics = await run('grep -c eth /proc/net/dev; tail -n +2 /proc/net/route | wc -l', a.workDir);
  assert.deepEqual(text(nics).trim().split('\n').slice(-2).map(s => s.trim()), ['0', '0'], 'no real network interface and no route: only a private loopback and the kernel\'s unconfigured tunnel stubs');
  assert.equal((await run('cat /etc/hosts', a.workDir)).ok, false, 'no resolver or hosts files without network');

  const allowed = await run(connect('127.0.0.1', loopPort), a.workDir, { network: true });
  assert.equal(allowed.ok, true, text(allowed));
  assert.ok(hits.n >= 1, 'with network allowed for that command the same connection works');
  if (lan) { const viaLan = await run(connect(lan, lanPort), a.workDir, { network: true }); assert.equal(viaLan.ok, true, text(viaLan)); }
  assert.equal((await run('cat /etc/hosts', a.workDir, { network: true })).ok, true, 'name resolution files are mounted only for commands that may use the network');
  assert.equal((await run(connect('127.0.0.1', loopPort), a.workDir)).ok, false, 'the next command without the flag is denied again: it is per command');
});

// Spec: MUS-SPEC-13-1285C (docs/spec/clauses/13-muster-server.md#mus-spec-13-1285c)
test('Simulated Linux sandbox: where the kernel refuses user namespaces the sandbox is unavailable and a job is refused, never run bare', { skip: !REFUSED && !WORKS && 'simulated Linux host only (scripts/sim/run-linux-sandbox-tests.sh)' }, async t => {
  const sandbox = resolveSandbox('auto');
  const a = area(t), marker = join(a.root, 'ran.txt');
  if (WORKS) { assert.equal(sandbox.kind, 'bwrap'); assert.equal(reportOf(sandbox), 'bwrap'); return; }
  assert.equal(sandbox.kind, 'none', 'bubblewrap is installed but cannot start without user namespaces');
  assert.equal(reportOf(sandbox), 'unavailable', 'the worker tells the server it is unavailable, which readiness shows as a warning');
  assert.match(sandbox.reason ?? '', /--sandbox off/);
  const refused = await new CommandExecutor(spec(`echo ran > '${marker}'`), 'w', 16_384, sandbox).run(job(a.workDir));
  assert.equal(refused.ok, false);
  assert.match(text(refused), /refused/i);
  assert.equal(existsSync(marker), false, 'the command never started');
});

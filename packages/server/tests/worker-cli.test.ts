import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmodSync, existsSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { scratch, skip, workspace } from './worker-harness.ts';

// Asynchronous on purpose: the gateway under test lives in this process, so a blocking spawn would starve it.
const run = (args: string[], env: Record<string, string> = {}) => new Promise<{ status: number | null; stdout: string; stderr: string }>(resolve => {
  const child = spawn(process.execPath, ['--experimental-transform-types', '--disable-warning=ExperimentalWarning', '--disable-warning=MODULE_TYPELESS_PACKAGE_JSON',
    join(import.meta.dirname, '..', 'src', 'main.ts'), ...args], { env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '', stderr = '';
  child.stdout.on('data', c => { stdout += c; }); child.stderr.on('data', c => { stderr += c; });
  const timer = setTimeout(() => child.kill('SIGKILL'), 60_000);
  child.on('close', status => { clearTimeout(timer); resolve({ status, stdout, stderr }); });
});

// Spec: MUS-SPEC-13-1224U (docs/spec/clauses/13-muster-server.md#mus-spec-13-1224u)
test('muster-server worker run: a real command, a token file that must be private, no token on the command line or in any output', async t => {
  if (skip(t)) return;
  const w = await workspace(t), dir = scratch(t);
  const p = await w.project('CLI worker');
  const lead = await w.person('lead', 'member'); await w.grant(p, lead, 'editor');
  const asLead = await w.session('lead');
  const { token, worker } = await w.createWorker('CLI', [p], { maxActive: 2 });
  const task = await w.add(p, asLead, 'Say hello ✓', { id: worker.serviceUserId });
  const tokenFile = join(dir, 'worker.token'), stateDir = join(dir, 'state dir');
  writeFileSync(tokenFile, token + '\n'); chmodSync(tokenFile, 0o644);
  const base = ['worker', 'run', '--server', w.gateway, '--token-file', tokenFile, '--state-dir', stateDir, '--command', '/bin/sh', '--arg', '-c', '--arg', 'echo "hello from $(basename "$MUSTER_TASK_FILE"); secret is [$MUSTER_WORKER_TOKEN]"', '--once'];

  const open = await run(base, { MUSTER_WORKER_TOKEN: '' });
  assert.equal(open.status, 2, 'a token file other people can read is refused'); assert.match(open.stderr, /owner only/);
  assert.ok(!open.stdout.includes(token) && !open.stderr.includes(token));
  chmodSync(tokenFile, 0o600);
  assert.equal((await run(base.filter(a => a !== tokenFile && a !== '--token-file'))).status, 2, 'no credential at all is a usage error');
  assert.equal((await run(['worker', 'run', '--server', w.gateway, '--token-file', tokenFile, '--once'])).status, 2, 'no command is a usage error');
  assert.equal((await w.task(p, task.id)).state, 'todo', 'nothing ran');

  const ok = await run(base, { MUSTER_WORKER_TOKEN: '', MUSTER_WORKER_TOKEN_UNRELATED: 'x' });
  assert.equal(ok.status, 0, ok.stderr + ok.stdout);
  assert.ok(!ok.stdout.includes(token) && !ok.stderr.includes(token), 'the credential is in no output');
  const done = await w.task(p, task.id);
  assert.equal(done.state, 'review');
  assert.ok(done.evidence.some(line => line.includes('hello from task.json')), 'the command ran in the isolated directory and its output is evidence');
  assert.ok(done.evidence.some(line => line.includes('secret is []')), 'the ambient credential never reached the command');
  assert.ok(!JSON.stringify(done).includes(token));
  assert.ok(existsSync(join(stateDir, 'work', task.id)), 'the isolated working directory is under the state directory');
  assert.deepEqual(readdirSync(join(stateDir, 'journal')).filter(n => n.endsWith('.tmp')), []);
  assert.match(ok.stdout, /"event":"exit","reason":"idle"/);
});

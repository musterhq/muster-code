import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { reapOrphans } from '../src/worker/executor.ts';

const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const until = async (f: () => boolean, ms = 10_000) => { const t = Date.now(); while (!f()) { if (Date.now() - t > ms) throw new Error('timeout'); await new Promise(r => setTimeout(r, 50)); } };

// Spec: MUS-SPEC-13-1243A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1243a)
test('Worker orphan: a command left running by a worker that was killed -9 is stopped when the worker starts again, and nothing else is touched', async t => {
  const root = mkdtempSync(join(tmpdir(), 'orphan-')); t.after(() => rmSync(root, { recursive: true, force: true }));
  const program = join(root, 'sleeper.sh'); writeFileSync(program, '#!/bin/sh\nsleep "$1"\n', { mode: 0o755 });
  const dir = join(root, 'work', '11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222');
  const child = spawn(process.execPath, ['--experimental-transform-types', '--disable-warning=ExperimentalWarning', join(import.meta.dirname, 'fixtures', 'command-child.ts'), dir, program], { stdio: ['ignore', 'pipe', 'inherit'] });
  // The fixture runs for ever by design. Without this a failed step left it (and its pipe) open and the whole test run never ended.
  t.after(() => { child.kill('SIGKILL'); child.stdout.destroy(); });
  await new Promise<void>(resolve => child.stdout.once('data', () => resolve()));
  await until(() => { try { readFileSync(join(dir, 'command.pid')); return true; } catch { return false; } });
  const { pid } = JSON.parse(readFileSync(join(dir, 'command.pid'), 'utf8')) as { pid: number };
  assert.ok(alive(pid), 'the command is running');
  child.kill('SIGKILL'); await new Promise(r => child.on('exit', r));
  assert.ok(alive(pid), 'killing the worker does not kill the command it started: it is an orphan now');
  // An unrelated live process with a pid file of the same shape (pid reuse) must be left alone.
  const bystander = spawn('sleep', ['30'], { stdio: 'ignore' }); t.after(() => bystander.kill('SIGKILL'));
  const other = join(root, 'work', '33333333-3333-4333-8333-333333333333', '44444444-4444-4444-8444-444444444444'); mkdirSync(other, { recursive: true });
  writeFileSync(join(other, 'command.pid'), JSON.stringify({ pid: bystander.pid, file: program }));
  const reaped = await reapOrphans(join(root, 'work'));
  await until(() => !alive(pid));
  assert.deepEqual(reaped, [pid], 'only the orphaned command was stopped');
  assert.ok(alive(bystander.pid!), 'a process that is not the recorded program is never killed');
  assert.deepEqual(await reapOrphans(join(root, 'work')), [], 'a second pass finds nothing');
});

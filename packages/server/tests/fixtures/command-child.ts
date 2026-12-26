// A process that runs one task through the real CommandExecutor and is then killed -9 by the test, like a crashed worker.
import { mkdirSync } from 'node:fs';
import { CommandExecutor } from '../../src/worker/executor.ts';
import { resolveSandbox } from '../../src/worker/sandbox.ts';
const [dir, program] = [process.argv[2]!, process.argv[3]!];
mkdirSync(dir, { recursive: true });
const executor = new CommandExecutor({ main: { file: program, args: ['60'] } }, 'main', undefined, resolveSandbox(process.argv[4] === 'auto' ? 'auto' : 'off'));
void executor.run({ runId: 'r', taskId: 't', projectId: 'p', title: 'x', acceptance: '', workDir: dir, signal: new AbortController().signal, budget: { wallMs: 120_000, bytes: 1e6 } });
process.stdout.write('started\n');
setInterval(() => undefined, 1000);

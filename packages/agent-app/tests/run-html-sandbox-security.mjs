// Bundles tests/html-sandbox-security.suite.ts and runs it in a clean process (headless Chrome; skipped without Chrome).
import {build} from 'esbuild';
import {spawn} from 'node:child_process';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outfile = path.join(root, 'dist/tests/html-sandbox-security.suite.mjs');
await build({entryPoints: [path.join(root, 'tests/html-sandbox-security.suite.ts')], outfile, bundle: true, platform: 'node', format: 'esm', target: 'es2022', external: ['node:*'], logLevel: 'error'});
// #1291: the tests time out on their own (32 s and 25 s) and close their Chrome and server when they do. This is the last
// guard: a run still going after 60 s is stopped (SIGTERM makes node's test runner print what failed), so CI never waits on it.
const LIMIT_MS = 60_000;
const child = spawn(process.execPath, ['--max-old-space-size=1024', '--test', outfile], {stdio: 'inherit', cwd: root});
const stop = setTimeout(() => {
  console.error(`✖ html-sandbox-security: still running after ${LIMIT_MS / 1000} s; stopping it`);
  child.kill('SIGTERM');
  setTimeout(() => child.kill('SIGKILL'), 5000).unref();
}, LIMIT_MS);
const [code, signal] = await new Promise(resolve => child.on('exit', (...result) => resolve(result)));
clearTimeout(stop);
process.exitCode = code === 0 ? 0 : 1;
if (signal) console.error(`✖ html-sandbox-security: ended by ${signal}`);

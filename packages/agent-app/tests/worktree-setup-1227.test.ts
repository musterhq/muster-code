// #1227: opt-in worktree setup. A prepared worktree gets the main checkout's ignored files from the list and its own port block.
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {afterEach, test} from 'node:test';
import {createGitDomain} from '../src/runtime/domains/git.ts';
import type {DomainContext} from '../src/runtime/domains/types.ts';
import {ProcessSessions} from '../src/runtime/process-sessions.ts';
import {ResourceScheduler} from '../src/runtime/resource-scheduler.ts';
import type {Folder} from '../src/shared/protocol.ts';
import {isActiveProcess} from '../src/shared/process-protocol.ts';

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map(root => rm(root, {recursive: true, force: true, maxRetries: 5, retryDelay: 200}))); });

function run(cwd: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile('git', args, {cwd, env: {...process.env, GIT_TERMINAL_PROMPT: '0'}}, (error, stdout, stderr) => {
      if (error) reject(new Error(`git ${args.join(' ')}: ${String(stderr)}`)); else resolve(String(stdout));
    });
  });
}
async function temp(label: string) { const dir = await realpath(await mkdtemp(join(tmpdir(), `muster-wts-${label}-`))); roots.push(dir); return dir; }
/** A repository whose main checkout holds ignored `.env`, `.env.local` and `node_modules/`. */
async function repo(): Promise<string> {
  const dir = await temp('repo');
  await run(dir, ['init', '-q', '-b', 'main']);
  for (const [key, value] of [['user.email', 'test@example.com'], ['user.name', 'Muster Test'], ['commit.gpgsign', 'false'], ['gc.auto', '0']]) await run(dir, ['config', key, value]);
  await writeFile(join(dir, '.gitignore'), '.env*\nnode_modules/\n');
  await writeFile(join(dir, 'server.js'), 'console.log(process.env.PORT ?? 3000)\n');
  await run(dir, ['add', '--', '.gitignore', 'server.js']);
  await run(dir, ['commit', '-q', '-m', 'first']);
  await writeFile(join(dir, '.env'), 'PORT=3000\nAPI_URL=http://localhost:3000\n');
  await writeFile(join(dir, '.env.local'), 'DEBUG=1\n');
  await mkdir(join(dir, 'node_modules', 'pkg'), {recursive: true});
  await writeFile(join(dir, 'node_modules', 'pkg', 'index.js'), 'module.exports = 1\n');
  return dir;
}
/** The real git domain over one folder `f1` at `main`; folder.add registers new worktrees as folders. */
function domain(main: string, data: string) {
  const folders: Folder[] = [{id: 'f1', path: main, name: 'repo'}];
  const context = {
    dataDir: data,
    folderFor: (id: string) => { const found = folders.find(folder => folder.id === id); if (!found) throw new Error('Unknown folder'); return found; },
    store: {snapshot: () => ({folders, chats: [], projects: []})},
    emit: () => {},
    hooks: {},
    invoke: async (command: string, input: {path: string}) => {
      assert.equal(command, 'folder.add');
      const folder = {id: `f${folders.length + 1}`, path: input.path, name: input.path.split('/').pop()!};
      folders.push(folder); return folder;
    },
  } as unknown as DomainContext;
  return createGitDomain(context).handlers as Record<string, (input: Record<string, unknown>) => Promise<any>>;
}
/** Runs `node -e` in each folder through the real owned-command runner and returns what it printed. */
async function printEnv(data: string, cwds: string[]): Promise<string[]> {
  const registry = new ProcessSessions(join(data, 'commands.json'), async ({chatId}) => ({cwd: cwds[Number(chatId.slice(1))], fullAccessAcknowledged: true}), () => {}, undefined,
    {resources: new ResourceScheduler({sample: () => ({freeBytes: 16 * 2 ** 30, totalBytes: 24 * 2 ** 30, load1: 0, cpus: 8}), policy: {maxHeavy: 8}})});
  await registry.ready();
  try {
    const out: string[] = [];
    for (const [index] of cwds.entries()) {
      const chatId = `c${index}`;
      const started = await registry.start({chatId, requestId: `env-${index}`, command: process.execPath, args: ['-e', 'process.stdout.write(`PORT=${process.env.PORT} OFFSET=${process.env.MUSTER_PORT_OFFSET}`)'], label: 'env', purpose: 'test'});
      for (let attempt = 0; ; attempt++) {
        const session = (await registry.list({chatId})).sessions.find(entry => entry.processId === started.processId);
        if (session && !isActiveProcess(session.status)) { out.push(session.output); break; }
        if (attempt > 200) throw new Error('The command did not finish.');
        await delay(25);
      }
    }
    return out;
  } finally { await registry.dispose(); }
}
const exists = (path: string) => stat(path).then(() => true, () => false);

// Spec: MUS-SPEC-08-1227A (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1227a)
test('with the setup on, a new worktree gets the ignored .env files and its own PORT; the main checkout keeps none', async () => {
  const main = await repo(), data = await temp('data');
  const git = domain(main, data);
  assert.deepEqual(await git['git.worktree.setup']({folderId: 'f1'}), {enabled: false, copy: ['.env*'], basePort: 3000}, 'off by default, the default list shown');
  assert.deepEqual(await git['git.worktree.setupSave']({folderId: 'f1', enabled: true, copy: ['.env*'], basePort: 3000}), {enabled: true, copy: ['.env*'], basePort: 3000});

  const a = await git['git.worktree.create']({folderId: 'f1', branch: 'task-a'});
  const b = await git['git.worktree.create']({folderId: 'f1', branch: 'task-b'});
  for (const created of [a, b]) {
    assert.equal(await readFile(join(created.path, '.env'), 'utf8'), 'PORT=3000\nAPI_URL=http://localhost:3000\n');
    assert.equal(await readFile(join(created.path, '.env.local'), 'utf8'), 'DEBUG=1\n');
    assert.equal(await exists(join(created.path, 'node_modules')), false, 'only the listed files are copied');
  }
  assert.deepEqual(a.setup, {port: 3010, offset: 10, copied: ['.env', '.env.local']});
  assert.deepEqual(b.setup, {port: 3020, offset: 20, copied: ['.env', '.env.local']});

  const [inMain, inA, inB] = await printEnv(data, [main, a.path, b.path]);
  assert.equal(inMain, 'PORT=undefined OFFSET=undefined', 'the main checkout is untouched');
  assert.equal(inA, 'PORT=3010 OFFSET=10');
  assert.equal(inB, 'PORT=3020 OFFSET=20');

  const list = await git['git.worktree.list']({folderId: 'f1'});
  assert.equal(list[0].setup, undefined);
  assert.deepEqual(list.slice(1).map((entry: any) => [entry.branch, entry.setup]), [['task-a', a.setup], ['task-b', b.setup]]);
});

// Spec: MUS-SPEC-08-1227B (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1227b)
test('without the setup a new worktree is exactly what git made and gets no PORT', async () => {
  const main = await repo(), data = await temp('data');
  const git = domain(main, data);
  const created = await git['git.worktree.create']({folderId: 'f1', branch: 'plain'});
  assert.equal(created.setup, undefined);
  assert.equal(await exists(join(created.path, '.env')), false);
  assert.equal((await git['git.worktree.list']({folderId: 'f1'}))[1].setup, undefined);
  assert.deepEqual(await printEnv(data, [created.path]), ['PORT=undefined OFFSET=undefined']);
});

// Spec: MUS-SPEC-08-1227C (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1227c)
test('the copy list cannot reach outside the repository and a removed worktree frees its port block', async () => {
  const main = await repo(), data = await temp('data');
  const git = domain(main, data);
  await assert.rejects(git['git.worktree.setupSave']({folderId: 'f1', enabled: true, copy: ['../secret'], basePort: 3000}), /inside the repository/);
  await assert.rejects(git['git.worktree.setupSave']({folderId: 'f1', enabled: true, copy: ['/etc/passwd'], basePort: 3000}), /inside the repository/);
  await assert.rejects(git['git.worktree.setupSave']({folderId: 'f1', enabled: true, copy: ['.env*'], basePort: 80}), /port/i);
  assert.deepEqual(await git['git.worktree.setup']({folderId: 'f1'}), {enabled: false, copy: ['.env*'], basePort: 3000}, 'nothing was saved');

  await git['git.worktree.setupSave']({folderId: 'f1', enabled: true, copy: ['.env'], basePort: 4100});
  const first = await git['git.worktree.create']({folderId: 'f1', branch: 'one'});
  assert.deepEqual(first.setup, {port: 4110, offset: 10, copied: ['.env']});
  await git['git.worktree.remove']({folderId: 'f1', path: first.path});
  assert.equal(await exists(first.path), false, 'the copied ignored file does not block removal');
  const second = await git['git.worktree.create']({folderId: 'f1', branch: 'two'});
  assert.equal(second.setup.port, 4110, 'the freed block is given out again');
});

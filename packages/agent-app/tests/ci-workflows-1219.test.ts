// The CI workflows and the automatic release (#1219). These read the workflow files and run the workflows' own shell
// steps against a stand-in gh; they do not run GitHub Actions.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync, chmodSync} from 'node:fs';
import {join, dirname, posix} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {createRequire} from 'node:module';

const require = createRequire(import.meta.url);
const yaml = require('js-yaml') as {load(text: string): any};
const root = join(import.meta.dirname, '../../..');
const app = join(root, 'packages/agent-app');
const workflowDir = join(root, '.github/workflows');
const workflow = (name: string) => yaml.load(readFileSync(join(workflowDir, name), 'utf8'));
const REQUIRED = ['Muster Agent CI', 'Muster Agent Windows & Linux', 'CI'];
const SHA = 'a'.repeat(40);
const OTHER = 'b'.repeat(40);

function tempDir(t: {after(fn: () => void): void}, prefix: string) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(dir, {recursive: true, force: true, maxRetries: 5}));
  return dir;
}

type Reply = {status?: number; body?: unknown};
type Route = {method?: string; path: string; replies: Reply[]};

// A stand-in gh: `gh api <path> [--jq <expr>] [-f k=v ...] [--silent]` answers from routes (each route's replies are
// used in order, the last one repeats), applies --jq with the real jq, and logs every call.
function fakeGh(dir: string, routes: Route[]) {
  const bin = join(dir, 'bin');
  mkdirSync(bin, {recursive: true});
  writeFileSync(join(dir, 'routes.json'), JSON.stringify(routes));
  writeFileSync(join(bin, 'gh'), `#!/usr/bin/env node
const fs = require('fs'), {spawnSync} = require('child_process');
const dir = ${JSON.stringify(dir)};
const routes = JSON.parse(fs.readFileSync(dir + '/routes.json', 'utf8'));
const statePath = dir + '/state.json';
const state = fs.existsSync(statePath) ? JSON.parse(fs.readFileSync(statePath, 'utf8')) : {};
const args = process.argv.slice(2);
fs.appendFileSync(dir + '/calls.log', JSON.stringify(args) + '\\n');
if (args[0] !== 'api') process.exit(2);
let jq = null, method = 'GET'; const fields = [];
for (let i = 2; i < args.length; i++) {
  if (args[i] === '--jq') jq = args[++i];
  else if (args[i] === '-f') { fields.push(args[++i]); method = 'POST'; }
  else if (args[i] === '-X' || args[i] === '--method') method = args[++i];
}
const index = routes.findIndex(r => (r.method || 'GET') === method && new RegExp(r.path).test(args[1]));
if (index < 0) { process.stderr.write('gh: Not Found (HTTP 404)\\n'); process.exit(1); }
const used = state[index] || 0;
const reply = routes[index].replies[Math.min(used, routes[index].replies.length - 1)];
state[index] = used + 1; fs.writeFileSync(statePath, JSON.stringify(state));
if ((reply.status || 200) >= 400) { process.stderr.write('gh: HTTP ' + reply.status + '\\n'); process.exit(1); }
const body = JSON.stringify(reply.body === undefined ? {} : reply.body);
if (jq !== null) { const r = spawnSync('jq', ['-r', jq], {input: body, encoding: 'utf8'}); process.stdout.write(r.stdout); process.exit(r.status); }
if (!args.includes('--silent')) process.stdout.write(body + '\\n');
`);
  chmodSync(join(bin, 'gh'), 0o755);
  return {
    bin,
    calls: () => {
      try { return readFileSync(join(dir, 'calls.log'), 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line) as string[]); } catch { return []; }
    },
  };
}

// Runs a workflow step's script the way a Linux runner does with `shell: bash`, with only the given env.
function runStep(script: string, dir: string, bin: string, env: Record<string, string>) {
  assert.ok(!script.includes('${{'), 'the script reads its inputs from env, never from ${{ }} expressions');
  const output = join(dir, 'github-output');
  writeFileSync(output, '');
  const result = spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', script], {
    cwd: dir,
    encoding: 'utf8',
    env: {PATH: `${bin}:${dirname(process.execPath)}:/usr/bin:/bin:/usr/local/bin:/opt/homebrew/bin`, HOME: dir, GITHUB_OUTPUT: output, ...env},
  });
  const outputs: Record<string, string> = {};
  for (const line of readFileSync(output, 'utf8').split('\n')) {
    const at = line.indexOf('=');
    if (at > 0) outputs[line.slice(0, at)] = line.slice(at + 1);
  }
  return {status: result.status, log: `${result.stdout}${result.stderr}`, outputs};
}

const step = (job: any, match: (s: any) => boolean) => {
  const found = (job.steps as any[]).find(match);
  assert.ok(found, 'step exists');
  return found;
};

// Spec: MUS-SPEC-18-1219A (docs/spec/clauses/18-updates-release-and-packaging.md#mus-spec-18-1219a)
test('the automatic release starts once every required CI workflow finished green, from any run that sees it', t => {
  const auto = workflow('agent-app-auto-release.yml');
  assert.deepEqual(auto.on.workflow_run.workflows, REQUIRED);
  assert.deepEqual(auto.on.workflow_run.types, ['completed']);
  assert.deepEqual(auto.on.workflow_run.branches, ['main']);
  // One group per commit, and a release in progress is never cancelled by a later completion.
  assert.equal(auto.concurrency.group, 'agent-app-auto-release-${{ github.event.workflow_run.head_sha }}');
  assert.equal(auto.concurrency['cancel-in-progress'], false);
  // The called release workflow holds its own group, named by tag, so it never waits on the run that called it (a caller
  // and callee sharing a group deadlock). No job sets its own group, so the caller's group covers the whole release.
  const releaseWorkflow = workflow('agent-app-release.yml');
  assert.ok(String(releaseWorkflow.concurrency.group).startsWith('agent-app-release-${{ inputs.tag'), releaseWorkflow.concurrency.group);
  assert.ok(!String(releaseWorkflow.concurrency.group).startsWith('agent-app-auto-release-'));
  assert.equal(releaseWorkflow.concurrency['cancel-in-progress'], false);
  for (const [file, parsed] of [['agent-app-auto-release.yml', auto], ['agent-app-release.yml', releaseWorkflow]] as const) {
    for (const [name, job] of Object.entries(parsed.jobs as Record<string, any>)) assert.equal(job.concurrency, undefined, `${file} ${name} has no job-level group`);
  }
  const plan = auto.jobs.plan;
  assert.match(plan.if, /github\.event\.workflow_run\.conclusion == 'success'/);
  assert.match(plan.if, /github\.event\.workflow_run\.event == 'push'/);
  assert.match(plan.if, /github\.event\.workflow_run\.event == 'workflow_dispatch'/);
  assert.doesNotMatch(plan.if, /pull_request/);
  assert.equal(plan.permissions.actions, 'read', 'plan reads the other workflow runs');
  assert.equal(auto.jobs.release.needs, 'plan');
  assert.equal(auto.jobs.release.if, "needs.plan.outputs.release == 'true'");
  assert.equal(auto.jobs.release.with.create_tag, true);
  const planStep = step(plan, s => s.id === 'plan');
  assert.equal(planStep.env.SHA, '${{ github.event.workflow_run.head_sha }}');
  assert.equal(planStep.env.RUN_ID, undefined, 'the decision does not depend on which run finished last');
  // The plan names the same workflows as the trigger and as the release gate.
  const gate = step(workflow('agent-app-release.yml').jobs.gate, s => s.name === 'Require green CI on this commit').run as string;
  const list = (script: string) => script.match(/REQUIRED=\(([^)]*)\)/)?.[1];
  assert.equal(list(planStep.run), list(gate));
  assert.equal(list(planStep.run), REQUIRED.map(name => `"${name}"`).join(' '));

  const run = (id: number, name: string, status: string, conclusion: string | null, created: string, updated: string, event = 'push') =>
    ({id, name, status, conclusion, created_at: `2026-12-30T10:${created}:00Z`, updated_at: `2026-12-30T10:${updated}:00Z`, event});
  const green = () => [
    run(11, 'CI', 'completed', 'success', '00', '02'),
    run(12, 'Muster Agent CI', 'completed', 'success', '00', '10'),
    run(13, 'Muster Agent Windows & Linux', 'completed', 'success', '00', '12'),
    // An older failed run of the same workflow on this commit, and a pull request run: neither counts.
    {...run(9, 'Muster Agent CI', 'completed', 'failure', '00', '05'), created_at: '2026-12-30T09:00:00Z'},
    run(20, 'Muster Agent Windows & Linux', 'in_progress', null, '30', '30', 'pull_request'),
  ];
  const decide = (label: string, runs: unknown[], runId: number, options: {tip?: string; tagged?: boolean} = {}) => {
    const dir = tempDir(t, 'auto-release-');
    const gh = fakeGh(dir, [
      {path: '^repos/o/r/commits/main$', replies: [{body: {sha: options.tip ?? SHA}}]},
      {path: `^repos/o/r/contents/packages/agent-app/package.json\\?ref=${SHA}$`, replies: [{body: {content: Buffer.from(JSON.stringify({version: '1.2.3'})).toString('base64')}}]},
      {path: '^repos/o/r/git/ref/tags/agent-v1\\.2\\.3$', replies: [options.tagged ? {body: {object: {type: 'commit', sha: SHA}}} : {status: 404}]},
      {path: `^repos/o/r/actions/runs\\?head_sha=${SHA}`, replies: [{body: {workflow_runs: runs}}]},
    ]);
    const result = runStep(planStep.run, dir, gh.bin, {GH_TOKEN: 'x', REPO: 'o/r', SHA, RUN_ID: String(runId)});
    assert.equal(result.status, 0, `${label}: plan never fails\n${result.log}`);
    return {...result, calls: gh.calls()};
  };

  const last = decide('all green, this run finished last', green(), 13);
  assert.equal(last.outputs.release, 'true', last.log);
  assert.equal(last.outputs.tag, 'agent-v1.2.3');

  // GitHub keeps one pending run per concurrency group and a newly queued run cancels the older pending one, so the run
  // for the last workflow to finish can be cancelled by an earlier workflow's run. Whichever run sees every workflow green
  // releases; a later run for the commit waits for that release and then finds its tag.
  const earlier = decide('all green, another workflow finished later', green(), 12);
  assert.equal(earlier.outputs.release, 'true', earlier.log);
  assert.equal(earlier.outputs.tag, 'agent-v1.2.3');

  const running = green().map(r => r.id === 13 ? {...r, status: 'in_progress', conclusion: null} : r);
  const waiting = decide('Windows still running', running, 12);
  assert.equal(waiting.outputs.release, 'false', waiting.log);
  assert.match(waiting.log, /Muster Agent Windows & Linux is still in_progress/);

  const failed = green().map(r => r.id === 12 ? {...r, conclusion: 'failure'} : r);
  const red = decide('one workflow failed', failed, 13);
  assert.equal(red.outputs.release, 'false', red.log);
  assert.match(red.log, /Muster Agent CI ended failure/);

  const missing = decide('one workflow never ran', green().filter(r => r.name !== 'CI'), 13);
  assert.equal(missing.outputs.release, 'false', missing.log);
  assert.match(missing.log, /CI has not run/);

  // A commit whose version is already released (every ordinary merge) stops before reading any run.
  const tagged = decide('already tagged', green(), 13, {tagged: true});
  assert.equal(tagged.outputs.release, 'false', tagged.log);
  assert.match(tagged.log, /agent-v1\.2\.3 already exists/);
  assert.ok(!tagged.calls.some(call => call[1]?.includes('actions/runs')), 'no run lookup for a released version');

  const moved = decide('main moved on', green(), 13, {tip: OTHER});
  assert.equal(moved.outputs.release, 'false', moved.log);
  assert.match(moved.log, /main moved on/);

  // A manual re-run on main counts like a push, and the newest run of a workflow is the one that counts: a green re-run
  // replaces a failed run, and a failed re-run replaces a green one.
  const rerun = [...green().map(r => r.id === 12 ? {...r, conclusion: 'failure'} : r), run(14, 'Muster Agent CI', 'completed', 'success', '20', '25', 'workflow_dispatch')];
  assert.equal(decide('green manual re-run', rerun, 14).outputs.release, 'true');
  const failedRerun = [...green(), run(14, 'Muster Agent CI', 'completed', 'failure', '20', '25', 'workflow_dispatch')];
  assert.equal(decide('failed manual re-run', failedRerun, 13).outputs.release, 'false');
});

// Spec: MUS-SPEC-18-1219B (docs/spec/clauses/18-updates-release-and-packaging.md#mus-spec-18-1219b)
test('the release gate waits longer than CI takes and the tag and publish steps can run twice', t => {
  const release = workflow('agent-app-release.yml');
  const gate = step(release.jobs.gate, s => s.name === 'Require green CI on this commit').run as string;
  const wait = Number(gate.match(/^\s*WAIT_SECS=(\d+)/m)?.[1]);
  assert.equal(wait, 3600, 'the gate waits up to 60 minutes for running checks');
  assert.ok(release.jobs.gate['timeout-minutes'] * 60 >= wait + 600, 'the job limit leaves room after the wait');
  assert.match(gate, /still running after \$\(\(WAIT_SECS \/ 60\)\) minutes/);
  assert.doesNotMatch(gate, /20 minutes/);

  const publish = release.jobs.publish;
  const upload = step(publish, s => String(s.uses).startsWith('softprops/action-gh-release@'));
  assert.equal(upload.with.overwrite_files, true, 'publishing again replaces files of the same name');
  const tag = step(publish, s => String(s.name).startsWith('Create the tag'));
  assert.equal(tag.env.REPO, '${{ github.repository }}');
  assert.equal(tag.env.SHA, '${{ needs.gate.outputs.sha }}');
  assert.equal(publish.env.TAG, '${{ needs.gate.outputs.tag }}');

  const ref = (sha: string, type = 'commit') => ({body: {object: {type, sha}}});
  const create = (label: string, getReplies: Reply[], postReplies: Reply[], extra: Route[] = []) => {
    const dir = tempDir(t, 'release-tag-');
    const gh = fakeGh(dir, [
      {path: '^repos/o/r/git/ref/tags/agent-v1\\.2\\.3$', replies: getReplies},
      {method: 'POST', path: '^repos/o/r/git/refs$', replies: postReplies},
      ...extra,
    ]);
    const result = runStep(tag.run, dir, gh.bin, {GH_TOKEN: 'x', REPO: 'o/r', SHA, TAG: 'agent-v1.2.3'});
    const posts = gh.calls().filter(call => call.includes('-f'));
    return {...result, label, posts};
  };
  const made = create('missing tag', [{status: 404}], [{status: 201, body: {}}]);
  assert.equal(made.status, 0, made.log);
  assert.deepEqual(made.posts, [['api', 'repos/o/r/git/refs', '-f', 'ref=refs/tags/agent-v1.2.3', '-f', `sha=${SHA}`, '--silent']]);

  const kept = create('tag already at the commit', [ref(SHA)], [{status: 500}]);
  assert.equal(kept.status, 0, kept.log);
  assert.equal(kept.posts.length, 0);
  assert.match(kept.log, /already points at/);

  const annotated = create('annotated tag at the commit', [ref('c'.repeat(40), 'tag')], [{status: 500}],
    [{path: `^repos/o/r/git/tags/${'c'.repeat(40)}$`, replies: [{body: {object: {sha: SHA}}}]}]);
  assert.equal(annotated.status, 0, annotated.log);
  assert.equal(annotated.posts.length, 0);

  const elsewhere = create('tag at another commit', [ref(OTHER)], [{status: 500}]);
  assert.notEqual(elsewhere.status, 0, elsewhere.log);
  assert.equal(elsewhere.posts.length, 0);
  assert.match(elsewhere.log, new RegExp(`::error::Tag agent-v1.2.3 already points at ${OTHER}`));

  // Another run created it between the check and the create.
  const raced = create('created meanwhile at the commit', [{status: 404}, ref(SHA)], [{status: 422}]);
  assert.equal(raced.status, 0, raced.log);
  const racedElsewhere = create('created meanwhile elsewhere', [{status: 404}, ref(OTHER)], [{status: 422}]);
  assert.notEqual(racedElsewhere.status, 0, racedElsewhere.log);
});

// Replaces `${{ a == 'b' && 'c' || 'd' }}` and `${{ name }}` from a flat context; anything else becomes <expr>.
function expand(text: string, context: Record<string, string>) {
  return text.replace(/\$\{\{\s*(.*?)\s*\}\}/g, (_, expr: string) => {
    const choice = expr.match(/^([\w.]+) == '([^']*)' && '([^']*)' \|\| '([^']*)'$/);
    if (choice) return context[choice[1]!] === choice[2] ? choice[3]! : choice[4]!;
    return context[expr] ?? `<${expr}>`;
  });
}

// Spec: MUS-SPEC-18-1219C (docs/spec/clauses/18-updates-release-and-packaging.md#mus-spec-18-1219c)
test('Windows CI packages exactly what the release packages', t => {
  const ci = workflow('agent-app-cross-platform.yml').jobs.package;
  const release = workflow('agent-app-release.yml').jobs['build-other'];
  for (const [label, job] of [['CI', ci], ['release', release]] as const) {
    const windows = job.strategy.matrix.include.find((entry: any) => entry.os === 'windows');
    const context = {'matrix.os': 'windows', 'matrix.target': windows.target};
    const pack = step(job, s => s.name === 'Package');
    const args = expand(pack.run, context).trim().split(/\s+/);
    assert.ok(args.includes('--win'), `${label}: builds for Windows`);
    assert.ok(args.includes('-c.win.target=nsis'), `${label}: electron-builder builds only the NSIS installer`);
    assert.ok(!args.some(arg => /zip/i.test(arg)), `${label}: no zip target`);
    assert.equal(args[args.indexOf('--publish') + 1], 'never');
    // The Linux leg keeps its own targets.
    assert.ok(!expand(pack.run, {'matrix.os': 'linux', 'matrix.target': '--linux'}).includes('-c.win.target'), `${label}: Linux unchanged`);
    const zip = step(job, s => /portable zip/i.test(String(s.name)));
    assert.equal(zip.if, "matrix.os == 'windows'");
    assert.equal(zip.run.trim(), 'bash scripts/ci-windows-portable-zip.sh', `${label}: the shared zip script`);
    assert.ok(job.steps.indexOf(zip) === job.steps.indexOf(pack) + 1, `${label}: right after packaging`);
  }
  // CI no longer has to upload a zip electron-builder made; the script's zip is still in the artifact.
  const upload = step(ci, s => String(s.uses).startsWith('actions/upload-artifact@'));
  assert.match(upload.with.path, /release-dist\/\*\.zip/);

  // The script zips win-unpacked with 7-Zip at normal compression under the release name.
  const dir = realpathSync(tempDir(t, 'win-zip-'));
  mkdirSync(join(dir, 'release-dist/win-unpacked'), {recursive: true});
  writeFileSync(join(dir, 'package.json'), JSON.stringify({version: '1.2.3'}));
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, '7z'), `#!/bin/bash\nprintf '%s\\n' "$PWD" "$@" > "${join(dir, '7z.log')}"\n: > "$5"\n`);
  chmodSync(join(bin, '7z'), 0o755);
  const result = spawnSync('bash', [join(app, 'scripts/ci-windows-portable-zip.sh')], {
    cwd: dir, encoding: 'utf8', env: {PATH: `${bin}:${dirname(process.execPath)}:/usr/bin:/bin`},
  });
  assert.equal(result.status, 0, `${result.stdout}${result.stderr}`);
  const [cwd, ...args] = readFileSync(join(dir, '7z.log'), 'utf8').trim().split('\n');
  assert.equal(cwd, join(dir, 'release-dist/win-unpacked'));
  assert.deepEqual(args, ['a', '-tzip', '-mx=5', '-mmt=on', join(dir, 'release-dist/Muster-Agent-1.2.3-win-x64.zip'), '.']);
});

// Spec: MUS-SPEC-18-1219D (docs/spec/clauses/18-updates-release-and-packaging.md#mus-spec-18-1219d)
test('the macOS unit tests run in three shards and every test file runs exactly once', t => {
  const ci = workflow('agent-app-ci.yml');
  const mac = ci.jobs['macos-tests'];
  assert.deepEqual(mac.strategy.matrix.shard, [1, 2, 3]);
  assert.equal(mac.strategy['fail-fast'], false, 'one failing shard does not hide the others');
  const unit = step(mac, s => s.name === 'Unit tests');
  assert.equal(unit.run.trim(), 'npm run test:shard');
  assert.equal(unit.env.MUSTER_TEST_SHARD, '${{ matrix.shard }}/${{ strategy.job-total }}');
  assert.equal(unit.if, undefined, 'every shard runs its unit files');
  for (const name of ['Spec links', 'Typecheck (tsc-rs)', 'Typecheck parity (tsc vs tsc-rs)', 'Typecheck Muster Server', 'Router workflows with the real coding client'])
    assert.equal(step(mac, s => s.name === name).if, 'matrix.shard == 1', `${name} runs once`);
  for (const name of ['Install', 'Build']) assert.equal(step(mac, s => s.name === name).if, undefined, `${name} runs on every shard`);
  assert.ok(ci.jobs.verify.needs.includes('macos-tests'), 'verify still needs every shard');

  const scripts = JSON.parse(readFileSync(join(app, 'package.json'), 'utf8')).scripts;
  // --test-shard is ignored when it comes after the file patterns, so it goes before --test.
  assert.equal(scripts['test:shard'], scripts.test.replace(' --test ', ' --test-shard=${MUSTER_TEST_SHARD:?} --test '));

  const dir = tempDir(t, 'shards-');
  mkdirSync(join(dir, 'tests'));
  writeFileSync(join(dir, 'tests/pin-device-platform.mjs'), '');
  const names = ['a.test.ts', 'b.test.ts', 'c.test.ts', 'd.test.ts', 'e.test.ts', 'f.test.cjs', 'g.test.cjs', 'h.test.ts'];
  for (const name of names) {
    const record = `appendFileSync(process.env.SHARD_LOG as string, ${JSON.stringify(`${name}\n`)});\ntest('ok', () => {});\n`;
    writeFileSync(join(dir, 'tests', name), name.endsWith('.cjs')
      ? `const {appendFileSync} = require('node:fs');\nconst {test} = require('node:test');\n${record.replace(' as string', '')}`
      : `import {appendFileSync} from 'node:fs';\nimport {test} from 'node:test';\n${record}`);
  }
  writeFileSync(join(dir, 'tests/not-a-test.ts'), 'throw new Error("not matched");\n');
  const shell = (shard: string | undefined, log: string) => spawnSync('sh', ['-c', scripts['test:shard']], {
    cwd: dir, encoding: 'utf8',
    env: {PATH: `${dirname(process.execPath)}:/usr/bin:/bin`, SHARD_LOG: log, ...(shard ? {MUSTER_TEST_SHARD: shard} : {})},
  });
  const seen: string[][] = [];
  for (const index of [1, 2, 3]) {
    const log = join(dir, `shard-${index}.log`);
    writeFileSync(log, '');
    const result = shell(`${index}/3`, log);
    assert.equal(result.status, 0, `${result.stdout}${result.stderr}`);
    seen.push(readFileSync(log, 'utf8').trim().split('\n').filter(Boolean));
  }
  assert.ok(seen.every(files => files.length > 0), `every shard runs something: ${JSON.stringify(seen)}`);
  assert.deepEqual(seen.flat().sort(), names.slice().sort(), 'each file exactly once across the shards');
  // Without a shard the command stops instead of running the whole suite.
  const unset = join(dir, 'unset.log');
  writeFileSync(unset, '');
  assert.notEqual(shell(undefined, unset).status, 0);
  assert.equal(readFileSync(unset, 'utf8'), '');
});

// Where each `npm ci` in a job installs, from the step's or job's or workflow's working directory and any `cd x &&`.
function installs(file: any, job: any): string[] {
  const dirs: string[] = [];
  for (const s of job.steps ?? []) {
    if (typeof s.run !== 'string' || !/\bnpm ci\b/.test(s.run)) continue;
    const base = s['working-directory'] ?? job.defaults?.run?.['working-directory'] ?? file.defaults?.run?.['working-directory'] ?? '.';
    for (const match of s.run.matchAll(/(?:cd ([^\s&)]+) && )?npm ci\b([^\n&)]*)/g)) dirs.push(`${posix.normalize(posix.join(base, match[1] ?? '.'))}${/--ignore-scripts/.test(match[2]!) ? ' (no scripts)' : ''}`);
  }
  return dirs;
}

// Spec: MUS-SPEC-18-1219E (docs/spec/clauses/18-updates-release-and-packaging.md#mus-spec-18-1219e)
test('every job that installs the app caches its downloads', t => {
  const lock = JSON.parse(readFileSync(join(app, 'package-lock.json'), 'utf8')).packages;
  const electronSteps = new Set<string>();
  let checked = 0;
  for (const name of readdirSync(workflowDir).filter(file => /\.ya?ml$/.test(file))) {
    const file = workflow(name);
    for (const [id, job] of Object.entries<any>(file.jobs ?? {})) {
      const where = installs(file, job);
      const label = `${name} ${id}`;
      if (!where.some(dir => dir.startsWith('packages/agent-app'))) continue;
      checked++;
      // The npm cache covers every lockfile the job installs.
      const setup = step(job, s => String(s.uses).startsWith('actions/setup-node@'));
      assert.equal(setup.with.cache, 'npm', label);
      const locks = String(setup.with['cache-dependency-path']).split('\n').map(line => line.trim()).filter(Boolean);
      for (const dir of new Set(where.map(dir => dir.replace(' (no scripts)', ''))))
        assert.ok(locks.includes(`${dir}/package-lock.json`), `${label}: npm cache covers ${dir}/package-lock.json (has ${locks.join(', ')})`);
      // The Electron download is skipped or cached.
      const skip = [file.env, job.env].some(env => String(env?.ELECTRON_SKIP_BINARY_DOWNLOAD) === '1') || where.filter(dir => dir.startsWith('packages/agent-app')).every(dir => dir.endsWith('(no scripts)'));
      if (skip) continue;
      const versions = step(job, s => s.id === 'electron');
      electronSteps.add(versions.run);
      const cache = step(job, s => String(s.uses).startsWith('actions/cache@') && /electron/.test(String(s.with?.key)));
      const install = job.steps.findIndex((s: any) => typeof s.run === 'string' && /\bnpm ci\b/.test(s.run));
      assert.ok(job.steps.indexOf(versions) < job.steps.indexOf(cache) && job.steps.indexOf(cache) < install, `${label}: restored before the install`);
      for (const path of ['~/Library/Caches/electron', '~/.cache/electron', '~/AppData/Local/electron/Cache']) assert.ok(cache.with.path.includes(path), `${label}: caches ${path}`);
      // Packaging jobs: electron-builder directly, or the Mac release's packaging script.
      const packaging = (job.steps as any[]).some(s => /\bnpx electron-builder\b|scripts\/package-release\.mjs/.test(String(s.run)));
      if (packaging) {
        for (const path of ['~/Library/Caches/electron-builder', '~/.cache/electron-builder', '~/AppData/Local/electron-builder/Cache']) assert.ok(cache.with.path.includes(path), `${label}: caches ${path}`);
        assert.equal(cache.with.key, 'electron-builder-${{ runner.os }}-${{ runner.arch }}-${{ steps.electron.outputs.version }}-${{ steps.electron.outputs.builder }}', label);
        assert.equal(cache.with['restore-keys'].trim(), 'electron-builder-${{ runner.os }}-${{ runner.arch }}-', label);
      } else {
        assert.equal(cache.with.key, 'electron-${{ runner.os }}-${{ runner.arch }}-${{ steps.electron.outputs.version }}', label);
        assert.equal(cache.with['restore-keys'].trim(), 'electron-${{ runner.os }}-${{ runner.arch }}-', label);
      }
    }
  }
  assert.ok(checked >= 8, `found the app's install jobs (${checked})`);
  // One version step everywhere, and it reads both versions from the lockfile.
  assert.equal(electronSteps.size, 1, [...electronSteps].join('\n---\n'));
  const dir = tempDir(t, 'electron-key-');
  const result = runStep([...electronSteps][0]!, dir, dir, {GITHUB_WORKSPACE: root});
  assert.equal(result.status, 0, result.log);
  assert.equal(result.outputs.version, lock['node_modules/electron'].version);
  assert.equal(result.outputs.builder, lock['node_modules/electron-builder'].version);
});

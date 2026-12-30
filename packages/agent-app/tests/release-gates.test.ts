import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,writeFileSync,mkdirSync,rmSync,existsSync,realpathSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
const root=join(import.meta.dirname,'../../..');
// Spec: MUS-SPEC-22-1050A (docs/spec/clauses/22-engineering-standards.md#mus-spec-22-1050a)
test('required verify rejects failed, skipped and cancelled platform jobs',()=>{
 const workflow=readFileSync(join(root,'.github/workflows/agent-app-ci.yml'),'utf8');
 const gate=workflow.split('\n  verify:\n')[1]!;
 assert.match(gate,/needs: \[linux-tests, enterprise-tests, frappe-offline-tests, server-tests, macos-tests\]/);
 assert.match(gate,/if: always\(\)/);
 const command=gate.split('run: |\n')[1]!;
 const jobs=['LINUX_RESULT','ENTERPRISE_RESULT','FRAPPE_RESULT','SERVER_RESULT','MAC_RESULT'];
 const passes=(env:Record<string,string>)=>spawnSync('bash',['-e','-c',command],{env}).status===0;
 const green=Object.fromEntries(jobs.map(job=>[job,'success']));
 assert.equal(passes(green),true);
 // Any one required job that failed, skipped or was cancelled fails the gate, as does a job left out.
 for(const job of jobs){
   for(const result of ['failure','skipped','cancelled'])assert.equal(passes({...green,[job]:result}),false,job+'='+result);
   const {[job]:_,...missing}=green;
   assert.equal(passes(missing),false,job+' missing');
 }
 // The hosted server's PostgreSQL suites skip themselves without initdb, so the job must prove it is there before it runs them.
 const server=workflow.split('\n  server-tests:\n')[1]!.split('\n  macos-tests:\n')[0]!;
 assert.ok(server.indexOf('initdb" --version')>0&&server.indexOf('initdb" --version')<server.indexOf('run: npm test'));
 assert.ok(server.indexOf('bwrap --ro-bind')>0&&server.indexOf('bwrap --ro-bind')<server.indexOf('run: npm test'));
});
// Spec: MUS-SPEC-18-1051A (docs/spec/clauses/18-updates-release-and-packaging.md#mus-spec-18-1051a)
test('the APK gate rejects mixed architectures, failed signing and ambiguous outputs',t=>{
 const dir=mkdtempSync(join(tmpdir(),'gate-'));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const tools=join(dir,'build-tools','36.0.0');
 mkdirSync(tools,{recursive:true});
 const script=(name:string,command:string)=>writeFileSync(name,'#!/bin/sh\n'+command+'\n',{mode:0o755});
 script(join(dir,'unzip'),'cat "$2"');
 script(join(tools,'apksigner'),'test "$1" = verify || exit 2; echo "Verifies"; exit "$SIGN_RESULT"');
 const check=(abi:string,sign='0')=>{
   writeFileSync(join(dir,'app.apk'),abi);
   return spawnSync(process.execPath,[join(root,'scripts/mobile-apk-ci-verify.mjs'),dir],{env:{...process.env,PATH:dir+':'+process.env.PATH,ANDROID_HOME:dir,SIGN_RESULT:sign}}).status;
 };
 const arm='lib/arm64-v8a/libapp.so';
 assert.equal(check(arm),0);
 assert.notEqual(check(arm+'\nlib/x86/libapp.so'),0);
 assert.notEqual(check(arm,'1'),0);
 writeFileSync(join(dir,'second.apk'),arm);
 assert.notEqual(check(arm),0);
});

// Spec: MUS-SPEC-22-1134A (docs/spec/clauses/22-engineering-standards.md#mus-spec-22-1134a)
test('server packaging provisions PostgreSQL and checks the native worker sandbox before tests', () => {
  const workflow = readFileSync(join(root, '.github/workflows/agent-app-release.yml'), 'utf8');
  const server = workflow.split('\n  server:\n')[1]!.split('\n  publish:\n')[0]!;
  const verify = server.indexOf('name: Verify and build the server');
  assert.ok(verify > 0);
  const script = 'packages/agent-app/scripts/ci-server-prerequisites.sh';
  const setup = server.slice(0, verify) + (server.slice(0, verify).includes(script) ? readFileSync(join(root, script), 'utf8') : '');
  for (const prerequisite of ['initdb', 'pg_ctl', 'GITHUB_PATH', 'bwrap --ro-bind', 'sandbox-exec']) {
    assert.ok(setup.includes(prerequisite), 'missing runner prerequisite: ' + prerequisite);
  }
  assert.match(server.slice(verify), /npx tsc --noEmit\s+npm test\s+npm run build/);
  assert.match(server.slice(verify), /Smoke test the tarball/);
});

// Spec: MUS-SPEC-22-1134B (docs/spec/clauses/22-engineering-standards.md#mus-spec-22-1134b)
test('the release matrix verifies Intel and Apple silicon server runtimes before and after packaging', () => {
  const workflow = readFileSync(join(root, '.github/workflows/agent-app-release.yml'), 'utf8');
  const server = workflow.split('\n  server:\n')[1]!.split('\n  publish:\n')[0]!;
  for (const platform of ['darwin-arm64','darwin-x64','linux-x64']) {
    assert.ok(server.includes('platform: '+platform));
  }
  assert.match(server, /architecture: .*darwin-arm64.*'arm64'.*'x64'/);
  assert.match(server, /actual=.*process\.platform.*process\.arch/);
  assert.match(server, /\[\[ "\$actual" == "\$EXPECTED" \]\]/);
  assert.match(server, /test .*"\$NODE" -p .*process\.arch.*matrix\.platform/);
});

// Spec: MUS-SPEC-22-1134C (docs/spec/clauses/22-engineering-standards.md#mus-spec-22-1134c)
test('release server runners get PostgreSQL from a pinned, checked download within a time limit, never from Homebrew', t => {
  const yaml = createRequire(import.meta.url)('js-yaml') as {load(text: string): any};
  const job = yaml.load(readFileSync(join(root, '.github/workflows/agent-app-release.yml'), 'utf8')).jobs.server;
  // Each Mac build runs and tests on its own CPU.
  assert.deepEqual(job.strategy.matrix.include.map((m: any) => m.runner + ' ' + m.platform),
    ['macos-15 darwin-arm64', 'macos-15-intel darwin-x64', 'ubuntu-24.04 linux-x64']);
  const steps: any[] = job.steps;
  assert.doesNotMatch(JSON.stringify(steps), /\bbrew\b/, 'the server job never runs Homebrew');
  const cache = steps.findIndex(s => String(s.uses).startsWith('actions/cache@'));
  const prepare = steps.findIndex(s => s.name === 'Prepare server integration test prerequisites');
  const verify = steps.findIndex(s => s.name === 'Verify and build the server');
  assert.ok(cache >= 0 && cache < prepare && prepare < verify, 'restore the download, prepare, then run the server suite');
  assert.equal(steps[cache].if, "runner.os == 'macOS'");
  assert.equal(steps[cache].with.key, "postgres-${{ runner.os }}-${{ hashFiles('packages/agent-app/scripts/ci-server-prerequisites.sh') }}", 'one universal download serves both Macs');
  assert.ok(steps[prepare]['timeout-minutes'] > 0 && steps[prepare]['timeout-minutes'] <= 10, 'the prerequisites step is time-limited');
  assert.equal(steps[prepare].run.trim(), `bash packages/agent-app/scripts/ci-server-prerequisites.sh "${String(steps[cache].with.path).replace(/^~/, '$HOME')}"`);
  assert.match(steps[verify].run, /npm ci --no-audit --no-fund\s+npx tsc --noEmit\s+npm test\s+npm run build/, 'the whole server suite still runs');

  // Run the script itself with stand-in tools. The pin is EnterpriseDB's universal PostgreSQL 17 binaries zip, the macOS
  // download postgresql.org links to, so both Mac CPUs use the same file.
  const source = readFileSync(join(root, 'packages/agent-app/scripts/ci-server-prerequisites.sh'), 'utf8');
  const pin = (name: string) => source.match(new RegExp(`^${name}="([^"]+)"$`, 'm'))?.[1] ?? '';
  assert.equal(pin('EDB_ZIP'), 'https://get.enterprisedb.com/postgresql/postgresql-17.12-2-osx-binaries.zip');
  assert.equal(pin('EDB_SHA256'), '4b7e66ece32a349efc2bb3f72d0596694486f4fea779520665091b4a45b1f034');
  assert.doesNotMatch(source, /pythonhosted|pgserver/, 'no third-party PostgreSQL build');
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'pg-prereq-')));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  const bin = join(dir, 'bin'), log = join(dir, 'calls.log'), cacheDir = join(dir, 'cache'), temp = join(dir, 'tmp');
  mkdirSync(bin); mkdirSync(temp);
  const stub = (name: string, body: string) => writeFileSync(join(bin, name), `#!/bin/sh\necho "${name} $*" >> '${log}'\n${body}\n`, {mode: 0o755});
  stub('curl', 'while [ $# -gt 0 ]; do if [ "$1" = -o ]; then [ -n "$CURL_FAIL" ] || printf %s "$CURL_BODY" > "$2"; fi; shift; done; [ -z "$CURL_FAIL" ]');
  stub('unzip', 'while [ $# -gt 0 ]; do if [ "$1" = -d ]; then D="$2"; fi; shift; done; mkdir -p "$D/pgsql/bin" "$D/pgsql/lib" "$D/pgsql/share"\n'
    + 'for T in initdb pg_ctl postgres pg_dump pg_restore psql; do [ "$T" = "$UNZIP_WITHOUT" ] || { printf \'#!/bin/sh\\necho "%s (PostgreSQL) 17.12"\\n\' "$T" > "$D/pgsql/bin/$T"; chmod +x "$D/pgsql/bin/$T"; }; done');
  for (const name of ['sandbox-exec', 'sudo', 'bwrap', 'apt-get']) stub(name, 'exit 0');
  const download = 'stand-in PostgreSQL zip';
  const digest = createHash('sha256').update(download).digest('hex');
  const linuxRoot = join(dir, 'postgresql');
  const tool = (path: string) => { mkdirSync(path, {recursive: true}); for (const name of ['initdb', 'pg_ctl', 'postgres', 'pg_dump', 'pg_restore']) writeFileSync(join(path, name), `#!/bin/sh\necho "${name} (PostgreSQL) ${path.split('/').at(-2)}"\n`, {mode: 0o755}); };
  const script = (replace: Record<string, string>) => {
    let text = source;
    for (const [name, value] of Object.entries(replace)) {
      const line = new RegExp(`^${name}=.*$`, 'm');
      assert.match(text, line, `${name} is set on its own line`);
      text = text.replace(line, `${name}="${value}"`);
    }
    writeFileSync(join(dir, 'script.sh'), text);
  };
  const run = (env: Record<string, string>) => {
    rmSync(log, {force: true});
    writeFileSync(join(dir, 'path'), ''); writeFileSync(join(dir, 'env'), '');
    const result = spawnSync('bash', [join(dir, 'script.sh'), cacheDir], {cwd: dir, encoding: 'utf8', env: {
      PATH: `${bin}:${process.env.PATH}`, HOME: dir, RUNNER_TEMP: temp, GITHUB_PATH: join(dir, 'path'), GITHUB_ENV: join(dir, 'env'), CURL_BODY: download, ...env}});
    return {status: result.status, out: result.stdout + result.stderr, calls: existsSync(log) ? readFileSync(log, 'utf8') : '',
      path: readFileSync(join(dir, 'path'), 'utf8').trim(), env: readFileSync(join(dir, 'env'), 'utf8')};
  };
  const mac = {RUNNER_OS: 'macOS', RUNNER_ARCH: 'ARM64'};
  const cached = join(cacheDir, pin('EDB_ZIP').split('/').at(-1)!);
  const unpacked = join(temp, 'postgres/pgsql/bin');
  script({EDB_SHA256: digest});

  // A fresh download on Apple silicon: sandbox checked, download retried and time-limited, verified, and only the
  // command-line tools, their libraries and their data unpacked (not pgAdmin or StackBuilder), then put on PATH.
  let r = run(mac);
  assert.equal(r.status, 0, r.out);
  assert.match(r.calls, /^sandbox-exec -p /m);
  const curl = r.calls.split('\n').find(line => line.startsWith('curl '))!;
  assert.ok(curl.endsWith(' ' + pin('EDB_ZIP')), curl);
  for (const flag of ['--fail', '--retry 3', '--connect-timeout', '--max-time']) assert.ok(curl.includes(flag), `curl uses ${flag}`);
  assert.match(r.calls, /^unzip -q \S+ pgsql\/bin\/\* pgsql\/lib\/\* pgsql\/share\/\* -d \S+$/m);
  assert.equal(r.path, unpacked);
  assert.match(r.out, /initdb \(PostgreSQL\) 17\.12/);
  assert.equal(readFileSync(cached, 'utf8'), download, 'the verified download is kept for the cache');

  // A matching cached copy is used without downloading; a damaged one is downloaded again.
  r = run(mac);
  assert.equal(r.status, 0, r.out);
  assert.doesNotMatch(r.calls, /^curl /m);
  assert.equal(r.path, unpacked);
  writeFileSync(cached, 'damaged');
  r = run(mac);
  assert.equal(r.status, 0, r.out);
  assert.match(r.calls, /^curl /m);
  assert.equal(readFileSync(cached, 'utf8'), download);

  // A download that does not match its pin is removed and never used.
  rmSync(cacheDir, {recursive: true, force: true});
  r = run({...mac, CURL_BODY: 'tampered'});
  assert.notEqual(r.status, 0);
  assert.match(r.out, /does not match its pinned SHA-256/);
  assert.doesNotMatch(r.calls, /^unzip /m);
  assert.equal(r.path, '');
  assert.ok(!existsSync(cached), 'the mismatched download is deleted');

  // A failed download, or a build missing a tool the server tests use, stops the step instead of letting the tests skip.
  r = run({...mac, CURL_FAIL: '1'});
  assert.notEqual(r.status, 0);
  assert.equal(r.path, '');
  r = run({...mac, UNZIP_WITHOUT: 'pg_restore'});
  assert.notEqual(r.status, 0);
  assert.match(r.out, /pg_restore/);
  assert.equal(r.path, '');

  // The Intel Mac uses the same universal zip: the copy Apple silicon cached, or the same download.
  r = run({RUNNER_OS: 'macOS', RUNNER_ARCH: 'X64'});
  assert.equal(r.status, 0, r.out);
  assert.doesNotMatch(r.calls, /^curl /m);
  assert.equal(r.path, unpacked);
  rmSync(cacheDir, {recursive: true, force: true});
  r = run({RUNNER_OS: 'macOS', RUNNER_ARCH: 'X64'});
  assert.equal(r.status, 0, r.out);
  assert.ok(r.calls.split('\n').find(line => line.startsWith('curl '))!.endsWith(' ' + pin('EDB_ZIP')));
  assert.equal(r.path, unpacked);

  // Linux: the worker sandbox is checked and its tests turned on, and the newest PostgreSQL the runner ships is used.
  tool(join(linuxRoot, '9.6/bin'));
  tool(join(linuxRoot, '16/bin'));
  script({LINUX_POSTGRES: linuxRoot});
  r = run({RUNNER_OS: 'Linux', RUNNER_ARCH: 'X64'});
  assert.equal(r.status, 0, r.out);
  assert.match(r.calls, /^sudo sysctl -w kernel\.apparmor_restrict_unprivileged_userns=0$/m);
  assert.match(r.calls, /^bwrap --ro-bind \/ \/ --unshare-all \/usr\/bin\/true$/m);
  assert.doesNotMatch(r.calls, /^(curl|apt-get|sudo apt-get) /m);
  assert.match(r.env, /^MUSTER_TEST_SANDBOX=1$/m);
  assert.equal(r.path, join(linuxRoot, '16/bin'));
  script({LINUX_POSTGRES: join(dir, 'none')});
  r = run({RUNNER_OS: 'Linux', RUNNER_ARCH: 'X64'});
  assert.notEqual(r.status, 0);
  assert.match(r.out, /initdb/);
  assert.equal(r.path, '');

  // Any other runner is refused.
  r = run({RUNNER_OS: 'Windows', RUNNER_ARCH: 'X64'});
  assert.notEqual(r.status, 0);
  assert.equal(r.path, '');
});

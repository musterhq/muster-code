/**
 * GitHub account picked by repository owner inside git and gh as an agent shell or the terminal runs them (#911,
 * step 1). With several accounts signed in to gh, `git push`, `git fetch`, `gh` and the commit author use the
 * account that can reach the repository, while gh's active account never changes. Real git talks to a local server
 * that stands in for github.com and accepts one token per owner; gh is a fixture with two signed-in accounts.
 */
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn, spawnSync, execFileSync} from 'node:child_process';
import {chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {delimiter, dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {configureGitHubAccounts} from '../src/runtime/github-accounts.ts';
import {configureShellAccounts, gitAccountEnvironment, refreshOwnerIdentities, resetShellAccounts, shellAccountEnvironment} from '../src/runtime/git-shell-accounts.ts';
import {agentCommandEnvironment, commandEnvironment} from '../src/runtime/command-environment.ts';
import {terminalEnvironment} from '../src/runtime/terminal-sessions.ts';
import {cleanAgentEnv} from '../src/runtime/adapters/cli-common.ts';
import {gitStatus, pushGit} from '../src/runtime/git-local.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const FAKE_GH = join(HERE, 'fixtures', 'fake-gh.mjs');
const SERVER = join(HERE, 'fixtures', 'git-token-server.mjs');
const CLI = join(HERE, '..', 'src', 'runtime', 'git-shell-cli.ts');
const BACKEND = join(execFileSync('git', ['--exec-path'], {encoding: 'utf8'}).trim(), 'git-http-backend');
const NODE = process.execPath;

const ALICE = {login: 'alice-a', host: 'github.com', token: 'gho_aliceaaaaaaaaaaaaaaaaaaaa', active: true, id: 1001, name: 'Alice A'};
const BOB = {login: 'bob-b', host: 'github.com', token: 'gho_bobbbbbbbbbbbbbbbbbbbbbbbb', active: false, id: 2002, name: 'Bob B'};
const ACCESS = {'github.com/acme': ['alice-a'], 'github.com/beta': ['bob-b'], 'github.com/rotated': ['alice-a', 'bob-b']};

const root = realpathSync(mkdtempSync(join(tmpdir(), 'gh911-')));
const home = join(root, 'home');
const data = join(root, 'data');
const tools = join(root, 'tools');
const ghLog = join(root, 'gh.log');
mkdirSync(home, {recursive: true});
mkdirSync(tools, {recursive: true});
writeFileSync(join(tools, 'gh'), `#!/bin/sh\nexec ${JSON.stringify(NODE)} ${JSON.stringify(FAKE_GH)} "$@"\n`);
chmodSync(join(tools, 'gh'), 0o755);
writeFileSync(ghLog, '');

/** Everything gh and git printed, so one test can prove no token ever reached any output. */
const seen: string[] = [];
let hostMap = '';
let apiStatus: Record<string, number> = {};

const baseEnv = (): NodeJS.ProcessEnv => ({
  PATH: `${tools}${delimiter}${process.env.PATH}`, HOME: home, TMPDIR: tmpdir(), LANG: 'C',
  FAKE_GH_ACCOUNTS: JSON.stringify([ALICE, BOB]), FAKE_GH_ACCESS: JSON.stringify(ACCESS), FAKE_GH_LOG: ghLog, FAKE_GH_API_STATUS: JSON.stringify(apiStatus),
});
// Muster's own process runs `gh` for the account lookups, so it needs the same stand-in on its PATH.
Object.assign(process.env, baseEnv());
for (const key of ['GH_TOKEN', 'GITHUB_TOKEN', 'GH_HOST', 'GH_ENTERPRISE_TOKEN']) delete process.env[key];

function install(credentialUrls: string[] = ['https://github.com']): void {
  configureGitHubAccounts(data);
  configureShellAccounts({dataDir: data, execPath: NODE, execArgs: ['--experimental-transform-types', '--no-warnings'], script: CLI, home, credentialUrls});
}

/** What an agent shell gets: the person's environment plus Muster's account setup. */
function shellEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const base = baseEnv();
  return {...base, ...shellAccountEnvironment(base), GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0', ...(hostMap ? {MUSTER_TEST_GIT_HOST_MAP: hostMap} : {}), ...extra};
}

function git(dir: string, args: string[], extra: Record<string, string> = {}): {status: number; out: string} {
  const result = spawnSync('git', args, {cwd: dir, env: shellEnv(extra), encoding: 'utf8', timeout: 45_000});
  const out = `${result.stdout ?? ''}${result.stderr ?? ''}`;
  seen.push(out);
  return {status: result.status ?? -1, out};
}

/** A bare repository per owner behind the token server. `tokens` maps owner to the one token the server accepts. */
function gitHost(tokens: Record<string, string>): {url: string; log: string; stop: () => void} {
  const dir = mkdtempSync(join(tmpdir(), 'gh911-git-'));
  const log = join(dir, 'auth.log');
  writeFileSync(log, '');
  for (const owner of Object.keys(tokens)) {
    execFileSync('git', ['init', '--bare', '-q', join(dir, owner, 'app.git')], {env: {...process.env, HOME: home}});
    execFileSync('git', ['--git-dir', join(dir, owner, 'app.git'), 'config', 'http.receivepack', 'true']);
  }
  const portFile = join(dir, 'port');
  const child = spawn(NODE, [SERVER], {env: {...process.env, TOKENS: JSON.stringify(tokens), ROOT: dir, LOG: log, GIT_HTTP_BACKEND: BACKEND, PORT_FILE: portFile}, stdio: 'ignore'});
  const started = Date.now();
  // Not a busy loop: that would starve the event loop the server's startup needs.
  while (!existsSync(portFile)) { if (Date.now() - started > 8000) throw new Error('git server did not start'); spawnSync('sleep', ['0.05']); }
  const url = `http://127.0.0.1:${readFileSync(portFile, 'utf8').trim()}`;
  install(['https://github.com', url]);
  hostMap = '127.0.0.1=github.com';
  return {url, log, stop: () => { hostMap = ''; child.kill(); install(); rmSync(dir, {recursive: true, force: true, maxRetries: 5, retryDelay: 200}); }};
}

let counter = 0;
function repo(remote: string, parent = join(root, 'repos')): string {
  mkdirSync(parent, {recursive: true});
  const dir = join(parent, `r${++counter}`);
  execFileSync('git', ['init', '-q', '-b', 'main', dir], {env: {...process.env, HOME: home}});
  execFileSync('git', ['-C', dir, 'config', 'gc.auto', '0']);
  writeFileSync(join(dir, 'README'), 'seed\n');
  execFileSync('git', ['-C', dir, 'add', 'README']);
  execFileSync('git', ['-C', dir, '-c', 'user.name=Seed', '-c', 'user.email=seed@example.test', 'commit', '-q', '-m', 'seed']);
  execFileSync('git', ['-C', dir, 'remote', 'add', 'origin', remote]);
  return dir;
}

const seed = (rows: Array<{owner: string; login: string}>) => writeFileSync(join(data, 'github-owners.json'), JSON.stringify(rows.map(row => ({host: 'github.com', usedAt: '2026-01-01T00:00:00Z', ...row}))));
const owners = (): Array<{owner: string; login: string}> => { try { return JSON.parse(readFileSync(join(data, 'github-owners.json'), 'utf8')); } catch { return []; } };

test.after(() => rmSync(root, {recursive: true, force: true, maxRetries: 5, retryDelay: 200}));

// Spec: MUS-SPEC-08-911C (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-911c)
test('git push to a repository only the second account can reach sends that account’s token while gh’s active account stays the first', () => {
  install();
  const host = gitHost({beta: BOB.token});
  try {
    const dir = repo(`${host.url}/beta/app.git`);
    const pushed = git(dir, ['push', '-q', 'origin', 'main']);
    assert.equal(pushed.status, 0, pushed.out);
    const wire = readFileSync(host.log, 'utf8');
    assert.ok(wire.includes(`beta ${BOB.token}`), wire);
    assert.ok(!wire.includes(ALICE.token), 'the first account’s token must not be sent to beta’s repository');
    assert.equal(owners().find(row => row.owner === 'beta')?.login, 'bob-b');
    assert.ok(!/other .*auth (?:switch|login|setup-git)/.test(readFileSync(ghLog, 'utf8')), 'gh’s active account is never switched');
  } finally { host.stop(); }
});

// Spec: MUS-SPEC-08-911D (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-911d)
test('git push uses the active account for its own repositories, and an explicit GH_TOKEN the person set is left alone', () => {
  install();
  const explicit = 'gho_explicitexplicitexplicit1111';
  const host = gitHost({acme: ALICE.token, beta: explicit});
  try {
    const own = repo(`${host.url}/acme/app.git`);
    assert.equal(git(own, ['push', '-q', 'origin', 'main']).status, 0);
    assert.ok(readFileSync(host.log, 'utf8').includes(`acme ${ALICE.token}`));
    const before = JSON.stringify(owners());
    const named = repo(`${host.url}/beta/app.git`);
    const log = join(root, 'explicit.log');
    const pushed = git(named, ['push', '-q', 'origin', 'main'], {GH_TOKEN: explicit, FAKE_GH_LOG: log});
    assert.equal(pushed.status, 0, pushed.out);
    const wire = readFileSync(host.log, 'utf8');
    assert.ok(wire.includes(`beta ${explicit}`) && !wire.includes(BOB.token));
    spawnSync('gh', ['api', 'repos/beta/app'], {cwd: named, env: shellEnv({GH_TOKEN: explicit, FAKE_GH_LOG: log}), encoding: 'utf8'});
    assert.match(readFileSync(log, 'utf8'), /^api none repos\/beta\/app$/m);
    assert.equal(JSON.stringify(owners()), before);
  } finally { host.stop(); }
});

// Spec: MUS-SPEC-08-911E (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-911e)
test('a push GitHub refuses names the account, and the next try uses the account that can reach the repository', () => {
  install();
  const host = gitHost({rotated: BOB.token});
  try {
    seed([{owner: 'rotated', login: 'alice-a'}]);
    apiStatus = {'alice-a/repos/rotated/app': 403};
    const dir = repo(`${host.url}/rotated/app.git`);
    const first = git(dir, ['push', '-q', 'origin', 'main']);
    assert.notEqual(first.status, 0);
    assert.match(first.out, /GitHub rejected alice-a for rotated\/app/);
    assert.match(first.out, /bob-b/);
    const second = git(dir, ['push', '-q', 'origin', 'main']);
    assert.equal(second.status, 0, second.out);
    assert.ok(readFileSync(host.log, 'utf8').includes(`rotated ${BOB.token}`));
    assert.equal(owners().find(row => row.owner === 'rotated')?.login, 'bob-b');
  } finally { apiStatus = {}; host.stop(); }
});

const author = (dir: string) => execFileSync('git', ['-C', dir, 'log', '-1', '--format=%an <%ae>'], {env: {...process.env, HOME: home}, encoding: 'utf8'}).trim();

// Spec: MUS-SPEC-08-911F (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-911f)
test('a commit in an agent shell is authored by the repository’s account, below the repository, the person’s conditional identity and a governance identity', async () => {
  const work = join(root, 'repos', 'work');
  writeFileSync(join(home, '.gitconfig'), `[user]\n\tname = Global Person\n\temail = global@example.test\n[includeIf "gitdir:${work}/"]\n\tpath = ${join(home, 'work.gitconfig')}\n`);
  writeFileSync(join(home, 'work.gitconfig'), '[user]\n\tname = Work Person\n\temail = work@example.test\n[credential]\n\thelper = /no/such/helper\n');
  seed([{owner: 'beta', login: 'bob-b'}]);
  install();
  await refreshOwnerIdentities(data);
  const commit = (dir: string, extra: Record<string, string> = {}) => assert.equal(git(dir, ['commit', '-q', '--allow-empty', '-m', 'x'], extra).status, 0);
  const plain = repo('https://github.com/beta/app.git');
  commit(plain);
  assert.equal(author(plain), 'Bob B <2002+bob-b@users.noreply.github.com>', 'the account beats the person’s global identity');
  const ssh = repo('git@github.com:BETA/app.git');
  commit(ssh);
  assert.equal(author(ssh), 'Bob B <2002+bob-b@users.noreply.github.com>', 'ssh remotes and a different letter case map to the same owner');
  const local = repo('https://github.com/beta/app.git');
  for (const [key, value] of [['user.name', 'Repo Local'], ['user.email', 'repo@example.test']]) execFileSync('git', ['-C', local, 'config', key, value]);
  commit(local);
  assert.equal(author(local), 'Repo Local <repo@example.test>', 'the repository’s own setting beats the account');
  const unknown = repo('https://github.com/nobody/app.git');
  commit(unknown);
  assert.equal(author(unknown), 'Global Person <global@example.test>', 'an owner without an account keeps the person’s identity');
  const inside = repo('https://github.com/beta/app.git', work);
  commit(inside);
  assert.equal(author(inside), 'Work Person <work@example.test>', 'the person’s conditional identity beats the account');
  const governed = repo('https://github.com/beta/app.git');
  commit(governed, {GIT_AUTHOR_NAME: 'Governed Agent', GIT_AUTHOR_EMAIL: 'agent@example.test', GIT_COMMITTER_NAME: 'Governed Agent', GIT_COMMITTER_EMAIL: 'agent@example.test'});
  assert.equal(author(governed), 'Governed Agent <agent@example.test>', 'a project governance identity beats everything');
  assert.ok(!readFileSync(join(data, 'git', 'config'), 'utf8').includes('/no/such/helper'), 'the person’s credential helper from an included file is not repeated');
});

// Spec: MUS-SPEC-08-911G (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-911g)
test('a token is only ever sent to github.com over https', () => {
  install();
  const host = gitHost({beta: BOB.token});
  try {
    hostMap = '';
    const dir = repo(`${host.url}/beta/app.git`);
    const pushed = git(dir, ['push', '-q', 'origin', 'main']);
    assert.notEqual(pushed.status, 0);
    const wire = readFileSync(host.log, 'utf8');
    assert.ok(!wire.includes(ALICE.token) && !wire.includes(BOB.token), 'no token goes to a host that is not github.com');
    const helper = join(data, 'git', 'bin', 'git-credential-muster');
    const ask = (protocol: string, hostName: string, path = 'beta/app.git') => spawnSync(helper, ['get'], {input: `protocol=${protocol}\nhost=${hostName}\npath=${path}\n\n`, env: shellEnv(), encoding: 'utf8'}).stdout;
    assert.equal(ask('https', 'gitlab.example'), '');
    assert.equal(ask('http', 'github.com'), '');
    assert.match(ask('https', 'github.com'), /^username=bob-b$/m, 'the same helper does answer for github.com over https');
    assert.match(ask('https', 'github.com', 'beta/app.git/info/lfs'), /^username=bob-b$/m, 'git-lfs asks with a longer path on the same repository');
  } finally { host.stop(); }
});

// Spec: MUS-SPEC-08-911H (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-911h)
test('gh in an agent shell runs as the account for the repository it names or the folder’s remote, and leaves auth alone', async () => {
  seed([{owner: 'beta', login: 'bob-b'}]);
  install();
  await refreshOwnerIdentities(data);
  const log = join(root, 'shim.log');
  writeFileSync(log, '');
  const dir = repo('https://github.com/beta/app.git');
  // `gh api user` names no repository, so it keeps whatever gh would have done without Muster (here: no account at all).
  for (const args of [['api', 'repos/beta/app'], ['pr', 'list', '-R', 'beta/app'], ['pr', 'list'], ['auth', 'status'], ['api', 'user']]) {
    const ran = spawnSync('gh', args, {cwd: dir, env: shellEnv({FAKE_GH_LOG: log}), encoding: 'utf8'});
    if (args[1] !== 'user') assert.equal(ran.status, 0, args.join(' '));
  }
  assert.deepEqual(readFileSync(log, 'utf8').trim().split('\n'), ['api bob-b repos/beta/app', 'other bob-b pr list -R beta/app', 'other bob-b pr list', 'auth status', 'api none user']);
});

const filesUnder = (dir: string): string[] => readdirSync(dir, {withFileTypes: true}).flatMap(entry => entry.isDirectory() ? filesUnder(join(dir, entry.name)) : [join(dir, entry.name)]);

// Spec: MUS-SPEC-08-911I (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-911i)
test('agent shells, the terminal and Muster’s own git carry the account setup, and no token or change to the person’s git config is written', async () => {
  const personal = '[user]\n\tname = Global Person\n\temail = global@example.test\n';
  writeFileSync(join(home, '.gitconfig'), personal);
  const source = {PATH: `${tools}${delimiter}/usr/bin:/bin`, HOME: home};
  // Without the setup nothing changes: source runs, tests and Windows keep every shell as it was.
  resetShellAccounts();
  for (const env of [commandEnvironment(source, 'darwin'), terminalEnvironment('/bin/zsh'), cleanAgentEnv(source, []), gitAccountEnvironment()])
    assert.equal(env.GIT_CONFIG_GLOBAL, undefined);
  install();
  const config = join(data, 'git', 'config');
  const bin = join(data, 'git', 'bin');
  const governance = {GIT_CONFIG_COUNT: '2', GIT_CONFIG_KEY_0: 'user.name', GIT_CONFIG_VALUE_0: 'Governed Agent', GIT_CONFIG_KEY_1: 'user.email', GIT_CONFIG_VALUE_1: 'agent@example.test'};
  const agent = agentCommandEnvironment(governance, source, 'darwin');
  for (const [name, env] of [['agent command', agent], ['background command', commandEnvironment(source, 'darwin')], ['terminal', terminalEnvironment('/bin/zsh')], ['CLI agent', cleanAgentEnv(source, [])]] as const) {
    assert.equal(env.GIT_CONFIG_GLOBAL, config, name);
    assert.ok(env.PATH?.startsWith(`${bin}${delimiter}`), `${name}: the gh wrapper comes first on PATH`);
  }
  assert.deepEqual(gitAccountEnvironment(), {GIT_CONFIG_GLOBAL: config}, 'Muster’s own git gets the config and no wrapper');
  assert.equal(agent.GIT_CONFIG_COUNT, '2', 'a governance identity given as git config entries is kept, not replaced');
  // The environment an agent command gets works with real git: the governance identity still wins over the account.
  seed([{owner: 'beta', login: 'bob-b'}]);
  await refreshOwnerIdentities(data);
  const governed = repo('https://github.com/beta/app.git');
  const committed = spawnSync('git', ['commit', '-q', '--allow-empty', '-m', 'x'], {cwd: governed, env: {...agent, TMPDIR: tmpdir(), GIT_CONFIG_NOSYSTEM: '1'}, encoding: 'utf8'});
  assert.equal(committed.status, 0, committed.stderr);
  assert.equal(author(governed), 'Governed Agent <agent@example.test>');

  // Muster's own pushes (the changes pane) use the repository's account too, through the same helper.
  const host = gitHost({beta: BOB.token});
  const previous = process.env.MUSTER_TEST_GIT_HOST_MAP;
  process.env.MUSTER_TEST_GIT_HOST_MAP = hostMap;
  try {
    const dir = repo(`${host.url}/beta/app.git`);
    await pushGit(dir, (await gitStatus(dir)).revision);
    assert.ok(readFileSync(host.log, 'utf8').includes(`beta ${BOB.token}`), 'the changes pane pushed as the second account');
    const ran = spawnSync('gh', ['api', 'repos/beta/app'], {cwd: dir, env: shellEnv(), encoding: 'utf8'});
    seen.push(`${ran.stdout}${ran.stderr}`);
    assert.equal(ran.status, 0);
  } finally {
    if (previous === undefined) delete process.env.MUSTER_TEST_GIT_HOST_MAP; else process.env.MUSTER_TEST_GIT_HOST_MAP = previous;
    host.stop();
  }

  // Secrets and the person's files: tokens are fetched at call time and never stored; the person's git config is theirs.
  const written = filesUnder(data).filter(file => !file.endsWith('.log'));
  assert.ok(written.some(file => file.endsWith('github-owners.json')) && written.some(file => file === config), 'the setup wrote its files');
  for (const file of written) for (const token of [ALICE.token, BOB.token]) assert.ok(!readFileSync(file, 'utf8').includes(token), `${file} holds a token`);
  for (const token of [ALICE.token, BOB.token]) assert.ok(!seen.join('\n').includes(token), 'no token reached any output');
  assert.equal(readFileSync(join(home, '.gitconfig'), 'utf8'), personal, 'the person’s ~/.gitconfig is untouched');
  assert.ok(!existsSync(join(home, '.config', 'git')), 'no config was created for the person');
  assert.ok(statSync(config).mode % 0o1000 === 0o600 && statSync(join(data, 'github-owners.json')).mode % 0o1000 === 0o600, 'Muster’s files are private to the person');
});

// Spec: MUS-SPEC-08-911J (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-911j)
test('when no signed-in account can reach the repository, the person’s own credential helper still decides, and a typed password is still theirs to keep', () => {
  const typed = 'ghp_personpersonpersonperson1111';
  const log = join(root, 'person-helper.log');
  const script = join(home, 'person-helper');
  writeFileSync(log, '');
  writeFileSync(script, `#!/bin/sh\necho "$1" >> ${JSON.stringify(log)}\ncat > /dev/null\nif [ "$1" = get ]; then echo username=person; echo password=${typed}; fi\n`);
  chmodSync(script, 0o755);
  writeFileSync(join(home, '.gitconfig'), `[credential]\n\thelper = ${script}\n`);
  install();
  const host = gitHost({gamma: typed});
  try {
    const dir = repo(`${host.url}/gamma/app.git`);
    const pushed = git(dir, ['push', '-q', 'origin', 'main'], {FAKE_GH_ACCOUNTS: '[]'});
    assert.equal(pushed.status, 0, pushed.out);
    assert.ok(readFileSync(host.log, 'utf8').includes(`gamma ${typed}`), 'the person’s helper answered when Muster had no account to offer');
    assert.equal(owners().find(row => row.owner === 'gamma'), undefined, 'nothing is remembered for an owner no account reached');
    // Whether git also approves a credential that came from a helper depends on its version (2.55 does not, older ones do),
    // and the person's helper is right to hear about it either way. Count only the two calls made below.
    writeFileSync(log, '');
    seed([{owner: 'beta', login: 'bob-b'}]);
    const helper = join(data, 'git', 'bin', 'git-credential-muster');
    const store = (username: string) => spawnSync(helper, ['store'], {input: `protocol=https\nhost=github.com\npath=beta/app.git\nusername=${username}\npassword=secret\n\n`, cwd: home, env: shellEnv(), encoding: 'utf8'});
    store('bob-b');
    store('typed-by-person');
    const calls = readFileSync(log, 'utf8').trim().split('\n');
    assert.deepEqual(calls.filter(call => call === 'store'), ['store'], 'the person’s keychain keeps what they typed and never an account’s token');
  } finally { host.stop(); }
});

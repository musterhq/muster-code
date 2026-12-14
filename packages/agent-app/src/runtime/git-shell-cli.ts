/**
 * The two commands the account setup puts in front of git and gh (see git-shell-accounts.ts):
 *   git-credential-muster <get|store|erase>   git's credential helper, for github.com only
 *   gh <args>                                 a wrapper that runs the real gh as the account for the repository
 * Both run as Electron-as-Node, one short process per call. Neither writes a token anywhere.
 */
import {spawn, spawnSync} from 'node:child_process';
import {accessSync, constants} from 'node:fs';
import {delimiter, join} from 'node:path';
import {accountFor, configureGitHubAccounts, knownOwners} from './github-accounts.ts';
import {rememberOwnerIdentity} from './git-shell-accounts.ts';

type Fields = Record<string, string>;

export function parseCredentialFields(text: string): Fields {
  const fields: Fields = {};
  for (const line of text.split('\n')) { if (!line) break; const at = line.indexOf('='); if (at > 0) fields[line.slice(0, at)] = line.slice(at + 1); }
  return fields;
}

/** The github.com repository a credential request is for, or undefined for any other host or scheme. */
export function repoForCredential(request: Fields, env: NodeJS.ProcessEnv = process.env): string | undefined {
  const hostname = (request.host ?? '').replace(/:\d+$/, '').toLowerCase();
  // Test seam: a local server standing in for github.com, named only by the test that runs it.
  const [from, to] = (env.MUSTER_TEST_GIT_HOST_MAP ?? '').split('=');
  const canonical = from && hostname === from ? to : request.protocol === 'https' ? hostname : undefined;
  if (canonical !== 'github.com') return undefined;
  // The first two segments name the repository; git-lfs and other tools append more (`owner/repo.git/info/lfs`).
  const match = /^([\w-]+)\/([\w.-]+?)(?:\.git)?(?:\/.*)?$/.exec(request.path ?? '');
  return match ? `${match[1]}/${match[2]}` : undefined;
}

/** The repository a `gh` call is about: -R/--repo, GH_REPO, a repos/ API path, or the folder's GitHub remote. */
export function repoForGh(args: string[], cwd: string, env: NodeJS.ProcessEnv = process.env): string | undefined {
  const plain = (value: string | undefined) => /^(?:github\.com\/)?([\w-]+\/[\w.-]+)$/.exec(value ?? '')?.[1];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === '-R' || arg === '--repo') return plain(args[i + 1]);
    if (arg.startsWith('--repo=')) return plain(arg.slice(7));
    if (args[0] === 'api' && /^\/?repos\/[\w-]+\/[\w.-]+/.test(arg)) return /^\/?repos\/([\w-]+\/[\w.-]+)/.exec(arg)![1];
  }
  if (env.GH_REPO) return plain(env.GH_REPO);
  if (['auth', 'config', 'extension', 'alias', 'completion', 'help', 'version', '--version', '--help', '-h'].includes(args[0] ?? '')) return undefined;
  if (args[0] === 'api' && !args.some(arg => arg.includes('{owner}') || arg.includes('{repo}'))) return undefined;
  const remote = spawnSync('git', ['-C', cwd, 'remote', 'get-url', 'origin'], {encoding: 'utf8', env: {...env, GIT_TERMINAL_PROMPT: '0'}});
  const url = remote.status === 0 ? remote.stdout.trim() : '';
  return /^(?:https:\/\/(?:[^@/]+@)?|ssh:\/\/git@|git@)github\.com[/:]([\w-]+\/[\w.-]+?)(?:\.git)?\/?$/i.exec(url)?.[1];
}

const answer = (request: Fields, username: string, password: string) =>
  `protocol=${request.protocol}\nhost=${request.host}\nusername=${username}\npassword=${password}\n\n`;

/** The person's own credential helpers, as git would have used them without Muster: their config only, never Muster's. */
function personal(action: 'fill' | 'approve' | 'reject', stdin: string, env: NodeJS.ProcessEnv): string {
  const clean: NodeJS.ProcessEnv = {...env, GIT_TERMINAL_PROMPT: '0'};
  delete clean.GIT_CONFIG_GLOBAL;
  const result = spawnSync('git', ['credential', action], {input: stdin, encoding: 'utf8', timeout: 20_000, env: clean});
  return result.status === 0 ? result.stdout : '';
}

/** Whether Muster handed git this credential (an account it chose, or an explicit token), as opposed to the person's own. */
const ours = (username: string | undefined) => username === 'x-access-token' || knownOwners().some(row => row.login === username);

export async function credential(dataDir: string, action: string, stdin: string, env: NodeJS.ProcessEnv = process.env): Promise<{stdout: string; stderr: string}> {
  const request = parseCredentialFields(stdin);
  const repo = repoForCredential(request, env);
  if (!repo) return {stdout: '', stderr: ''};
  const explicit = env.GH_TOKEN || env.GITHUB_TOKEN;
  if (action === 'get') {
    if (explicit) return {stdout: answer(request, 'x-access-token', explicit), stderr: ''};
    const account = await accountFor(repo);
    // No signed-in account can reach it: the person's own helpers decide, as they would without Muster.
    if (!account) return {stdout: personal('fill', stdin, env), stderr: ''};
    await rememberOwnerIdentity(dataDir, repo.split('/')[0]!, account.login);
    return {stdout: answer(request, account.login, account.token), stderr: ''};
  }
  if (explicit) return {stdout: '', stderr: ''};
  if (action === 'store') {
    // A password the person typed is theirs to keep in their keychain; an account's token never goes there.
    if (!ours(request.username)) personal('approve', stdin, env);
    return {stdout: '', stderr: ''};
  }
  if (action === 'erase' && request.username) {
    if (!ours(request.username)) { personal('reject', stdin, env); return {stdout: '', stderr: ''}; }
    // GitHub refused the account git was given: look again, so the next try uses the one that can reach it.
    const next = await accountFor(repo, true);
    const tail = next && next.login !== request.username ? `Muster now uses ${next.login} for it; run the command again.` : 'No other signed-in account can reach it.';
    return {stdout: '', stderr: `GitHub rejected ${request.username} for ${repo}. ${tail}\n`};
  }
  return {stdout: '', stderr: ''};
}

function realGh(path: string): string | undefined {
  for (const dir of path.split(delimiter)) {
    for (const name of process.platform === 'win32' ? ['gh.exe', 'gh.cmd'] : ['gh']) {
      const file = join(dir, name);
      try { accessSync(file, constants.X_OK); return file; } catch { /* next */ }
    }
  }
  return undefined;
}

async function shim(dataDir: string, args: string[]): Promise<number> {
  const env: NodeJS.ProcessEnv = {...process.env};
  delete env.ELECTRON_RUN_AS_NODE;
  const gh = realGh(env.PATH ?? '');
  if (!gh) { process.stderr.write('gh: command not found\n'); return 127; }
  if (!env.GH_TOKEN && !env.GITHUB_TOKEN && !env.GH_ENTERPRISE_TOKEN) {
    const repo = repoForGh(args, process.cwd(), env);
    const account = repo ? await accountFor(repo) : undefined;
    if (account) { env.GH_TOKEN = account.token; await rememberOwnerIdentity(dataDir, repo!.split('/')[0]!, account.login); }
  }
  return new Promise<number>(resolve => {
    const child = spawn(gh, args, {env, stdio: 'inherit'});
    child.on('error', () => resolve(127));
    child.on('close', (code, signal) => resolve(code ?? (signal ? 128 : 1)));
  });
}

async function readStdin(): Promise<string> {
  let text = '';
  process.stdin.setEncoding('utf8');
  for await (const chunk of process.stdin) text += chunk;
  return text;
}

async function main(argv: string[]): Promise<void> {
  const [command, dataDir, ...rest] = argv;
  if (!dataDir || (command !== 'credential' && command !== 'shim')) { process.exitCode = 2; return; }
  // The directory holding this very command must not be searched again, or `gh` would call itself forever.
  const bin = join(dataDir, 'git', 'bin');
  process.env.PATH = (process.env.PATH ?? '').split(delimiter).filter(dir => dir !== bin).join(delimiter);
  configureGitHubAccounts(dataDir);
  if (command === 'credential') {
    const done = await credential(dataDir, rest[0] ?? '', ['get', 'store', 'erase'].includes(rest[0] ?? '') ? await readStdin() : '');
    process.stdout.write(done.stdout); process.stderr.write(done.stderr);
    return;
  }
  process.exitCode = await shim(dataDir, rest);
}

// Only a process started on this file runs it: importing the module for its functions does nothing.
if (process.argv[1] && /git-shell(?:-cli)?\.(?:c?js|ts)$/.test(process.argv[1]) && process.argv[2]) void main(process.argv.slice(2)).catch(() => { process.exitCode = 1; });

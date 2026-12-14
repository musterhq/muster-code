/**
 * The GitHub account for a repository's owner, inside git and `gh` as the agent's shells and the terminal run them
 * (#911, step 1). Muster's own pull-request calls and commit authors already pick the account (github-accounts.ts);
 * this makes `git push`, `git fetch`, `gh` and the commit author in a shell follow the same choice.
 *
 * The person's git config is never written. Muster owns one extra config file, handed to git through
 * GIT_CONFIG_GLOBAL: it includes the person's own config first, then adds
 *   - a credential helper for github.com only, so every other host keeps the person's helpers;
 *   - per-owner commit identities, matched on the remote URL, below the person's own conditional identities.
 * No token is ever written to a file: the helper and the `gh` shim ask `gh` for one at call time.
 */
import {chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {delimiter, join} from 'node:path';
import {accountIdentity, knownOwners} from './github-accounts.ts';

export interface ShellAccountOptions {
  dataDir: string;
  /** Runs the helper and the shim: Electron itself as Node in the app, plain node in tests. */
  execPath: string;
  execArgs?: string[];
  /** The bundled entry point (git-shell-cli). */
  script: string;
  home?: string;
  /** URL prefixes the credential rule covers. Only github.com in the app. */
  credentialUrls?: string[];
}

interface Installed { dir: string; bin: string; config: string }
let installed: Installed | undefined;

const quote = (value: string) => `"${value.replace(/[\\"]/g, '\\$&')}"`;
const shellQuote = (value: string) => `'${value.replace(/'/g, `'\\''`)}'`;
/** GitHub owners are case-insensitive, git globs are not: `Acme` becomes `[aA][cC][mM][eE]`. */
const ownerGlob = (owner: string) => [...owner].map(letter => /[a-z]/i.test(letter) ? `[${letter.toLowerCase()}${letter.toUpperCase()}]` : letter).join('');
const fileSafe = (owner: string) => owner.toLowerCase().replace(/[^a-z0-9_.-]/g, '_');

function atomic(file: string, content: string, mode: number): void {
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, content, {mode});
  renameSync(tmp, file);
}

/** Install the helper, the shim and the config. Nothing on Windows: its shells have no `sh` to run the helper. */
export function configureShellAccounts(options: ShellAccountOptions): void {
  if (process.platform === 'win32') return;
  const dir = join(options.dataDir, 'git');
  const bin = join(dir, 'bin');
  try {
    mkdirSync(join(dir, 'identities'), {recursive: true, mode: 0o700});
    mkdirSync(bin, {recursive: true, mode: 0o700});
    const run = (command: string) => `#!/bin/sh\nELECTRON_RUN_AS_NODE=1 exec ${[options.execPath, ...(options.execArgs ?? []), options.script, command, options.dataDir].map(shellQuote).join(' ')} "$@"\n`;
    for (const [name, command] of [['git-credential-muster', 'credential'], ['gh', 'shim']] as const) {
      atomic(join(bin, name), run(command), 0o755);
      chmodSync(join(bin, name), 0o755);
    }
    writeStaticConfig(options, dir, bin);
    writeOwnerIdentities(dir);
    installed = {dir, bin, config: join(dir, 'config')};
  } catch { installed = undefined; /* A read-only data folder leaves git and gh exactly as the person has them. */ }
}

function writeStaticConfig(options: ShellAccountOptions, dir: string, bin: string): void {
  const home = options.home ?? process.env.HOME ?? homedir();
  const lines: string[] = [];
  // The person's own config first: anything below overrides it, anything above is overridden by it.
  for (const file of [join(process.env.XDG_CONFIG_HOME || join(home, '.config'), 'git', 'config'), join(home, '.gitconfig')])
    if (existsSync(file)) lines.push(`[include]\n\tpath = ${quote(file)}`);
  const helper = quote(`!${quote(join(bin, 'git-credential-muster'))}`);
  // The empty `helper =` drops the person's helpers for these URLs only, so their keychain never sees another account's token.
  for (const url of options.credentialUrls ?? ['https://github.com'])
    lines.push(`[credential ${quote(url)}]\n\tuseHttpPath = true\n\thelper =\n\thelper = ${helper}`);
  lines.push(`[include]\n\tpath = ${quote(join(dir, 'owners.config'))}`);
  // The person's own conditional identities, copied one level deep so they stay stronger than an account identity.
  // Their credential settings are not copied.
  for (const [index, include] of personalIdentities(home).entries()) {
    const file = join(dir, 'identities', `personal-${index}`);
    writeFileSync(file, `[user]\n\tname = ${include.name}\n\temail = ${include.email}\n`, {mode: 0o600});
    lines.push(`[includeIf ${quote(include.condition)}]\n\tpath = ${quote(file)}`);
  }
  atomic(join(dir, 'config'), lines.join('\n') + '\n', 0o600);
}

function personalIdentities(home: string): Array<{condition: string; name: string; email: string}> {
  const out: Array<{condition: string; name: string; email: string}> = [];
  for (const file of [join(home, '.gitconfig'), join(process.env.XDG_CONFIG_HOME || join(home, '.config'), 'git', 'config')]) {
    if (!existsSync(file)) continue;
    let text: string;
    try { text = readFileSync(file, 'utf8'); } catch { continue; }
    for (const match of text.matchAll(/\[includeIf "([^"]+)"\][^[]*?\bpath\s*=\s*(.+)/g)) {
      const path = match[2]!.trim().replace(/^"|"$/g, '').replace(/^~(?=\/)/, home);
      try {
        const included = readFileSync(path, 'utf8');
        const name = /^[ \t]*name[ \t]*=[ \t]*(.+)$/m.exec(included)?.[1]?.trim();
        const email = /^[ \t]*email[ \t]*=[ \t]*(.+)$/m.exec(included)?.[1]?.trim();
        if (name && email) out.push({condition: match[1]!, name, email});
      } catch { /* A missing include is the person's own problem; git ignores it too. */ }
    }
  }
  return out;
}

/** Rewrite the per-owner identity blocks from the owners learned so far. Cheap and local: no network. */
export function writeOwnerIdentities(dir: string): void {
  const blocks: string[] = [];
  for (const {owner} of knownOwners()) {
    const file = join(dir, 'identities', `owner-${fileSafe(owner)}`);
    if (!existsSync(file)) continue;
    for (const pattern of [`https://github.com/${ownerGlob(owner)}/**`, `ssh://git@github.com/${ownerGlob(owner)}/**`, `git@github.com:${ownerGlob(owner)}/**`])
      blocks.push(`[includeIf "hasconfig:remote.*.url:${pattern}"]\n\tpath = ${quote(file)}`);
  }
  atomic(join(dir, 'owners.config'), blocks.join('\n') + (blocks.length ? '\n' : ''), 0o600);
}

/** Learn the commit identity of the account an owner maps to, once per account, then include it for that owner. */
export async function rememberOwnerIdentity(dataDir: string, owner: string, login: string): Promise<void> {
  const dir = join(dataDir, 'git');
  const file = join(dir, 'identities', `owner-${fileSafe(owner)}`);
  try {
    if (existsSync(file) && readFileSync(file, 'utf8').startsWith(`# ${login}\n`)) return;
    const identity = await accountIdentity(login);
    if (!identity) return;
    mkdirSync(join(dir, 'identities'), {recursive: true, mode: 0o700});
    atomic(file, `# ${login}\n[user]\n\tname = ${identity.name}\n\temail = ${identity.email}\n`, 0o600);
    writeOwnerIdentities(dir);
  } catch { /* Without an identity file the person's own identity applies. */ }
}

/** Identities for every owner already learned, off the startup path. */
export function refreshOwnerIdentities(dataDir: string): Promise<void> {
  return Promise.all(knownOwners().map(row => rememberOwnerIdentity(dataDir, row.owner, row.login))).then(() => undefined);
}

/** What an agent shell or terminal needs in its environment: Muster's git config, and the `gh` shim ahead of the real one. */
export function shellAccountEnvironment(source: NodeJS.ProcessEnv = process.env): Record<string, string> {
  if (!installed) return {};
  return {GIT_CONFIG_GLOBAL: installed.config, PATH: source.PATH ? `${installed.bin}${delimiter}${source.PATH}` : installed.bin};
}

/** Muster's own git (git-local, the checkout port): the config without the shim. */
export function gitAccountEnvironment(): Record<string, string> {
  return installed ? {GIT_CONFIG_GLOBAL: installed.config} : {};
}

export const shellAccountBin = (): string | undefined => installed?.bin;
export const resetShellAccounts = (): void => { installed = undefined; };

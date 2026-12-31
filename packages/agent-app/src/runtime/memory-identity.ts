/** Which Hindsight bank a memory lives in, for an organisation sharing one Hindsight server.
 *
 * Local memory keeps its own scopes (Personal is `user:local` on every Mac). Hindsight needs identities that
 * mean the same thing on every Mac:
 * - Personal: one bank per person. The identity is MUSTER_MEMORY_IDENTITY (IT can push it), else the
 *   person's git user.email, else `username@host`. Only a hash of it reaches the server.
 * - A folder that is a git repository has a bank scope the person chooses (#1235, memory-bank-scope.ts):
 *   - Personal (the default): keyed by the person and the normalised `origin` URL, so two people on one server
 *     with the same repository never share notes by accident, and the same person finds theirs on every Mac.
 *   - Team: keyed by the normalised `origin` URL alone, so everyone on the server who chose Team for the same
 *     codebase shares its memory. This is the id every repository bank had before #1235, so those banks keep
 *     their notes.
 *   A folder without a remote stays private: its bank is keyed by the person and the folder.
 * - A Project: keyed by its primary folder's repository and the Project name, with the same Personal or Team
 *   choice; otherwise private to the person.
 * Access control on a shared server is the server's job (keys per person or team); these ids only decide
 * which memories belong together. The Team id can be computed from the repository URL. */
import {createHash} from 'node:crypto';
import {execFile, execFileSync} from 'node:child_process';
import {hostname, userInfo} from 'node:os';
import type {MemoryBankScope} from '../shared/domains/memory-protocol.ts';

export interface MemoryIdentityDeps {
  env?: NodeJS.ProcessEnv;
  /** `git config` reader; returns the trimmed value or undefined. Injected by tests. */
  git?: (args: string[], cwd?: string) => string | undefined;
  /** Async `git config` reader (the runtime path: it never blocks the Electron main process). Defaults to `git`, or to `git` wrapped when injected. */
  gitAsync?: (args: string[], cwd?: string) => Promise<string | undefined>;
  user?: () => string;
}

const hash = (value: string) => createHash('sha256').update(value).digest('hex').slice(0, 24);

const runGit = (args: string[], cwd?: string): string | undefined => {
  try {
    const out = execFileSync('git', args, {cwd, timeout: 1500, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], env: {...process.env, GIT_TERMINAL_PROMPT: '0'}});
    return out.trim() || undefined;
  } catch { return undefined; }
};

const runGitAsync = (args: string[], cwd?: string): Promise<string | undefined> => new Promise(resolve => {
  try {
    execFile('git', args, {cwd, timeout: 1500, encoding: 'utf8', env: {...process.env, GIT_TERMINAL_PROMPT: '0'}}, (error, stdout) => resolve(error ? undefined : String(stdout).trim() || undefined));
  } catch { resolve(undefined); }
});

/** `git@github.com:Org/Repo.git`, `https://user:token@github.com/org/repo` and `ssh://git@github.com/org/repo`
 *  all become `github.com/org/repo`. Credentials never survive. */
export function normalizeRemote(url: string): string | undefined {
  let value = url.trim();
  if (!value) return undefined;
  const scp = /^[^@/\s]+@([^:/\s]+):(.+)$/.exec(value);
  if (scp) value = `${scp[1]}/${scp[2]}`;
  else {
    try { const parsed = new URL(value); value = `${parsed.hostname}${parsed.port ? `:${parsed.port}` : ''}${parsed.pathname}`; }
    catch { if (!/^[\w.-]+\/[\w./-]+$/.test(value)) return undefined; }
  }
  value = value.replace(/\.git\/?$/i, '').replace(/\/+$/, '').replace(/^\/+/, '').toLowerCase();
  return /^[^/\s]+\/.+/.test(value) ? value : undefined;
}

export function createMemoryIdentity(deps: MemoryIdentityDeps = {}) {
  const env = deps.env ?? process.env, git = deps.git ?? runGit;
  const gitAsync = deps.gitAsync ?? (deps.git ? async (args: string[], cwd?: string) => deps.git!(args, cwd) : runGitAsync);
  const user = deps.user ?? (() => { try { return `${userInfo().username}@${hostname()}`; } catch { return 'unknown@unknown'; } });
  let person: string | undefined;
  const remotes = new Map<string, string | null>();
  const personId = (): string => person ??= hash(`person:${(env.MUSTER_MEMORY_IDENTITY?.trim() || git(['config', '--global', 'user.email']) || user()).toLowerCase()}`);
  const repoOf = (path: string): string | undefined => {
    if (!remotes.has(path)) {
      const url = git(['config', '--get', 'remote.origin.url'], path);
      remotes.set(path, url ? normalizeRemote(url) ?? null : null);
    }
    return remotes.get(path) ?? undefined;
  };
  // Async twins: the same caches, filled without a blocking spawn. Concurrent lookups share one git call.
  const pending = new Map<string, Promise<unknown>>();
  const once = <T>(key: string, run: () => Promise<T>): Promise<T> => {
    let promise = pending.get(key) as Promise<T> | undefined;
    if (!promise) { promise = run().finally(() => pending.delete(key)); pending.set(key, promise); }
    return promise;
  };
  const personAsync = async (): Promise<string> => {
    if (person) return person;
    const configured = env.MUSTER_MEMORY_IDENTITY?.trim();
    const email = configured ? undefined : await once('person', () => gitAsync(['config', '--global', 'user.email']));
    return person ??= hash(`person:${(configured || email || user()).toLowerCase()}`);
  };
  const repoOfAsync = async (path: string): Promise<string | undefined> => {
    if (!remotes.has(path)) {
      const url = await once(`repo:${path}`, () => gitAsync(['config', '--get', 'remote.origin.url'], path));
      if (!remotes.has(path)) remotes.set(path, url ? normalizeRemote(url) ?? null : null);
    }
    return remotes.get(path) ?? undefined;
  };
  const folderBank = (repo: string | undefined, folderId: string, person: string, scope: MemoryBankScope) => repo
    ? {kind: 'workspace', id: scope === 'team' ? `repo-${hash(`repo:${repo}`)}` : `mine-${hash(`${person}:repo:${repo}`)}`}
    : {kind: 'workspace', id: `private-${hash(`${person}:${folderId}`)}`};
  const projectBank = (repo: string | undefined, project: {id: string; name: string}, person: string, scope: MemoryBankScope) => {
    const name = project.name.trim().toLowerCase().replace(/\s+/g, ' ');
    if (!repo) return {kind: 'project', id: `private-${hash(`${person}:${project.id}`)}`};
    return {kind: 'project', id: scope === 'team' ? `repo-${hash(`project:${repo}:${name}`)}` : `mine-${hash(`${person}:project:${repo}:${name}`)}`};
  };
  return {
    /** True once the person id and this folder's remote are cached, so the sync methods cannot spawn git. */
    isWarm: (path?: string) => Boolean(person) && (path === undefined || remotes.has(path)),
    /** Pre-fills the person and per-folder remote caches without blocking. */
    async warm(folders: Array<{id: string; path: string}>) { await personAsync(); await Promise.all(folders.map(folder => repoOfAsync(folder.path))); },
    async personalAsync() { return {kind: 'user', id: await personAsync()}; },
    async folderAsync(folder: {id: string; path: string}, scope: MemoryBankScope = 'personal') {
      const repo = await repoOfAsync(folder.path);
      return folderBank(repo, folder.id, await personAsync(), scope);
    },
    async projectAsync(project: {id: string; name: string}, primary?: {id: string; path: string}, scope: MemoryBankScope = 'personal') {
      const repo = primary ? await repoOfAsync(primary.path) : undefined;
      return projectBank(repo, project, await personAsync(), scope);
    },
    /** Hindsight scope for a local memory scope. */
    personal: () => ({kind: 'user', id: personId()}),
    /** A folder's bank. `scope` only matters for a git repository; Personal unless the person chose Team. */
    folder(folder: {id: string; path: string}, scope: MemoryBankScope = 'personal') {
      return folderBank(repoOf(folder.path), folder.id, personId(), scope);
    },
    project(project: {id: string; name: string}, primary?: {id: string; path: string}, scope: MemoryBankScope = 'personal') {
      return projectBank(primary ? repoOf(primary.path) : undefined, project, personId(), scope);
    },
    /** True when the folder has a git remote, so its bank is a Personal or Team choice. */
    repoBacked: (folder: {path: string}) => Boolean(repoOf(folder.path)),
    /** What the Memory screen can say about where a scope's memories go. */
    describe(folder?: {path: string}, scope: MemoryBankScope = 'personal'): 'personal' | 'team' | 'private' {
      if (!folder) return 'personal';
      return repoOf(folder.path) && scope === 'team' ? 'team' : 'private';
    },
  };
}
export type MemoryIdentity = ReturnType<typeof createMemoryIdentity>;

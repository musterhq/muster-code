/** #1227: opt-in worktree setup for one repository. When it is on, a new worktree gets the main checkout's ignored files
 *  that match the list (default `.env*`) and a port block of its own (`PORT`, `MUSTER_PORT_OFFSET`) for its shells.
 *  The rule lives in the repository's shared git folder and each worktree's facts in its own git folder, so every
 *  entry point that creates a worktree sees the same rule, and removing a worktree frees its block with it.
 *  Without the rule a new worktree is exactly what `git worktree add` made. */
import {closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, readSync} from 'node:fs';
import {promises as fs} from 'node:fs';
import {dirname, isAbsolute, join, resolve} from 'node:path';
import type {WorktreePrepared, WorktreeSetup} from '../shared/domains/git-protocol.ts';

export const DEFAULT_WORKTREE_SETUP: WorktreeSetup = {enabled: false, copy: ['.env*'], basePort: 3000};
/** Each worktree gets 10 ports: PORT = base + offset, offsets 10, 20, … The main checkout keeps the base (offset 0). */
export const PORT_STEP = 10;
const MAX_BLOCKS = 99;
const MAX_PATTERNS = 20;
const MAX_FILES = 100;
const MAX_FILE_BYTES = 1024 * 1024;
const RULE_FILE = 'muster-worktree-setup.json';
const INFO_FILE = 'muster-worktree.json';

type Git = (cwd: string, args: string[]) => Promise<string>;

/** Checks and normalises a rule from the UI. A pattern names files inside the repository; a base port leaves room for the blocks. */
export function normalizeSetup(input: {enabled?: unknown; copy?: unknown; basePort?: unknown}): WorktreeSetup {
  const raw = Array.isArray(input.copy) ? input.copy : typeof input.copy === 'string' ? input.copy.split(/[,\n]/) : DEFAULT_WORKTREE_SETUP.copy;
  const copy: string[] = [];
  for (const entry of raw) {
    if (typeof entry !== 'string') throw new Error('Each file pattern must be text.');
    const pattern = entry.trim().replaceAll('\\', '/');
    if (!pattern) continue;
    if (pattern.length > 200 || pattern.includes('\0') || isAbsolute(pattern) || /^[A-Za-z]:/.test(pattern) || pattern.startsWith('/') || pattern.split('/').some(part => part === '..' || part === '.git'))
      throw new Error(`“${pattern.slice(0, 60)}” must name files inside the repository, such as .env or config/local.json.`);
    if (!copy.includes(pattern)) copy.push(pattern);
  }
  if (copy.length > MAX_PATTERNS) throw new Error(`List at most ${MAX_PATTERNS} file patterns.`);
  const basePort = input.basePort === undefined ? DEFAULT_WORKTREE_SETUP.basePort : Number(input.basePort);
  if (!Number.isInteger(basePort) || basePort < 1024 || basePort + PORT_STEP * (MAX_BLOCKS + 1) > 65535)
    throw new Error(`Choose a base port from 1024 to ${65535 - PORT_STEP * (MAX_BLOCKS + 1)}.`);
  return {enabled: input.enabled === true, copy, basePort};
}

const absolute = async (run: Git, cwd: string, flag: '--git-common-dir' | '--git-dir') => resolve(cwd, (await run(cwd, ['rev-parse', flag])).trim());
const readJson = async (file: string): Promise<any> => { try { return JSON.parse(await fs.readFile(file, 'utf8')); } catch { return undefined; } };

export async function readSetup(run: Git, root: string): Promise<WorktreeSetup> {
  const value = await readJson(join(await absolute(run, root, '--git-common-dir'), RULE_FILE));
  try { return value ? normalizeSetup(value) : {...DEFAULT_WORKTREE_SETUP}; } catch { return {...DEFAULT_WORKTREE_SETUP}; }
}

export async function saveSetup(run: Git, root: string, input: {enabled?: unknown; copy?: unknown; basePort?: unknown}): Promise<WorktreeSetup> {
  const setup = normalizeSetup(input);
  const file = join(await absolute(run, root, '--git-common-dir'), RULE_FILE);
  await fs.writeFile(`${file}.tmp`, `${JSON.stringify(setup)}\n`);
  await fs.rename(`${file}.tmp`, file);
  return setup;
}

/** `*` and `?` stay inside one path segment, `**` crosses them. A pattern without `/` matches a file name at any depth, as in .gitignore. */
function matcher(pattern: string): (path: string) => boolean {
  const token: Record<string, string> = {'**/': '(?:.*/)?', '**': '.*', '*': '[^/]*', '?': '[^/]'};
  const source = pattern.replace(/^\.\//, '').split(/(\*\*\/|\*\*|\*|\?)/).map(part => token[part] ?? part.replace(/[.+^${}()|[\]\\]/g, '\\$&')).join('');
  const regex = new RegExp(`^${source}$`);
  return pattern.includes('/') ? path => regex.test(path) : path => regex.test(path.slice(path.lastIndexOf('/') + 1));
}

/** Prepares a just-created worktree when the repository's setup is on: copies the listed ignored files from the main checkout
 *  (never over a file that is there, never through a link, at most 100 files of 1 MiB) and gives it the lowest free port block.
 *  Returns undefined, and touches nothing, when the setup is off. */
export async function prepareWorktree(run: Git, mainCheckout: string, worktree: string): Promise<WorktreePrepared | undefined> {
  const common = await absolute(run, mainCheckout, '--git-common-dir');
  const value = await readJson(join(common, RULE_FILE));
  let setup: WorktreeSetup;
  try { setup = normalizeSetup(value ?? {}); } catch { return undefined; }
  if (!setup.enabled) return undefined;
  const admin = await absolute(run, worktree, '--git-dir');

  const copied: string[] = [];
  if (setup.copy.length) {
    const tests = setup.copy.map(matcher);
    // Ignored, untracked files of the main checkout; an ignored folder (node_modules/) is listed once and not walked.
    const listed = (await run(mainCheckout, ['ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--directory']).catch(() => '')).split('\0');
    for (const path of listed.filter(entry => entry && !entry.endsWith('/') && tests.some(test => test(entry))).sort()) {
      if (copied.length >= MAX_FILES) break;
      const from = join(mainCheckout, path), to = join(worktree, path);
      const info = await fs.lstat(from).catch(() => undefined);
      if (!info?.isFile() || info.size > MAX_FILE_BYTES) continue;
      try {
        await fs.mkdir(dirname(to), {recursive: true});
        await fs.copyFile(from, to, constants.COPYFILE_EXCL);
        await fs.chmod(to, info.mode & 0o777);
        copied.push(path);
      } catch { /* already there, or not writable: left as git made it */ }
    }
  }

  const taken = new Set<number>();
  for (const name of await fs.readdir(join(common, 'worktrees')).catch(() => [] as string[])) {
    const other = join(common, 'worktrees', name);
    if (resolve(other) === resolve(admin)) continue;
    const info = await readJson(join(other, INFO_FILE));
    if (Number.isInteger(info?.offset)) taken.add(info.offset);
  }
  let offset = PORT_STEP;
  while (taken.has(offset) && offset < PORT_STEP * MAX_BLOCKS) offset += PORT_STEP;
  const prepared: WorktreePrepared = {port: setup.basePort + offset, offset, copied};
  await fs.writeFile(join(admin, INFO_FILE), `${JSON.stringify(prepared)}\n`);
  return prepared;
}

/** The facts saved for a prepared worktree, read from its own git folder (the `.git` file in the worktree points at it). */
export async function readPrepared(worktree: string): Promise<WorktreePrepared | undefined> {
  const admin = adminDir(worktree);
  return admin ? valid(await readJson(join(admin, INFO_FILE))) : undefined;
}

function valid(value: any): WorktreePrepared | undefined {
  if (!value || !Number.isInteger(value.port) || !Number.isInteger(value.offset) || value.port < 1 || value.port > 65535) return undefined;
  return {port: value.port, offset: value.offset, copied: Array.isArray(value.copied) ? value.copied.filter((entry: unknown) => typeof entry === 'string').slice(0, MAX_FILES) : []};
}

/** A linked worktree has a `.git` file (`gitdir: <its own git folder>`); the main checkout has a `.git` folder. */
function adminDir(root: string): string | undefined {
  try {
    const file = join(root, '.git');
    if (!lstatSync(file).isFile()) return undefined;
    const fd = openSync(file, 'r');
    try {
      if (fstatSync(fd).size > 4096) return undefined;
      const buffer = Buffer.alloc(4096), size = readSync(fd, buffer, 0, buffer.length, 0);
      const match = /^gitdir:\s*(.+?)\s*$/m.exec(buffer.toString('utf8', 0, size));
      return match ? resolve(root, match[1]) : undefined;
    } finally { closeSync(fd); }
  } catch { return undefined; }
}

/** The variables a shell started in `cwd` gets when `cwd` is inside a prepared worktree; empty everywhere else (the main checkout included). */
export function worktreeEnvironment(cwd: string | undefined): Record<string, string> {
  if (!cwd) return {};
  let dir = resolve(cwd);
  for (let depth = 0; depth < 64; depth++) {
    let kind: 'file' | 'dir' | undefined;
    try { const info = lstatSync(join(dir, '.git')); kind = info.isFile() ? 'file' : info.isDirectory() ? 'dir' : undefined; } catch { /* keep walking up */ }
    if (kind === 'dir') return {};
    if (kind === 'file') {
      const admin = adminDir(dir);
      if (!admin) return {};
      let info: WorktreePrepared | undefined;
      try { info = valid(JSON.parse(readFileSync(join(admin, INFO_FILE), 'utf8'))); } catch { return {}; }
      return info ? {PORT: String(info.port), MUSTER_PORT_OFFSET: String(info.offset)} : {};
    }
    const parent = dirname(dir);
    if (parent === dir) return {};
    dir = parent;
  }
  return {};
}

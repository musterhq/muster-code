import {execFile} from 'node:child_process';
import {readFileSync, renameSync, writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {homedir} from 'node:os';

const host = 'github.com';
interface Mapping {host:string; owner:string; login:string; usedAt:string}
interface Choice {login:string; token:string}
let file:string | undefined;

export function configureGitHubAccounts(dir:string):void {
  file = join(dir, 'github-owners.json');
}

function mappings(path:string):Mapping[] {
  try {
    const rows = JSON.parse(readFileSync(path, 'utf8'));
    return rows.filter((r:Mapping) => r.host === host && typeof r.owner === 'string' &&
      typeof r.login === 'string' && /^[\w-]+$/.test(r.login));
  } catch { return []; }
}

// No stderr or child-process errors escape discovery. Failed probes simply aren't candidates.
function gh(args:string[], token?:string):Promise<string> {
  const env:NodeJS.ProcessEnv = {...process.env, GH_PROMPT_DISABLED:'1'};
  delete env.GH_DEBUG;
  delete env.DEBUG;
  if (token) env.GH_TOKEN = token;
  return new Promise(resolve => {
    execFile('gh', args, {env, timeout:8000, windowsHide:true}, (error, stdout) => resolve(error ? '' : stdout.trim()));
  });
}

async function credentials(login:string):Promise<Choice | undefined> {
  const token = await gh(['auth','token','-h',host,'-u',login]);
  return token ? {login,token} : undefined;
}

export function routingEnabled():boolean {
  return !!file && !process.env.GH_TOKEN && !process.env.GITHUB_TOKEN && (!process.env.GH_HOST || process.env.GH_HOST === host);
}

/** Only accept a repository slug, never an arbitrary gh endpoint or URL. */
export async function accountFor(repo:string, recheck = false):Promise<Choice | undefined> {
  const path = file;
  if (!path || !routingEnabled() || !/^[\w-]+\/[\w.-]+$/.test(repo)) return;
  const owner = repo.split('/')[0]!.toLowerCase();
  const last = mappings(path).find(row => row.owner === owner)?.login;
  if (last && !recheck) {
    const known = await credentials(last);
    if (known) return known;
  }
  const status = await gh(['auth','status','--hostname',host,'--json','hosts']);
  let rows:Array<{login:string;active:boolean;state?:string}>;
  try { rows = JSON.parse(status).hosts[host]; } catch { return; }
  if (!Array.isArray(rows)) return;
  const candidates = await Promise.all(rows.map(async row => {
    if (!row?.login || !/^[\w-]+$/.test(row.login) || (row.state && row.state !== 'success')) return;
    const choice = await credentials(row.login);
    if (!choice) return;
    const result = await gh(['api','--hostname',host,`repos/${repo}`],choice.token);
    try {
      const push = JSON.parse(result).permissions?.push === true;
      return {choice, score:(push ? 4 : 0) + (last === row.login ? 2 : 0) + (row.active ? 1 : 0)};
    } catch { return; }
  }));
  const best = candidates.filter(candidate => candidate !== undefined).sort((a,b) => b.score - a.score)[0]?.choice;
  if (!best) return;
  // Merge with other owners learned while awaiting gh. Only non-secret metadata goes to disk.
  const updated = mappings(path).filter(row => row.owner !== owner);
  updated.push({host,owner,login:best.login,usedAt:new Date().toISOString()});
  try {
    const tmp = `${path}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(updated), {mode:0o600});
    renameSync(tmp,path);
  } catch { /* Read-only store: still use this account for the current call. */ }
  return best;
}

/** The owners learned so far and the account each one uses. Metadata only, never a token. */
export function knownOwners():Array<{owner:string; login:string}> {
  return file ? mappings(file).map(({owner,login}) => ({owner,login})) : [];
}

/** The commit identity GitHub reports for a signed-in account: its name, and its public or noreply email. */
export async function accountIdentity(login:string):Promise<{name:string; email:string} | undefined> {
  const account = await credentials(login);
  if (!account) return;
  try {
    const user = JSON.parse(await gh(['api','--hostname',host,'user'],account.token));
    if (user.login !== login || !Number.isSafeInteger(user.id)) return;
    return {name:user.name || login, email:user.email || `${user.id}+${login}@users.noreply.github.com`};
  } catch { return; }
}

/** Read Git's effective origin for each field so conditional and local settings stay in charge. */
export async function commitAuthorArgs(repo:string | undefined, git:(args:string[])=>Promise<string>):Promise<string[]> {
  if (!repo || !routingEnabled()) return [];
  const home = process.env.HOME || homedir();
  const globals = [join(home,'.gitconfig'),join(process.env.XDG_CONFIG_HOME || join(home,'.config'),'git','config')];
  const canDefault = async (key:string) => {
    const source = await git(['config','--show-origin','--show-scope','--get',key]).catch(() => '');
    if (!source) return true;
    const [scope,origin] = source.split('\t');
    return scope === 'system' || (scope === 'global' && origin?.startsWith('file:') && globals.includes(resolve(origin.slice(5))));
  };
  const [name,email] = await Promise.all([canDefault('user.name'),canDefault('user.email')]);
  if (!name && !email) return [];
  const account = await accountFor(repo);
  if (!account) return [];
  const identity = await accountIdentity(account.login);
  if (!identity) return [];
  const args:string[] = [];
  if (name) args.push('-c',`user.name=${identity.name}`);
  if (email) args.push('-c',`user.email=${identity.email}`);
  return args;
}

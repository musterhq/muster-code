#!/usr/bin/env node
// Fails when a branch that Frappe sites install muster_enterprise from is behind the app pinned in
// integrations/frappe/muster_enterprise.pin.json. A site on an older commit answers "method not found"
// for methods the desktop added since (musterhq/muster-code#1338).
//
//   node scripts/check-enterprise-deploy.mjs [--ref <git ref>] [--app-remote <url>] [--code-remote <url>]
//
// --ref reads the pin at that ref. By default it reads the newest agent-v* release tag that has a pin, because the
// deploy branches move at each release, not with every change on main. With no such tag there is nothing to check.
// Branches checked:
//   muster_enterprise deploy/frappe-enterprise-v16   must contain the pinned commit (required)
//   muster_enterprise deploy/frappe-enterprise-v15   must contain it once the branch exists
//   muster-code       deploy/frappe-enterprise-v16   older installs: its tree must equal the pinned tree
import {execFileSync} from 'node:child_process';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';

const PIN = 'integrations/frappe/muster_enterprise.pin.json';
const APP_BRANCHES = [{name: 'deploy/frappe-enterprise-v16', required: true}, {name: 'deploy/frappe-enterprise-v15', required: false}];
const CODE_BRANCH = 'deploy/frappe-enterprise-v16';

const git = (cwd, ...args) => execFileSync('git', args, {cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']}).trim();
const tryGit = (cwd, ...args) => { try { return git(cwd, ...args); } catch { return null; } };

/** The pin at `ref`, or at the newest agent-v* tag that has one. */
export function readPin(repo, ref) {
  const refs = ref ? [ref] : (tryGit(repo, 'tag', '--list', 'agent-v*', '--sort=-v:refname') ?? '').split('\n').filter(Boolean);
  for (const candidate of refs) {
    const text = tryGit(repo, 'show', `${candidate}:${PIN}`);
    if (text) return {ref: candidate, ...JSON.parse(text)};
  }
  return null;
}

function fetchInto(work, remote, refspecs) {
  for (const spec of refspecs) tryGit(work, 'fetch', '--quiet', '--no-tags', '--filter=blob:none', remote, spec);
}

/** Check each deploy branch against the pin. Returns {ok, lines}. */
export function checkDeploy({pin, appRemote, codeRemote}) {
  const work = mkdtempSync(join(tmpdir(), 'enterprise-deploy-'));
  const lines = [];
  let ok = true;
  const fail = line => { ok = false; lines.push(`FAIL ${line}`); };
  try {
    git(work, 'init', '--quiet', '--bare');
    git(work, 'config', 'gc.auto', '0');
    fetchInto(work, appRemote, [pin.commit, ...APP_BRANCHES.map(b => `+refs/heads/${b.name}:refs/app/${b.name}`)]);
    if (tryGit(work, 'cat-file', '-e', `${pin.commit}^{commit}`) === null) {
      fail(`pinned commit ${pin.commit} is not in ${appRemote}. Merge it there before releasing.`);
      return {ok, lines};
    }
    for (const branch of APP_BRANCHES) {
      const head = tryGit(work, 'rev-parse', '--verify', '--quiet', `refs/app/${branch.name}`);
      if (!head) {
        if (branch.required) fail(`${appRemote} has no ${branch.name}.`);
        else lines.push(`note ${appRemote} has no ${branch.name} yet. Publish it at ${pin.commit.slice(0, 12)} for Frappe v15 benches.`);
        continue;
      }
      if (tryGit(work, 'merge-base', '--is-ancestor', pin.commit, head) === null) {
        fail(`${branch.name} (${head.slice(0, 12)}) is behind the pinned ${pin.commit.slice(0, 12)}. Move it forward as RELEASING.md says: git push origin ${pin.commit}:refs/heads/${branch.name}`);
      } else lines.push(`ok   ${branch.name} (${head.slice(0, 12)}) contains ${pin.commit.slice(0, 12)}`);
    }
    if (codeRemote) {
      fetchInto(work, codeRemote, [`+refs/heads/${CODE_BRANCH}:refs/code/${CODE_BRANCH}`]);
      const head = tryGit(work, 'rev-parse', '--verify', '--quiet', `refs/code/${CODE_BRANCH}`);
      const tree = head && git(work, 'rev-parse', `${head}^{tree}`);
      if (!head) lines.push(`note ${codeRemote} has no ${CODE_BRANCH}.`);
      else if (tree !== pin.tree) {
        fail(`${CODE_BRANCH} in ${codeRemote} (${head.slice(0, 12)}) does not hold the pinned tree ${pin.tree.slice(0, 12)}. Older installs track it. ` +
          `Add a commit on it with that tree: git commit-tree ${pin.tree} -p ${head} -m "Update to muster_enterprise ${pin.commit.slice(0, 12)}"`);
      } else lines.push(`ok   ${CODE_BRANCH} in ${codeRemote} holds ${pin.tree.slice(0, 12)}`);
    }
    return {ok, lines};
  } finally {
    rmSync(work, {recursive: true, force: true, maxRetries: 5, retryDelay: 200});
  }
}

function args(argv) {
  const value = flag => { const at = argv.indexOf(flag); return at >= 0 ? argv[at + 1] : undefined; };
  return {ref: value('--ref'), appRemote: value('--app-remote'), codeRemote: value('--code-remote')};
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const repo = resolve(import.meta.dirname, '..');
  const options = args(process.argv.slice(2));
  const pin = readPin(repo, options.ref);
  if (!pin) {
    console.log(`No ${PIN} at ${options.ref ?? 'any agent-v* release tag'}; nothing to check.`);
    process.exit(0);
  }
  console.log(`Pin at ${pin.ref}: muster_enterprise ${pin.commit}`);
  const {ok, lines} = checkDeploy({pin, appRemote: options.appRemote ?? pin.repository, codeRemote: options.codeRemote ?? tryGit(repo, 'remote', 'get-url', 'origin')});
  for (const line of lines) console.log(line);
  process.exit(ok ? 0 : 1);
}

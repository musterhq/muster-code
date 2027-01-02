// The deploy branches Frappe sites install muster_enterprise from must not fall behind the app pinned at a release (#1338).
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync, mkdirSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
// @ts-expect-error plain ESM script without type declarations
import {checkDeploy, readPin} from '../../../scripts/check-enterprise-deploy.mjs';

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, {cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']}).trim();

function repo(root: string, name: string) {
  const dir = join(root, name);
  mkdirSync(dir);
  git(dir, 'init', '--quiet', '-b', 'main');
  git(dir, 'config', 'gc.auto', '0');
  git(dir, 'config', 'user.name', 'Synthetic');
  git(dir, 'config', 'user.email', 'synthetic@example.test');
  git(dir, 'config', 'uploadpack.allowAnySHA1InWant', 'true');
  return dir;
}

function commit(dir: string, file: string, text: string) {
  writeFileSync(join(dir, file), text);
  git(dir, 'add', '-A');
  git(dir, 'commit', '--quiet', '-m', text);
  return git(dir, 'rev-parse', 'HEAD');
}

// Spec: MUS-SPEC-13-1338F (docs/spec/clauses/13-muster-server.md#mus-spec-13-1338f)
test('a deploy branch behind the pinned muster_enterprise commit fails until it is moved forward', () => {
  const root = mkdtempSync(join(tmpdir(), 'enterprise-deploy-pin-'));
  try {
    const app = repo(root, 'muster_enterprise');
    const old = commit(app, 'api.py', 'def home(): pass\n');
    git(app, 'branch', 'deploy/frappe-enterprise-v16', old);
    const pinned = commit(app, 'api.py', 'def home(): pass\ndef project_messages(): pass\n');
    const tree = git(app, 'rev-parse', `${pinned}^{tree}`);

    const code = repo(root, 'muster-code');
    commit(code, 'README.md', 'client\n');
    git(code, 'branch', 'deploy/frappe-enterprise-v16');
    mkdirSync(join(code, 'integrations/frappe'), {recursive: true});
    writeFileSync(join(code, 'integrations/frappe/muster_enterprise.pin.json'), JSON.stringify({repository: app, commit: pinned, tree}));
    git(code, 'add', '-A');
    git(code, 'commit', '--quiet', '-m', 'pin');
    git(code, 'tag', 'agent-v9.9.9');
    commit(code, 'later.txt', 'unreleased\n');

    assert.equal(readPin(code).ref, 'agent-v9.9.9', 'the pin is read at the newest release tag, not the tip of main');
    assert.equal(readPin(code, 'HEAD~2'), null, 'a ref without a pin has nothing to check');
    const pin = readPin(code);

    const behind = checkDeploy({pin, appRemote: app, codeRemote: code});
    assert.equal(behind.ok, false);
    assert.match(behind.lines.join('\n'), /FAIL deploy\/frappe-enterprise-v16 \(\w+\) is behind the pinned/);
    assert.match(behind.lines.join('\n'), /note .* has no deploy\/frappe-enterprise-v15 yet/, 'the v15 branch is optional until it is published');
    assert.match(behind.lines.join('\n'), /FAIL deploy\/frappe-enterprise-v16 in .* does not hold the pinned tree .* git commit-tree/);

    git(app, 'branch', '-f', 'deploy/frappe-enterprise-v16', pinned);
    git(app, 'branch', 'deploy/frappe-enterprise-v15', old);
    const v15Behind = checkDeploy({pin, appRemote: app, codeRemote: code});
    assert.equal(v15Behind.ok, false, 'once published, the v15 branch must keep up too');
    assert.match(v15Behind.lines.join('\n'), /ok {3}deploy\/frappe-enterprise-v16 \(\w+\) contains/);
    assert.match(v15Behind.lines.join('\n'), /FAIL deploy\/frappe-enterprise-v15/);

    git(app, 'branch', '-f', 'deploy/frappe-enterprise-v15', pinned);
    const head = git(code, 'rev-parse', 'deploy/frappe-enterprise-v16');
    git(code, 'cat-file', '-e', `${head}^{tree}`);
    // Older installs track muster-code's own deploy branch: it must hold the pinned tree.
    git(code, 'fetch', '--quiet', app, pinned);
    const synced = git(code, 'commit-tree', tree, '-p', head, '-m', 'sync');
    git(code, 'branch', '-f', 'deploy/frappe-enterprise-v16', synced);
    const current = checkDeploy({pin, appRemote: app, codeRemote: code});
    assert.deepEqual({ok: current.ok, failures: current.lines.filter((line: string) => line.startsWith('FAIL'))}, {ok: true, failures: []});

    const gone = checkDeploy({pin: {...pin, commit: 'f'.repeat(40)}, appRemote: app, codeRemote: code});
    assert.equal(gone.ok, false);
    assert.match(gone.lines[0], /is not in .* Merge it there before releasing/);
  } finally {
    rmSync(root, {recursive: true, force: true, maxRetries: 5, retryDelay: 200});
  }
});

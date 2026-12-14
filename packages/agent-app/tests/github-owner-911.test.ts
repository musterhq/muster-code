import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, writeFileSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import * as github from '../src/runtime/github.ts';

// Spec: MUS-SPEC-08-911A (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-911a)
test('pull request actions follow owner access without switching accounts', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'owner routing '));
  const original = process.env;
  process.env = {...original, PATH: `${dir}:${original.PATH}`, HOME: dir};
  for (const key of ['GH_TOKEN','GITHUB_TOKEN','GH_HOST','GH_ENTERPRISE_TOKEN','GITHUB_ENTERPRISE_TOKEN']) delete process.env[key];
  t.after(() => {
    process.env = original;
    rmSync(dir, {recursive:true, force:true, maxRetries:5, retryDelay:200});
  });
  writeFileSync(join(dir, 'gh'), `#!/usr/bin/env node
const args = process.argv.slice(2);
const {GH_TOKEN,GITHUB_TOKEN,GH_HOST,REFUSED} = process.env;
const login = ({'fake-a':'alice','fake-b':'bob','manual':'explicit'})[GH_TOKEN || GITHUB_TOKEN] || 'alice';
if (args[0] === 'auth' && args[1] === 'status') {
  console.log(JSON.stringify({hosts:{'github.com':[{login:'alice',active:true},{login:'bob',active:false}]}}));
} else if (args[0] === 'auth' && args[1] === 'token') {
  console.log(args[args.indexOf('-u')+1] === 'bob' ? 'fake-b' : 'fake-a');
} else if (args[0] === 'api') {
  if (GH_HOST && GH_HOST !== 'github.com' && GH_TOKEN) process.exit(2);
  const denied = REFUSED && (login === 'bob' || REFUSED === 'all');
  if (args.includes('--include')) console.log('HTTP/2 ' + (denied ? 403 : 200) + '\\n');
  console.log(JSON.stringify({login,permissions:{push:login === 'bob' || !!REFUSED}}));
  if (denied) process.exitCode = 1;
} else process.exit(2);
`, {mode:0o700});
  // On the original transport there is no owner store; exercise that path for the red run.
  if ('configureGitHubAccounts' in github) github.configureGitHubAccounts(dir);
  const read = () => github.ghTransport(dir,{method:'GET',path:'repos/team/app/pulls/1'});
  const user = async () => (await read()).body as {login:string};
  assert.equal((await user()).login,'bob');
  const posted = await github.ghTransport(dir,{method:'POST',path:'repos/team/app/issues/1/comments',body:{body:'hello'}});
  assert.equal((posted.body as {login:string}).login,'bob');
  const saved = () => readFileSync(join(dir,'github-owners.json'),'utf8');
  assert.match(saved(),/bob/);
  assert.doesNotMatch(saved(),/fake-/);
  process.env.REFUSED = 'bob';
  assert.equal((await user()).login,'alice');
  assert.match(saved(),/alice/);
  process.env.REFUSED = 'all';
  assert.match(github.responseError(await read()).message,/alice/);
  delete process.env.REFUSED;
  process.env.GITHUB_TOKEN = 'manual';
  assert.equal((await user()).login,'explicit');
  delete process.env.GITHUB_TOKEN;
  process.env.GH_HOST = 'elsewhere.test';
  assert.equal((await user()).login,'alice');
});

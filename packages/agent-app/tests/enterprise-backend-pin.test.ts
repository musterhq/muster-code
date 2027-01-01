import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

// The desktop talks to the Frappe app vendored at integrations/frappe/muster_enterprise. That copy
// must be the muster_enterprise commit named in muster_enterprise.pin.json, and it must define
// every method the desktop sends, or a site installed from that commit answers "method not found".
const repo = fileURLToPath(new URL('../../../', import.meta.url));
const vendored = 'integrations/frappe/muster_enterprise';
const pin = JSON.parse(readFileSync(path.join(repo, 'integrations/frappe/muster_enterprise.pin.json'), 'utf8')) as {commit: string; tree: string};
const source = (file: string) => readFileSync(path.join(repo, 'packages/agent-app/src/main/enterprise', file), 'utf8');

// Ops the desktop builds itself from other site methods instead of sending under their own name.
const composed: Record<string, string[]> = {implementationTasks: ['flow_catalog', 'flow_invoke']};

function desktopMethods() {
  const entry = source('entry.ts');
  const session = source('session.ts');
  const names = new Set<string>();
  // session.call('home'), session.call(op === 'exportDraft' ? 'exportDraft' : 'document', args)
  for (const [, first] of entry.matchAll(/session\.call\(([^,)]*)/g))
    for (const [, name] of first.matchAll(/'(\w+)'/g)) names.add(name);
  // if (op === 'a' || op === 'b') return await session.call(op, args);
  const forwarded = [...entry.matchAll(/if\s*\(([^()]*)\)\s*return await session\.call\(op, args\)/g)];
  assert.equal(forwarded.length, entry.match(/session\.call\(op,/g)?.length,
    'every session.call(op, ...) in entry.ts sits under an `if (op === ...)` this test can read');
  for (const [, condition] of forwarded)
    for (const [, name] of condition.matchAll(/op\s*===\s*'(\w+)'/g)) names.add(name);
  // Fixed endpoints in the session: api + 'discover', method: 'muster_enterprise.api.flow_invoke'
  for (const [, name] of session.matchAll(/\bapi\s*\+\s*'(\w+)'/g)) names.add(name);
  for (const [, name] of session.matchAll(/'muster_enterprise\.api\.(\w+)'/g)) names.add(name);
  return names;
}

function whitelisted() {
  const api = readFileSync(path.join(repo, vendored, 'muster_enterprise/api.py'), 'utf8');
  return new Set([...api.matchAll(/^@frappe\.whitelist\([^\n]*\)\n(?:@[^\n]*\n)*def (\w+)\(/gm)].map(match => match[1]));
}

// Spec: MUS-SPEC-13-1234P (docs/spec/clauses/13-muster-server.md#mus-spec-13-1234p)
test('every Frappe method the desktop calls has a whitelisted def in the pinned api.py', () => {
  const called = desktopMethods();
  const defined = whitelisted();
  assert.ok(called.size > 40 && called.has('home') && called.has('project_messages'), `read ${called.size} methods from entry.ts and session.ts`);
  const missing = [...called].flatMap(name => composed[name] ?? [name]).filter(name => !defined.has(name));
  assert.deepEqual([...new Set(missing)].sort(), [],
    `muster_enterprise ${pin.commit.slice(0, 8)} api.py lacks methods the desktop calls`);
});

// Spec: MUS-SPEC-13-1234Q (docs/spec/clauses/13-muster-server.md#mus-spec-13-1234q)
test('the vendored Frappe app matches the recorded muster_enterprise tree', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'enterprise-pin-'));
  try {
    // Hash the working copy, not HEAD, through a throwaway index so the real index is untouched.
    const env = {...process.env, GIT_INDEX_FILE: path.join(dir, 'index')};
    const git = (...args: string[]) => execFileSync('git', args, {cwd: repo, env, encoding: 'utf8'}).trim();
    git('read-tree', '--empty');
    git('add', '--all', '--', vendored);
    assert.equal(git('write-tree', `--prefix=${vendored}/`), pin.tree,
      `${vendored} differs from muster_enterprise ${pin.commit}; refresh it with the command in muster_enterprise.pin.json`);
  } finally {
    rmSync(dir, {recursive: true, force: true, maxRetries: 5, retryDelay: 200});
  }
});

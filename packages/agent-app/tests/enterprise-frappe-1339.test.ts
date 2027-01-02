import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

// The vendored Frappe app's own Python tests, run with its in-file Frappe stub: no bench, no site, no network.
const frappe = fileURLToPath(new URL('../../../integrations/frappe/', import.meta.url));
const app = join(frappe, 'muster_enterprise');
const python = process.platform === 'win32' ? 'python' : 'python3';
const unittest = (file: string, ...names: string[]) =>
  execFileSync(python, ['-B', join(app, file), ...names], { cwd: join(app, file, '..'), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

// Spec: MUS-SPEC-13-1339G (docs/spec/clauses/13-muster-server.md#mus-spec-13-1339g)
test('the inbox job steps stay readable when the stubbed frappe.db has no table_exists', () => {
  unittest('muster_enterprise/tests_local/inbox_origins.py', 'QueuedJobSteps.test_missing_queue_fails_safely');
});

// Spec: MUS-SPEC-13-1339H (docs/spec/clauses/13-muster-server.md#mus-spec-13-1339h)
test('the site database tests take their sites from the caller and refuse a site not marked for tests', () => {
  unittest('tests/db_sites.py');
  for (const file of ['admin_flow_db.py', 'file_pins_db.py', 'project_catalog_db.py', 'project_messages_db.py']) {
    const source = readFileSync(join(app, 'tests', file), 'utf8');
    assert.match(source, /for site in sites_db\.sites\(.*\):\n {4}sites_db\.connect\(site\)/, file);
    assert.doesNotMatch(source, /55468|maria\.sock|muster\.localhost|operations\.localhost/, file);
  }
});

// Spec: MUS-SPEC-13-1339I (docs/spec/clauses/13-muster-server.md#mus-spec-13-1339i)
test('home tells the desktop whether Flow tools can load in a workspace', () => {
  unittest('tests/access.py', 'Access.test_home_says_whether_flow_tools_can_load');
});

// Spec: MUS-SPEC-13-1339J (docs/spec/clauses/13-muster-server.md#mus-spec-13-1339j)
test('home names Google connections that are granted but wait on the Google sign-in setup', () => {
  unittest('tests/access.py', 'Access.test_home_names_google_setup_still_missing');
});

// Spec: MUS-SPEC-13-1339K (docs/spec/clauses/13-muster-server.md#mus-spec-13-1339k)
test('record attachments list DXF and DWG drawings and read them without saved geometry', () => {
  unittest('tests/drawings.py', 'CadAttachments');
});

// Spec: MUS-SPEC-22-1339B (docs/spec/clauses/22-engineering-standards.md#mus-spec-22-1339b)
test('the offline runner runs tests and tests_local, skips site and CLI files and fails on any failure', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'frappe-offline-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'tests'));
  mkdirSync(join(dir, 'muster_enterprise', 'tests_local'), { recursive: true });
  const pass = 'print("ran", __file__.rsplit("/", 1)[-1])\n';
  writeFileSync(join(dir, 'tests', 'unit.py'), pass);
  writeFileSync(join(dir, 'muster_enterprise', 'tests_local', 'local.py'), pass);
  writeFileSync(join(dir, 'tests', 'site_db.py'), 'raise SystemExit("a site test must not run offline")\n');
  writeFileSync(join(dir, 'tests', 'reconcile.py'), 'raise SystemExit("the operator CLI must not run")\n');
  const run = () => spawnSync(python, ['-B', join(frappe, 'run_offline_tests.py'), dir], { encoding: 'utf8', env: { ...process.env, GITHUB_ACTIONS: '' } });
  const green = run();
  assert.equal(green.status, 0, green.stdout + green.stderr);
  assert.match(green.stdout, /ok tests\/unit\.py/);
  assert.match(green.stdout, /ok muster_enterprise\/tests_local\/local\.py/);
  assert.match(green.stdout, /skip tests\/site_db\.py: needs a bench/);
  assert.match(green.stdout, /skip tests\/reconcile\.py: operator CLI/);
  assert.match(green.stdout, /2 passed, 0 failed, 2 skipped/);
  writeFileSync(join(dir, 'muster_enterprise', 'tests_local', 'broken.py'), 'raise AttributeError("table_exists")\n');
  const red = run();
  assert.equal(red.status, 1);
  assert.match(red.stdout, /FAIL muster_enterprise\/tests_local\/broken\.py exited 1/);
  assert.match(red.stdout + red.stderr, /AttributeError: table_exists/);
});

// Spec: MUS-SPEC-22-1339C (docs/spec/clauses/22-engineering-standards.md#mus-spec-22-1339c)
test('CI runs the enterprise tests with a browser and the Frappe offline tests, and the merge gate waits for both', () => {
  const workflow = readFileSync(new URL('../../../.github/workflows/agent-app-ci.yml', import.meta.url), 'utf8');
  const job = (name: string) => workflow.split(/\n {2}(?=[a-z-]+:\n)/).find((block) => block.startsWith(name + ':\n')) ?? '';
  const enterprise = job('enterprise-tests');
  assert.match(enterprise, /playwright@[\d.]+ install --with-deps chromium-headless-shell/);
  assert.match(enterprise, /sudo sysctl -w kernel\.apparmor_restrict_unprivileged_userns=0/, 'Chromium keeps its sandbox on Ubuntu 24.04');
  assert.doesNotMatch(workflow, /--no-sandbox/);
  assert.match(enterprise, /MUSTER_SIM_CHROME=\$shell/);
  assert.match(enterprise, /'src\/enterprise\/\*\.test\.ts' 'src\/main\/enterprise\/\*\.test\.ts'/);
  assert.match(enterprise, /grep -q '# SKIP' enterprise\.tap/, 'a skipped page test fails the job');
  assert.match(job('frappe-offline-tests'), /python run_offline_tests\.py/);
  assert.match(job('verify'), /needs: \[[^\]]*enterprise-tests[^\]]*frappe-offline-tests[^\]]*\]/);
  assert.match(job('verify'), /test "\$ENTERPRISE_RESULT" = success && test "\$FRAPPE_RESULT" = success/);
});

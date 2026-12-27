// Try the hosted Muster Server on this Mac, end to end, with nothing external: a throwaway PostgreSQL 14, a real Muster Server on it, an owner,
// an employee, a project with the finance (50 ordered / 46 received / 4 outstanding) and coding example tickets, and a real worker that runs them.
// The worker uses the real worker runtime (claim -> accept once -> run in a sandbox -> evidence -> complete, with a receipt journal) and a
// deterministic demo command, so no model key and no account is needed. Entry point: scripts/try-hosted.sh (see docs/TRY-IT.md).
//
//   scripts/try-hosted.sh up [--lan] [--rebuild]   start everything and seed the demo
//   scripts/try-hosted.sh status                   what is running and where
//   scripts/try-hosted.sh check [--approve]        prove the demo works (--approve also acts as the reviewer and approves the finance tickets)
//   scripts/try-hosted.sh stop                     stop what `up` started (the data stays)
//   scripts/try-hosted.sh reset                    stop, then delete the demo's own folder
//
// It only ever touches ~/.muster-work/try-hosted (or $TRY_HOSTED_HOME) and the processes it recorded there.
import { execFile, execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmodSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { createServer } from 'node:net';
import { networkInterfaces, homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const HOME_DIR = resolve(process.env.TRY_HOSTED_HOME || join(homedir(), '.muster-work', 'try-hosted'));
const MARKER = join(HOME_DIR, '.muster-try-hosted');
const STATE_FILE = join(HOME_DIR, 'state.json');
const CREDS_FILE = join(HOME_DIR, 'logins.txt');
const BIN = join(REPO, 'packages', 'server', 'bin', 'muster-server');
const PG_BIN = process.env.PG_BIN || '/opt/homebrew/opt/postgresql@14/bin';
const PATH_WITH_PG = `${PG_BIN}:${process.env.PATH ?? '/usr/bin:/bin'}`;
const args = process.argv.slice(2), cmd = args[0] ?? 'help', has = flag => args.includes(flag);
const say = (...a) => console.log(...a);
const fail = message => { console.error(`\nERROR: ${message}\n`); process.exit(1); };

const readState = () => existsSync(STATE_FILE) ? JSON.parse(readFileSync(STATE_FILE, 'utf8')) : null;
const writeState = s => { mkdirSync(HOME_DIR, { recursive: true }); writeFileSync(STATE_FILE, JSON.stringify(s, null, 2), { mode: 0o600 }); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const freePort = () => new Promise(r => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
const commandOf = pid => { try { return execFileSync('ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); } catch { return ''; } };
/** Stops a process only if it is still the one this script started (a reused pid number is left alone). */
async function stopPid(pid, needle) {
  if (!pid || !alive(pid) || !commandOf(pid).includes(needle)) return false;
  try { process.kill(pid, 'SIGTERM'); } catch { /* gone */ }
  for (let i = 0; i < 50 && alive(pid); i++) await sleep(100);
  if (alive(pid) && commandOf(pid).includes(needle)) { try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } }
  return true;
}
const password = () => randomBytes(9).toString('base64url');

/** The server never sees this machine's provider keys or home folder. */
function cleanEnv(state, extra = {}) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(OPENAI|ANTHROPIC|CODEX|CLAUDE|GEMINI|OPENROUTER|MUSTER_SERVER|MUSTER_WORKER)_/.test(k) && !/(_API_KEY|_TOKEN|_SECRET)$/.test(k)));
  return { ...env, PATH: PATH_WITH_PG, HOME: join(HOME_DIR, 'home'), XDG_CONFIG_HOME: join(HOME_DIR, 'home', '.config'),
    CODEX_HOME: join(HOME_DIR, 'home', '.codex'), CLAUDE_CONFIG_DIR: join(HOME_DIR, 'home', '.claude'),
    ...(state?.pgUrl ? { MUSTER_SERVER_DATABASE_URL: state.pgUrl } : {}), ...extra };
}
function server(state, argv, { input, json = false } = {}) {
  return new Promise(resolveRun => {
    const child = execFile(BIN, [...argv, ...(json ? ['--json'] : []), '--data-dir', join(HOME_DIR, 'server')], { env: cleanEnv(state), timeout: 120_000, maxBuffer: 8 * 1024 * 1024 }, (error, stdout, stderr) => {
      let parsed = null; if (json) { try { parsed = JSON.parse(stdout); } catch { /* not JSON */ } }
      resolveRun({ code: error ? (error.code ?? 1) : 0, stdout, stderr, json: parsed });
    });
    child.stdin.end(input ?? '');
  });
}
async function serverOk(state, argv, opts) { const r = await server(state, argv, opts); if (r.code !== 0 || (opts?.json && !r.json)) throw new Error(`muster-server ${argv[0]} failed: ${(r.stderr || r.stdout).trim().slice(0, 400)}`); return r; }

/** A browser-less HTTP client with a cookie jar and the CSRF header, the same calls the web page makes. */
function client(base) {
  const jar = new Map(); let csrf = null;
  const req = (method, path, body) => new Promise((ok, bad) => {
    const url = new URL(path, base), cookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
    const r = http.request(url, { method, headers: { host: url.host, origin: base, ...(cookie ? { cookie } : {}), ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(csrf && path === '/rpc' ? { 'x-muster-csrf': csrf } : {}) } }, res => {
      for (const c of [].concat(res.headers['set-cookie'] ?? [])) { const [kv] = c.split(';'); const [k, ...v] = kv.split('='); if (/Max-Age=0/.test(c)) jar.delete(k); else jar.set(k, v.join('=')); }
      let data = ''; res.on('data', d => data += d); res.on('end', () => { let json = null; try { json = JSON.parse(data); } catch { /* html */ } ok({ status: res.statusCode, json, text: data, headers: res.headers }); });
    });
    r.on('error', bad); if (body !== undefined) r.write(JSON.stringify(body)); r.end();
  });
  return { req, async login(username, pw) { const r = await req('POST', '/api/auth/login', { username, password: pw }); if (r.status !== 200) throw new Error(`login ${username}: ${r.status} ${r.text.slice(0, 200)}`); csrf = r.json.csrf; return r; },
    async rpc(command, input) { const r = await req('POST', '/rpc', { command, input }); if (r.status !== 200) { const e = new Error(`${command}: ${r.status} ${r.json?.error ?? r.text.slice(0, 200)}`); e.status = r.status; throw e; } return r.json.value; } };
}
const uuid = () => crypto.randomUUID();

// ---------------------------------------------------------------------------------------------------------- build
function ensureBuilt() {
  const dist = join(REPO, 'packages', 'server', 'dist', 'muster-server.cjs'), app = join(REPO, 'packages', 'agent-app');
  // A build is reused only when it was made from the same commit with no local edits; otherwise the demo would quietly serve old screens.
  const stamp = join(REPO, 'packages', 'server', 'dist', '.try-hosted-source');
  const source = (() => { try { const git = args => execFileSync('git', args, { cwd: REPO, encoding: 'utf8' }).trim(); return `${git(['rev-parse', 'HEAD'])}${git(['status', '--porcelain', '--', 'packages/agent-app/src', 'packages/server/src', 'packages/server/web']) ? '+dirty' : ''}`; } catch { return ''; } })();
  const current = existsSync(stamp) ? readFileSync(stamp, 'utf8').trim() : '';
  const rebuild = has('--rebuild') || !source || source.endsWith('+dirty') || current !== source;
  if (!rebuild && existsSync(dist) && existsSync(join(REPO, 'packages', 'server', 'dist', 'runtime', 'service.cjs'))) return;
  for (const pkg of ['agent-app', 'server']) if (!existsSync(join(REPO, 'packages', pkg, 'node_modules'))) {
    say(`Installing packages/${pkg} (first time only, a few minutes)...`);
    execFileSync('npm', ['ci', '--no-audit', '--no-fund'], { cwd: join(REPO, 'packages', pkg), stdio: 'inherit' });
  }
  say('Building the app and the server (about a minute)...');
  execFileSync('node', ['scripts/build.mjs'], { cwd: app, stdio: ['ignore', 'ignore', 'inherit'] });
  execFileSync('node', ['scripts/build.mjs'], { cwd: join(REPO, 'packages', 'server'), stdio: ['ignore', 'ignore', 'inherit'] });
  if (source) writeFileSync(stamp, `${source}\n`);
}

// ----------------------------------------------------------------------------------------------- the demo command
/** The one program the worker may run. It reads task.json and writes evidence on stdout, like a real command would; it makes no network calls. */
const DEMO_COMMAND = `#!/bin/sh
# Deterministic demo command for the Muster worker. No model, no network. Reads the ticket from $MUSTER_TASK_FILE and prints evidence.
title=$(sed -n 's/.*"title":"\\([^"]*\\)".*/\\1/p' "$MUSTER_TASK_FILE")
case "$title" in
  *"Document check"*)
    echo "Update: invoice INV-204 bills 50 chairs. Source: invoice.pdf@rev1 sha256:11aa, purchase-order.pdf@rev3 sha256:22bb";;
  *"Receiving check"*)
    echo "Update: delivery note DN-77 lists 46 chairs received. Variance 4 outstanding, 92% received (46 of 50). Source: delivery-note.pdf@rev1 sha256:33cc";;
  *"Recommendation"*)
    echo "Recommendation: pay for the 46 chairs received and hold payment for the 4 outstanding until they arrive. Invoice INV-204 bills 50, delivery note DN-77 lists 46 (4 outstanding, 92% received). Approval needed from the controller.";;
  *"off-by-one"*)
    echo "Diff: pager.ts 2 files changed, +11 -3, commit 5be90d2"
    echo "Tests: 13 passed, 0 failed (exit code 0)";;
  *"regression tests"*)
    echo "Diff: pager.test.ts +41, commit 9a7be10"
    echo "Tests: 13 passed, 0 failed (exit code 0)";;
  *"flaky"*)
    echo "Diff: clock.test.ts +6 -2, commit 0c3d4e1"
    echo "Tests: 9 passed, 3 failed (exit code 1)";;
  *)
    echo "Completed: $title";;
esac
# What a real run would report as spend. The server labels it synthetic itself because the worker was created as a demo worker.
printf '{"inputTokens":1200,"outputTokens":300,"costMicro":15000,"model":"demo-fixed"}' > usage.json
`;

// ------------------------------------------------------------------------------------------------------------- up
function lanAddress() {
  for (const list of Object.values(networkInterfaces())) for (const i of list ?? []) if (i.family === 'IPv4' && !i.internal) return i.address;
  return null;
}
const WORKER_TOKEN_FILE = join(HOME_DIR, 'worker', 'token');

function startWorker(state) {
  const demoDir = join(HOME_DIR, 'demo'), workerLog = openSync(join(HOME_DIR, 'worker.log'), 'a');
  const token = readFileSync(WORKER_TOKEN_FILE, 'utf8').trim();
  const worker = spawn(BIN, ['worker', 'run', '--server', state.serverUrl, '--command', join(demoDir, 'demo-command.sh'), '--state-dir', join(HOME_DIR, 'worker'), '--lanes', '2', '--read-path', demoDir, '--sandbox', 'auto'],
    { detached: true, stdio: ['ignore', workerLog, workerLog], env: cleanEnv(state, { MUSTER_WORKER_TOKEN: token }) });
  worker.unref(); closeSync(workerLog);
  return worker.pid;
}

/** Start a stopped demo again with everything it had: the same database, people, tickets, logins and worker. */
async function resume(state) {
  if (!existsSync(WORKER_TOKEN_FILE)) fail('This demo was made by an older version of this script and cannot be started again. Start over with: scripts/try-hosted.sh reset && scripts/try-hosted.sh up');
  ensureBuilt();
  const lan = has('--lan'), lanIp = lan ? lanAddress() : null;
  if (lan && !lanIp) fail('--lan needs a network address and this Mac has none.');
  const pgDir = join(HOME_DIR, 'pg'), sock = join(pgDir, 'sock'), pgEnv = { PATH: PATH_WITH_PG, LC_ALL: 'C', HOME: join(HOME_DIR, 'home') };
  if (!existsSync(join(state.pgData, 'postmaster.pid'))) execFileSync('pg_ctl', ['-D', state.pgData, '-l', join(pgDir, 'postgres.log'), '-o', `-h '' -k ${sock}`, '-w', 'start'], { env: pgEnv, stdio: 'ignore' });
  const bind = lan ? ['--host', '0.0.0.0', '--allowed-host', lanIp, '--allowed-host', '127.0.0.1', '--allowed-host', 'localhost'] : [];
  const started = await serverOk(state, ['start', '--detach', ...bind], { json: true });
  state.serverPid = started.json.pid; state.serverUrl = started.json.url; state.lan = lan; writeState(state);
  state.workerPid = startWorker(state); writeState(state);
  say(`The demo is running again at ${state.serverUrl}${lan ? `   (phone on the same Wi-Fi: http://${lanIp}:${state.port})` : ''}, with its tickets and logins as you left them.`);
  say(`Logins: ${CREDS_FILE}     Stop: scripts/try-hosted.sh stop     Start over: scripts/try-hosted.sh reset`);
}

async function up() {
  if (!existsSync(BIN)) fail(`${BIN} is missing. Run this from a Muster checkout.`);
  const old = readState();
  if (old && old.serverPid && alive(old.serverPid) && commandOf(old.serverPid).includes('muster-server')) fail(`The demo is already running at ${old.serverUrl}. Use "status", "stop" or "reset".`);
  if (old?.projectId) return resume(old);
  if (existsSync(HOME_DIR) && !existsSync(MARKER) && existsSync(join(HOME_DIR, 'server'))) fail(`${HOME_DIR} exists but is not a demo folder this script made. Move it away or set TRY_HOSTED_HOME.`);
  if (!existsSync(join(PG_BIN, 'initdb'))) fail(`PostgreSQL 14 is not at ${PG_BIN}. Install it (brew install postgresql@14) or set PG_BIN to its bin folder.`);
  ensureBuilt();
  mkdirSync(HOME_DIR, { recursive: true, mode: 0o700 }); writeFileSync(MARKER, 'created by scripts/try-hosted.sh; reset deletes this folder\n');
  mkdirSync(join(HOME_DIR, 'home'), { recursive: true });
  const lan = has('--lan'), lanIp = lan ? lanAddress() : null;
  if (lan && !lanIp) fail('--lan needs a network address and this Mac has none.');
  const state = { repo: REPO, lan, startedAt: new Date().toISOString() };

  // 1. PostgreSQL: its own cluster, trust auth on a private unix socket in the demo folder (nothing listens on the network).
  const pgDir = join(HOME_DIR, 'pg'), sock = join(pgDir, 'sock'), pgEnv = { PATH: PATH_WITH_PG, LC_ALL: 'C', HOME: join(HOME_DIR, 'home') };
  if (!existsSync(join(pgDir, 'data', 'PG_VERSION'))) {
    mkdirSync(sock, { recursive: true });
    execFileSync('initdb', ['-D', join(pgDir, 'data'), '-A', 'trust', '-U', 'muster', '-E', 'UTF8', '--no-sync'], { env: pgEnv, stdio: 'ignore' });
  }
  execFileSync('pg_ctl', ['-D', join(pgDir, 'data'), '-l', join(pgDir, 'postgres.log'), '-o', `-h '' -k ${sock}`, '-w', 'start'], { env: pgEnv, stdio: 'ignore' });
  state.pgData = join(pgDir, 'data'); state.pgUrl = `postgresql://muster@localhost/muster?host=${encodeURIComponent(sock)}`;
  try { execFileSync('createdb', ['-h', sock, '-U', 'muster', 'muster'], { env: pgEnv, stdio: 'ignore' }); } catch { /* already there */ }
  writeState(state); say('PostgreSQL 14 started (private, in the demo folder).');

  // 2. The Muster Server on it.
  const port = await freePort(), ownerPw = password(), employeePw = password();
  const bind = lan ? ['--host', '0.0.0.0', '--allowed-host', lanIp, '--allowed-host', '127.0.0.1', '--allowed-host', 'localhost'] : [];
  await serverOk(state, ['init', '--username', 'owner', '--name', 'Demo Owner', '--port', String(port), '--password-stdin', ...bind], { input: ownerPw });
  const started = await serverOk(state, ['start', '--detach', ...bind], { json: true });
  state.serverPid = started.json.pid; state.serverUrl = started.json.url; state.port = port; writeState(state);
  const base = state.serverUrl;
  say(`Muster Server started at ${base}.`);

  // 3. People and the project.
  const owner = client(base); await owner.login('owner', ownerPw);
  const invite = await serverOk(state, ['invite', '--role', 'member', '--expires', '1d', '--note', 'demo employee'], { json: true });
  const token = invite.json.url.split('/invite/')[1];
  const accepted = await client(base).req('POST', `/api/invites/${token}/accept`, { username: 'maya', password: employeePw, displayName: 'Maya Employee' });
  if (accepted.status !== 200) throw new Error(`employee sign-up failed: ${accepted.status} ${accepted.text.slice(0, 200)}`);
  const spare = await serverOk(state, ['invite', '--role', 'member', '--expires', '7d', '--note', 'spare demo invite'], { json: true });
  const project = await owner.rpc('project.create', { name: 'Demo: invoices and code', taskStorage: 'postgres', goal: 'Finance 50 ordered / 46 received / 4 outstanding, and a small coding change, worked by a real worker.', folderIds: [] });
  state.projectId = project.id; writeState(state);
  await serverOk(state, ['users', 'grant', 'maya', '--project', project.id, '--role', 'editor']);

  // 4. The worker: a real `muster-server worker run`, allowed to run one program, in an OS sandbox, with no network.
  const demoDir = join(HOME_DIR, 'demo'); mkdirSync(demoDir, { recursive: true });
  const command = join(demoDir, 'demo-command.sh'); writeFileSync(command, DEMO_COMMAND, { mode: 0o755 }); chmodSync(command, 0o755);
  const made = await serverOk(state, ['worker', 'create', '--name', 'demo-worker', '--project', project.id, '--max-active', '2', '--synthetic'], { json: true });
  const workerToken = String(made.json.token), serviceUsername = made.json.worker?.serviceUsername;
  const serviceUser = (await owner.rpc('server.users.list', {})).find?.(u => u.username === serviceUsername)
    ?? (await serverOk(state, ['users', 'list'], { json: true })).json?.find?.(u => u.username === serviceUsername);
  if (!serviceUser) throw new Error('Could not find the worker\'s service user.');
  mkdirSync(join(HOME_DIR, 'worker'), { recursive: true });
  const workerLog = openSync(join(HOME_DIR, 'worker.log'), 'a');
  const worker = spawn(BIN, ['worker', 'run', '--server', base, '--command', command, '--state-dir', join(HOME_DIR, 'worker'), '--lanes', '2', '--read-path', demoDir, '--sandbox', 'auto'],
    { detached: true, stdio: ['ignore', workerLog, workerLog], env: cleanEnv(state, { MUSTER_WORKER_TOKEN: workerToken }) });
  worker.unref(); closeSync(workerLog);
  writeFileSync(WORKER_TOKEN_FILE, `${workerToken}\n`, { mode: 0o600 });
  state.workerPid = worker.pid; state.workerId = made.json.worker.id; writeState(state);
  say(`Worker started (pid ${worker.pid}).`);

  // 5. The tickets: the finance example and a small coding example. Tickets owned by the worker are run by it; the others belong to people.
  const maya = (await serverOk(state, ['users', 'list'], { json: true })).json.find?.(u => u.username === 'maya');
  const asWorker = { kind: 'user', id: serviceUser.id }, asMaya = { kind: 'user', id: maya.id };
  const add = (title, ownerRef, dependencies = [], acceptance = '') => owner.rpc('project.tasks.add', { projectId: project.id, title, acceptance, dependencies, owner: ownerRef, requestId: uuid() });
  const request = await add('We ordered 50 chairs, received 46: compare delivery note and invoice, show the variance, ask for approval', asMaya, [], 'The variance is shown with sources and approved by a person other than the one who made the check.');
  const doc = await add('Document check: invoice vs purchase order', asWorker);
  const recv = await add('Receiving check: delivery note vs goods received', asWorker);
  const rec = await add('Recommendation and approval request', asWorker, [doc.id, recv.id]);
  const fix = await add('Fix off-by-one in pagination (fixture repo)', asWorker, [], 'All pagination tests pass');
  const tests = await add('Add regression tests for page boundaries', asWorker);
  const release = await add('Release 1.0.1', asMaya, [fix.id, tests.id]);
  const flaky = await add('Fix flaky clock test (the demo command reports failing tests here on purpose)', asWorker);
  state.tickets = { request: request.id, doc: doc.id, recv: recv.id, rec: rec.id, fix: fix.id, tests: tests.id, release: release.id, flaky: flaky.id }; writeState(state);

  // 6. Wait for the worker to bring the five ready tickets to review.
  say('Waiting for the worker to run the first tickets...');
  const want = [doc.id, recv.id, fix.id, tests.id, flaky.id];
  let items = [];
  for (let i = 0; i < 90; i++) {
    items = (await owner.rpc('project.tasks.list', { projectId: project.id })).items;
    if (want.every(id => items.find(t => t.id === id)?.state === 'review')) break;
    await sleep(1000);
  }
  const stuck = want.filter(id => items.find(t => t.id === id)?.state !== 'review');
  if (stuck.length) throw new Error(`The worker did not finish ${stuck.length} ticket(s) in 90 s. See ${join(HOME_DIR, 'worker.log')}.`);

  // 6b. Orchestration to look at: the worker is an always-on agent (daily cap, quiet hours, a Slack-style connector id; no schedule, so it never
  // makes tickets by itself), and one request is split into stages with an independent challenge. Seeded only; failures here never fail the demo.
  try {
    await owner.rpc('server.agents.configure', { projectId: project.id, workerId: state.workerId, dailyCostCapUsd: 5, dailyWakeCap: 20, quiet: { start: '22:00', end: '07:00', tz: 'UTC' }, connectorIds: ['demo-slack'] });
    const split = await owner.rpc('project.tasks.fanOut', { projectId: project.id, requestId: uuid(), title: 'Reconcile March invoices against receipts',
      parts: [{ title: 'Plan: list the checks to run', stage: 'Plan', owner: asWorker },
        { title: 'Checks: invoices 1 to 25', stage: 'Parallel checks', owner: asWorker, after: [0] }, { title: 'Checks: invoices 26 to 50', stage: 'Parallel checks', owner: asWorker, after: [0] },
        { title: 'Draft: write the reconciliation', stage: 'Draft', owner: asWorker, after: [1, 2] }],
      review: { title: 'Challenge the draft: what is missing or wrong?', owner: asMaya } });
    state.fanOut = split.tickets.map(t => t.id); writeState(state);
    say('Seeded an always-on agent and a split request (plan, parallel checks, draft, independent challenge).');
  } catch (e) { say(`Note: could not seed the always-on agent or split request (${String(e?.message ?? e).slice(0, 120)}).`); }

  // 7. Logins (written once, 0600) and the summary.
  const lines = [`Demo owner     user: owner   password: ${ownerPw}`, `Demo employee  user: maya    password: ${employeePw}`,
    `Spare invite (a new person can sign up):  ${spare.json.url}`, `Server: ${base}${lan ? `   (other devices on your Wi-Fi: http://${lanIp}:${port})` : ''}`];
  writeFileSync(CREDS_FILE, lines.join('\n') + '\n', { mode: 0o600 });
  say(`\n=== Muster hosted demo is ready ===\n`);
  say(`Open:      ${base}${lan ? `   (phone on the same Wi-Fi: http://${lanIp}:${port})` : ''}`);
  say(`Owner:     owner / ${ownerPw}     (reviews and approves)`);
  say(`Employee:  maya  / ${employeePw}`);
  say(`These are saved in ${CREDS_FILE} (readable only by you).`);
  say(`\nIn the project "Demo: invoices and code" the worker has already run five tickets and they wait for your review:`);
  say(`  Document check, Receiving check (50 invoiced, 46 received, 4 outstanding, 92%), Fix off-by-one, Add regression tests, Fix flaky clock test.`);
  say(`Approve the two finance checks: the third ticket ("Recommendation and approval request") is then released and the worker runs it.`);
  say(`Try to approve "Fix flaky clock test": the server refuses, because its evidence says tests failed.`);
  say(`\nConnect the desktop app:  Settings > Server > ${base} > sign in as owner.`);
  say(lan ? `Connect the phone: the Muster app on the same Wi-Fi, server http://${lanIp}:${port}.` : `Connect the phone: restart with "scripts/try-hosted.sh stop && scripts/try-hosted.sh up --lan" so the phone on your Wi-Fi can reach it.`);
  say(`\nStop: scripts/try-hosted.sh stop     Start over: scripts/try-hosted.sh reset`);
}

// ------------------------------------------------------------------------------------------------ status / check
async function status() {
  const s = readState();
  if (!s) return say('Not set up. Run: scripts/try-hosted.sh up');
  const running = s.serverPid && alive(s.serverPid) && commandOf(s.serverPid).includes('muster-server');
  say(`server   ${running ? 'running' : 'stopped'}  ${s.serverUrl ?? ''}`);
  say(`worker   ${s.workerPid && alive(s.workerPid) && commandOf(s.workerPid).includes('muster-server') ? 'running' : 'stopped'}`);
  say(`postgres ${s.pgData && existsSync(join(s.pgData, 'postmaster.pid')) ? 'running' : 'stopped'}`);
  say(`logins   ${CREDS_FILE}`);
}
async function check() {
  const s = readState(); if (!s?.serverUrl) fail('The demo is not set up. Run: scripts/try-hosted.sh up');
  const creds = readFileSync(CREDS_FILE, 'utf8'), ownerPw = /user: owner\s+password: (\S+)/.exec(creds)?.[1];
  const owner = client(s.serverUrl); await owner.login('owner', ownerPw);
  const list = async () => (await owner.rpc('project.tasks.list', { projectId: s.projectId })).items;
  const get = id => owner.rpc('project.tasks.get', { projectId: s.projectId, id });
  const ok = (cond, text) => { if (!cond) { console.error(`FAIL  ${text}`); process.exitCode = 1; } else say(`ok    ${text}`); return cond; };
  let items = await list();
  const by = Object.fromEntries(Object.entries(s.tickets).map(([k, id]) => [k, items.find(t => t.id === id)]));
  const recv = by.recv && await get(by.recv.id), doc = by.doc && await get(by.doc.id);
  ok(doc?.evidence?.join('\n').match(/invoice INV-204 bills 50 chairs/), 'Document check: the invoice bills 50 chairs (evidence from the worker)');
  ok(recv?.evidence?.join('\n').match(/46 chairs received. Variance 4 outstanding, 92% received/), 'Receiving check: 46 received, 4 outstanding, 92% (evidence from the worker)');
  ok(items.length >= 8, `at least the 8 seeded tickets on the board (found ${items.length})`);
  const flaky = await get(by.flaky.id);
  let refused = null; try { await owner.rpc('project.tasks.verify', { projectId: s.projectId, id: flaky.id, revision: flaky.revision, kind: 'review', notes: 'Reviewed and approved', requestId: uuid() }); } catch (e) { refused = e; }
  ok(refused && /evidence/i.test(refused.message), `Approving the ticket whose tests failed is refused ("${(refused?.message ?? 'was not refused').slice(0, 90)}")`);
  ok((await get(by.flaky.id)).state === 'review', 'and that ticket stays in review');
  const cost = await owner.rpc('server.cost.report', {}).catch(() => null);
  if (!has('--approve')) return say('\n(Read-only check. Add --approve to also act as the reviewer and approve the finance tickets.)');
  for (const k of ['doc', 'recv']) { const t = await get(s.tickets[k]); if (t.state === 'review') await owner.rpc('project.tasks.verify', { projectId: s.projectId, id: t.id, revision: t.revision, kind: 'review', notes: `Checked against the source documents: ${k === 'doc' ? 'invoice bills 50 chairs' : '46 of 50 received, 4 outstanding (92%)'}`, requestId: uuid() }); }
  ok((await get(s.tickets.doc)).state === 'verified' && (await get(s.tickets.recv)).state === 'verified', 'the reviewer approved both finance checks (verified)');
  let rec; for (let i = 0; i < 60; i++) { rec = await get(s.tickets.rec); if (rec.state === 'review') break; await sleep(1000); }
  ok(rec.state === 'review' && /4 outstanding, 92% received/.test(rec.evidence.join('\n')), 'the Recommendation ticket was released and the worker ran it (4 outstanding, 92%)');
  await owner.rpc('project.tasks.verify', { projectId: s.projectId, id: rec.id, revision: rec.revision, kind: 'review', notes: 'Recommendation matches INV-204 and DN-77', requestId: uuid() });
  ok((await get(s.tickets.rec)).state === 'verified', 'the recommendation was approved: invoices 50 / received 46 / outstanding 4 is a verified outcome');
  void cost;
}

// ----------------------------------------------------------------------------------------------------- stop / reset
async function stop() {
  const s = readState(); if (!s) return say('Nothing to stop.');
  if (await stopPid(s.workerPid, 'muster-server')) say('Worker stopped.');
  if (s.serverUrl) { await server(s, ['stop']); if (await stopPid(s.serverPid, 'muster-server')) say('Server stopped.'); else say('Server stopped.'); }
  if (s.pgData && existsSync(join(s.pgData, 'postmaster.pid'))) { try { execFileSync('pg_ctl', ['-D', s.pgData, '-m', 'fast', '-w', 'stop'], { env: { PATH: PATH_WITH_PG }, stdio: 'ignore' }); say('PostgreSQL stopped.'); } catch { say('PostgreSQL did not stop cleanly; check it with "status".'); } }
}
async function reset() {
  await stop();
  if (!existsSync(MARKER)) return say(`${HOME_DIR} is not a demo folder this script made; nothing deleted.`);
  rmSync(HOME_DIR, { recursive: true, force: true }); say(`Deleted ${HOME_DIR}.`);
}

try {
  if (cmd === 'up') await up();
  else if (cmd === 'status') await status();
  else if (cmd === 'check') await check();
  else if (cmd === 'stop') await stop();
  else if (cmd === 'reset') await reset();
  else say('Usage: scripts/try-hosted.sh up [--lan] [--rebuild] | status | check [--approve] | stop | reset');
} catch (error) { fail(error instanceof Error ? error.message : String(error)); }

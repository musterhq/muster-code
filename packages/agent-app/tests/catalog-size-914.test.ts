// #914: for router models the person's Codex catalog lacks, Muster's launcher gives Codex a merged copy of the catalog
// in <CODEX_HOME>/muster-catalogs. It added a full entry (about 23 KB, mostly instructions) for every model the router
// lists, wrote a new file whenever the listing or a window changed, and never removed one: 489 MB on one install.
// These tests run the real launcher with a stand-in Codex that records the catalog it was given; no network.
import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {mkdtemp, rm, mkdir, writeFile, readFile, readdir, stat, utimes, open} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {spawn} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {tmpdir} from 'node:os';
import {join, basename} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';

const LAUNCHER = join(import.meta.dirname, '../resources/codex-profile.cjs');
const CATALOG_FILE = /^[0-9a-f]{16}\.json$/;

/** Invented text in place of a model's instructions: Codex's own prompt is never copied into tests. */
const prose = (words: number, seed: string) => Array.from({length: words}, (_, i) => `${seed}${i % 97}`).join(' ');

/** A catalog entry shaped like a real one: Codex's field names, about 23 KB, most of it instructions. */
function entry(slug: string, name: string) {
  return {
    slug, display_name: name, description: `${name} for everyday coding`, default_reasoning_level: 'medium',
    supported_reasoning_levels: ['low', 'medium', 'high', 'xhigh'].map(effort => ({effort, description: prose(10, effort)})),
    shell_type: 'shell_command', visibility: 'list', supported_in_api: true, priority: 0, additional_speed_tiers: [], service_tiers: [],
    availability_nux: null, upgrade: null,
    model_messages: {
      instructions_template: prose(2600, 'rule'), instructions_variables: null, approvals: null, collaboration_modes: null,
      auto_review: null, permissions: null, multi_agent: null,
      token_budget: {enabled: false, use_history_notes_extension: false, reminder_threshold_tokens: 6144, reminder_message_template: prose(130, 'remind'),
        guidance_message: prose(220, 'guide'), auto_compact_fallback_prompt: prose(110, 'compact'), auto_compact_fallback_buffer_tokens: 16384},
    },
    include_skills_usage_instructions: false, include_plugin_usage_instructions: true, include_apps_usage_instructions: true,
    default_reasoning_summary: 'auto', support_verbosity: true, default_verbosity: 'low', apply_patch_tool_type: 'freeform',
    web_search_tool_type: 'text_and_image', truncation_policy: {mode: 'tokens', limit: 10000}, supports_image_detail_original: true,
    context_window: 272000, max_context_window: 272000, effective_context_window_percent: 95, experimental_supported_tools: [],
    input_modalities: ['text', 'image'], supports_search_tool: true, tool_mode: 'code_mode_only',
  };
}
const SOURCE = [entry('codex/gpt-5.6-terra', 'Terra'), entry('codex/gpt-5.6-mini', 'Terra mini'), entry('codex/gpt-6-astra', 'Astra')];

/** A stand-in Codex: logs its launcher's pid and the catalog it was given, then exits, or waits for its input to close. */
const fakeCodex = (log: string) => `
const fs = require('node:fs');
const at = process.argv.findIndex(value => value.startsWith('model_catalog_json='));
const path = JSON.parse(process.argv[at].slice('model_catalog_json='.length));
const text = fs.readFileSync(path, 'utf8');
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({pid: process.ppid, path, size: Buffer.byteLength(text), models: JSON.parse(text).models.map(model => model.slug)}) + '\\n');
if (process.env.FAKE_CODEX_WAIT) { process.stdin.resume(); process.stdin.on('end', () => process.exit(0)); } else process.exit(0);
`;

interface Extra {id: string; name: string; contextWindow?: number}
interface Launched {pid: number; path: string; size: number; models: string[]}

async function home(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'muster-914-'));
  t.after(() => rm(root, {recursive: true, force: true, maxRetries: 5, retryDelay: 200}));
  const codexHome = join(root, 'codex'), catalog = join(root, 'catalog.json'), log = join(root, 'launches.jsonl'), fake = join(root, 'codex.cjs');
  await mkdir(codexHome);
  await writeFile(catalog, JSON.stringify({models: SOURCE}));
  await writeFile(join(codexHome, 'router.config.toml'), `model_provider="router"\nmodel_catalog_json=${JSON.stringify(catalog)}\n[model_providers.router]\nname="Router"\nbase_url="https://router.example.test/v1"\n`);
  await writeFile(fake, fakeCodex(log));
  const records = async () => existsSync(log) ? (await readFile(log, 'utf8')).trim().split('\n').map(line => JSON.parse(line) as Launched) : [];
  /** Starts the launcher on the `router` profile the way Muster does: the chat's model, and the sub-agent model when given. */
  const start = (extras: Extra[], model: string, subagent?: string, wait = false) => {
    const env: NodeJS.ProcessEnv = {...process.env, CODEX_HOME: codexHome, MUSTER_CODEX_COMMAND: fake, MUSTER_CODEX_EXTRA_MODELS: JSON.stringify(extras)};
    delete env.FAKE_CODEX_WAIT; if (wait) env.FAKE_CODEX_WAIT = '1';
    const args = [LAUNCHER, 'router', 'app-server', '-c', `model=${JSON.stringify(model)}`,
      ...(subagent ? ['-c', 'features.multi_agent=true', '-c', `agents.default_subagent_model=${JSON.stringify(subagent)}`, '-c', 'agents.default_subagent_reasoning_effort="high"'] : [])];
    const child = spawn(process.execPath, args, {env, stdio: ['pipe', 'ignore', 'pipe']});
    let stderr = ''; child.stderr!.on('data', chunk => { stderr += chunk; });
    const exited = new Promise<number | null>(resolve => child.on('exit', code => resolve(code)));
    return {child, exited, stderr: () => stderr};
  };
  /** The record of the launch whose launcher has this pid, once its Codex has started. */
  const recordOf = async (pid: number | undefined) => {
    for (let i = 0; i < 500; i++) { const found = (await records()).find(record => record.pid === pid); if (found) return found; await delay(20); }
    return assert.fail('the stand-in Codex did not start');
  };
  return {
    root, catalog, dir: join(codexHome, 'muster-catalogs'), start, recordOf,
    async launch(extras: Extra[], model: string, subagent?: string) {
      const run = start(extras, model, subagent);
      run.child.stdin!.end();
      assert.equal(await run.exited, 0, run.stderr());
      return recordOf(run.child.pid);
    },
  };
}

/** The `<16 hex>.json` files in the catalog folder: Muster's merged catalogs. */
const catalogs = async (dir: string) => (await readdir(dir, {withFileTypes: true})).filter(item => item.isFile() && CATALOG_FILE.test(item.name)).map(item => item.name);
/** A router listing where only the chat model's window changes with `n`, so each `n` gives a merged catalog of its own. */
const settings = (n: number): Extra[] => [{id: 'router-a', name: 'Router A', contextWindow: 100_000 + n * 1000}, {id: 'router-b', name: 'Router B', contextWindow: 200_000}];

// Spec: MUS-SPEC-03-914A (docs/spec/clauses/03-providers-models-and-accounts.md#mus-spec-03-914a)
// Protected: complete inline diff
test('a listing of 300 router models gives a merged catalog about the size of the source: only the chat and sub-agent models are added', async t => {
  const h = await home(t);
  const listing: Extra[] = Array.from({length: 300}, (_, i) => ({id: `router-${String(i).padStart(3, '0')}`, name: `Router ${i}`, contextWindow: 1_000_000}));
  // #910: the person's own 300K window for the chat's model reaches its entry through the listing Muster passes on.
  const extras = listing.map(model => model.id === 'router-007' ? {...model, contextWindow: 300_000} : model);
  const source = (await stat(h.catalog)).size, one = Buffer.byteLength(JSON.stringify(SOURCE[0]));

  const first = await h.launch(extras, 'router-007', 'router-042');
  t.diagnostic(`source catalog ${source} bytes (${SOURCE.length} models of about ${one} bytes); merged catalog with a 300-model listing ${first.size} bytes`);
  assert.ok(first.size <= source + 2 * one + 4096, `the merged catalog is ${first.size} bytes for a ${source}-byte catalog`);
  assert.deepEqual(first.models, [...SOURCE.map(model => model.slug), 'router-007', 'router-042'], 'only the chat and sub-agent models are added');
  const merged = JSON.parse(await readFile(first.path, 'utf8')) as {models: Array<ReturnType<typeof entry>>};
  assert.deepEqual(merged.models.slice(0, SOURCE.length), SOURCE, 'catalog models are passed on unchanged');
  const [chat, worker] = ['router-007', 'router-042'].map(slug => merged.models.find(model => model.slug === slug)!);
  for (const added of [chat, worker]) {
    assert.equal(added.apply_patch_tool_type, 'freeform', 'router models keep the native apply_patch tool (#777)');
    assert.equal(added.tool_mode, undefined, 'direct tools, so apply_patch is offered');
    assert.deepEqual(added.model_messages, SOURCE[0].model_messages, 'a full copy of the first catalog model, instructions included');
  }
  assert.deepEqual([chat.display_name, chat.context_window, chat.max_context_window], ['Router 7', 300_000, 300_000], 'your own window wins for the chat model (#910)');
  assert.deepEqual([worker.display_name, worker.context_window], ['Router 42', 1_000_000], 'the sub-agent model keeps its listed window');

  const second = await h.launch(extras, 'codex/gpt-5.6-mini', 'router-200');
  assert.deepEqual(second.models, [...SOURCE.map(model => model.slug), 'router-200'], 'a catalog chat model needs no entry; its sub-agent model gets one');
  assert.ok(second.size <= source + one + 4096, `the second merged catalog is ${second.size} bytes`);
  assert.deepEqual(JSON.parse(await readFile(h.catalog, 'utf8')), {models: SOURCE}, 'the person\'s catalog file is not changed');
});

// Spec: MUS-SPEC-03-914B (docs/spec/clauses/03-providers-models-and-accounts.md#mus-spec-03-914b)
test('repeated launches keep the catalog folder bounded: the current file survives, old and oversized copies go, other files stay', async t => {
  const h = await home(t);
  await mkdir(join(h.dir, 'fedcba9876543210.json'), {recursive: true});
  const yesterday = Date.now() / 1000 - 86_400;
  // Copies left by earlier versions: 50 MB each (sparse, so the test writes no data).
  const old: string[] = [];
  for (let i = 0; i < 5; i++) {
    const name = `${randomBytes(8).toString('hex')}.json`, file = await open(join(h.dir, name), 'w');
    await file.truncate(50 * 1024 * 1024); await file.close();
    await utimes(join(h.dir, name), yesterday + i, yesterday + i);
    old.push(name);
  }
  const others: {[name: string]: string} = {'notes.txt': 'keep me', 'my-catalog.json': '{"models":[]}', '0123456789ABCDEF.json': '{}', '0123456789abcdef.json.bak': '{}', 'fedcba9876543210.json/inside.json': '{}'};
  for (const [name, text] of Object.entries(others)) { await writeFile(join(h.dir, name), text); await utimes(join(h.dir, name), yesterday, yesterday); }

  const check = async (run: Launched, label: string) => {
    const files = await catalogs(h.dir);
    assert.ok(files.includes(basename(run.path)), `${label}: the file it uses is kept`);
    assert.ok(files.length <= 4, `${label}: the folder holds ${files.length} catalog files`);
  };
  const used: string[] = [];
  for (let n = 0; n < 10; n++) {
    const run = await h.launch(settings(n), 'router-a', 'router-a');
    used.push(basename(run.path));
    await check(run, `launch ${n + 1}`);
    if (n === 0) assert.deepEqual(old.filter(name => existsSync(join(h.dir, name))), [], 'the 50 MB copies go at the first launch');
  }
  assert.equal(new Set(used).size, 10, 'each window gave a file of its own');

  const again = await h.launch(settings(8), 'router-a', 'router-a');
  assert.equal(basename(again.path), used[8], 'the same settings reuse the same file');
  for (const n of [10, 11, 12]) await check(await h.launch(settings(n), 'router-a', 'router-a'), `launch with window ${n}`);
  assert.ok(existsSync(again.path), 'a reused file counts as recent');
  assert.ok(!existsSync(join(h.dir, used[9]!)), 'an older copy no launch uses is removed');

  for (const [name, text] of Object.entries(others)) assert.equal(await readFile(join(h.dir, name), 'utf8'), text, `${name} is not touched`);
  const leases = join(h.dir, 'leases');
  assert.deepEqual(existsSync(leases) ? await readdir(leases) : [], [], 'no claims of finished launches are left');
});

// Spec: MUS-SPEC-03-914C (docs/spec/clauses/03-providers-models-and-accounts.md#mus-spec-03-914c)
test('a running app-server keeps its catalog through other launches, and the claim of a killed launcher is cleared', async t => {
  const h = await home(t);
  const running = h.start(settings(0), 'router-a', 'router-a', true);
  t.after(() => { running.child.kill('SIGKILL'); });
  const held = await h.recordOf(running.child.pid);

  for (let n = 1; n <= 6; n++) await h.launch(settings(n), 'router-a', 'router-a');
  assert.ok(existsSync(held.path), 'the running client\'s catalog survives six later launches');
  const files = await catalogs(h.dir);
  assert.ok(files.length <= 5, `the newest four and the one in use are kept, not ${files.length} files`);

  // Killed outright, the launcher cannot remove its claim; its stand-in Codex sees its input close and exits.
  running.child.kill('SIGKILL');
  await running.exited;
  await h.launch(settings(7), 'router-a', 'router-a');
  assert.ok(!existsSync(join(h.dir, 'leases', String(running.child.pid))), 'the next launch clears the killed launcher\'s claim');
  assert.ok(!existsSync(held.path), 'and removes its file, which is no longer among the newest four');
});

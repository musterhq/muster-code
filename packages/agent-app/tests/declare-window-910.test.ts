// #910 (F1): an engine that does not know a router's model id (planner, advisor, executor) falls back to a small built-in
// window and compacts long before the real one is full. Muster tells the engine the window it knows for the model: your
// own (Settings › Models), the catalog's or the router listing's. These tests drive the real service (with its models
// domain), provider adapter, Claude Code adapter and Codex launcher catalog merge with a fake `claude`, a fake router
// (fetch) and a fake Codex client; no network.
import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {mkdtemp, rm, writeFile, readFile} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {createAgentService} from '../src/runtime/service.ts';
import {createProviderAdapter, type CoreClient} from '../src/runtime/provider.ts';
import {createClaudeLane} from '../src/runtime/claude-lane.ts';
import {claudeCodeAdapter} from '../src/runtime/adapters/claude-code.ts';
import type {ProviderInstance} from '../src/runtime/provider-instances.ts';

const {withRouterModels} = createRequire(import.meta.url)('../resources/codex-profile.cjs') as {withRouterModels(overrides: string[], extras: unknown, dir: string): string[]};

/** The variables that set Claude Code's window and compaction. */
const WINDOW_KEYS = ['CLAUDE_CODE_MAX_CONTEXT_TOKENS', 'CLAUDE_CODE_AUTO_COMPACT_WINDOW', 'CLAUDE_CODE_DISABLE_UNKNOWN_MODEL_WINDOW_ENFORCEMENT', 'DISABLE_COMPACT'];
interface Launch {model: string; env: Record<string, string | null>}

/** A stand-in for the `claude` CLI: records the model and window variables of each start and answers like Claude Code. */
function fakeClaude(log: string): string {
  return `
const fs = require('node:fs');
const argv = process.argv.slice(2);
const at = flag => { const i = argv.indexOf(flag); return i >= 0 ? argv[i + 1] : undefined; };
const session = at('--resume') || at('--session-id');
let buffer = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => {
  buffer += chunk;
  if (!buffer.includes('\\n')) return;
  process.stdin.removeAllListeners('data');
  const previous = fs.existsSync(${JSON.stringify(log)}) ? JSON.parse(fs.readFileSync(${JSON.stringify(log)}, 'utf8')) : [];
  previous.push({model: at('--model'), env: Object.fromEntries(${JSON.stringify(WINDOW_KEYS)}.map(key => [key, process.env[key] ?? null]))});
  fs.writeFileSync(${JSON.stringify(log)}, JSON.stringify(previous));
  const out = event => process.stdout.write(JSON.stringify(event) + '\\n');
  out({type: 'system', subtype: 'init', session_id: session, model: at('--model'), tools: ['Bash'], cwd: process.cwd()});
  out({type: 'assistant', message: {id: 'msg_' + previous.length, type: 'message', role: 'assistant', model: at('--model'), content: [{type: 'text', text: 'done'}], usage: {input_tokens: 5, output_tokens: 3}}, parent_tool_use_id: null, session_id: session});
  out({type: 'result', subtype: 'success', is_error: false, result: 'done', session_id: session, usage: {input_tokens: 5, output_tokens: 3}});
  process.exit(0);
});
`;
}

/** The router's listing: each model's window (none for an unlisted combo) and the backend its probe names. */
const ROUTER: Record<string, {window?: number; backend: string}> = {
  'intelligent-planner': {window: 1_000_000, backend: 'claude-opus-5-5'},
  advisor: {window: 300_000, backend: 'claude-sonnet-5'},
  'combo-unlisted': {backend: 'claude-opus-5-5'},
  'cc/claude-opus-5-5': {window: 1_000_000, backend: 'claude-opus-5-5'},
  'opus[1m]': {window: 1_000_000, backend: 'claude-opus-5-5'},
  executor: {window: 1_000_000, backend: 'gpt-5.6-terra'},
};

async function harness(t: TestContext) {
  const dataDir = await mkdtemp(join(tmpdir(), 'muster-window-910-'));
  const log = join(dataDir, 'claude-launches.json'), binary = join(dataDir, 'claude.cjs');
  await writeFile(binary, fakeClaude(log));
  const fetchImpl = (async (_url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as {model: string; max_tokens: number};
    const backend = ROUTER[body.model]?.backend;
    if (body.max_tokens !== 16 || !backend) return new Response('{}', {status: 404});
    return new Response(`event: message_start\ndata: ${JSON.stringify({type: 'message_start', message: {id: 'p', role: 'assistant', model: backend, content: []}})}\n\n`, {headers: {'content-type': 'text/event-stream'}});
  }) as typeof fetch;
  const codex: Array<{configOverrides?: string[]; env?: Record<string, string>; model?: string}> = [];
  const core: CoreClient = {
    CODEX_RUN_LIFECYCLE_VERSION: 1,
    async runCodexAppServer(input) { codex.push(input as (typeof codex)[number]); const n = codex.length; return {status: 'completed', finalMessage: `codex answer ${n}`, threadId: `codex-thread-${n}`, turnId: `codex-turn-${n}`, dispatchState: 'dispatched'}; },
    async callCodexConversation() { return {}; }, async interruptActiveCodexTurn() { return true; }, clearCodexAppServerSessions() {},
  };
  const installed = {value: true};
  // The machine's own window settings never leak into the result.
  const machine = {...process.env}; for (const key of WINDOW_KEYS) delete machine[key];
  const code = claudeCodeAdapter({binary, env: machine});
  const lane = createClaudeLane({endpoint: 'https://router.test/v1', headers: async () => ({authorization: 'Bearer test-token'}), label: 'Router', fetch: fetchImpl, claudeCode: () => installed.value ? code : undefined});
  const models = Object.entries(ROUTER).map(([id, {window}]) => ({id, name: id, ...(window ? {contextWindow: window, contextWindowSource: 'listing' as const} : {})}));
  const route: ProviderInstance = {
    info: {id: 'gw', name: 'Gateway', driver: 'codex-app-server', available: true, bindingId: 'gw-binding', identityMasked: 'hidden', codex: {modelProvider: 'gw', kind: 'gateway'}, models},
    // #777: the router models the user's catalog lacks, with their listed windows, for the launcher's merged catalog.
    command: '/unused', env: {MUSTER_CODEX_EXTRA_MODELS: JSON.stringify(models.map(({id, name, contextWindow}) => ({id, name, ...(contextWindow ? {contextWindow} : {})})))},
    sessionsRoot: join(dataDir, 'sessions'), claudeLane: lane,
  };
  const provider = createProviderAdapter({core, instances: () => [route]});
  // The service's own models domain holds your window (Settings › Models).
  const service = createAgentService({dataDir, provider, onEvent() {}});
  t.after(async () => { await service.dispose(); provider.dispose(); await rm(dataDir, {recursive: true, force: true}); });
  const items = async (chatId: string) => (await service.invoke('chat.timeline', {id: chatId})).items;
  const snapshot = async (chatId: string) => (await service.invoke('app.snapshot', undefined)).chats.find(entry => entry.id === chatId)!;
  return {
    service, codex, installed, dataDir,
    async launches() { return existsSync(log) ? JSON.parse(await readFile(log, 'utf8')) as Launch[] : []; },
    async chat(model: string, access: 'workspace' | 'full' = 'full') {
      const created = await service.invoke('chat.create', {});
      await service.invoke('chat.selectProvider', {id: created.id, providerId: 'gw', model});
      await service.invoke('chat.setPermissionMode', {id: created.id, permissionMode: access, acknowledgeFullAccess: true});
      return created.id;
    },
    async send(chatId: string, text: string) {
      await service.invoke('chat.send', {id: chatId, text, requestId: randomUUID()});
      for (let i = 0; i < 1500; i++) {
        const chat = await snapshot(chatId);
        if ((await items(chatId)).some(item => item.kind === 'user') && chat.status !== 'running' && chat.status !== 'stopping') {
          assert.equal(chat.status, 'completed', chat.error ?? 'the turn did not complete');
          return;
        }
        await delay(10);
      }
      assert.fail('the turn did not settle');
    },
  };
}

const windowEnv = (run: Launch | undefined) => run && {model: run.model, max: run.env.CLAUDE_CODE_MAX_CONTEXT_TOKENS, compact: run.env.CLAUDE_CODE_AUTO_COMPACT_WINDOW, enforcement: run.env.CLAUDE_CODE_DISABLE_UNKNOWN_MODEL_WINDOW_ENFORCEMENT, disableCompact: run.env.DISABLE_COMPACT};

// Spec: MUS-SPEC-04-910A (docs/spec/clauses/04-context-window-and-compaction.md#mus-spec-04-910a)
test('#910 a router alias Claude Code does not know runs with the listed window declared, compacting at 400K at most', async t => {
  const h = await harness(t);
  const planner = await h.chat('intelligent-planner'), advisor = await h.chat('advisor');
  await h.send(planner, 'Plan the migration.');
  await h.send(advisor, 'Review the plan.');
  assert.equal(h.codex.length, 0, 'both turns ran through Claude Code');
  const [first, second] = await h.launches();
  assert.deepEqual([windowEnv(first), windowEnv(second)], [
    {model: 'intelligent-planner', max: '1000000', compact: '400000', enforcement: null, disableCompact: null},
    {model: 'advisor', max: '300000', compact: '300000', enforcement: null, disableCompact: null},
  ], 'Claude Code is told the listed window, and compacts at 400K or the window when that is smaller');
});

// Spec: MUS-SPEC-04-910B (docs/spec/clauses/04-context-window-and-compaction.md#mus-spec-04-910b)
test('#910 a Claude id Claude Code knows, and an alias with no declared window, keep Claude Code\'s own window', async t => {
  const h = await harness(t);
  for (const model of ['cc/claude-opus-5-5', 'opus[1m]', 'combo-unlisted']) await h.send(await h.chat(model), 'Check the build.');
  assert.equal(h.codex.length, 0, 'every turn ran through Claude Code');
  const launches = await h.launches();
  assert.deepEqual(launches.map(windowEnv), ['cc/claude-opus-5-5', 'opus[1m]', 'combo-unlisted'].map(model => ({model, max: null, compact: null, enforcement: null, disableCompact: null})),
    'no window variable for a model Claude Code knows, or when Muster has only a guess');
});

// Spec: MUS-SPEC-04-910C (docs/spec/clauses/04-context-window-and-compaction.md#mus-spec-04-910c)
test('#910 your own window for a router alias reaches both engines: Claude Code, and Codex with its catalog entry', async t => {
  const h = await harness(t);
  await h.service.invoke('models.policy.setContextWindow', {key: 'gw::intelligent-planner', tokens: 300_000});
  await h.send(await h.chat('intelligent-planner'), 'Plan the migration.');
  // Without Claude Code, a Workspace turn on the same alias runs on the Codex client.
  h.installed.value = false;
  await h.send(await h.chat('intelligent-planner', 'workspace'), 'Plan it again.');
  const [claude] = await h.launches(), codex = h.codex.at(-1);
  assert.equal(h.codex.length, 1, 'one turn ran on the Codex client');
  const overrides = codex?.configOverrides ?? [], value = (key: string) => overrides.find(entry => entry.startsWith(`${key}=`))?.slice(key.length + 1);
  const extras = JSON.parse(codex?.env?.MUSTER_CODEX_EXTRA_MODELS ?? '[]') as Array<{id: string; contextWindow?: number}>;
  // The Codex launcher merges these entries into a copy of the user's catalog; run it on a one-model catalog.
  const catalog = join(h.dataDir, 'catalog.json');
  await writeFile(catalog, JSON.stringify({models: [{slug: 'gpt-5.6-terra', display_name: 'Terra', context_window: 272_000, max_context_window: 272_000}]}));
  const merged = withRouterModels([`model_catalog_json=${JSON.stringify(catalog)}`], extras, join(h.dataDir, 'muster-catalogs'))[0]!;
  const entry = (JSON.parse(await readFile(JSON.parse(merged.slice('model_catalog_json='.length)), 'utf8')) as {models: Array<{slug: string; context_window?: number; max_context_window?: number}>}).models.find(model => model.slug === 'intelligent-planner');
  assert.deepEqual({
    claudeCode: {max: claude?.env.CLAUDE_CODE_MAX_CONTEXT_TOKENS, compact: claude?.env.CLAUDE_CODE_AUTO_COMPACT_WINDOW},
    codex: {window: value('model_context_window'), compactAt: value('model_auto_compact_token_limit'), catalogWindow: entry?.context_window, catalogMax: entry?.max_context_window},
  }, {
    claudeCode: {max: '300000', compact: '300000'},
    codex: {window: '300000', compactAt: '255000', catalogWindow: 300_000, catalogMax: 300_000},
  }, 'your 300K beats the 1M listing in both engines');
  assert.equal(extras.find(model => model.id === 'executor')?.contextWindow, 1_000_000, 'other router models keep their listed window');
});

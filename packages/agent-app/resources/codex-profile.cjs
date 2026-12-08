const { readFileSync, existsSync, statSync } = require('node:fs');
const { join, delimiter, dirname, isAbsolute } = require('node:path');
const { homedir } = require('node:os');
const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');

// Generic Codex route launcher. A route is either
//   * a profile file `<CODEX_HOME>/<name>.config.toml` naming its own `model_provider`, or
//   * a `[model_providers.<id>]` table the user already has in `<CODEX_HOME>/config.toml`
//     (selected with MUSTER_CODEX_PROVIDER; Codex reads that table itself).
// No provider id, endpoint, model list or helper path is assumed: everything comes from
// the user's own Codex configuration. Only configuration references are forwarded; inline
// credentials are never accepted, logged or copied, and Codex itself invokes any auth helper.

const PROVIDER_ID = /^[A-Za-z0-9_-]{1,64}$/;
const PROFILE_NAME = /^[A-Za-z0-9_.-]{1,64}$/;
const OPENAI_MODEL = /^(?:gpt-[a-zA-Z0-9.-]+|o[1-9][a-zA-Z0-9.-]*)$/;
const PROVIDER_FIELDS = ['name', 'base_url', 'wire_api', 'env_key', 'env_key_instructions', 'query_params', 'env_http_headers',
  'request_max_retries', 'stream_max_retries', 'stream_idle_timeout_ms', 'requires_openai_auth',
  'auth.command', 'auth.args', 'auth.timeout_ms', 'auth.refresh_interval_ms', 'auth.cwd'];
const AGENT_FIELDS = ['agents.default_subagent_model', 'agents.default_subagent_reasoning_effort', 'agents.max_concurrent_threads_per_session'];
/** Keys that would carry a credential inline. `env_key` / `env_http_headers` only name environment variables. */
const inlineSecret = key => { const last = key.split('.').pop(); return !/^env_/.test(last) && (/(?:^|_)(?:api_?key|key|token|secret|password|bearer|credentials?)$/i.test(last) || /^(?:http_)?headers$/i.test(last)); };

/** `a.b."c d"` → ['a','b','c d']; undefined when it is not a plain dotted key. */
function keyPath(raw) {
  const parts = []; const pattern = /\s*(?:"((?:[^"\\]|\\.)*)"|'([^']*)'|([A-Za-z0-9_-]+))\s*(\.|$)/y; let at = 0;
  while (at < raw.length) { pattern.lastIndex = at; const match = pattern.exec(raw); if (!match) return undefined; parts.push(match[1] ?? match[2] ?? match[3]); at = pattern.lastIndex; if (!match[4]) break; }
  return at >= raw.length && parts.length ? parts : undefined;
}
/** Net bracket depth of a TOML value fragment, ignoring brackets inside strings and comments. */
function depth(text) {
  let level = 0, quote = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) { if (c === '\\' && quote === '"') i++; else if (c === quote) quote = ''; continue; }
    if (c === '#') break;
    if (c === '"' || c === "'") quote = c; else if (c === '[' || c === '{') level++; else if (c === ']' || c === '}') level--;
  }
  return level;
}

/** Every `key = value` of a Codex TOML file as `dotted.path → raw value`. Multi-line values are only
 *  recorded (in `multiline`) so a caller can refuse them where it needs the value. */
function parseToml(text) {
  const values = new Map(), multiline = new Set(); let section = [], skip = 0, skipKey = '', triple = '';
  let lineNo = 0;
  for (const line of text.split(/\r?\n/)) {
    lineNo++;
    if (triple) { if (line.includes(triple)) { triple = ''; multiline.add(skipKey); } continue; }
    if (skip > 0) { skip += depth(line); if (skip <= 0) { skip = 0; multiline.add(skipKey); } continue; }
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const array = /^\[\[\s*(.+?)\s*\]\]\s*(?:#.*)?$/.exec(trimmed);
    if (array) { section = ['[[' + array[1] + ']]']; continue; }
    const table = /^\[\s*([^\[\]]+?)\s*\]\s*(?:#.*)?$/.exec(trimmed);
    if (table) { const path = keyPath(table[1]); if (!path) throw new Error('Unsupported TOML table header on line ' + lineNo + '.'); section = path; continue; }
    const eq = trimmed.indexOf('=');
    const key = eq > 0 ? keyPath(trimmed.slice(0, eq).trim()) : undefined;
    if (!key) throw new Error('Unsupported TOML on line ' + lineNo + ' (expected key = value).');
    const full = [...section, ...key].join('.'), value = trimmed.slice(eq + 1).trim();
    const quotes = /^("""|''')/.exec(value)?.[1];
    if (quotes && !value.slice(3).includes(quotes)) { triple = quotes; skipKey = full; continue; }
    const open = depth(value);
    if (open > 0) { skip = open; skipKey = full; continue; }
    values.set(full, value.replace(/\s+#[^"']*$/, ''));
  }
  return { values, multiline };
}
const json = (values, key) => { if (!values.has(key)) return undefined; try { return JSON.parse(values.get(key)); } catch { throw new Error('Invalid provider profile configuration.'); } };

/** Model ids listed in a Codex model catalog file; undefined when it cannot be read. */
function catalogIds(path) {
  if (typeof path !== 'string' || !isAbsolute(path)) return undefined;
  try {
    if (statSync(path).size > 4 * 1024 * 1024) return undefined;
    const models = JSON.parse(readFileSync(path, 'utf8')).models;
    return Array.isArray(models) ? new Set(models.map(entry => entry && (entry.slug ?? entry.model ?? entry.id)).filter(id => typeof id === 'string')) : undefined;
  } catch { return undefined; }
}
/** OpenAI's own route runs OpenAI model ids. A gateway runs its catalog's models and also what the router itself serves
 *  (its agents and combos such as `intelligent-planner` or `auto/best-coding`, which a hand-written catalog does not
 *  list), so any well-formed id is passed through: the router answers an unknown one with its own error. */
const ROUTER_MODEL = /^[A-Za-z0-9._:/+ -]{1,200}$/;
const modelMatches = (provider, model, ids) => typeof model === 'string' && (provider === 'openai' ? OPENAI_MODEL.test(model) : (ids ? ids.has(model) : false) || ROUTER_MODEL.test(model));

/** True when the provider is known to serve `model` as a sub-agent model: OpenAI ids on OpenAI's route, a catalog id on a gateway.
 *  A gateway without a catalog cannot confirm one, so the chat's own model is used instead. */
const servesExecutor = (provider, model, ids) => typeof model === 'string' && (provider === 'openai' ? OPENAI_MODEL.test(model) : !!ids && ids.has(model));

/** Validated `-c key=value` overrides for a profile file. The profile names its provider; the file name
 *  `openai-direct` is reserved for OpenAI's own ChatGPT route. */
function profileOverrides(profile, text) {
  if (typeof profile !== 'string' || !PROFILE_NAME.test(profile)) throw new Error('Unsupported Muster provider profile.');
  const { values, multiline } = parseToml(text);
  for (const key of [...values.keys(), ...multiline]) if (inlineSecret(key)) throw new Error('Unsupported provider profile field; inline authentication is not accepted.');
  const provider = json(values, 'model_provider');
  if (typeof provider !== 'string' || !PROVIDER_ID.test(provider)) throw new Error('The profile must name its model_provider.');
  if (profile === 'openai-direct' && provider !== 'openai') throw new Error('Provider profile identity mismatch.');
  const table = `model_providers.${provider}.`;
  const allowed = new Set(['model_provider', 'model_catalog_json', ...AGENT_FIELDS, ...PROVIDER_FIELDS.map(field => table + field)]);
  for (const key of multiline) if (allowed.has(key)) throw new Error('Unsupported multiline provider profile configuration.');
  const catalog = json(values, 'model_catalog_json');
  if (catalog !== undefined && (typeof catalog !== 'string' || !catalog)) throw new Error('Invalid provider catalog path.');
  // #427: the profile's sub-agent model is forwarded only when this provider is known to serve it (an OpenAI model id on
  // OpenAI's route, an id in the gateway's catalog). Otherwise it is left out instead of failing the launch, and Codex
  // uses Muster's own `-c agents.default_subagent_model=<the chat's model>`, which the provider serves by definition.
  const executor = json(values, 'agents.default_subagent_model');
  const executorServed = executor !== undefined && servesExecutor(provider, executor, catalogIds(catalog));
  if (values.has(table + 'auth.args') && !Array.isArray(json(values, table + 'auth.args'))) throw new Error('The provider auth.args must be an array.');
  // A per-session sub-agent cap in the profile is not forwarded: Muster imposes no
  // worker limit of its own, so Codex's own default applies (a cap of 1 made every
  // second worker fail as "Agent failed", F51).
  const forwarded = [...values].filter(([key]) => allowed.has(key) && key !== 'agents.max_concurrent_threads_per_session'
    && (executorServed || (key !== 'agents.default_subagent_model' && key !== 'agents.default_subagent_reasoning_effort')));
  const definesTable = forwarded.some(([key]) => key.startsWith(table));
  return forwarded.map(([key, value]) => key + '=' + value).concat(
    provider === 'openai' ? ['forced_login_method="chatgpt"']
      : definesTable && !values.has(table + 'requires_openai_auth') ? [table + 'requires_openai_auth=false'] : []);
}

/** Overrides for a provider table already defined in the user's config.toml. */
function providerOverrides(provider, catalog) {
  if (typeof provider !== 'string' || !PROVIDER_ID.test(provider)) throw new Error('Unsupported Muster provider.');
  if (catalog !== undefined && catalog !== '' && (typeof catalog !== 'string' || !isAbsolute(catalog))) throw new Error('Invalid provider catalog path.');
  return ['model_provider=' + JSON.stringify(provider), ...(catalog ? ['model_catalog_json=' + JSON.stringify(catalog)] : [])];
}

/** The models a launch names: its chat model and its sub-agent model, from `-c` arguments or the profile's overrides.
 *  Empty when no chat model is named, so every extra model is added as before. */
function launchModels(args, overrides) {
  const values = [];
  for (let i = 0; i < args.length - 1; i++) if (args[i] === '-c') values.push(args[i + 1]);
  const models = new Set();
  let chat = false;
  for (const value of [...values, ...overrides]) {
    const at = typeof value === 'string' ? value.indexOf('=') : -1;
    const key = at < 0 ? '' : value.slice(0, at).trim();
    if (key !== 'model' && key !== 'agents.default_subagent_model') continue;
    const raw = value.slice(at + 1).trim();
    let model; try { model = JSON.parse(raw); } catch { model = /^'[^']*'$/.test(raw) ? raw.slice(1, -1) : raw; }
    if (typeof model === 'string' && model) { models.add(model); if (key === 'model') chat = true; }
  }
  return chat ? models : new Set();
}

// #914: merged catalogs Muster wrote are `<16 hex>.json`. Codex reads its catalog again for every new thread, so a file a
// running launcher uses is claimed in `leases/<pid>` and never removed; of the rest, only a few recent small ones are kept.
const CATALOG_FILE = /^[0-9a-f]{16}\.json$/;
const KEEP_CATALOGS = 3, KEEP_BYTES = 32 * 1024 * 1024;
const leases = new Set();

const running = pid => { try { process.kill(pid, 0); return true; } catch (error) { return !!error && error.code === 'EPERM'; } };

/** Claims `file` for this process until it exits, so other launches leave it while this Codex may still read it. */
function claimCatalog(dir, file) {
  const fs = require('node:fs'), lease = join(dir, 'leases', String(process.pid));
  try {
    fs.mkdirSync(dirname(lease), { recursive: true });
    fs.writeFileSync(lease, file);
    if (!leases.size) process.once('exit', () => { for (const path of leases) try { fs.unlinkSync(path); } catch { /* already gone */ } });
    leases.add(lease);
  } catch { /* unclaimed: still kept while among the newest */ }
}

/** Removes Muster's merged catalogs in `dir` other than `current`, those running launchers claim, and the newest few. */
function pruneCatalogs(dir, current) {
  if (typeof dir !== 'string' || !dir) return;
  const fs = require('node:fs'), claimed = new Set(current ? [current] : []);
  try {
    for (const name of fs.readdirSync(join(dir, 'leases'))) {
      if (!/^\d+$/.test(name)) continue;
      const lease = join(dir, 'leases', name);
      if (Number(name) === process.pid || running(Number(name))) { try { claimed.add(fs.readFileSync(lease, 'utf8').trim()); } catch { /* released meanwhile */ } }
      else try { fs.unlinkSync(lease); } catch { /* another launch removed it */ }
    }
  } catch { /* no claims */ }
  let names; try { names = fs.readdirSync(dir); } catch { return; }
  const files = names.filter(name => CATALOG_FILE.test(name) && !claimed.has(name)).flatMap(name => {
    try { const info = fs.statSync(join(dir, name)); return info.isFile() ? [{ name, mtimeMs: info.mtimeMs, size: info.size }] : []; } catch { return []; }
  }).sort((a, b) => b.mtimeMs - a.mtimeMs);
  let kept = 0, bytes = 0;
  for (const file of files) {
    if (kept < KEEP_CATALOGS && bytes + file.size <= KEEP_BYTES) { kept++; bytes += file.size; continue; }
    try {
      // Another launch that touched this file since it was listed is about to use it.
      if (fs.statSync(join(dir, file.name)).mtimeMs !== file.mtimeMs) continue;
      fs.unlinkSync(join(dir, file.name));
    } catch { /* removed by another launch */ }
  }
}

/** Writes `text` to `file` whole (a launch starting at the same moment never reads half a catalog), or marks it recent. */
function storeCatalog(file, text) {
  const fs = require('node:fs');
  const now = new Date();
  try { fs.utimesSync(file, now, now); return; } catch { /* not written yet */ }
  const partial = file + '.' + process.pid + '.partial';
  try { fs.writeFileSync(partial, text, { mode: 0o600 }); fs.renameSync(partial, file); }
  catch (error) { try { fs.unlinkSync(partial); } catch { /* never written */ } throw error; }
}

/**
 * The catalog override with the extra models the router serves added, when the user's catalog lacks them. Codex gives a
 * model with no catalog entry fallback metadata and no native apply_patch tool, so router models edited files through
 * the shell and showed no inline diff. Each added entry copies the catalog's first model, with the router's id and name,
 * direct tools and the freeform apply_patch tool. Codex needs the instructions in every entry, so each is as large as a
 * catalog model; only the models this launch runs (`wanted`: its chat and sub-agent models) are added (#914), or every
 * extra when the launch names none. The user's catalog file is never changed; the merged copy goes to `dir`, where older
 * copies are removed.
 */
function withRouterModels(overrides, extras, dir, wanted) {
  const at = overrides.findIndex(value => value.startsWith('model_catalog_json='));
  if (at < 0 || !Array.isArray(extras) || !extras.length) { pruneCatalogs(dir); return overrides; }
  let path, catalog;
  try { path = JSON.parse(overrides[at].slice('model_catalog_json='.length)); catalog = JSON.parse(readFileSync(path, 'utf8')); } catch { pruneCatalogs(dir); return overrides; }
  const models = Array.isArray(catalog && catalog.models) ? catalog.models : undefined;
  const template = models && models.find(model => model && typeof model === 'object' && typeof model.slug === 'string');
  if (!template) { pruneCatalogs(dir); return overrides; }
  const known = new Set(models.map(model => model && model.slug));
  const runs = id => !wanted || !wanted.size || wanted.has(id);
  const added = extras.filter(extra => extra && typeof extra.id === 'string' && extra.id && !known.has(extra.id) && runs(extra.id)).map(extra => {
    const entry = { ...template, slug: extra.id, display_name: typeof extra.name === 'string' && extra.name ? extra.name : extra.id, description: '', visibility: 'list', apply_patch_tool_type: 'freeform' };
    delete entry.tool_mode;
    if (typeof extra.contextWindow === 'number' && extra.contextWindow > 0) { entry.context_window = extra.contextWindow; entry.max_context_window = extra.contextWindow; }
    return entry;
  });
  if (!added.length) { pruneCatalogs(dir); return overrides; }
  const text = JSON.stringify({ ...catalog, models: [...models, ...added] });
  const name = require('node:crypto').createHash('sha256').update(text).digest('hex').slice(0, 16) + '.json', merged = join(dir, name);
  try { require('node:fs').mkdirSync(dir, { recursive: true }); claimCatalog(dir, name); storeCatalog(merged, text); } catch { return overrides; }
  pruneCatalogs(dir, name);
  // A launch cleaning up at the same moment may have removed it before it saw this claim: write it again.
  try { if (!existsSync(merged)) storeCatalog(merged, text); } catch { return overrides; }
  return overrides.map((value, index) => index === at ? 'model_catalog_json=' + JSON.stringify(merged) : value);
}

/** The JS entry an npm `.cmd` shim runs, e.g. `"%dp0%\\node_modules\\@openai\\codex\\bin\\codex.js" %*`. */
function npmShimEntry(shim) {
  try {
    const text = readFileSync(shim, 'utf8');
    const match = /"%~?dp0%\\?([^"]+?\.(?:c|m)?js)"/i.exec(text) || /%~?dp0%\\?(\S+?\.(?:c|m)?js)/i.exec(text);
    if (!match) return undefined;
    const entry = join(dirname(shim), match[1].replace(/\\/g, '/'));
    return existsSync(entry) ? entry : undefined;
  } catch { return undefined; }
}

/** A small `exec /real/path "$@"` launcher whose target is gone (an app update moved it): executable, but every run fails. */
function brokenWrapper(file) {
  try {
    if (statSync(file).size > 4096) return false;
    const head = readFileSync(file, 'utf8');
    if (!head.startsWith('#!')) return false;
    const target = /^\s*exec\s+(?:"([^"]+)"|'([^']+)'|(\/[^\s"';]+))/m.exec(head);
    const path = target && (target[1] || target[2] || target[3]);
    return !!path && isAbsolute(path) && !existsSync(path);
  } catch { return false; }
}

/** The Codex CLI: MUSTER_CODEX_COMMAND, else the first `codex` on PATH or in a standard install location. */
function codexCommand(env = process.env) {
  if (env.MUSTER_CODEX_COMMAND) return env.MUSTER_CODEX_COMMAND;
  const home = homedir();
  const dirs = [...(env.PATH || '').split(delimiter).filter(Boolean), join(home, '.local/bin'), '/opt/homebrew/bin', '/usr/local/bin', join(home, '.npm-global/bin'), join(home, '.bun/bin')];
  if (process.platform === 'win32') {
    // Windows: a native codex.exe, or an npm shim (codex.cmd) resolved to the package's JS entry (run through Node).
    const winDirs = [...dirs, join(env.APPDATA || join(home, 'AppData/Roaming'), 'npm'), join(env.LOCALAPPDATA || join(home, 'AppData/Local'), 'Programs/codex')];
    for (const dir of winDirs) {
      const exe = join(dir, 'codex.exe');
      if (existsSync(exe)) return exe;
      const shim = join(dir, 'codex.cmd');
      if (existsSync(shim)) { const entry = npmShimEntry(shim); if (entry) return entry; }
    }
    return undefined;
  }
  const bundles = ['/Applications', join(home, 'Applications')].flatMap(root => ['ChatGPT.app', 'Codex.app'].flatMap(app => [join(root, app, 'Contents/Resources/codex-cli/bin/codex'), join(root, app, 'Contents/Resources/codex')]));
  return [...dirs.map(dir => join(dir, 'codex')), ...bundles].find(file => isAbsolute(file) && existsSync(file) && !brokenWrapper(file));
}

function route(selection) {
  const home = process.env.CODEX_HOME || join(homedir(), '.codex');
  if (selection.profile) {
    let overrides;
    try { overrides = profileOverrides(selection.profile, readFileSync(join(home, selection.profile + '.config.toml'), 'utf8')); }
    catch { throw new Error('Cannot load validated ' + selection.profile + ' configuration. Check the profile and its helper; no provider fallback was attempted.'); }
    const provider = JSON.parse(overrides.find(value => value.startsWith('model_provider=')).slice('model_provider='.length));
    const catalog = overrides.find(value => value.startsWith('model_catalog_json='));
    return { provider, overrides, ids: catalogIds(catalog ? JSON.parse(catalog.slice('model_catalog_json='.length)) : undefined) };
  }
  const overrides = providerOverrides(selection.provider, selection.catalog);
  return { provider: selection.provider, overrides, ids: catalogIds(selection.catalog) };
}

async function launch(selection, args) {
  const chosen = route(selection), { provider, ids } = chosen;
  let extras; try { extras = JSON.parse(process.env.MUSTER_CODEX_EXTRA_MODELS || '[]'); } catch { extras = []; }
  const overrides = withRouterModels(chosen.overrides, extras, join(process.env.CODEX_HOME || join(homedir(), '.codex'), 'muster-catalogs'), launchModels(args, chosen.overrides));
  if (args[0] !== 'app-server') throw new Error('Muster provider launcher only supports app-server.');
  let selectedModel;
  for (let i = 0; i < args.length - 1; i++) if (args[i] === '-c' && args[i + 1].startsWith('model=')) {
    try { selectedModel = JSON.parse(args[i + 1].slice(6)); } catch { throw new Error('Invalid selected model.'); }
    if (!modelMatches(provider, selectedModel, ids)) throw new Error('Selected model does not match the provider.');
  }
  const command = codexCommand();
  if (!command || !existsSync(command)) throw new Error('Codex CLI not found. Install it, or set MUSTER_CODEX_COMMAND to its executable.');
  // Profile identity overrides win over CLI input, while MCP and approval
  // configuration remains intact. No --profile flag: app-server rejects it.
  // Keep the original provider identity, authentication and thread ownership. A
  // local bridge only fills missing usage counters in Responses gateway streams.
  // Direct sign-in never goes through it.
  let compatibility;
  if (provider !== 'openai') {
    let values = new Map();
    try { values = parseToml(readFileSync(join(process.env.CODEX_HOME || join(homedir(), '.codex'), 'config.toml'), 'utf8')).values; } catch { /* profiles can define the entire route */ }
    for (const override of overrides) {
      const at = override.indexOf('='); values.set(override.slice(0, at), override.slice(at + 1));
    }
    const table = `model_providers.${provider}.`;
    const string = key => {
      const value = values.get(table + key);
      if (typeof value !== 'string') return undefined;
      if (/^'[^']*'$/.test(value)) return value.slice(1, -1);
      try { const parsed = JSON.parse(value); return typeof parsed === 'string' ? parsed : undefined; } catch { return undefined; }
    };
    let endpoint;
    try { endpoint = new URL(string('base_url')); } catch { /* leave unsupported configurations with the client */ }
    // A client-managed transport proxy must keep its original connection path.
    // This bridge cannot transparently reproduce every proxy/TLS configuration.
    const transportProxy = ['HTTP_PROXY', 'http_proxy', 'HTTPS_PROXY', 'https_proxy', 'ALL_PROXY', 'all_proxy'].some(name => process.env[name]);
    if (!transportProxy && string('wire_api') === 'responses' && endpoint && ['http:', 'https:'].includes(endpoint.protocol) && !endpoint.username && !endpoint.password && !endpoint.search && !endpoint.hash) {
      compatibility = await require('./responses-compat.cjs').startResponsesCompatibility(endpoint.href);
    }
  }
  const codexArgs = [...args, ...overrides.flatMap(value => ['-c', value]),
    ...(compatibility ? ['-c', `model_providers.${provider}.base_url=${JSON.stringify(compatibility.baseUrl)}`] : [])];
  // A JS entry (a resolved npm shim on Windows) runs through this Node; a native binary runs directly.
  const script = /\.(?:c|m)?js$/i.test(command);
  const child = spawn(script ? process.execPath : command, script ? [command, ...codexArgs] : codexArgs, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  // Codex's stderr is not forwarded (it can echo configuration). Only its tail is kept, so a catalog Codex rejects
  // is reported with Codex's own reason (e.g. "missing field `support_verbosity`") instead of a bare exit.
  let stderrTail = '';
  child.stderr.on('data', chunk => { stderrTail = (stderrTail + chunk.toString('utf8')).slice(-8192); });
  const pending = new Map();
  const resumes = new Map();
  const write = message => process.stdout.write(JSON.stringify(message) + '\n');
  const fail = (id, message) => write({ id, error: { code: -32000, message } });
  createInterface({ input: process.stdin }).on('line', line => {
    let message; try { message = JSON.parse(line); } catch { return; }
    if (message.method === 'thread/start' || message.method === 'thread/resume') {
      if (message.method === 'thread/resume') {
        const id = 'muster-provider-check-' + message.id;
        resumes.set(id, message);
        child.stdin.write(JSON.stringify({ id, method: 'thread/read', params: { threadId: message.params.threadId, includeTurns: false } }) + '\n');
        return;
      }
      pending.set(message.id, message.method);
      message.params = { ...message.params, modelProvider: provider, ...(selectedModel ? { model: selectedModel } : {}) };
    }
    child.stdin.write(JSON.stringify(message) + '\n');
  }).on('close', () => child.stdin.end());
  createInterface({ input: child.stdout }).on('line', line => {
    let message; try { message = JSON.parse(line); } catch { return; }
    if (resumes.has(message.id)) {
      const resume = resumes.get(message.id); resumes.delete(message.id);
      const actual = message.result?.thread?.modelProvider;
      if (message.error || actual !== provider) { fail(resume.id, 'Cannot resume: task provider is unavailable or differs from the selection. No fallback was attempted.'); return; }
      resume.params = { ...resume.params, modelProvider: provider, ...(selectedModel ? { model: selectedModel } : {}) };
      pending.set(resume.id, resume.method);
      child.stdin.write(JSON.stringify(resume) + '\n'); return;
    }
    const method = pending.get(message.id);
    if (method) {
      pending.delete(message.id);
      // Core's legacy missing-thread fallback would replay in a new thread.
      if (message.error) { fail(message.id, 'Selected provider could not open this task. No replacement task or provider fallback was attempted.'); return; }
      const actual = message.result?.modelProvider ?? message.result?.thread?.modelProvider;
      if (actual && actual !== provider) { fail(message.id, 'Provider identity mismatch while opening task.'); return; }
    }
    write(message);
  });
  child.on('error', () => { compatibility?.close(); process.stderr.write('Selected provider app-server failed to start.\n'); process.exitCode = 1; process.stdin.destroy(); });
  child.stdin.on('error', () => { process.stderr.write('Selected provider connection closed.\n'); child.kill(); });
  child.on('exit', code => {
    compatibility?.close();
    if (code) {
      const catalog = catalogFailure(stderrTail);
      process.stderr.write((catalog ? catalog + '\n' : '') + 'Selected provider app-server exited; check the profile, catalog and CLI configuration.\n');
    }
    process.exit(code ?? 1);
  });
  for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => { child.kill(signal); });
}

/** Codex's own reason for rejecting a model catalog, from its stderr; only this one line shape is ever surfaced. */
function catalogFailure(stderr) {
  const match = /failed to parse model_catalog_json path `([^`\n]{1,1024})` as JSON: ([^\n]{1,240})/.exec(stderr);
  return match ? 'Codex could not read the model catalog ' + match[1] + ': ' + match[2].replace(/[\x00-\x1f]/g, ' ') : undefined;
}

/** argv[2] names a profile (per-profile scripts); otherwise MUSTER_CODEX_PROFILE or MUSTER_CODEX_PROVIDER select the route. */
function selection(argv, env) {
  if (argv[2] && argv[2] !== 'app-server') return { selection: { profile: argv[2] }, args: argv.slice(3) };
  if (env.MUSTER_CODEX_PROFILE) return { selection: { profile: env.MUSTER_CODEX_PROFILE }, args: argv.slice(2) };
  if (env.MUSTER_CODEX_PROVIDER) return { selection: { provider: env.MUSTER_CODEX_PROVIDER, catalog: env.MUSTER_CODEX_CATALOG || undefined }, args: argv.slice(2) };
  throw new Error('No Codex route selected. Set MUSTER_CODEX_PROFILE or MUSTER_CODEX_PROVIDER.');
}

module.exports = { withRouterModels, profileOverrides, servesExecutor, providerOverrides, parseToml, codexCommand, modelMatches, catalogFailure };
if (require.main === module) {
  try { const chosen = selection(process.argv, process.env); launch(chosen.selection, chosen.args).catch(error => { process.stderr.write(error.message + '\n'); process.exitCode = 1; }); }
  catch (error) { process.stderr.write(error.message + '\n'); process.exitCode = 1; }
}

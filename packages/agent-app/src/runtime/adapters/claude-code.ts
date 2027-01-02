import {spawnOwned} from '../owned-process.ts';
import {permissionResult} from '../permission-result.ts';
import {spawn as nodeSpawn, type ChildProcess} from 'node:child_process';
import {createHash, randomUUID} from 'node:crypto';
import {existsSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {isAbsolute, join, resolve as resolvePath} from 'node:path';
import {applyPatch} from 'diff';
import {cliSpawn, jsonLines, loadImages, text} from './shared.ts';
import {killTree} from './cli-common.ts';
import {launcherSpec} from '../launcher-script.ts';
import {inlineMcpConfig} from '../remote/remote-agent.ts';
import type {AdapterRunInput, AdapterRunResult, RunnableAdapter} from './types.ts';
import {CLAUDE_CODE_ALIASES, CLAUDE_CODE_DEFAULT, claudeCodeFamilyAlias, claudeCodeModelPins} from './claude-models.ts';
import {shellAccountEnvironment} from '../git-shell-accounts.ts';

export type Spawn = (command: string, args: string[], options: {cwd: string; env: NodeJS.ProcessEnv; stdio: ['pipe', 'pipe', 'pipe']; windowsHide?: boolean; detached?: boolean}) => ChildProcess;
/** Claude Code's default and family aliases only; the versioned list comes from claude-models.ts. */
export const CLAUDE_CODE_MODELS = [CLAUDE_CODE_DEFAULT, ...CLAUDE_CODE_ALIASES];

/** read-only (and every Ask/Plan chat) → plan; workspace → acceptEdits; auto → default (every edit and command reaches Muster's
 *  Auto rules, so each one is recorded); full → bypassPermissions. */
export const claudePermissionMode = (mode: AdapterRunInput['permissionMode']) => mode === 'full' ? 'bypassPermissions' : mode === 'workspace' ? 'acceptEdits' : mode === 'auto' ? 'default' : 'plan';

/** #382: in Workspace access Claude Code asks the host (this adapter) before a tool it does not allow on its own, such as a shell
 *  command. The ask arrives as a `can_use_tool` control request on stdout and is answered on stdin through Muster's approval cards.
 *  Full access bypasses permissions and plan mode asks nothing, so neither gets the flag. */
export const claudePromptsHost = (mode: AdapterRunInput['permissionMode']) => mode === 'workspace' || mode === 'auto';

/** #427: the sub-agent tools (Task, and Agent in newer builds) are allowed in every permission mode, so a print-mode run
 *  (which cannot ask) never denies a sub-agent. A sub-agent still works under the chat's permission mode. */
export const CLAUDE_SUBAGENT_TOOLS = ['Task', 'Agent'];
function toolArgs(servers: AdapterRunInput['mcpServers'], configFile?: string): string[] {
  const names = Object.keys(servers ?? {});
  return [...(configFile ? ['--mcp-config', configFile] : []),
    '--allowedTools', ...CLAUDE_SUBAGENT_TOOLS, ...names.map(name => `mcp__${name}`)];
}

/** #653: Claude Code's host tools that run commands or change files, denied outright while the chat is sandboxed. Reads
 *  (Read, Grep, Glob, LS) stay; commands and edits go through the muster_sandbox tools. */
export const CLAUDE_SANDBOX_DENIED_TOOLS = ['Bash', 'BashOutput', 'KillShell', 'Edit', 'MultiEdit', 'Write', 'NotebookEdit'];

export function claudeArgs(input: AdapterRunInput, sessionId: string, configFile?: string): string[] {
  const alias = input.model.replace(/^claude-code\//, '');
  return ['-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
    // The turn arrives as stream-json user messages on stdin (images as content blocks); stdin stays open while the
    // turn runs so a steer can join it as another user message.
    '--input-format', 'stream-json',
    // #401: Claude Code's own predicted next prompt, emitted as a `prompt_suggestion` event after the turn's result.
    ...(input.onSuggestion ? ['--prompt-suggestions', 'true'] : []),
    // Muster's own tool servers (in-app browser, terminal, mailbox…): loaded alongside the user's, and allowed, since
    // they are first-party and each enforces its own lease and scope. Both flags are variadic, so a flag follows them.
    ...toolArgs(input.mcpServers, configFile),
    // Variadic too, so a flag follows it. A deny rule wins over every permission mode and allow rule.
    ...(input.sandboxed ? ['--disallowedTools', ...CLAUDE_SANDBOX_DENIED_TOOLS] : []),
    '--permission-mode', claudePermissionMode(input.sandboxed ? 'read-only' : input.permissionMode),
    // A sandboxed chat runs in plan mode, which asks nothing, so only an unsandboxed Workspace chat prompts the host.
    ...(claudePromptsHost(input.sandboxed ? 'read-only' : input.permissionMode) ? ['--permission-prompt-tool=stdio'] : []),
    ...(alias && alias !== 'default' ? ['--model', alias] : []),
    ...(input.reasoningEffort ? ['--effort', input.reasoningEffort] : []),
    ...(input.resumeThreadId ? ['--resume', input.resumeThreadId] : ['--session-id', sessionId]),
    // #729: a `/command` turn asks Claude Code to echo what it expanded, which the transcript shows as the command's run.
    ...(input.prompt?.startsWith('/') ? ['--replay-user-messages'] : []),
    ...(input.instructions ? ['--append-system-prompt', input.instructions] : [])];
}

/**
 * Patch for a tool_use before it runs. A new file's position is known (line 1 of an empty file);
 * an edit's is not until Claude Code reports its structuredPatch, so the header carries no
 * positions and the transcript leaves the gutter blank instead of inventing line 1.
 */
const quoteDiff = (before: string, after: string) => {
  const lines = (text: string) => { const out = text.split('\n'); if (out.length > 1 && out.at(-1) === '') out.pop(); return out; };
  const removed = before ? lines(before) : [], added = after ? lines(after) : [];
  const header = removed.length ? '@@ @@' : `@@ -0,0 +1,${added.length} @@`;
  return [header, ...removed.map(line => `-${line}`), ...added.map(line => `+${line}`)].join('\n');
};
/** Claude Code's own record of an applied edit: real hunks with line numbers and context. */
export function claudeResultPatch(result: unknown): string | undefined {
  if (!result || typeof result !== 'object') return undefined;
  const value = result as Record<string, unknown>;
  const hunks = Array.isArray(value.structuredPatch) ? value.structuredPatch.filter((hunk): hunk is Record<string, unknown> => !!hunk && typeof hunk === 'object') : [];
  const patch = hunks.flatMap(hunk => {
    const lines = Array.isArray(hunk.lines) ? hunk.lines.filter((line): line is string => typeof line === 'string') : [];
    const n = (key: string) => typeof hunk[key] === 'number' ? hunk[key] as number : undefined;
    const oldStart = n('oldStart'), oldLines = n('oldLines'), newStart = n('newStart'), newLines = n('newLines');
    return oldStart === undefined || newStart === undefined ? [] : [`@@ -${oldStart},${oldLines ?? 0} +${newStart},${newLines ?? 0} @@`, ...lines];
  }).join('\n');
  if (patch) return patch;
  // A created file: structuredPatch is empty and the content is the whole file.
  if (value.type === 'create' && typeof value.content === 'string') {
    const lines = value.content.split('\n'); if (lines.at(-1) === '') lines.pop();
    return lines.length ? [`@@ -0,0 +1,${lines.length} @@`, ...lines.map(line => `+${line}`)].join('\n') : undefined;
  }
  return undefined;
}
/** #1367: an edit's before and after texts are kept on its item up to the inline diff's file limit, so a card of an old
 *  edit draws from them and not from the file as it is today. */
const EDIT_TEXT_LIMIT = 512 * 1024;
/** #1367: what a Claude Code edit result says happened to the file: a Write reports `type` (create or update); any result
 *  that carries the file as it was (`originalFile`) edited a file that existed. Undefined when it does not say. */
export function claudeResultKind(value: unknown): 'add' | 'update' | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const result = value as Record<string, unknown>;
  if (result.type === 'create') return 'add';
  if (result.type === 'update' || typeof result.originalFile === 'string') return 'update';
  return undefined;
}
/** #1367: the file before and after the edit, from the result itself (never read from disk), when it fits. */
export function claudeResultTexts(value: unknown): {before: string; after: string} | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const result = value as Record<string, unknown>;
  const before = result.type === 'create' ? '' : typeof result.originalFile === 'string' ? result.originalFile : undefined;
  if (before === undefined) return undefined;
  const hunks = Array.isArray(result.structuredPatch) ? result.structuredPatch : [];
  const applied = (result.type === 'create' || result.type === 'update') && typeof result.content === 'string' ? result.content
    : hunks.length ? applyPatch(before, {hunks} as never) : undefined;
  const after = typeof applied === 'string' ? applied : undefined;
  return after !== undefined && before.length <= EDIT_TEXT_LIMIT && after.length <= EDIT_TEXT_LIMIT ? {before, after} : undefined;
}
/** A Claude Code tool_use block as the Codex item shape the timeline already renders. `existed`: a Write's file was already
 *  there when the tool was called (#1367), so until its result says otherwise the card reads as an edit. */
export function claudeToolItem(id: string, name: string, args: Record<string, unknown>, cwd: string, childThreadId?: string, existed = false): Record<string, unknown> {
  const path = text(args.file_path) || text(args.notebook_path) || text(args.path);
  switch (name) {
    case 'Bash': return {id, type: 'commandExecution', command: text(args.command), cwd, ...(text(args.description) ? {title: text(args.description)} : {})};
    case 'Read': return {id, type: 'fileRead', path, name: path};
    case 'Grep': return {id, type: 'commandExecution', command: `grep ${text(args.pattern)}`, cwd, commandActions: [{type: 'search', query: text(args.pattern), path}]};
    case 'Glob': return {id, type: 'commandExecution', command: `glob ${text(args.pattern)}`, cwd, commandActions: [{type: 'search', query: text(args.pattern), path}]};
    case 'LS': return {id, type: 'commandExecution', command: `ls ${path}`, cwd, commandActions: [{type: 'listFiles', path}]};
    case 'Write': return {id, type: 'fileChange', changes: [{path, kind: existed ? 'update' : 'add', diff: quoteDiff('', text(args.content))}]};
    case 'Edit': return {id, type: 'fileChange', changes: [{path, kind: 'update', diff: quoteDiff(text(args.old_string), text(args.new_string))}]};
    case 'MultiEdit': return {id, type: 'fileChange', changes: [{path, kind: 'update', diff: (Array.isArray(args.edits) ? args.edits : []).slice(0, 64).map(edit => quoteDiff(text((edit as Record<string, unknown>)?.old_string), text((edit as Record<string, unknown>)?.new_string))).join('\n')}]};
    case 'NotebookEdit': return {id, type: 'fileChange', changes: [{path, kind: 'update', diff: quoteDiff('', text(args.new_source))}]};
    case 'WebSearch': return {id, type: 'webSearch', query: text(args.query)};
    case 'TodoWrite': return {id, type: 'todoList', items: (Array.isArray(args.todos) ? args.todos : []).slice(0, 100).map(todo => ({text: text((todo as Record<string, unknown>)?.content), status: text((todo as Record<string, unknown>)?.status)}))};
    case 'Task': case 'Agent': {
      const role = text(args.subagent_type) || 'agent', prompt = text(args.prompt) || text(args.description), title = text(args.description);
      return {id, type: 'collabAgentToolCall', tool: 'spawnAgent', prompt, ...(args.run_in_background === true ? {background: true} : {}),
        // The child thread is `<session>:<Task tool_use id>`: its own events carry that id as parent_tool_use_id.
        ...(childThreadId ? {receiverThreadIds: [childThreadId], receiverAgents: [{threadId: childThreadId, ...(title ? {name: title.slice(0, 80)} : {}), role, prompt, ...(text(args.model) ? {model: text(args.model)} : {})}]}
          : {receiverAgents: [{name: role}]})};
    }
  }
  const mcp = /^mcp__(.+?)__(.+)$/.exec(name);
  if (mcp) return {id, type: 'mcpToolCall', server: mcp[1], tool: mcp[2], arguments: args};
  return {id, type: 'dynamicToolCall', tool: name, name, arguments: args};
}
const resultText = (content: unknown): string => typeof content === 'string' ? content : Array.isArray(content) ? content.map(part => part && typeof part === 'object' && (part as {type?: unknown}).type === 'text' ? text((part as {text?: unknown}).text) : '').filter(Boolean).join('\n') : '';

/** How a Claude Code task_notification / task_updated status reads as a child state (killed is a stop, not a failure). */
export const claudeTaskState = (status: unknown): 'completed' | 'failed' | 'interrupted' | undefined =>
  status === 'completed' ? 'completed' : status === 'failed' || status === 'error' ? 'failed' : status === 'killed' || status === 'stopped' || status === 'cancelled' ? 'interrupted' : undefined;
/** The subagent's own final report without the harness's hand-back frame around it. */
const handBack = (content: string): string => { const at = content.indexOf('The report follows:\n'); return (at < 0 ? content : content.slice(at + 20)).replace(/^ {2}/gm, '').replace(/\nagentId: [\s\S]*$/, '').trim(); };

/** #729: a Claude Code skill or command ran; `name` is without its slash. */
export const CLAUDE_COMMAND_EVENT = 'muster/claudeCommand';
/** The replayed message Claude Code expanded as a command: `<command-name>/bar</command-name>` with its `<command-args>`. */
export function claudeCommandRun(event: Record<string, unknown>): {name: string; args: string} | null {
  const message = event.message && typeof event.message === 'object' ? (event.message as {content?: unknown}).content : undefined;
  const body = typeof message === 'string' ? message : resultText(message);
  const name = /<command-name>\/?([^<\s]{1,200})<\/command-name>/.exec(body)?.[1];
  if (!name) return null;
  const args = /<command-args>([\s\S]*?)<\/command-args>/.exec(body)?.[1] ?? '';
  return {name, args: args.slice(0, 32768)};
}
/** The turn's stdin: the plain prompt, or with images one stream-json user message whose
 *  image content blocks carry the attachment bytes (the model sees them directly). */
export const claudeUserMessage = (text: string): string => JSON.stringify({type: 'user', message: {role: 'user', content: [{type: 'text', text}]}}) + '\n';
/** A steer is written as another user message. Said bare, the model often answers just it and ends the turn with the
 *  original task half done: frame it as a correction to fold in, then keep working. */
export const claudeSteerText = (text: string): string =>
  `[The user sent this while you were working. Take it into account and continue the current task; do not stop after acknowledging it. If it changes the task, adjust and keep going until the task is done.]\n\n${text}`;
export function claudeStdin(input: Pick<AdapterRunInput, 'prompt' | 'images'>): string {
  if (!input.images?.length) return claudeUserMessage(input.prompt);
  const images = loadImages(input.images);
  const skipped = input.images.length - images.length;
  const content = [...images.map(image => ({type: 'image', source: {type: 'base64', media_type: image.mediaType, data: image.data}})),
    {type: 'text', text: skipped ? `${input.prompt}\n\n(${skipped} attached image${skipped === 1 ? ' was' : 's were'} too large or unsupported and not included.)` : input.prompt}];
  return JSON.stringify({type: 'user', message: {role: 'user', content}}) + '\n';
}

/** #1362: Claude Code waits for every MCP server before a turn's first request, up to 30 s for one that never answers.
 *  Muster caps that wait: long enough for Muster's own servers (they answer in well under a second), short enough that a
 *  dead server cannot hold a first turn past a few seconds. Measured with Claude Code 2.1.358 and a stdio server that never
 *  answers `initialize`: the first turn's `system/init` came at 30.2 s without a cap and at 0.3-5.4 s with one; a server
 *  still starting at the cap is reported `pending` and keeps connecting in the background. */
export const CLAUDE_MCP_STARTUP_WAIT_MS = 5000;
/** #1362: the cap once a server has already timed out in this app session: later starts do not wait for it again. */
export const CLAUDE_MCP_KNOWN_SLOW_WAIT_MS = 1000;
/** #1362: how long one server may take to connect at all, the same 10 s Codex gets (`startup_timeout_sec`, domains/mcp.ts). */
export const CLAUDE_MCP_CONNECT_TIMEOUT_MS = 10_000;
/** #1362: MCP servers that were still pending (or had failed) when Claude Code started a turn, per Claude config folder, for
 *  the life of the app. A server that later reports `connected` is forgotten. */
const slowMcpServers = new Map<string, Set<string>>();
const mcpConfigKey = (env: NodeJS.ProcessEnv) => env.CLAUDE_CONFIG_DIR ?? '';
/** Forgets every remembered slow server (used by tests). */
export function forgetClaudeMcpTimeouts(): void { slowMcpServers.clear(); }
/** The MCP waits for the next start of Claude Code with this environment. A wait the user set (in their env) stays theirs. */
export function claudeMcpStartupEnv(env: NodeJS.ProcessEnv): Record<string, string> {
  const slow = (slowMcpServers.get(mcpConfigKey(env))?.size ?? 0) > 0;
  const waits: Record<string, string> = {CLAUDE_CODE_MCP_STARTUP_WAIT_MS: String(slow ? CLAUDE_MCP_KNOWN_SLOW_WAIT_MS : CLAUDE_MCP_STARTUP_WAIT_MS), MCP_TIMEOUT: String(CLAUDE_MCP_CONNECT_TIMEOUT_MS)};
  return Object.fromEntries(Object.entries(waits).filter(([name]) => env[name] === undefined));
}
/** Records what a `system/init` says about each MCP server: pending or failed ones are remembered (and logged once), connected ones forgotten. */
export function observeClaudeMcpStatus(env: NodeJS.ProcessEnv, servers: unknown): void {
  if (!Array.isArray(servers)) return;
  const key = mcpConfigKey(env);
  const slow = slowMcpServers.get(key) ?? new Set<string>();
  for (const server of servers.slice(0, 256)) {
    if (!server || typeof server !== 'object') continue;
    const {name, status} = server as {name?: unknown; status?: unknown};
    if (typeof name !== 'string' || !name) continue;
    if ((status === 'pending' || status === 'failed') && !slow.has(name) && slow.size < 256) {
      slow.add(name);
      console.warn(`[claude-code] MCP server ${JSON.stringify(name.slice(0, 64))} was ${status} at start-up; later Claude Code starts in this session wait at most ${CLAUDE_MCP_KNOWN_SLOW_WAIT_MS} ms for MCP servers.`);
    } else if (status === 'connected') slow.delete(name);
  }
  if (slow.size) slowMcpServers.set(key, slow); else slowMcpServers.delete(key);
}

/** Headless Claude Code (`claude -p --output-format stream-json`) in the chat folder. */
const STEER_GRACE_MS = 2500;
/** #401: how long a settled turn's process may stay to deliver its suggestion before it is ended. */
export const SUGGESTION_WAIT_MS = 20_000;
/** #401: processes of settled turns still making their suggestion, by session. The next turn of that session ends its own. */
const lingering = new Map<string, ChildProcess>();
/** #839: the turn ended and its session closed, but a background command keeps Claude Code running. */
export const CLAUDE_BACKGROUND_REFUSAL = 'Claude Code finished this turn and is waiting for a background command, so it can’t take a message until that ends.';

/** #1362: a started Claude Code process, whichever turn is listening to it now. Its output, errors and exit go to `on`,
 *  which each turn replaces with its own handlers, so one process can serve several turns. */
interface ClaudeProcess {
  child: ChildProcess; sessionId: string; key: string | undefined; configDir: string | undefined; idle?: ReturnType<typeof setTimeout>;
  on: {event(event: Record<string, unknown>): void; stderr(chunk: string): void; error(error: Error): void; exit(): void; close(code: number | null): void};
}
/** #1362: how long a kept Claude Code process may wait for the chat's next turn, and how many are kept at once (the oldest goes first). */
export const CLAUDE_WARM_IDLE_MS = 10 * 60_000, CLAUDE_WARM_MAX = 4;
/** #1362: Claude Code processes kept between turns, by session. Startup (MCP servers, settings, plugins) is paid once per chat. */
const warm = new Map<string, ClaudeProcess>();
const idle = (): ClaudeProcess['on'] => ({event() {}, stderr() {}, error() {}, exit() {}, close() {}});
const cleanDir = (dir: string | undefined) => { if (dir) { try { rmSync(dir, {recursive: true, force: true}); } catch { /* best effort after process exit */ } } };
function dropWarm(proc: ClaudeProcess): void {
  if (warm.get(proc.sessionId) === proc) warm.delete(proc.sessionId);
  clearTimeout(proc.idle); killTree(proc.child, 'SIGTERM');
}
/** Ends every kept Claude Code process (used by tests). A kept process also exits on its own when Muster quits, since its input closes. */
export function closeWarmClaudeProcesses(): void { for (const proc of [...warm.values()]) dropWarm(proc); }
function attachClaude(child: ChildProcess, sessionId: string, key: string | undefined, configDir: string | undefined): ClaudeProcess {
  const proc: ClaudeProcess = {child, sessionId, key, configDir, on: idle()};
  child.stderr?.setEncoding('utf8');
  child.stderr?.on('data', (chunk: string) => proc.on.stderr(chunk));
  if (child.stdout) jsonLines(child.stdout, event => proc.on.event(event));
  child.on('error', error => proc.on.error(error));
  child.on('exit', () => proc.on.exit());
  child.on('close', code => {
    if (warm.get(sessionId) === proc) { warm.delete(sessionId); clearTimeout(proc.idle); }
    cleanDir(configDir); proc.on.close(code);
  });
  child.stdin?.on('error', () => {});
  return proc;
}
/** #1362: what a kept process was started with. A turn reuses it only when this matches: a different model, effort,
 *  permission mode, sandbox, instructions, tool servers, folder or environment needs a new start (which resumes the session). */
function warmKey(binary: string, input: AdapterRunInput, env: NodeJS.ProcessEnv): string {
  const {ANTHROPIC_API_KEY: _key, ...rest} = env;
  const args = claudeArgs({...input, resumeThreadId: undefined}, 'session', Object.keys(input.mcpServers ?? {}).length ? 'mcp-config' : undefined);
  return createHash('sha256').update(JSON.stringify([binary, input.cwd, args, input.mcpServers ?? {}, Object.entries(rest).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)])).digest('hex');
}

export function claudeCodeAdapter(options: {binary: string; env?: NodeJS.ProcessEnv; spawn?: Spawn; killGraceMs?: number; steerGraceMs?: number; keepWarm?: boolean}): RunnableAdapter {
  const spawn = options.spawn ?? (nodeSpawn as unknown as Spawn);
  return {kind: 'cli', run(input) {
    return new Promise<AdapterRunResult>(resolve => {
      const sessionId = input.resumeThreadId ?? randomUUID(), turnId = randomUUID();
      // Two processes must never write one session: a suggestion still being made for the last turn gives way.
      const earlier = lingering.get(sessionId);
      if (earlier) { lingering.delete(sessionId); killTree(earlier, 'SIGTERM'); }
      // The subscription row must run on the Claude sign-in; an API key in the host env
      // would silently switch billing. That key has its own Anthropic API row.
      const base = {...(options.env ?? process.env), ...(input.remote ? {} : shellAccountEnvironment(options.env ?? process.env)), ...(input.env ?? {})};
      // #1362: a chosen model id also runs every sub-agent and side query; a pin already set (the router lane's, the user's) stays.
      const chosen = input.model.replace(/^claude-code\//, '');
      const pins = claudeCodeFamilyAlias(chosen) ? {} : Object.fromEntries(Object.entries(claudeCodeModelPins(chosen)).filter(([name]) => base[name] === undefined));
      const env: NodeJS.ProcessEnv = {...base, ...pins, ...claudeMcpStartupEnv(base)}; delete env.ANTHROPIC_API_KEY;
      // #1362: a later turn of the chat streams into the process its last turn left running, when nothing it was started
      // with has changed. Otherwise (or when it has exited) the process goes and a new one resumes the session.
      const key = options.keepWarm && !input.remote ? warmKey(options.binary, input, base) : undefined;
      const kept = warm.get(sessionId);
      let proc: ClaudeProcess | undefined;
      if (kept) {
        warm.delete(sessionId); clearTimeout(kept.idle);
        const alive = kept.child.exitCode === null && kept.child.signalCode === null && kept.child.stdin?.writable === true;
        if (input.resumeThreadId && key && kept.key === key && alive) proc = kept; else killTree(kept.child, 'SIGTERM');
      }
      let configDir: string | undefined;
      /** The turn settled but its process stays for the next turn (#1362); it then owns the MCP config. */
      let parked = false;
      const cleanConfig = () => { if (!parked) cleanDir(configDir); };
      if (!proc) try {
        // The config contains MCP environment secrets and per-chat tokens. Only its path belongs in argv.
        let configFile: string | undefined;
        // #147: on an SSH host the servers are the relay, given inline (no secret in them; see inlineMcpConfig).
        if (input.remote && Object.keys(input.mcpServers ?? {}).length) configFile = inlineMcpConfig(input.mcpServers!);
        else if (Object.keys(input.mcpServers ?? {}).length) {
          configDir = mkdtempSync(join(tmpdir(), 'muster-mcp-'));
          configFile = join(configDir, 'config.json');
          const mcpServers = Object.fromEntries(Object.entries(input.mcpServers ?? {}).map(([name, spec]) => [name, spec.args ? spec : {...spec, ...launcherSpec(spec.command)}]));
          writeFileSync(configFile, JSON.stringify({mcpServers}), {mode: 0o600});
        }
        const launch = cliSpawn(input.remote?.command ?? options.binary, claudeArgs(input, sessionId, configFile), env);
        proc = attachClaude(spawnOwned(launch.command, launch.args, {cwd: input.cwd, env: launch.env, stdio: ['pipe', 'pipe', 'pipe']}, spawn), sessionId, key, configDir);
      }
      catch (error) { cleanConfig(); resolve({status: 'failed', finalMessage: '', dispatchState: 'not-dispatched', errorMessage: `Claude Code could not start: ${error instanceof Error ? error.message : String(error)}`}); return; }
      const claude = proc!, child = claude.child;
      claude.on = idle();
      let parentText = false;
      let accepted = false, settled = false, final: {ok: boolean; text: string} | undefined, stderr = '', streamedText = false;
      /** #401: the turn settled at its result; the process stays (bounded) only to deliver its suggestion. */
      let lingerTimer: ReturnType<typeof setTimeout> | undefined, suggested = false;
      // `pending` counts results still owed. The CLI folds a message that arrives mid-turn into that turn, so several
      // steers can share ONE result: after a result, stdin stays open for a short grace while steers are unanswered.
      let pending = 1, inputClosed = false, unanswered = 0, grace: ReturnType<typeof setTimeout> | undefined;
      const graceMs = options.steerGraceMs ?? STEER_GRACE_MS;
      const closeInput = () => { if (inputClosed) return; inputClosed = true; try { child.stdin?.end(); } catch { /* already closed */ } };
      // Token usage (#94). Claude Code repeats an API message's usage on each of its content blocks' `assistant` events,
      // with the output count as of message_start; the final count arrives on that message's `message_delta` stream event,
      // and each `result` carries the totals of its own turn (per result, not per process). So each parent API message is
      // reported once, when its usage is final (message_delta) or its tool results, the next message, the result or the
      // exit end it, and a result only adds what its turn's messages under-reported. Cache reads are cached input; cache
      // writes are input. Counts the CLI did not report stay unknown; a message without its final count is flagged `partial`.
      type Tokens = {input?: number; cached?: number; cacheWrite?: number; output?: number};
      const count = (value: unknown): number | undefined => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;
      const tokensOf = (raw: unknown): Tokens | null => {
        if (!raw || typeof raw !== 'object') return null;
        const usage = raw as Record<string, unknown>, fresh = count(usage.input_tokens), output = count(usage.output_tokens);
        const read = count(usage.cache_read_input_tokens) ?? 0, written = count(usage.cache_creation_input_tokens) ?? 0;
        const tokens: Tokens = {...(fresh !== undefined ? {input: fresh + read + written, cached: read, cacheWrite: written} : {}), ...(output !== undefined ? {output} : {})};
        return tokens.input === undefined && tokens.output === undefined ? null : tokens;
      };
      const fields = ['input', 'cached', 'cacheWrite', 'output'] as const;
      let openMessage: {id: string; tokens: Tokens; final: boolean} | undefined, streamId: string | undefined;
      /** Messages already reported this turn: a late event for one adds nothing (the result reconciles). */
      const reportedIds = new Set<string>();
      let turnTokens = {input: 0, cached: 0, cacheWrite: 0, output: 0};
      const emitUsage = (tokens: Tokens, flags: {partial?: true; reconciliation?: true}) => {
        if (!fields.some(key => (tokens[key] ?? 0) > 0)) return;
        for (const key of fields) turnTokens[key] += tokens[key] ?? 0;
        const last = {...(tokens.input !== undefined ? {inputTokens: tokens.input, cachedInputTokens: tokens.cached ?? 0, ...(tokens.cacheWrite ? {cacheWriteTokens: tokens.cacheWrite} : {})} : {}), ...(tokens.output !== undefined ? {outputTokens: tokens.output} : {})};
        // A reconciliation is spend, not one request's context, so the context meter ignores it.
        input.onEvent('thread/tokenUsage/updated', {threadId: sessionId, turnId, tokenUsage: {last, ...flags}});
      };
      const flushUsage = () => { if (!openMessage) return; const done = openMessage; openMessage = undefined; if (done.id) reportedIds.add(done.id); emitUsage(done.tokens, done.final ? {} : {partial: true}); };
      const observeUsage = (id: string | undefined, raw: unknown, final = false) => {
        if (id && reportedIds.has(id)) return;
        const tokens = tokensOf(raw);
        if (openMessage && id !== undefined && openMessage.id !== id) flushUsage();
        if (!tokens) { if (final) flushUsage(); return; }
        if (!openMessage) openMessage = {id: id ?? '', tokens: {}, final: false};
        // Counts only grow within a message; later events carry the same input and a larger output.
        for (const key of fields) if (tokens[key] !== undefined) openMessage.tokens[key] = Math.max(openMessage.tokens[key] ?? 0, tokens[key]);
        if (final) { openMessage.final = true; flushUsage(); }
      };
      const settleTurnUsage = (raw: unknown) => {
        flushUsage();
        const totals = tokensOf(raw), reported = turnTokens;
        if (totals) {
          const shortfall: Tokens = {};
          for (const key of fields) if (totals[key] !== undefined) shortfall[key] = Math.max(0, totals[key] - reported[key]);
          emitUsage(shortfall, {reconciliation: true});
        }
        turnTokens = {input: 0, cached: 0, cacheWrite: 0, output: 0}; reportedIds.clear(); streamId = undefined;
      };
      const tools = new Map<string, Record<string, unknown>>();
      // Task/Agent children run inside the CLI. Each is a child thread `<session>:<tool_use id>`; its events carry that
      // tool_use id as parent_tool_use_id. A background child outlives the tool_result that launched it.
      type AgentRun = {childId: string; base: Record<string, unknown>; background: boolean; state: 'running' | 'completed' | 'failed' | 'interrupted'; message?: string; launched: boolean; startedAt: number; endedAt?: number};
      const agents = new Map<string, AgentRun>(), taskTools = new Map<string, string>(), toolThreads = new Map<string, string>();
      // #839: the CLI lists its background tasks (shells and agents) in `background_tasks_changed`. While any is listed the
      // session stays open, so a message sent after the turn's result still reaches it (a new turn on the same session).
      const backgroundTasks = new Set<string>();
      /** A background shell was started; a CLI that does not list its tasks cannot take messages once stdin closed. */
      let backgroundShell = false;
      const backgroundRunning = () => backgroundTasks.size > 0 || [...agents.values()].some(run => run.background && run.state === 'running');
      // Stop (the abort signal) is what ends a background child that never reports back: there is no time limit, since a
      // long-running child is legitimate and a cut-off marked live work as interrupted.
      // A task notification can be followed by an empty list and a new parent init.
      // Empty means the workers drained, not that the parent has stopped reading.
      const maybeClose = (draining = false) => {
        if (pending > 0 || grace || backgroundRunning()) return;
        if (draining && !settled && !inputClosed && !input.signal.aborted) {
          grace = setTimeout(() => { grace = undefined; maybeClose(); }, graceMs);
          return;
        }
        if (key && final?.ok && !settled && !inputClosed && !input.signal.aborted && !backgroundShell) park(final.text);
        else closeInput();
      };
      /** #1362: the turn is over at its result, and the process waits for the chat's next turn instead of exiting. Between
       *  turns it may still deliver this turn's suggestion (#401); any other work of its own means it is no longer where
       *  the next turn expects it, and it goes (that turn then resumes the session in a new process). */
      const park = (finalText: string) => {
        parked = true;
        let offered = suggested;
        claude.on = {...idle(), event(event) {
          if (event.type === 'prompt_suggestion') {
            const suggestion = text(event.suggestion).trim();
            if (suggestion && !offered && input.onSuggestion) { offered = true; input.onSuggestion(suggestion); }
            return;
          }
          if (!event.parent_tool_use_id && (event.type === 'assistant' || event.type === 'stream_event' || event.type === 'result' || (event.type === 'system' && event.subtype === 'init'))) dropWarm(claude);
        }};
        warm.set(sessionId, claude);
        claude.idle = setTimeout(() => dropWarm(claude), CLAUDE_WARM_IDLE_MS); claude.idle.unref?.();
        for (const oldest of warm.values()) { if (warm.size <= CLAUDE_WARM_MAX) break; dropWarm(oldest); }
        finish({status: 'completed', finalMessage: finalText, dispatchState: 'dispatched', threadId: sessionId, turnId});
      };
      const emitAgent = (run: AgentRun) => input.onEvent(run.launched ? 'item/completed' : 'item/started', {threadId: sessionId, turnId, item: {...run.base, ...(run.background ? {background: true} : {}),
        agentsStates: {[run.childId]: {status: run.state, startedAt: new Date(run.startedAt).toISOString(), ...(run.endedAt ? {endedAt: new Date(run.endedAt).toISOString()} : {}), ...(run.message ? {message: run.message} : {})}},
        ...(run.launched ? {status: run.state === 'running' ? 'completed' : run.state} : {})}});
      // The CLI's own clock: duration_ms from the notification, else the task_updated end_time, else now.
      const endTime = (run: AgentRun, durationMs?: unknown, endMs?: unknown): number =>
        typeof durationMs === 'number' && durationMs >= 0 ? run.startedAt + durationMs : typeof endMs === 'number' && endMs >= run.startedAt ? endMs : Date.now();
      const settle = (toolUseId: string, state: AgentRun['state'], message?: string) => {
        const run = agents.get(toolUseId); if (!run || run.state !== 'running') return;
        run.state = state; run.endedAt ??= endTime(run); if (message) run.message = message.slice(0, 32768);
        if (run.launched) { emitAgent(run); agents.delete(toolUseId); maybeClose(true); }
      };
      const accept = () => { if (!accepted) { accepted = true; input.onThreadReady(sessionId); input.onTurnAccepted({threadId: sessionId, turnId}); } };
      const threadFor = (parent: unknown) => typeof parent === 'string' && parent ? `${sessionId}:${parent}` : sessionId;
      const finish = (result: AdapterRunResult) => { if (settled) return; settled = true; input.signal.removeEventListener('abort', abort); clearTimeout(killer); clearTimeout(grace); cleanConfig(); resolve(result); };
      let killer: ReturnType<typeof setTimeout> | undefined;
      // SIGINT lets the CLI stop its own work; then the whole process group goes, so a tool command it started (which still
      // holds stdout) cannot keep the run open after Stop.
      const abort = () => { killTree(child, 'SIGINT'); killer = setTimeout(() => killTree(child, 'SIGKILL'), options.killGraceMs ?? 3000); };
      claude.on.exit = () => { if (input.signal.aborted) killTree(child, 'SIGKILL'); };
      // #382: Claude Code asks before a tool it will not run on its own (`--permission-prompt-tool=stdio`). The ask goes through the
      // same Project rules, user-process guard and approval cards as every other route, and the answer returns on stdin.
      const reply = (requestId: string, body: Record<string, unknown>) => {
        if (inputClosed || settled) return;
        try { child.stdin?.write(JSON.stringify({type: 'control_response', response: {request_id: requestId, ...body}}) + '\n'); } catch { /* the process is gone */ }
      };
      const permissionAsk = (name: string, args: Record<string, unknown>, toolUseId: string): [string, Record<string, unknown>] => {
        const path = text(args.file_path) || text(args.notebook_path) || text(args.path);
        if (name === 'Bash') return ['item/commandExecution/requestApproval', {command: text(args.command), cwd: input.cwd, itemId: toolUseId}];
        if (name === 'Write' || name === 'Edit' || name === 'MultiEdit' || name === 'NotebookEdit') return ['item/fileChange/requestApproval', {changes: [{path, kind: name === 'Write' ? 'add' : 'update'}], itemId: toolUseId}];
        const mcp = /^mcp__(.+?)__(.+)$/.exec(name);
        return ['item/mcpToolCall/requestApproval', {server: mcp ? mcp[1] : 'Claude Code', tool: mcp ? mcp[2] : name, arguments: args, itemId: toolUseId}];
      };
      const askPermission = async (event: Record<string, unknown>) => {
        const requestId = text(event.request_id), request = (event.request ?? {}) as Record<string, unknown>;
        if (request.subtype !== 'can_use_tool') { reply(requestId, {subtype: 'error', error: `Muster does not handle ${text(request.subtype) || 'this'} request.`}); return; }
        const args = request.input && typeof request.input === 'object' ? request.input as Record<string, unknown> : {};
        const [method, params] = permissionAsk(text(request.tool_name), args, text(request.tool_use_id));
        const allowed = permissionResult(await Promise.resolve().then(() => input.authorize?.(method, params)).catch(() => undefined)) === 'allow';
        reply(requestId, {subtype: 'success', response: allowed ? {behavior: 'allow', updatedInput: args} : {behavior: 'deny', message: 'The user declined this in Muster.'}});
      };
      if (input.signal.aborted) abort(); else input.signal.addEventListener('abort', abort, {once: true});
      claude.on.stderr = chunk => { stderr = (stderr + chunk).slice(-4096); };
      claude.on.event = event => {
        const type = event.type;
        // #401: it follows the result it belongs to. Only the last result's suggestion counts (a steer starts another turn).
        if (type === 'prompt_suggestion') {
          const suggestion = text(event.suggestion).trim();
          if (suggestion && !suggested && pending === 0 && !grace && !input.signal.aborted && input.onSuggestion) { suggested = true; input.onSuggestion(suggestion); }
          // The process exits on its own once it has written this; the bounded wait still ends one that does not.
          return;
        }
        if (settled) return;
        // The CLI can re-enter the same session without a user write. The next
        // result belongs to that parent phase. Child traffic must not extend it.
        if (!event.parent_tool_use_id && ((type === 'system' && event.subtype === 'init') ||
            type === 'assistant' || type === 'stream_event' || (type === 'user' && event.isReplay !== true))) {
          if (grace) { clearTimeout(grace); grace = undefined; }
          // A new parent phase may use complete blocks even when the previous phase
          // used deltas. Its exit must never inherit an earlier successful result.
          if (final || (parentText && type === 'system' && event.subtype === 'init')) {
            input.onEvent('muster/steerBoundary', {threadId: sessionId, turnId});
            streamedText = parentText = false;
            final = undefined;
          }
          if (!pending) pending = 1;
        }
        if (type === 'system' && event.subtype === 'init') { if (!event.parent_tool_use_id) observeClaudeMcpStatus(env, event.mcp_servers); accept(); return; }
        accept();
        if (type === 'control_request') { void askPermission(event); return; }
        // #729: Claude Code echoes the message it expanded as a command; nothing else in a replay is new.
        if (type === 'user' && event.isReplay === true) { const command = claudeCommandRun(event); if (command) input.onEvent(CLAUDE_COMMAND_EVENT, command); return; }
        if (type === 'system' && (event.subtype === 'task_started' || event.subtype === 'task_notification')) {
          const toolUseId = text(event.tool_use_id) || taskTools.get(text(event.task_id)) || '', run = agents.get(toolUseId);
          if (event.subtype === 'task_started') {
            if (!run) return;
            taskTools.set(text(event.task_id), toolUseId);
            if (event.is_backgrounded === true) run.background = true;
            emitAgent(run);
          } else {
            if (run) run.endedAt = endTime(run, (event.usage as {duration_ms?: unknown} | undefined)?.duration_ms, run.endedAt);
            settle(toolUseId, claudeTaskState(event.status) ?? 'completed', text(event.summary));
          }
          // task_updated patches precede the notification that carries the summary, which is what settles a child.
          return;
        }
        if (type === 'system' && event.subtype === 'background_tasks_changed') {
          const hadTasks = backgroundTasks.size > 0;
          backgroundTasks.clear();
          for (const task of Array.isArray(event.tasks) ? event.tasks.slice(0, 256) : []) {
            const id = task && typeof task === 'object' ? text((task as {task_id?: unknown}).task_id) : '';
            if (id) backgroundTasks.add(id);
          }
          maybeClose(hadTasks);
          return;
        }
        if (type === 'system' && event.subtype === 'task_updated') {
          const run = agents.get(taskTools.get(text(event.task_id)) ?? ''), end = (event.patch as {end_time?: unknown} | undefined)?.end_time;
          if (run && typeof end === 'number' && end >= run.startedAt) run.endedAt = end;
          return;
        }
        // Claude Code summarised its own history (auto or /compact): the same signal as Codex's thread/compacted,
        // so the service notes it and re-sends static context on the next turn.
        if (type === 'system' && (event.subtype === 'compact_boundary' || event.subtype === 'compaction')) { input.onEvent('thread/compacted', {threadId: sessionId, turnId}); return; }
        if (type === 'stream_event') {
          const inner = event.event as {type?: string; delta?: {type?: string; text?: unknown; thinking?: unknown}; message?: {id?: unknown; usage?: unknown}; usage?: unknown} | undefined;
          if (!event.parent_tool_use_id && inner?.type === 'message_start') { streamId = typeof inner.message?.id === 'string' ? inner.message.id : undefined; observeUsage(streamId, inner.message?.usage); return; }
          if (!event.parent_tool_use_id && inner?.type === 'message_delta') { observeUsage(streamId ?? openMessage?.id, inner.usage, true); return; }
          if (event.parent_tool_use_id || inner?.type !== 'content_block_delta') return;
          if (inner.delta?.type === 'text_delta' && typeof inner.delta.text === 'string') { streamedText = parentText = true; input.onDelta(inner.delta.text); }
          if (inner.delta?.type === 'thinking_delta' && typeof inner.delta.thinking === 'string') input.onReasoning(inner.delta.thinking);
          return;
        }
        const message = event.message as {id?: string; content?: unknown; usage?: Record<string, unknown>} | undefined;
        const blocks = Array.isArray(message?.content) ? message.content as Record<string, unknown>[] : [];
        if (type === 'assistant') {
          for (const [index, block] of blocks.entries()) {
            // A child's own words belong to its transcript; only the parent's text streams into the chat.
            if (event.parent_tool_use_id && (block?.type === 'text' || block?.type === 'thinking')) {
              const body = text(block.type === 'text' ? block.text : block.thinking);
              if (body.trim()) input.onEvent('subagent/message', {threadId: threadFor(event.parent_tool_use_id), id: `${threadFor(event.parent_tool_use_id)}:${message?.id || text(event.uuid) || 'm'}:${index}`, role: block.type === 'text' ? 'assistant' : 'reasoning', text: body});
              continue;
            }
            if (block?.type === 'text' && !streamedText && !event.parent_tool_use_id && typeof block.text === 'string') { parentText = true; input.onDelta(block.text); }
            if (block?.type === 'tool_use' && typeof block.id === 'string' && typeof block.name === 'string' && !tools.has(block.id)) {
              const args = block.input && typeof block.input === 'object' ? block.input as Record<string, unknown> : {};
              if (block.name === 'Agent' || block.name === 'Task') {
                const childId = `${sessionId}:${block.id}`, run: AgentRun = {childId, base: claudeToolItem(block.id, block.name, args, input.cwd, childId), background: args.run_in_background === true, state: 'running', launched: false, startedAt: Date.now()};
                if (agents.size < 256) agents.set(block.id, run);
                if (text(args.prompt)) input.onEvent('subagent/message', {threadId: childId, id: `${childId}:prompt`, role: 'user', text: text(args.prompt)});
                emitAgent(run);
                continue;
              }
              if (block.name === 'Bash' && args.run_in_background === true) backgroundShell = true;
              const written = block.name === 'Write' ? text(args.file_path) : '';
              const existed = !!written && !input.remote && existsSync(isAbsolute(written) ? written : resolvePath(input.cwd, written));
              const item = claudeToolItem(block.id, block.name, args, input.cwd, undefined, existed);
              if (tools.size < 4096) { tools.set(block.id, item); toolThreads.set(block.id, threadFor(event.parent_tool_use_id)); }
              input.onEvent('item/started', {threadId: threadFor(event.parent_tool_use_id), turnId, item});
            }
          }
          // Each assistant message restarts text streaming; the next one streams fresh deltas.
          streamedText = false;
          if (!event.parent_tool_use_id) observeUsage(typeof message?.id === 'string' ? message.id : undefined, message?.usage);
          return;
        }
        if (type === 'user') {
          // Tool results follow a finished API message: its usage is as final as it will get.
          if (!event.parent_tool_use_id) flushUsage();
          const results = blocks.filter(block => block?.type === 'tool_result');
          for (const block of blocks) {
            if (block?.type !== 'tool_result' || typeof block.tool_use_id !== 'string') continue;
            const run = agents.get(block.tool_use_id);
            if (run) {
              const output = resultText(block.content).slice(0, 256 * 1024);
              run.launched = true;
              if (block.is_error) { run.state = 'failed'; run.message = output.slice(0, 4000); }
              else if (!run.background && run.state === 'running') { run.state = 'completed'; run.message = handBack(output).slice(0, 32768); }
              emitAgent(run);
              if (run.state !== 'running') agents.delete(block.tool_use_id);
              continue;
            }
            const item = tools.get(block.tool_use_id); if (!item) continue;
            const output = resultText(block.content).slice(0, 256 * 1024);
            // `tool_use_result` describes one tool result of the message: the one whose file it names (#1367: parallel results
            // keep their own patches), or the message's only result when it names none.
            const own = (item.changes as Record<string, unknown>[] | undefined)?.[0];
            const described = event.tool_use_result && typeof event.tool_use_result === 'object' ? event.tool_use_result as Record<string, unknown> : undefined;
            const at = (path: unknown) => typeof path === 'string' && path ? (isAbsolute(path) ? path : resolvePath(input.cwd, path)) : '';
            const mine = item.type === 'fileChange' && !block.is_error && !!described && !!own
              && (typeof described.filePath === 'string' ? at(described.filePath) === at(own.path) : results.length === 1);
            const applied = mine ? claudeResultPatch(described) : undefined, kind = mine ? claudeResultKind(described) : undefined, texts = mine ? claudeResultTexts(described) : undefined;
            const changes = own && (applied || kind || texts) ? [{...own, ...(applied ? {diff: applied} : {}), ...(kind ? {kind} : {}), ...(texts ? texts : {})}] : undefined;
            input.onEvent('item/completed', {threadId: toolThreads.get(block.tool_use_id) ?? threadFor(event.parent_tool_use_id), turnId, item: {...item, ...(changes ? {changes} : {}), status: block.is_error ? 'failed' : 'completed', aggregatedOutput: output, ...(block.is_error ? {success: false} : {})}});
            tools.delete(block.tool_use_id); toolThreads.delete(block.tool_use_id);
          }
          return;
        }
        if (type === 'result') {
          // A delegated result belongs to its child. Closing the parent’s input here
          // would refuse every subsequent steer while the parent is still working.
          if (event.parent_tool_use_id) return;
          settleTurnUsage(event.usage);
          final = {ok: event.is_error !== true && event.subtype === 'success', text: text(event.result)};
          // Each user message (the prompt, then any steers) ends in one result; the last one closes stdin so the run ends.
          // A background subagent keeps the CLI alive: closing stdin now would end it before it reports back.
          if (grace) { clearTimeout(grace); grace = undefined; }
          if (unanswered > 0) {
            // Steers written since the last result may have been folded into this turn, or may start another one.
            unanswered = 0; pending = 1;
            grace = setTimeout(() => { grace = undefined; pending = 0; maybeClose(); }, graceMs);
          } else {
            pending = 0; maybeClose();
            // #401: the turn is over once its result is in; the suggestion comes after it and must not hold the turn.
            if (input.onSuggestion && inputClosed && final.ok && !input.signal.aborted) {
              lingering.set(sessionId, child);
              lingerTimer = setTimeout(() => { lingerTimer = undefined; killTree(child, 'SIGTERM'); }, SUGGESTION_WAIT_MS);
              finish({status: 'completed', finalMessage: final.text, dispatchState: 'dispatched', threadId: sessionId, turnId});
            }
          }
        }
      };
      claude.on.error = error => finish({status: 'failed', finalMessage: '', dispatchState: accepted ? 'dispatched' : 'not-dispatched', ...(accepted ? {threadId: sessionId, turnId} : {}), errorMessage: `Claude Code could not start: ${error.message}`});
      claude.on.close = code => {
        if (lingering.get(sessionId) === child) lingering.delete(sessionId);
        if (lingerTimer) { clearTimeout(lingerTimer); lingerTimer = undefined; }
        // Settled early at its result (#401): what the process does afterwards is no longer the turn's.
        if (settled) return;
        flushUsage();
        for (const [id, item] of tools) input.onEvent('item/completed', {threadId: toolThreads.get(id) ?? sessionId, turnId, item: {...item, id, status: 'interrupted'}});
        for (const run of agents.values()) if (run.state === 'running') { run.state = 'interrupted'; run.launched = true; run.endedAt ??= Date.now(); emitAgent(run); }
        const identity = accepted ? {threadId: sessionId, turnId} : {};
        if (input.signal.aborted) return finish({status: 'failed', finalMessage: '', dispatchState: accepted ? 'dispatched' : 'not-dispatched', ...identity, errorMessage: 'Stopped.'});
        if (final?.ok && code === 0) return finish({status: 'completed', finalMessage: final.text, dispatchState: 'dispatched', ...identity});
        const reason = (final && !final.ok ? final.text : '') || stderr.trim().split('\n').slice(-3).join(' ') || `Claude Code exited with code ${code}.`;
        finish({status: 'failed', finalMessage: '', dispatchState: accepted ? 'dispatched' : 'not-dispatched', ...identity, errorMessage: reason.replace(/[\x00-\x1f]+/g, ' ').slice(0, 400)});
      };
      child.stdin?.write(claudeStdin(input));
      input.onSteerable?.(message => {
        if (inputClosed && !settled && !input.signal.aborted && backgroundShell) return {refused: CLAUDE_BACKGROUND_REFUSAL};
        if (settled || inputClosed || !child.stdin?.writable || child.stdin.destroyed || input.signal.aborted) return false;
        pending++; unanswered++;
        try { child.stdin.write(claudeUserMessage(claudeSteerText(message))); if (grace) { clearTimeout(grace); grace = undefined; } return true; } catch { pending--; unanswered--; return false; }
      });
    });
  }};
}

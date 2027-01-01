import assert from 'node:assert/strict';
import {mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {AGENT_AUTONOMY_RULE, FULL_ACCESS_NO_ASKING_RULE, createProviderAdapter, runInstructions} from '../src/runtime/provider.ts';
import {goalInstructions} from '../src/runtime/domains/goals.ts';
import {USER_INSTRUCTIONS_MAX, userInstructions} from '../src/runtime/user-instructions.ts';

const scratch = () => mkdtempSync(join(tmpdir(), 'muster-1325-'));
const clean = (dir: string) => rmSync(dir, {recursive: true, force: true, maxRetries: 5});

// Spec: MUS-SPEC-05-1325A (docs/spec/clauses/05-access-modes-and-approvals.md#mus-spec-05-1325a)
test('#1325: agent mode talks when the person is talking, and still does the obvious next step of a task without asking', () => {
  const agent = runInstructions('agent', undefined, true, 'full')!;
  // Talking, not a task: answer first, give a view, one real question at most, match length.
  assert.match(AGENT_AUTONOMY_RULE, /When the person is talking, not handing over a task \(asking your view, unsure, weighing options, venting, brainstorming\), talk/);
  assert.match(AGENT_AUTONOMY_RULE, /answer directly first, give your view and why, say what you would do/);
  assert.match(AGENT_AUTONOMY_RULE, /ask one real question only if the answer changes what happens next/);
  assert.match(AGENT_AUTONOMY_RULE, /Match their length and tone; short message, short reply\./);
  assert.doesNotMatch(AGENT_AUTONOMY_RULE, /Work autonomously/, 'no blanket "work silently until done" on every turn');
  // A task: still no permission questions for the obvious next step, and Full access still does it all itself.
  assert.match(AGENT_AUTONOMY_RULE, /When handed a task, work until it is done: do the next obvious step without asking/);
  assert.match(FULL_ACCESS_NO_ASKING_RULE, /"reply go"/);
  assert.match(FULL_ACCESS_NO_ASKING_RULE, /Commit, push, install, restart and run commands yourself\./);
  assert.match(FULL_ACCESS_NO_ASKING_RULE, /This is about permission, not conversation\./);
  assert.ok(agent.includes(AGENT_AUTONOMY_RULE) && agent.includes(FULL_ACCESS_NO_ASKING_RULE));
  // Sent on every agent turn: both stay short.
  assert.ok(AGENT_AUTONOMY_RULE.length <= 700 && FULL_ACCESS_NO_ASKING_RULE.length <= 400, `${AGENT_AUTONOMY_RULE.length} / ${FULL_ACCESS_NO_ASKING_RULE.length}`);
  // A goal still never asks to continue, but a question from the person mid-goal is answered.
  const goal = goalInstructions('Ship the parser');
  assert.match(goal, /Never ask the user for permission or confirmation to proceed/);
  assert.match(goal, /If the person asks your view or talks it through, answer that directly first\./);
});

// Spec: MUS-SPEC-03-1325A (docs/spec/clauses/03-providers-models-and-accounts.md#mus-spec-03-1325a)
test('#1325: each lane gets the person\'s standing instructions it does not read itself, once', () => {
  const home = scratch();
  try {
    const env = {} as Record<string, string>;
    assert.equal(userInstructions('openai-chat-completions', {env, home}), undefined, 'no files: nothing is sent');
    mkdirSync(join(home, '.claude')); mkdirSync(join(home, '.codex'));
    writeFileSync(join(home, '.claude', 'CLAUDE.md'), 'Call me Sam. Keep replies short.\n');
    writeFileSync(join(home, '.codex', 'AGENTS.md'), 'Prefer pnpm.\n');
    const both = userInstructions('openai-chat-completions', {env, home})!;
    assert.match(both, /The person's standing instructions for every chat \(their ~\/\.claude\/CLAUDE\.md\):\nCall me Sam\. Keep replies short\./);
    assert.match(both, /\(their ~\/\.codex\/AGENTS\.md\):\nPrefer pnpm\./);
    for (const driver of ['cursor-cli', 'gemini-cli', 'grok-acp', 'anthropic-messages-tools', undefined]) assert.equal(userInstructions(driver, {env, home}), both, String(driver));
    // Claude Code reads CLAUDE.md itself; Codex reads AGENTS.md itself; neither is sent its own file again.
    assert.equal(userInstructions('claude-code-cli', {env, home}), both.split('\n\n')[1]);
    assert.equal(userInstructions('codex-app-server', {env, home}), both.split('\n\n')[0]);
    // OpenCode falls back to CLAUDE.md only while it has no global AGENTS.md of its own.
    assert.equal(userInstructions('opencode-cli', {env, home}), both.split('\n\n')[1]);
    mkdirSync(join(home, '.config', 'opencode'), {recursive: true}); writeFileSync(join(home, '.config', 'opencode', 'AGENTS.md'), 'OpenCode only.');
    assert.equal(userInstructions('opencode-cli', {env, home}), both);
    // Codex prefers AGENTS.override.md; an extra Codex account reads its own home.
    writeFileSync(join(home, '.codex', 'AGENTS.override.md'), 'Override wins.');
    assert.match(userInstructions('cursor-cli', {env, home})!, /\(their ~\/\.codex\/AGENTS\.override\.md\):\nOverride wins\./);
    const other = join(home, '.codex-work'); mkdirSync(other); writeFileSync(join(other, 'AGENTS.md'), 'Work account.');
    assert.match(userInstructions('codex-app-server', {env, home, codexHome: other})!, /Override wins\./, 'the default home\'s file is not what that account reads');
    // A CLAUDE.md linked to AGENTS.md is the same text: sent once, and not at all to a lane that reads either.
    rmSync(join(home, '.codex', 'AGENTS.override.md'));
    rmSync(join(home, '.claude', 'CLAUDE.md')); symlinkSync(join(home, '.codex', 'AGENTS.md'), join(home, '.claude', 'CLAUDE.md'));
    assert.equal(userInstructions('cursor-cli', {env, home}), "The person's standing instructions for every chat (their ~/.claude/CLAUDE.md):\nPrefer pnpm.");
    assert.equal(userInstructions('claude-code-cli', {env, home}), undefined);
    assert.equal(userInstructions('codex-app-server', {env, home}), undefined);
    // CLAUDE_CONFIG_DIR moves Claude Code's file; a huge file is cut with a note.
    const dir = join(home, 'claude-alt'); mkdirSync(dir); writeFileSync(join(dir, 'CLAUDE.md'), 'x'.repeat(USER_INSTRUCTIONS_MAX + 50));
    const cut = userInstructions('claude-code-cli', {env: {CLAUDE_CONFIG_DIR: dir}, home})!;
    assert.match(cut, /Prefer pnpm/, 'Claude Code reads its configured file itself, so it is sent only the Codex one');
    const long = userInstructions('cursor-cli', {env: {CLAUDE_CONFIG_DIR: dir}, home})!;
    assert.match(long, /\[cut: the rest of ~\/claude-alt\/CLAUDE\.md is not included\]/);
    assert.ok(long.length < USER_INSTRUCTIONS_MAX + 400);
  } finally { clean(home); }
});

// Spec: MUS-SPEC-03-1325B (docs/spec/clauses/03-providers-models-and-accounts.md#mus-spec-03-1325b)
test('#1325: a local run on an API-key route receives the standing instructions after Muster\'s rules; a remote run does not', async () => {
  const home = scratch();
  try {
    mkdirSync(join(home, '.claude')); writeFileSync(join(home, '.claude', 'CLAUDE.md'), 'Always answer in British English.');
    const seen: {instructions?: string}[] = [];
    const adapter = {kind: 'http' as const, run: async (input: {instructions?: string}) => { seen.push(input); return {status: 'completed' as const, finalMessage: 'done', dispatchState: 'dispatched' as const}; }};
    const provider = createProviderAdapter({
      instances: () => [{info: {id: 'local-x', name: 'X', driver: 'openai-chat-completions', available: true, identityMasked: 'x', models: [{id: 'm', name: 'M'}]}, command: '', env: {}, sessionsRoot: '', adapter}] as never,
      personalInstructions: (driver, options) => userInstructions(driver, {...options, env: {}, home}),
    });
    const noop = () => {};
    const run = (extra: Record<string, unknown>) => provider.run({chat: {id: 'c', mode: 'agent', providerId: 'local-x', model: 'm', permissionMode: 'full'}, cwd: tmpdir(), prompt: 'p', onDelta: noop, onReasoning: noop, onEvent: noop, onRequest: async () => ({decision: 'accept'}), ...extra} as never);
    await run({});
    const sent = seen[0]!.instructions!;
    assert.match(sent, /\(their ~\/\.claude\/CLAUDE\.md\):\nAlways answer in British English\./);
    assert.ok(sent.indexOf('British English') > sent.indexOf(FULL_ACCESS_NO_ASKING_RULE), 'the person\'s own instructions come after Muster\'s rules');
    await run({remote: {root: '/srv/app', command: 'ssh host'}});
    assert.doesNotMatch(seen[1]!.instructions ?? '', /British English/, 'a remote host reads its own files');
  } finally { clean(home); }
});

/**
 * #1325: the person's user-level standing instructions follow them into every chat, in every folder, on every lane.
 *
 * Muster has no setting of its own for them. It reuses the two files the person already keeps for this:
 *  - Claude Code's `CLAUDE.md` in its config folder (`CLAUDE_CONFIG_DIR`, else `~/.claude`), which Claude Code reads itself;
 *  - Codex's global `AGENTS.override.md`, else `AGENTS.md`, in `CODEX_HOME` (else `~/.codex`), which Codex reads itself
 *    (Muster's own Codex home links them in, codex-home.ts).
 * Every other lane (the other CLI lanes, ACP agents, API-key and router routes) reads neither, so it is sent both.
 * A lane is never sent a text it already reads itself: the check is by content, so a file linked to the other is sent once.
 */
import {readFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {join, sep} from 'node:path';

/** Longest text sent from one file; past it the text is cut with a note, so one large file cannot crowd out the turn. */
export const USER_INSTRUCTIONS_MAX = 16_000;

type Env = Readonly<Record<string, string | undefined>>;
type Source = {path: string; text: string};

const read = (path: string): Source | undefined => {
  try { const text = readFileSync(path, 'utf8').trim(); return text ? {path, text} : undefined; } catch { return undefined; }
};
const claudeFile = (env: Env, home: string) => read(join(env.CLAUDE_CONFIG_DIR || join(home, '.claude'), 'CLAUDE.md'));
/** Codex prefers the override file when it has text. */
const codexFile = (codexHome: string) => read(join(codexHome, 'AGENTS.override.md')) ?? read(join(codexHome, 'AGENTS.md'));
/** OpenCode reads its own global AGENTS.md, and the person's Claude Code CLAUDE.md only when that file is missing. */
const openCodeReadsClaude = (env: Env, home: string) => !env.OPENCODE_DISABLE_CLAUDE_CODE && !env.OPENCODE_DISABLE_CLAUDE_CODE_PROMPT
  && !read(join(env.XDG_CONFIG_HOME || join(home, '.config'), 'opencode', 'AGENTS.md'));

/**
 * The person's standing instructions that `driver` does not already read itself, as one block for the run instructions,
 * or undefined when there are none. `codexHome` is the Codex route's own source home (an extra account has its own).
 */
export function userInstructions(driver: string | undefined, options: {env?: Env; home?: string; codexHome?: string} = {}): string | undefined {
  const env = options.env ?? process.env, home = options.home ?? homedir();
  const claude = claudeFile(env, home), codex = codexFile(env.CODEX_HOME || join(home, '.codex'));
  const native = new Set<string>();
  if (driver === 'claude-code-cli' && claude) native.add(claude.text);
  if (driver === 'codex-app-server') { const own = options.codexHome ? codexFile(options.codexHome) : codex; if (own) native.add(own.text); }
  if (driver === 'opencode-cli' && claude && openCodeReadsClaude(env, home)) native.add(claude.text);
  const sent = new Set<string>();
  const blocks = [claude, codex].filter((file): file is Source => !!file && !native.has(file.text) && !sent.has(file.text) && !!sent.add(file.text)).map(file => {
    const label = file.path.startsWith(home + sep) ? `~${file.path.slice(home.length)}` : file.path;
    const text = file.text.length > USER_INSTRUCTIONS_MAX ? `${file.text.slice(0, USER_INSTRUCTIONS_MAX)}\n[cut: the rest of ${label} is not included]` : file.text;
    return `The person's standing instructions for every chat (their ${label}):\n${text}`;
  });
  return blocks.length ? blocks.join('\n\n') : undefined;
}

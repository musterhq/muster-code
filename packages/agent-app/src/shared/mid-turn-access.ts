/**
 * H-5 / #1318: a chat's access changed while a turn runs applies from the turn's next tool call, narrower or wider, on every
 * route whose tool calls Muster admits or answers. A route that fixed its access when it started (a CLI flag, an OS sandbox)
 * keeps it until the next turn; `midTurnAccessTiming` says which, so the composer's note is true for the chat's provider.
 */
import {autoApprovalSupported, CLAUDE_CODE_LANE_DRIVER, CLAUDE_LANE_DRIVER} from './provider-lanes.ts';

export type AccessMode = 'read-only' | 'workspace' | 'auto' | 'full';

const RANK: Record<AccessMode, number> = {'read-only': 0, workspace: 1, auto: 2, full: 3};
export const isAccessMode = (value: unknown): value is AccessMode => typeof value === 'string' && Object.hasOwn(RANK, value);
/** True when `next` allows less than `from`. */
export const isNarrower = (next: AccessMode, from: AccessMode): boolean => RANK[next] < RANK[from];

/** The access a running turn's next tool call runs with: the chat's access now, or read-only when it cannot be read. */
export const turnAccess = (live: unknown): AccessMode => isAccessMode(live) ? live : 'read-only';

/**
 * When an access change made while a turn runs reaches that turn:
 *  - 'now': from its next tool call (Muster runs or answers every call that the change affects);
 *  - 'approvals': the approvals Muster answers follow it from the next call, the rest of the route's own setting waits for the
 *    next turn (Codex's OS sandbox and network; Claude Code's Workspace edits, which it makes without asking);
 *  - 'next-turn': the route fixed its access when it started and asks Muster nothing it could change.
 */
export type MidTurnAccessTiming = 'now' | 'approvals' | 'next-turn';
export function midTurnAccessTiming(driver: string | undefined, dispatched: AccessMode, next: AccessMode): MidTurnAccessTiming {
  // A route without Auto runs an Auto chat as Workspace.
  const as = (mode: AccessMode): AccessMode => mode === 'auto' && !autoApprovalSupported(driver) ? 'workspace' : mode;
  const from = as(dispatched), to = as(next);
  if (from === to) return 'now';
  switch (driver) {
    // Muster runs these routes' tools itself and admits each call with the chat's access now.
    case 'openai-chat-completions': case 'anthropic-messages': case CLAUDE_LANE_DRIVER: return 'now';
    case CLAUDE_CODE_LANE_DRIVER:
      // Plan mode asks nothing and Full access bypasses permissions: both are fixed at launch. Workspace (acceptEdits) and Auto
      // ask Muster before each command (and Auto before each edit); Workspace's own edits go ahead without asking.
      if (from === 'read-only' || from === 'full') return 'next-turn';
      return from === 'workspace' && isNarrower(to, from) ? 'approvals' : 'now';
    case 'codex-app-server': return from === 'read-only' ? 'next-turn' : 'approvals';
    // ACP agents ask before every tool that is not a read; a Read only session may have opened in the agent's plan mode.
    case 'acp-agent': return from === 'read-only' ? 'next-turn' : 'now';
    // Grok asks before each tool unless it was started with --always-approve (Full access).
    case 'grok-acp': return from === 'full' ? 'next-turn' : 'now';
    // Cursor, Gemini and OpenCode take their access as launch flags and decide approvals themselves.
    default: return 'next-turn';
  }
}

/** The composer's note for a change made mid-turn, or null when it applies from the next tool call. */
export function midTurnAccessNote(timing: MidTurnAccessTiming, providerName: string | undefined): string | null {
  if (timing === 'now') return null;
  if (timing === 'approvals') return 'Approvals follow it now · the rest applies to the next turn';
  return providerName ? `Applies to the next turn · ${providerName} can’t change access mid-turn` : 'Applies to the next turn';
}

/**
 * H-5: a turn runs with the access it was dispatched with, except that a narrower access the user picks mid-turn
 * applies from the turn's next tool call. Widening still waits for the next turn.
 */
export type AccessMode = 'read-only' | 'workspace' | 'auto' | 'full';

const RANK: Record<AccessMode, number> = {'read-only': 0, workspace: 1, auto: 2, full: 3};

/** The access a running turn's next tool call runs with: the live mode when it is narrower than the captured one, else the captured one. */
export function narrowedAccess(captured: AccessMode, live: AccessMode | undefined): AccessMode {
  return live !== undefined && RANK[live] !== undefined && RANK[live] < RANK[captured] ? live : captured;
}

const LABEL: Record<AccessMode, string> = {'read-only': 'read-only', workspace: 'Workspace', auto: 'Auto', full: 'Full access'};

/** The tool error a running turn gets when a call its dispatch access allowed is refused after the user narrowed access. */
export const narrowedToolMessage = (tool: string, access: AccessMode) =>
  `The user narrowed this chat's access to ${LABEL[access]} while this turn was running, so ${tool} was refused. Continue within the narrower access or ask the user to widen it.`;

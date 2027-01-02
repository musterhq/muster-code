/**
 * H-5 / #1318: a running turn's next tool call runs with the chat's access now. Narrowing (#1307) and widening (#1318) both
 * apply from that call on routes whose calls Muster admits or answers; see shared/mid-turn-access.ts for which routes those are.
 */
import {isNarrower, turnAccess, type AccessMode} from '../shared/mid-turn-access.ts';
export {isNarrower, turnAccess, type AccessMode} from '../shared/mid-turn-access.ts';

const LABEL: Record<AccessMode, string> = {'read-only': 'read-only', workspace: 'Workspace', auto: 'Auto', full: 'Full access'};

/** True when the user narrowed a turn dispatched with `dispatched` to `live` while it runs. */
export const narrowedFrom = (dispatched: AccessMode, live: AccessMode): boolean => isNarrower(live, dispatched);

/** The tool error a running turn gets when a call its dispatch access allowed is refused after the user narrowed access. */
export const narrowedToolMessage = (tool: string, access: AccessMode) =>
  `The user narrowed this chat's access to ${LABEL[access]} while this turn was running, so ${tool} was refused. Continue within the narrower access or ask the user to widen it.`;

/** The access a running turn's next tool call runs with, for an adapter: the live reading when there is one (read-only when it
 *  throws), else the access the turn started with. */
export function liveTurnAccess(input: {permissionMode: AccessMode; liveAccess?: () => AccessMode}): AccessMode {
  if (!input.liveAccess) return input.permissionMode;
  try { return turnAccess(input.liveAccess()); } catch { return 'read-only'; }
}

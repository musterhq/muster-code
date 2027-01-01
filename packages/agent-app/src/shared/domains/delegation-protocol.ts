/** Delegation domain contract (#44): an agent starts a child chat on any configured provider and controls it. */
import type { ChatStatus } from '../protocol.ts';

/** How many chats deep delegation may go below the chat the user started (child 1, grandchild 2, …). */
/** The delegation tool server's name (runtime/domains/delegation.ts hosts it; the Claude Messages route drops it). */
export const DELEGATION_MCP = 'muster_delegation';
export const DELEGATION_MAX_DEPTH = 3;
/** Children of one chat that work at the same time by default; more wait in a queue (#1266). Set with
 *  MUSTER_DELEGATION_MAX_ACTIVE, between 1 and DELEGATION_MAX_ACTIVE_LIMIT. */
export const DELEGATION_MAX_ACTIVE = 4;
export const DELEGATION_MAX_ACTIVE_LIMIT = 16;
/** Children of one chat working or waiting at once; one more is refused (#1266). */
export const DELEGATION_MAX_CHILDREN = 32;
/** Reports inlined in one wake message, together; the rest are named with their ids (#1266). */
export const DELEGATION_WAKE_BUDGET = 16_000;
/** After a restart a parent is resumed with its children's pending reports at most this often per window (#1266). */
export const DELEGATION_RECOVERY_MAX = 3;
export const DELEGATION_RECOVERY_WINDOW_MS = 10 * 60_000;
/** wait:true and wait_task block at most this long (the default wait is 5 minutes). */
export const DELEGATION_DEFAULT_WAIT_MS = 5 * 60_000;
export const DELEGATION_MAX_WAIT_MS = 10 * 60_000;

/** One child chat another chat started. `status` is the child chat's own status. */
export interface DelegatedTask {
  id: string; parentChatId: string; rootChatId: string; depth: number; title: string;
  providerId?: string; model: string; status: ChatStatus; createdAt: string; finishedAt?: string;
}
/** `data` of the transcript rows delegation writes. 'delegated-task' rides in the parent, 'delegated-from' in the child. */
export interface DelegatedTaskNotice { kind: 'delegated-task'; childChatId: string; title: string; model: string; providerId?: string; state: 'started' | 'finished' | 'failed' | 'stopped' }
/** `data` of a parent's message row that is a child's report (the provider gets it as the turn's message). */
/** A batched wake (#1266) names its first child here and lists every child in `children`. */
export interface DelegationReportData { kind: 'delegation-report'; childChatId: string; title: string; state: 'finished' | 'failed'; summary?: string; children?: { childChatId: string; title: string; state: 'finished' | 'failed' }[] }
export interface DelegatedFromNotice { kind: 'delegated-from'; parentChatId: string; parentTitle: string }
/** On a parent's copy of a child's approval or question card: the card it answers. */
export interface DelegatedAttention { chatId: string; itemId: string; title: string }

export interface DelegationCommands {
  /** The chats this chat started directly, oldest first. */
  'delegation.children': { input: { chatId: string }; output: DelegatedTask[] };
  /** Stops every working chat this chat started, and theirs. */
  'delegation.stopChildren': { input: { chatId: string }; output: { stopped: number } };
  /** Stops one chat this chat started (or one below it) and the chats it started (#1280). */
  'delegation.stopChild': { input: { chatId: string; childId: string }; output: { stopped: number } };
}
export type DelegationEvent = never;
export const DELEGATION_COMMANDS = { 'delegation.children': true, 'delegation.stopChildren': true, 'delegation.stopChild': true } as const satisfies Record<keyof DelegationCommands, true>;

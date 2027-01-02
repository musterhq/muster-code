/** Background waits contract (#1280): what a chat waits on after its turn ends, and how it wakes when that finishes. */
import type { ChatStatus } from '../protocol.ts';

/** 'sub-agent': a chat this chat started (delegated) or a provider's own sub-agent; 'command': a background command the
 *  agent started; 'monitor': a background command that watches for something and ends when it happens; 'pr-watch': a
 *  pull request's checks. */
export type WaitKind = 'sub-agent' | 'command' | 'monitor' | 'pr-watch';
/** 'waiting' runs; 'question' waits on an answer or an approval; the rest are ended. */
export type WaitState = 'waiting' | 'question' | 'finished' | 'failed' | 'stopped';
export type WaitChecks = 'pending' | 'passing' | 'failing' | 'none';
export interface WaitPullRequest { number: number; title: string; url?: string; state: 'open' | 'closed' | 'merged'; additions: number; deletions: number; checks: WaitChecks }
/** One thing a chat waits on. `task` is the first line of the work it was given. */
export interface WaitEntry {
  id: string; chatId: string; kind: WaitKind; name: string; task: string; state: WaitState; startedAt: string; endedAt?: string;
  /** A sub-agent started with delegate_task is a chat of its own; a provider's own sub-agent has none. */
  childChatId?: string;
  pullRequest?: WaitPullRequest;
}

/** What a chat's snapshot carries while its wait list is not empty. */
export interface ChatWaits { count: number; kinds: Partial<Record<WaitKind, number>> }
const BUSY: ReadonlySet<ChatStatus> = new Set<ChatStatus>(['running', 'stopping', 'waiting', 'queued', 'reconnecting']);
/** A chat is working while a turn runs or while it waits on background work: it is neither idle nor done. */
export const chatWorking = (chat: { status: ChatStatus; waits?: ChatWaits }): boolean => BUSY.has(chat.status) || (chat.waits?.count ?? 0) > 0;
/** #1371: a message Muster itself sends a chat (a wake with what it waited on, or a sub-agent's question or approval): it
 *  carries this origin in its transcript data, reads as a note from Muster (never the user's bubble) and never names the chat. */
export const MUSTER_REPORT_ORIGIN = 'muster-report';
/** A transcript user row Muster wrote for the agent, not the user: a wait report or a delegated chat's report (#44). */
export const isMusterReport = (data: Record<string, unknown> | null | undefined): boolean => data?.origin === MUSTER_REPORT_ORIGIN || data?.kind === 'delegation-report';
/** Sentences in a report that instruct the agent, not inform the user. The runtime composes its reports with these exact
 *  strings; the rendered note drops them (the transcript and the agent keep the full text). Never reword one without keeping
 *  the old wording here too: older transcript rows carry it. */
export const WAIT_AGENT_LINES = {
  continue: 'Continue the task from here: check the result, carry on with the next step, and report what happened.',
  nothingElse: 'Nothing else is running for you.',
  failingChecks: 'Read the failing checks before you fix them.',
  approvalOnlyUser: 'Only the user can approve it, from their Inbox or this chat; you cannot approve it for them.',
  approvalCarryOn: 'Carry on with other work, or tell the user what it needs.',
  questionAnswer: 'If you know the answer, tell the user; once it continues you can reach it with message_task.',
  startAgain: 'Start it again if it is still needed.',
} as const;
/** Whole lines that instruct the agent: the exact lines above, and the templated ones (what it still waits on, and a
 *  delegated chat's follow-up hints), matched on their fixed wording. */
const AGENT_LINE_FORMS: readonly RegExp[] = [
  /^Still waiting on: .+\. Muster wakes you again when they end\.$/,
  /^Use read_task or message_task with (?:id \S+|an id above) to follow up\.$/,
  /^Its report is long: use read_task with id \S+ to read it\.$/,
];
const AGENT_LINES: ReadonlySet<string> = new Set(Object.values(WAIT_AGENT_LINES));
/** Drops the agent-only lines and sentences outside fenced blocks (a command's output is shown as it printed). */
function withoutAgentLines(body: string): string {
  return body.split(/(^```[^\n]*\n[\s\S]*?^```[ \t]*$)/m).map((part, i) => i % 2 ? part : part.split('\n').flatMap(line => {
    const bare = line.trim();
    if (AGENT_LINES.has(bare) || AGENT_LINE_FORMS.some(form => form.test(bare))) return [];
    let kept = line;
    for (const sentence of AGENT_LINES) kept = kept.split(` ${sentence}`).join('');
    return [kept];
  }).join('\n')).join('').replace(/\n{3,}/g, '\n\n');
}
/** The note's one-line heading, and the report without the lines meant for the agent: the one that says it is not the
 *  user's message, and the instructions (carry on, nothing else runs, how to follow up). What ended, its exit code and its
 *  output stay. */
export function musterReport(text: string): { title: string; body: string } {
  const lead=/^Muster: ([^\n]*)(?:\n\n|\n|$)/.exec(text);
  const head=lead?.[1]??'',body=lead?text.slice(lead[0].length):text;
  const many=/^(\d+) things you were waiting on/.exec(head);
  const title=/needs an answer/.test(head)?'Background work needs an answer':many?`${many[1]} background results`:'Background work ended';
  return {title,body:withoutAgentLines(body).trim()};
}

/** The attention source of a waited entry that failed (it reaches the Inbox like a card until the chat is opened). */
export const WAIT_FAILED_SOURCE = 'Background work failed';

/** How long reports that arrive close together are held to join one wake (ms). */
export const WAIT_BATCH_MS = 250;
/** Reports inlined in one wake message, together. */
export const WAIT_WAKE_BUDGET = 16_000;
/** How often a watched pull request is read (ms). */
export const WAIT_PR_POLL_MS = 60_000;
/** Pull requests one chat may watch at once. */
export const WAIT_MAX_PR_WATCHES = 8;

export interface WaitsCommands {
  /** What the chat waits on now, oldest first. */
  'waits.list': { input: { chatId: string }; output: WaitEntry[] };
  /** Stops one entry (`id`), or every entry when `id` is absent; the chat keeps waiting on the rest. A stopped entry never
   *  wakes the chat. Stopping the chat itself (chat.stop) stops every entry. */
  'waits.stop': { input: { chatId: string; id?: string }; output: { stopped: number } };
  /** Main: an agent-owned background command (or monitor) started in a chat. */
  'waits.register': { input: { chatId: string; kind: 'command' | 'monitor'; sourceId: string; name: string; task: string }; output: WaitEntry };
  /** Main: a registered command or monitor ended; `text` is its report (exit code and output tail). `wake`: the report
   *  wakes the chat (main decides, #472); a command that was never registered is queued under `requestId` as before. */
  'waits.settle': { input: { chatId: string; sourceId: string; state: 'finished' | 'failed' | 'stopped'; text?: string; wake?: boolean; requestId?: string }; output: { ended: boolean; woke: boolean } };
  /** Watches a pull request of the chat's folder until its checks settle or it is merged or closed. */
  'waits.watchPullRequest': { input: { chatId: string; number: number; folderId?: string }; output: WaitEntry };
}
/** `waitsChanged`: a chat's wait list changed (the entries are the new list). `waitStop`: main stops a command's process. */
export type WaitsEvent = { type: 'waitsChanged'; chatId: string; entries: WaitEntry[] } | { type: 'waitStop'; chatId: string; sourceId: string };
export const WAITS_COMMANDS = { 'waits.list': true, 'waits.stop': true, 'waits.register': true, 'waits.settle': true, 'waits.watchPullRequest': true } as const satisfies Record<keyof WaitsCommands, true>;

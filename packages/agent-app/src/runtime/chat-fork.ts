import {execFileSync} from 'node:child_process';
import type {TimelineItem} from '../shared/protocol.ts';

/** How many of the newest timeline items may contribute a tool label: tool steps older than that say nothing about where the work stands. */
export const FORK_DIGEST_ITEMS = 30;
/** The least a handover may hold: what a fork or an unknown model window gets. */
export const FORK_DIGEST_BYTES = 24 * 1024;
const HANDOVER_MAX_BYTES = 256 * 1024;
/** An assistant reply is shortened to this many bytes. */
const REPLY_BYTES = 4 * 1024;
/** When requests have to be shortened to fit, none goes below this (a request is quoted whole or kept at least this long). */
const MIN_REQUEST_BYTES = 512;
const ENTRY_OVERHEAD = 8;
/** Room kept for the two "left out" lines. */
const MARKER_RESERVE = 200;

/** #910: the size of the earlier conversation a fresh provider conversation is told about, from the model it will run on:
 *  a fifth of its window at four bytes a token, never under 24 KB (a fork, an unknown window) or over 256 KB. */
export function handoverBudget(windowTokens: number | undefined): number {
  if (typeof windowTokens !== 'number' || !Number.isFinite(windowTokens) || windowTokens <= 0) return FORK_DIGEST_BYTES;
  return Math.min(HANDOVER_MAX_BYTES, Math.max(FORK_DIGEST_BYTES, Math.floor(windowTokens * 4 / 5)));
}

const bytes = (text: string) => Buffer.byteLength(text);
/** The first `max` bytes of `text`, cut on a character boundary. */
function headBytes(text: string, max: number): string {
  const buffer = Buffer.from(text);
  if (buffer.length <= max) return text;
  let end = Math.max(0, max);
  while (end > 0 && (buffer[end]! & 0xc0) === 0x80) end--;
  return buffer.subarray(0, end).toString('utf8');
}
/** The last `max` bytes of `text`, cut on a character boundary. */
function tailBytes(text: string, max: number): string {
  const buffer = Buffer.from(text);
  if (buffer.length <= max) return text;
  let start = Math.max(0, buffer.length - max);
  while (start < buffer.length && (buffer[start]! & 0xc0) === 0x80) start++;
  return buffer.subarray(start).toString('utf8');
}
const clip = (text: string, max: number) => bytes(text) > max ? `${headBytes(text, max - 3)}…` : text;
const leftOutOfMessage = (characters: number) => `\n[… ${characters} characters left out of this message …]\n`;
/** A request too long for its share keeps its start and its end (what was asked, and the question after the paste). */
function shorten(text: string, max: number): string {
  if (bytes(text) <= max) return text;
  const room = Math.max(0, max - bytes(leftOutOfMessage(text.length)));
  const head = headBytes(text, Math.ceil(room * 0.7)), tail = tailBytes(text, room - bytes(head));
  return `${head}${leftOutOfMessage(Math.max(0, text.length - head.length - tail.length))}${tail}`;
}
/** The largest per-message length such that the lengths, each cut at it, fit in `room` bytes; Infinity when they all fit whole. */
function fairShare(lengths: readonly number[], room: number): number {
  const sorted = [...lengths].sort((a, b) => a - b);
  let left = room;
  for (let index = 0; index < sorted.length; index++) {
    const share = Math.floor(left / (sorted.length - index));
    if (sorted[index]! > share) return share;
    left -= sorted[index]!;
  }
  return Infinity;
}

/** Which requests a budget holds and how long each may be. All of them whole when they fit. Otherwise the first and as many
 *  of the newest as can each keep `MIN_REQUEST_BYTES`, with the room shared fairly so a long paste is cut and short asks are not. */
function pickRequests(users: readonly number[], size: (index: number) => number, room: number): {kept: number[]; caps: number} {
  const whole = users.reduce((sum, index) => sum + size(index) + ENTRY_OVERHEAD, 0);
  if (whole <= room) return {kept: [...users], caps: Infinity};
  const kept: number[] = [];
  let used = 0;
  const first = users[0]!, firstCost = Math.min(size(first), MIN_REQUEST_BYTES) + ENTRY_OVERHEAD;
  for (let at = users.length - 1; at > 0; at--) {
    const cost = Math.min(size(users[at]!), MIN_REQUEST_BYTES) + ENTRY_OVERHEAD;
    if (used + cost + firstCost > room) break;
    used += cost; kept.unshift(users[at]!);
  }
  kept.unshift(first);
  return {kept, caps: Math.max(MIN_REQUEST_BYTES, fairShare(kept.map(size), room - kept.length * ENTRY_OVERHEAD))};
}

function toolLine(item: TimelineItem): string | null {
  // Tools contribute their label (command, file or tool name), never their output.
  const text = item.text.trim();
  if (!text) return null;
  const label = typeof item.data?.name === 'string' ? item.data.name : text.split('\n')[0]!;
  return `Tool (${item.status ?? 'done'}): ${clip(label.trim(), 240)}`;
}

const GIT_BYTES = 2 * 1024;
const GIT_TIMEOUT_MS = 1500;

/** Branch and `git status --short` of the chat's folder, bounded; '' when it is not a git repo or git is unavailable.
 *  Synchronous (the thread-reset callback is), so it is one `git status --branch` call with a short timeout, run only when
 *  a digest is built (provider switch, fork, lost thread). fsmonitor is off so a repo's config cannot run a hook here. */
export function workspaceGitState(cwd: string | undefined): string {
  if (!cwd) return '';
  try {
    const out = execFileSync('git', ['-C', cwd, '-c', 'core.fsmonitor=false', 'status', '--short', '--branch'], {encoding: 'utf8', timeout: GIT_TIMEOUT_MS, maxBuffer: 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'], env: {...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0'}}).replace(/\s+$/, '');
    const [head = '', ...rows] = out.split('\n');
    const branch = head.replace(/^## /, '').trim() || 'unknown';
    let text = `Branch: ${branch}\n${rows.length ? 'git status --short:' : 'git status --short: clean'}`;
    let shown = 0;
    for (const row of rows) {
      if (Buffer.byteLength(text) + Buffer.byteLength(row) + 1 > GIT_BYTES - 40) break;
      text += `\n${clip(row, 240)}`; shown++;
    }
    if (shown < rows.length) text += `\n… ${rows.length - shown} more changed paths`;
    return text;
  } catch { return ''; }
}

/** The context a fresh provider conversation starts with after an engine switch, an expired or missing thread, or a fork.
 *  The chat so far, oldest first, in `budget` bytes (see `handoverBudget`): every request the person made word for word
 *  (a request that cannot fit whole keeps its start and end; if there are too many, the first and the newest are kept
 *  and the count of the rest is stated), the newest assistant reply always, then older replies newest first, each cut to
 *  4 KB, tool steps as labels (never their output) from the newest 30 items, and the folder's git state.
 *  Returns '' when there is nothing worth sending. */
export function transcriptDigest(items: readonly TimelineItem[], cwd?: string, budget: number = FORK_DIGEST_BYTES): string {
  const users: number[] = [], replies: number[] = [];
  items.forEach((item, index) => { if (item.text.trim()) { if (item.kind === 'user') users.push(index); else if (item.kind === 'assistant') replies.push(index); } });
  const recentFrom = Math.max(0, items.length - FORK_DIGEST_ITEMS);
  const tools = new Map<number, string>();
  for (let index = recentFrom; index < items.length; index++) if (items[index]!.kind === 'tool') { const entry = toolLine(items[index]!); if (entry) tools.set(index, entry); }
  if (!users.length && !replies.length && !tools.size) return '';
  const git = workspaceGitState(cwd);
  const intro = 'This is the chat so far, oldest first. Every request the person made is quoted word for word unless it says otherwise. Assistant replies may be shortened, and tool output is left out.';
  const gitSection = git ? `Workspace state now:\n${git}` : '';
  const open = `Earlier conversation (forked):\n<earlier-conversation>\n${intro}\n\n`, close = '\n</earlier-conversation>\nContinue from this conversation. Files were not rewound; check the workspace for their current state.';
  const room = Math.max(0, budget - bytes(open) - bytes(close) - (gitSection ? bytes(gitSection) + 2 : 0) - MARKER_RESERVE);

  // The newest reply is always carried: it says where the work stands.
  const lastReply = replies.at(-1);
  const lastReplyText = lastReply === undefined ? '' : clip(items[lastReply]!.text.trim(), REPLY_BYTES);
  const reserved = lastReplyText ? bytes(`Assistant: ${lastReplyText}`) + 2 : 0;

  // Requests come first: whole when they fit, otherwise the first and the newest, each cut to a fair share.
  const texts = new Map(users.map(index => [index, items[index]!.text.trim()] as const));
  const {kept, caps} = pickRequests(users, index => bytes(texts.get(index)!), Math.max(0, room - reserved));
  const keptUsers = new Set(kept);
  const requestEntry = (index: number) => `User: ${caps === Infinity ? texts.get(index)! : shorten(texts.get(index)!, caps)}`;
  let remaining = room - kept.reduce((sum, index) => sum + bytes(requestEntry(index)) + 2, 0) - reserved;

  // Replies and recent tool steps fill what is left, newest first, until one does not fit.
  const keptOther = new Map<number, string>();
  if (lastReply !== undefined) keptOther.set(lastReply, `Assistant: ${lastReplyText}`);
  for (let index = items.length - 1; index >= 0; index--) {
    if (index === lastReply || keptUsers.has(index)) continue;
    const item = items[index]!;
    const entry = item.kind === 'assistant' && item.text.trim() ? `Assistant: ${clip(item.text.trim(), REPLY_BYTES)}` : tools.get(index);
    if (!entry) continue;
    const cost = bytes(entry) + 2;
    if (cost > remaining) break;
    keptOther.set(index, entry); remaining -= cost;
  }
  const droppedReplies = replies.length - [...keptOther.keys()].filter(index => items[index]!.kind === 'assistant').length;
  const droppedRequests = users.length - kept.length;

  const body: string[] = [];
  let replyMarked = droppedReplies === 0;
  for (let index = 0; index < items.length; index++) {
    if (keptUsers.has(index)) {
      body.push(requestEntry(index));
      // The requests left out sit between the first one and the oldest kept after it.
      if (index === users[0] && droppedRequests > 0) body.push(`[… ${droppedRequests} earlier request${droppedRequests === 1 ? '' : 's'} left out …]`);
    } else if (keptOther.has(index)) {
      if (!replyMarked && items[index]!.kind === 'assistant') { body.push(`[… ${droppedReplies} earlier assistant repl${droppedReplies === 1 ? 'y' : 'ies'} left out …]`); replyMarked = true; }
      body.push(keptOther.get(index)!);
    }
  }
  if (gitSection) body.push(gitSection);
  return `${open}${body.join('\n\n')}${close}`;
}

/** The size of the ledger of earlier requests carried after a compaction: half a handover for the model's window (it rides in
 *  one message on top of the provider's own summary), never under 12 KB. */
export function askLedgerBudget(windowTokens: number | undefined): number {
  return Math.max(12 * 1024, Math.floor(handoverBudget(windowTokens) / 2));
}

/** #1323: a request longer than this is kept whole in a file stored with the chat; the ledger carries an extract and its path. */
export const LONG_ASK_BYTES = 4 * 1024;
const EXTRACT_HEAD_BYTES = 1200, EXTRACT_TAIL_BYTES = 600, EXTRACT_OUTLINE_BYTES = 1200;
/** Lines that say how a long request is organised: markdown headings, numbered items, bold or ALL-CAPS labels. */
const OUTLINE_LINE = /^\s{0,3}(?:#{1,6}\s+\S|\d{1,3}[.)]\s+\S|[-*+]\s+\*\*\S|\*\*[^*\n]{2,80}\*\*|[A-Z][A-Z0-9 /&_-]{3,60}:)/;
/** The ledger entry for a long request: where its full text is, then its start, its outline and its end, quoted exactly (an
 *  extract, never a rewording, so nothing in it can be wrong). The path comes first so a shortened entry still keeps it. */
export function longAskEntry(text: string, path: string): string {
  const lines = text.split('\n');
  const head = headBytes(text, EXTRACT_HEAD_BYTES), tail = tailBytes(text, EXTRACT_TAIL_BYTES);
  const outline: string[] = [];
  let used = 0;
  const middle = text.slice(head.length, Math.max(head.length, text.length - tail.length)).split('\n');
  for (const line of middle) {
    if (!OUTLINE_LINE.test(line)) continue;
    const row = clip(line.trim(), 160);
    if (used + bytes(row) + 1 > EXTRACT_OUTLINE_BYTES) { outline.push('…'); break; }
    outline.push(row); used += bytes(row) + 1;
  }
  return [`[Long request (${text.length} characters, ${lines.length} lines). Its full text is saved word for word in ${path} — read that file before acting on it. Below: its start, its headings and its end, quoted exactly.]`,
    head, `[…]`, ...(outline.length ? [outline.join('\n'), '[…]'] : []), tail].join('\n');
}

/** #910: after the provider compacted its own thread, the summary it kept is all the next turn remembers of the chat. This is
 *  the one thing a summary cannot be trusted with: what the person asked. Every request made so far, word for word and oldest
 *  first, in `budget` bytes (see `askLedgerBudget`), by the same rules as `transcriptDigest`: one that cannot fit whole keeps
 *  its start and end, and when there are too many the first and the newest stay and the count of the rest is stated. No
 *  replies and no tool output. Returns '' when there is no request to quote.
 *  #1323: with `keep`, a request over LONG_ASK_BYTES is not cut down: `keep` stores it whole with the chat and returns the
 *  file's path, and the ledger carries the path and a quoted extract (longAskEntry). Without a path it is shortened as before. */
export function askLedger(items: readonly TimelineItem[], budget: number, keep?: (item: TimelineItem, text: string) => string | undefined): string {
  const users: number[] = [];
  items.forEach((item, index) => { if (item.kind === 'user' && item.text.trim()) users.push(index); });
  if (!users.length) return '';
  const open = '<earlier-requests>\nThis conversation was compacted, so what you remember of it is a summary, and a summary can lose or blur what was asked. These are the requests the person made before this message, oldest first, word for word (a long one is saved whole in a file named here). Where the summary differs from a request, the request is what was asked.\n\n';
  const close = '\n</earlier-requests>';
  const texts = new Map(users.map(index => {
    const text = items[index]!.text.trim();
    if (!keep || bytes(text) <= LONG_ASK_BYTES) return [index, text] as const;
    let path: string | undefined;
    try { path = keep(items[index]!, text); } catch { path = undefined; }
    return [index, path ? longAskEntry(text, path) : text] as const;
  }));
  const {kept, caps} = pickRequests(users, index => bytes(texts.get(index)!), Math.max(0, budget - bytes(open) - bytes(close) - MARKER_RESERVE));
  const left = users.length - kept.length;
  const body: string[] = [];
  for (const index of kept) {
    body.push(`User: ${caps === Infinity ? texts.get(index)! : shorten(texts.get(index)!, caps)}`);
    if (index === users[0] && left > 0) body.push(`[… ${left} earlier request${left === 1 ? '' : 's'} left out …]`);
  }
  return `${open}${body.join('\n\n')}${close}`;
}

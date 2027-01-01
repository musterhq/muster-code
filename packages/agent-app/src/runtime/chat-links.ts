/**
 * The chat record's links to pull requests and issues (#1331 part 4), kept in the runtime's SQLite database
 * (`chat_links`, keyed by chat) so they survive a restart and follow the chat everywhere. Deleting a chat removes its
 * rows with every other `chat_id` table (store.deleteChat).
 */
import type { DatabaseSync } from 'node:sqlite';
import { CHAT_LINK_SOURCES, MAX_CHAT_LINKS, chatLinkKey, normalizeChatLinkTarget, parseChatLinkUrl, type ChatLink, type ChatLinkSource, type ChatLinkTarget, type LegacyChatPull } from '../shared/chat-links.ts';

interface LinkRow { chat_id: string; kind: string; host: string; repo: string; number: number; source: string; added_at: string }

export const CHAT_LINKS_SQL = `CREATE TABLE IF NOT EXISTS chat_links (
  chat_id TEXT NOT NULL, link_key TEXT NOT NULL, kind TEXT NOT NULL, host TEXT NOT NULL, repo TEXT NOT NULL, number INTEGER NOT NULL,
  source TEXT NOT NULL, added_at TEXT NOT NULL, PRIMARY KEY (chat_id, link_key));
CREATE INDEX IF NOT EXISTS chat_links_target ON chat_links (link_key);`;

const toLink = (row: LinkRow): ChatLink => ({
  kind: row.kind === 'issue' ? 'issue' : 'pr', host: row.host, repo: row.repo, number: row.number,
  source: (CHAT_LINK_SOURCES as readonly string[]).includes(row.source) ? row.source as ChatLinkSource : 'user', addedAt: row.added_at,
});
export function chatLinkSource(value: unknown): ChatLinkSource {
  if (value === undefined) return 'user';
  if (typeof value !== 'string' || !(CHAT_LINK_SOURCES as readonly string[]).includes(value)) throw new Error('Invalid link source.');
  return value as ChatLinkSource;
}

export class ChatLinks {
  constructor(private readonly db: () => DatabaseSync) { db().exec(CHAT_LINKS_SQL); }

  list(chatId: string): ChatLink[] {
    return (this.db().prepare('SELECT * FROM chat_links WHERE chat_id = ? ORDER BY added_at, rowid').all(chatId) as unknown as LinkRow[]).map(toLink);
  }
  /** Every chat's links, for the snapshot. */
  all(): Map<string, ChatLink[]> {
    const result = new Map<string, ChatLink[]>();
    for (const row of this.db().prepare('SELECT * FROM chat_links ORDER BY chat_id, added_at, rowid').all() as unknown as LinkRow[]) {
      const list = result.get(row.chat_id) ?? []; list.push(toLink(row)); result.set(row.chat_id, list);
    }
    return result;
  }
  /** Adds the link once: a second add of the same target keeps the first source and time. */
  add(chatId: string, target: ChatLinkTarget, source: ChatLinkSource, at = new Date().toISOString()): {link: ChatLink; added: boolean} {
    const clean = normalizeChatLinkTarget(target), key = chatLinkKey(clean);
    const existing = this.db().prepare('SELECT * FROM chat_links WHERE chat_id = ? AND link_key = ?').get(chatId, key) as LinkRow | undefined;
    if (existing) return {link: toLink(existing), added: false};
    const count = (this.db().prepare('SELECT COUNT(*) AS n FROM chat_links WHERE chat_id = ?').get(chatId) as {n: number}).n;
    if (count >= MAX_CHAT_LINKS) throw new Error(`A chat keeps at most ${MAX_CHAT_LINKS} links. Unlink one first.`);
    this.db().prepare('INSERT INTO chat_links (chat_id, link_key, kind, host, repo, number, source, added_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(chatId, key, clean.kind, clean.host, clean.repo, clean.number, source, at);
    return {link: {...clean, source, addedAt: at}, added: true};
  }
  remove(chatId: string, target: ChatLinkTarget): boolean {
    return this.db().prepare('DELETE FROM chat_links WHERE chat_id = ? AND link_key = ?').run(chatId, chatLinkKey(normalizeChatLinkTarget(target))).changes > 0;
  }
  /** The chats linking to a target, oldest link first. */
  byTarget(target: ChatLinkTarget): {chatId: string; link: ChatLink}[] {
    return (this.db().prepare('SELECT * FROM chat_links WHERE link_key = ? ORDER BY added_at, rowid').all(chatLinkKey(normalizeChatLinkTarget(target))) as unknown as LinkRow[])
      .map(row => ({chatId: row.chat_id, link: toLink(row)}));
  }
  /** One-time import of the renderer's old local store. Unknown chats and unreadable entries are skipped; duplicates merge.
   *  Returns the chats whose links changed. */
  migrate(entries: readonly LegacyChatPull[], known: (chatId: string) => boolean): Set<string> {
    const changed = new Set<string>();
    for (const entry of entries.slice(0, 500)) {
      if (!entry || typeof entry.chatId !== 'string' || typeof entry.url !== 'string' || entry.url.length > 2048 || !known(entry.chatId)) continue;
      const target = parseChatLinkUrl(entry.url);
      if (!target || target.kind !== 'pr') continue;
      try { if (this.add(entry.chatId, target, 'user').added) changed.add(entry.chatId); } catch { /* past the limit: keep what is there */ }
    }
    return changed;
  }
}

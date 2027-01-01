/**
 * F06 (#1247): which tool packs (shared/tool-packs.ts) each chat used since Muster started. A pack stays behind its proxy
 * tool until the chat used it (or, for office, asked for an office file); its next turns get the full tool list.
 */
import { TOOL_PACKS, unwrapPackItem } from '../shared/tool-packs.ts';
import { BROWSER_MCP, COMPUTER_MCP } from '../shared/computer-use.ts';
import { OFFICE_MCP } from '../shared/office-tools.ts';

/** Which servers list only their proxy tool this turn (true = on demand). Absent = every schema, as before. */
export interface LazyPacks { browser?: boolean; computer?: boolean; office?: boolean }
const usedPacks = new Map<string, Set<string>>();
/** A chat's packs: on demand until the chat used one, then the full list on every later turn. */
export function chatLazyPacks(chatId: string): LazyPacks {
  const used = usedPacks.get(chatId);
  return { browser: !used?.has(BROWSER_MCP), computer: !used?.has(COMPUTER_MCP), office: !used?.has(OFFICE_MCP) };
}
/** Turns a pack's full list on for the chat's turns from now on. */
export function markPackUsed(chatId: string, server: string): void {
  if (!TOOL_PACKS.some(pack => pack.server === server)) return;
  const used = usedPacks.get(chatId) ?? new Set<string>();
  if (used.has(server)) return;
  if (!usedPacks.has(chatId) && usedPacks.size >= 1024) usedPacks.delete(usedPacks.keys().next().value!);
  used.add(server); usedPacks.set(chatId, used);
}
/** Notes a provider event: a pack's tool call (direct or through its proxy) turns that pack on for the chat. Each domain
 *  notes the packs of its own servers (`servers`). */
export function notePackUse(chatId: string, method: string, params: Record<string, unknown>, servers: readonly string[] = TOOL_PACKS.map(pack => pack.server)): void {
  if (method !== 'item/started' && method !== 'item/completed') return;
  const item = params.item && typeof params.item === 'object' ? unwrapPackItem(params.item as Record<string, unknown>) : undefined;
  if (item?.type === 'mcpToolCall' && typeof item.server === 'string' && servers.includes(item.server)) markPackUsed(chatId, item.server);
}

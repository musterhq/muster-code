/**
 * #1323: connector tool packs on demand. Core tools are always in a turn; a connector's tools (apps, served by the engine's
 * `codex_apps` server) load only once the chat needs that connector:
 *  - the message names or picks it (requestedConnectorNames, the `app://` chip);
 *  - the chat used or loaded it earlier (a `codex_apps` tool call, or a load_connector call below), also after a restart;
 *  - the agent asks for it through the small muster_connectors lookup: find_connectors lists what is available by name and
 *    one-line description, load_connector turns one on.
 * Like a lazy tool search, the lookup costs two small schemas instead of every connector's schemas (835 tools measured).
 * The app-server reads its tool list when a session starts, so a connector loaded mid-turn reaches the agent on its next turn:
 * Muster starts that turn itself as soon as the current one completes.
 */
import type {TimelineItem} from '../shared/protocol.ts';
import {connectorAppIds, requestedConnectorNames, type ConnectorApp} from './context-budget.ts';
import {toolText, type ToolSpec} from './governance/tool-host.ts';
import type {McpToolResult} from './sandbox-registry.ts';

export const CONNECTOR_MCP = 'muster_connectors';
/** The server the app-server runs connector (apps) tools under. */
export const CODEX_APPS_SERVER = 'codex_apps';
export const FIND_CONNECTORS_TOOL = 'find_connectors', LOAD_CONNECTOR_TOOL = 'load_connector';
export const CONNECTOR_TOOL_SPECS: readonly ToolSpec[] = [
  {name: FIND_CONNECTORS_TOOL, description: 'List the connectors (apps such as Gmail, Google Drive, Figma) you can load in this chat, by name and one-line description. Optional query filters them.',
    inputSchema: {type: 'object', properties: {query: {type: 'string'}}}},
  {name: LOAD_CONNECTOR_TOOL, description: 'Load connectors by name or id so their tools are available from your next turn, which Muster starts right after this one.',
    inputSchema: {type: 'object', properties: {names: {type: 'array', items: {type: 'string'}}}, required: ['names']}},
];
/** Added to the developer instructions of a chat that gets the lookup. */
export const CONNECTOR_TOOL_NOTE = `Connectors (apps such as Gmail, Google Drive, Slack or Figma) load only when this chat needs one. If the task needs a connector whose tools you do not have, call ${CONNECTOR_MCP} ${FIND_CONNECTORS_TOOL}, then ${LOAD_CONNECTOR_TOOL}, then end the turn with one short line; Muster starts your next turn with its tools.`;
const MAX_LISTED = 100;

const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const args = (value: unknown): Record<string, unknown> => { if (typeof value === 'string') { try { return record(JSON.parse(value)); } catch { return {}; } } return record(value); };
/** The names a load_connector call asked for (an array, or one string). */
export function loadNames(raw: unknown): string[] {
  const value = args(raw).names;
  const list = Array.isArray(value) ? value : typeof value === 'string' ? [value] : [];
  return list.filter((name): name is string => typeof name === 'string' && !!name.trim() && name.length <= 200).map(name => name.trim()).slice(0, 20);
}
/** The connector a `codex_apps` tool belongs to: a tool the catalog lists under it. */
function appOfTool(tool: unknown, catalog: readonly ConnectorApp[]): string | undefined {
  if (typeof tool !== 'string' || !tool) return undefined;
  return catalog.find(app => app.tools?.includes(tool))?.id;
}

/** The connectors a chat's history says it needs: named in a message, used, or loaded. Only ids the catalog knows. */
export function historyConnectors(items: readonly TimelineItem[], catalog: readonly ConnectorApp[]): string[] {
  if (!catalog.length) return [];
  const names = new Set<string>(), ids = new Set<string>();
  for (const item of items) {
    if (item.kind === 'user') { for (const name of requestedConnectorNames(item.text)) names.add(name); continue; }
    if (item.kind !== 'tool' || item.status === 'failed' || item.status === 'cancelled') continue;
    const data = item.data ?? {};
    if (data.server === CONNECTOR_MCP && data.tool === LOAD_CONNECTOR_TOOL) for (const name of loadNames(data.arguments)) names.add(name);
    else if (data.server === CODEX_APPS_SERVER) { const id = appOfTool(data.tool, catalog); if (id) ids.add(id); }
  }
  for (const id of connectorAppIds(names, catalog)) ids.add(id);
  return [...ids];
}

/** Which connectors each chat needs, remembered since Muster started and seeded from the chat's history on first use. */
export class ConnectorUse {
  private readonly chats = new Map<string, Set<string>>();
  private readonly pending = new Map<string, Set<string>>();
  /** The connector ids this chat needs so far (history read once per chat, then kept up to date from events and loads). */
  ids(chatId: string, history: () => readonly TimelineItem[], catalog: readonly ConnectorApp[]): string[] {
    let known = this.chats.get(chatId);
    if (!known) {
      if (!catalog.length) return [];
      known = new Set(historyConnectors(history(), catalog));
      if (this.chats.size >= 1024) this.chats.delete(this.chats.keys().next().value!);
      this.chats.set(chatId, known);
    }
    return [...known];
  }
  /** What the chat has loaded so far, without reading its history. */
  peek(chatId: string): string[] { return [...this.chats.get(chatId) ?? []]; }
  /** A provider event: a connector tool the chat ran keeps that connector loaded. */
  noteEvent(chatId: string, method: string, params: Record<string, unknown>, catalog: () => readonly ConnectorApp[]): void {
    if (method !== 'item/completed') return;
    const item = record(params.item);
    if (item.type !== 'mcpToolCall' || item.server !== CODEX_APPS_SERVER) return;
    const id = appOfTool(item.tool, catalog());
    if (id) this.chats.get(chatId)?.add(id);
  }
  /** load_connector: the ids are loaded from the chat's next turn; returns the ones that were not loaded yet. */
  load(chatId: string, ids: readonly string[]): string[] {
    const known = this.chats.get(chatId) ?? new Set<string>();
    const added = ids.filter(id => !known.has(id));
    for (const id of added) known.add(id);
    this.chats.set(chatId, known);
    if (added.length) this.pending.set(chatId, new Set([...this.pending.get(chatId) ?? [], ...added]));
    return added;
  }
  /** Connectors loaded during the turn that just ended (once): Muster continues the chat so the agent gets their tools. */
  takeLoaded(chatId: string): string[] { const ids = [...this.pending.get(chatId) ?? []]; this.pending.delete(chatId); return ids; }
  forget(chatId: string): void { this.chats.delete(chatId); this.pending.delete(chatId); }
}

const label = (app: ConnectorApp) => `${app.name} (${app.id})`;
/** Runs one muster_connectors call for a chat. `catalog` is what the chat's route lists; `loaded` what the chat already has. */
export function callConnectorTool(use: ConnectorUse, chatId: string, catalog: readonly ConnectorApp[], tool: string, input: Record<string, unknown>, loaded: readonly string[] = use.peek(chatId)): McpToolResult {
  if (!catalog.length) return toolText('No connectors are available to this chat.', true);
  if (tool === FIND_CONNECTORS_TOOL) {
    const query = typeof input.query === 'string' ? input.query.trim().toLowerCase().slice(0, 200) : '';
    const rows = catalog.filter(app => !query || `${app.name} ${app.id} ${app.description ?? ''}`.toLowerCase().includes(query));
    if (!rows.length) return toolText(`No connector matches "${query}". Available: ${catalog.slice(0, 40).map(app => app.name).join(', ')}.`);
    const lines = rows.slice(0, MAX_LISTED).map(app => `- ${label(app)}${app.description ? `: ${app.description}` : ''} (${app.tools?.length ?? 0} tools${loaded.includes(app.id) ? ', loaded' : ''})`);
    return toolText([...lines, ...(rows.length > MAX_LISTED ? [`… ${rows.length - MAX_LISTED} more; narrow the query.`] : []), `Load one with ${LOAD_CONNECTOR_TOOL}.`].join('\n'));
  }
  if (tool === LOAD_CONNECTOR_TOOL) {
    const names = loadNames(input);
    if (!names.length) return toolText('Give the connector names to load.', true);
    const ids = connectorAppIds(names, catalog);
    if (!ids.length) return toolText(`No connector matches ${names.map(name => `"${name}"`).join(', ')}. Call ${FIND_CONNECTORS_TOOL} to see what is available.`, true);
    const added = use.load(chatId, ids), apps = ids.map(id => catalog.find(app => app.id === id)!);
    if (!added.length) return toolText(`${apps.map(app => app.name).join(', ')} ${apps.length === 1 ? 'is' : 'are'} already loaded in this chat.`);
    const newly = apps.filter(app => added.includes(app.id));
    return toolText(`Loaded ${newly.map(app => `${app.name} (${app.tools?.length ?? 0} tools)`).join(', ')}. Connector tools reach you at the start of your next turn: end this turn now with one short line; Muster starts your next turn right away with these tools, and you continue the task there.`);
  }
  return toolText(`Unknown connector tool ${tool}.`, true);
}

/** The message that starts the turn after a load. */
export function connectorsLoadedText(names: readonly string[]): string {
  const list = names.join(', ');
  return `The ${list} connector${names.length === 1 ? ' is' : 's are'} loaded now and ${names.length === 1 ? 'its' : 'their'} tools are in your tool list. Continue the task you were working on.`;
}

/**
 * F06: on-demand tool packs. Every Agent turn used to carry the full schema of each in-app browser tool (21 tools, about
 * 3K tokens) and each Muster computer-use tool (12 tools, about 1.6K), on every request of a chat that never used them.
 * Codex reads an MCP server's tool list once per thread and does not re-read it mid-turn (checked against Codex 0.180:
 * a `notifications/tools/list_changed` is ignored), so a tool that only appears later cannot be reached in the same
 * turn. A pack therefore stays callable through one small proxy tool per server:
 *
 *   browser_tool({tool: "browser_click", arguments: {ref: "e12"}})
 *
 * The server runs the real tool (same checks, same bridge), and the runtime unwraps the call before anything else sees
 * it, so the transcript, approvals, Project tool rules and the ledger still see `muster_browser / browser_click`.
 * A call without `tool` answers with every tool's parameters; a call that misses a required argument answers with that
 * tool's parameters and runs nothing. Once a chat used a pack, its next turns get the full schemas again (static per run,
 * so the provider's prompt cache stays intact within a run). Routes other than Codex, and models with tool search (they
 * defer MCP schemas anyway), always get the full list. Pure: shared by main (the servers) and the runtime.
 *
 * #1247: the office tools (office_setup, office_render, office_verify) are a pack too; their proxy, office_tool, is resolved
 * by the office tool host. A message that names an office file also turns the office pack's full list on (domains/office.ts).
 */
import {BROWSER_MCP, BROWSER_NOTE, BROWSER_PROXY_TOOL, COMPUTER_MCP, COMPUTER_PROXY_TOOL, LAZY_BROWSER_NOTE, LAZY_COMPUTER_NOTE, MUSTER_COMPUTER_NOTE} from './computer-use.ts';
import {LAZY_OFFICE_TOOLS_NOTE, OFFICE_MCP, OFFICE_PROXY_TOOL, OFFICE_TOOLS_NOTE} from './office-tools.ts';

/** Set to "1" in a server's environment (`mcp_servers.<server>.env`) to list only its proxy tool. */
export const LAZY_TOOLS_ENV = 'MUSTER_LAZY_TOOLS';
export interface PackToolSpec { name: string; description: string; inputSchema: Record<string, unknown> }
export interface ToolPack { server: string; proxy: string; lazyNote: string; fullNote: string }
export const BROWSER_PACK: ToolPack = {server: BROWSER_MCP, proxy: BROWSER_PROXY_TOOL, lazyNote: LAZY_BROWSER_NOTE, fullNote: BROWSER_NOTE};
export const COMPUTER_PACK: ToolPack = {server: COMPUTER_MCP, proxy: COMPUTER_PROXY_TOOL, lazyNote: LAZY_COMPUTER_NOTE, fullNote: MUSTER_COMPUTER_NOTE};
/** #1247: the office tools (setup, render, verify). Their note is the tool sentence only; the skill paths around it stay. */
export const OFFICE_PACK: ToolPack = {server: OFFICE_MCP, proxy: OFFICE_PROXY_TOOL, lazyNote: LAZY_OFFICE_TOOLS_NOTE, fullNote: OFFICE_TOOLS_NOTE};
export const TOOL_PACKS: readonly ToolPack[] = [BROWSER_PACK, COMPUTER_PACK, OFFICE_PACK];
export const lazyEnvKey = (pack: ToolPack) => `mcp_servers.${pack.server}.env.${LAZY_TOOLS_ENV}`;

/** The one tool a lazy server lists. */
export function proxySpec(pack: ToolPack): PackToolSpec {
  return {name: pack.proxy, description: `Runs a ${pack.server} tool by name (see your notes). Without tool: every tool's parameters.`,
    inputSchema: {type: 'object', properties: {tool: {type: 'string'}, arguments: {type: 'object'}}}};
}

const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
/** Models sometimes send `arguments` as a JSON string; both mean the same call. */
const innerArgs = (value: unknown): Record<string, unknown> => {
  if (typeof value === 'string') { try { return record(JSON.parse(value)); } catch { return {}; } }
  return record(value);
};
const describe = (spec: PackToolSpec) => `${spec.name}: ${spec.description}\nparameters: ${JSON.stringify(spec.inputSchema)}`;

export type ProxyCall = {run: string; arguments: Record<string, unknown>} | {answer: string; isError?: true};
/** What a proxy call does: run a real tool, or answer with parameters (or why not) without running anything. */
export function resolveProxyCall(specs: readonly PackToolSpec[], raw: unknown): ProxyCall {
  const args = record(raw), tool = typeof args.tool === 'string' ? args.tool.trim() : '';
  if (!tool) return {answer: specs.map(describe).join('\n\n')};
  const spec = specs.find(row => row.name === tool);
  if (!spec) return {answer: `There is no tool "${tool.slice(0, 80)}" here. Tools: ${specs.map(row => row.name).join(', ')}.`, isError: true};
  const inner = innerArgs(args.arguments), required = Array.isArray(spec.inputSchema.required) ? spec.inputSchema.required as string[] : [];
  const missing = required.filter(key => inner[key] === undefined);
  if (missing.length) return {answer: `${tool} needs ${missing.join(', ')}; nothing ran. ${describe(spec)}`, isError: true};
  return {run: tool, arguments: inner};
}

/** A proxy call as the real tool call it ran; anything else unchanged. Keeps `arguments` a string when it came as one. */
export function unwrapPackItem<T extends Record<string, unknown>>(item: T): T {
  if (item.type !== 'mcpToolCall') return item;
  const pack = TOOL_PACKS.find(row => row.server === item.server && row.proxy === item.tool);
  if (!pack) return item;
  const args = innerArgs(item.arguments), tool = typeof args.tool === 'string' ? args.tool.trim() : '';
  if (!tool) return item;
  const inner = innerArgs(args.arguments);
  return {...item, tool, arguments: typeof item.arguments === 'string' ? JSON.stringify(inner) : inner};
}

const findToolParams = (value: unknown, depth = 0): Record<string, unknown> | undefined => {
  if (depth > 4 || !value || typeof value !== 'object') return undefined;
  const row = value as Record<string, unknown>;
  if (row.tool_params && typeof row.tool_params === 'object') return row.tool_params as Record<string, unknown>;
  for (const child of Object.values(row)) { const found = findToolParams(child, depth + 1); if (found) return found; }
  return undefined;
};
/** A provider event or request with proxy calls unwrapped: `item` rows, MCP approval requests, and the tool name in an
 *  MCP approval prompt ("… to run tool "computer_tool"?" names the real tool instead). */
export function unwrapPackParams(method: string, params: Record<string, unknown>): Record<string, unknown> {
  if (params.item && typeof params.item === 'object' && !Array.isArray(params.item)) {
    const item = unwrapPackItem(params.item as Record<string, unknown>);
    return item === params.item ? params : {...params, item};
  }
  if (method === 'item/mcpToolCall/requestApproval') {
    const item = unwrapPackItem({type: 'mcpToolCall', server: params.server ?? params.serverName, tool: params.tool, arguments: params.arguments});
    return item.tool === params.tool ? params : {...params, tool: item.tool, arguments: item.arguments};
  }
  const prompt = params.message;
  if (typeof prompt === 'string' && TOOL_PACKS.some(pack => prompt.includes(`"${pack.proxy}"`))) {
    const tool = findToolParams(params)?.tool;
    if (typeof tool !== 'string' || !/^[a-z_]{1,64}$/.test(tool)) return params;
    let message = prompt;
    for (const pack of TOOL_PACKS) message = message.replace(`"${pack.proxy}"`, `"${tool}"`);
    return {...params, message};
  }
  return params;
}

/** Switches the packs a run carries back to the full tool lists (and their notes): for routes other than Codex, and for
 *  models with tool search. Leaves every other override and note as it was. */
export function fullToolPacks<O extends Record<string, unknown> | undefined>(instructions: string | undefined, overrides: O): {instructions: string | undefined; overrides: O} {
  let notes = instructions, next = overrides;
  for (const pack of TOOL_PACKS) {
    if (notes?.includes(pack.lazyNote)) notes = notes.replace(pack.lazyNote, pack.fullNote);
    if (next && lazyEnvKey(pack) in next) { const {[lazyEnvKey(pack)]: _lazy, ...rest} = next; next = rest as O; }
  }
  return {instructions: notes, overrides: next};
}

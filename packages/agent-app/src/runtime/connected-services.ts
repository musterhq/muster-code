/**
 * Connected services for hosted runs (Muster Server). A hosted turn is chat only: no shell, no files, no host browser, no stdio
 * tool bridge. The one thing it may reach is the connected services of the person it runs for, through two native tools. The server
 * decides who that person is and whether this run may have them at all; the runtime only opens a session when the run starts,
 * hands the provider `list`, `tools` and `call` (never `close`), and ends the session when the run settles, however it ends.
 * The model chooses a service, a tool and arguments. It never names a person, a grant, a token or a header: anything else in a
 * call is dropped here and refused again by the server.
 */
import {redactSecrets} from './secret-redaction.ts';
import type {ToolResult} from './adapters/http-tools.ts';

export const CONNECTED_LIST_TOOL = 'connected_services_list';
export const CONNECTED_CALL_TOOL = 'connected_services_call';
export const CONNECTED_TOOLS: ReadonlySet<string> = new Set([CONNECTED_LIST_TOOL, CONNECTED_CALL_TOOL]);
/** The timeline shows these like any other MCP tool row. */
export const CONNECTED_MCP = 'muster_connected_services';

export interface ConnectedServices {
  /** What this person has connected, and where: never tokens or addresses. */
  list(): Promise<Array<{workspace: string; connection: string; name: string; accounts: string[]}>>;
  tools(input: {workspace?: string; connection: string; account?: string}): Promise<unknown>;
  call(input: {workspace?: string; connection: string; account?: string; tool: string; arguments?: Record<string, unknown>}): Promise<unknown>;
}
/** What the server hands the runtime: the same, plus the end of the run. Adapters never see `close`. */
export interface ConnectedSession extends ConnectedServices { close(): void }
/** What the runtime tells the server about the run. The server alone decides the person. */
export interface ConnectedRun { chatId: string; requestId: string; scheduled: boolean }
export type OpenConnectedServices = (run: ConnectedRun) => Promise<ConnectedSession | undefined>;

/** Automations send with `auto-<automation>-<time>`. The runtime's own continuations (`auto-limit-…`, `auto-restart-…`) are not scheduled runs. */
export const isScheduledRequest = (requestId: string): boolean => requestId.startsWith('auto-') && !/^auto-(?:limit|restart)-/.test(requestId);
/** The provider-facing view of a session: the end of the run is the runtime's to decide. */
export const forProvider = (session: ConnectedSession): ConnectedServices => ({list: () => session.list(), tools: input => session.tools(input), call: input => session.call(input)});

const OUTPUT_LIMIT = 64 * 1024;
const spec = (name: string, description: string, properties: Record<string, unknown>, required: string[]) => ({type: 'function' as const, function: {name, description, parameters: {type: 'object', properties, required}}});
const text = (description: string) => ({type: 'string', description});

export function connectedToolSpecs() {
  const where = {workspace: text('The workspace the service is connected in. Needed only when the same service is connected in more than one.'), account: text('Which connected account, when there is more than one for this service.')};
  return [
    spec(CONNECTED_LIST_TOOL, 'List the services you have connected, or, with `connection`, the tools that one service offers.', {connection: text('A service id from the list. Omit it to list your connected services.'), ...where}, []),
    spec(CONNECTED_CALL_TOOL, 'Call one tool of a service you have connected, as yourself. The call is checked again by the server every time.', {connection: text('A service id from the list'), tool: text('The tool name from the service\'s tool list'), arguments: {type: 'object', description: 'The tool\'s arguments'}, ...where}, ['connection', 'tool']),
  ];
}
export const connectedInstructions = () => `You are in a shared Muster Server chat: you have no shell, files or browser here. You can use the services this person has connected with two tools: ${CONNECTED_LIST_TOOL} (what is connected; with a connection, that service's tools) and ${CONNECTED_CALL_TOOL}. Always list before you call. Calls run as this person and nobody else; you cannot choose another account. If a service is not connected, say so and ask the person to connect it in Settings.`;

const str = (value: unknown) => typeof value === 'string' && value && value.length <= 200 ? value : undefined;
const shown = (value: unknown): string => {
  const parts = value && typeof value === 'object' && Array.isArray((value as {content?: unknown}).content) ? (value as {content: Array<{type?: string; text?: unknown}>}).content : undefined;
  const body = parts ? parts.map(part => part.type === 'text' && typeof part.text === 'string' ? part.text : `[${part.type ?? 'content'}]`).join('\n') : JSON.stringify(value ?? null);
  const clipped = body.length > OUTPUT_LIMIT ? `${body.slice(0, OUTPUT_LIMIT)}\n[output cut at ${OUTPUT_LIMIT} characters]` : body;
  return redactSecrets(clipped);
};

/** Runs one of the two tools. A failing service is a failed tool result the model reads, never a failed turn. */
export async function runConnectedTool(name: string, args: Record<string, unknown>, services: ConnectedServices): Promise<{content: string; ok: boolean}> {
  const fail = (message: string) => ({content: redactSecrets(message), ok: false});
  const connection = str(args.connection), workspace = str(args.workspace), account = str(args.account);
  const pick = {...(workspace ? {workspace} : {}), ...(account ? {account} : {})};
  try {
    if (name === CONNECTED_LIST_TOOL) {
      if (!connection) return {content: shown(await services.list()), ok: true};
      return {content: shown(await services.tools({connection, ...pick})), ok: true};
    }
    const tool = str(args.tool);
    if (!connection || !tool) return fail('Say which connected service (connection) and which of its tools to call.');
    if (args.arguments !== undefined && (!args.arguments || typeof args.arguments !== 'object' || Array.isArray(args.arguments))) return fail('The arguments must be an object.');
    const reply = await services.call({connection, tool, ...pick, ...(args.arguments !== undefined ? {arguments: args.arguments as Record<string, unknown>} : {})});
    const isError = !!reply && typeof reply === 'object' && (reply as {isError?: unknown}).isError === true;
    return {content: shown(reply), ok: !isError};
  } catch (error) {
    return fail(error instanceof Error ? error.message.slice(0, 500) : 'The connected service could not be reached.');
  }
}

/** A chat-only run reaches exactly two tools. Anything else the model names (a shell, a file, the browser) is refused, never run.
 *  The timeline row names the service and tool but keeps the arguments and the answer out of the stored transcript. */
export async function runHostedTool(call: {id: string; name: string; arguments: string}, input: {connectedServices?: ConnectedServices; onEvent: (method: string, params: Record<string, unknown>) => void}, base: {threadId: string; turnId?: string}): Promise<ToolResult> {
  if (!input.connectedServices || !CONNECTED_TOOLS.has(call.name)) return {content: 'This tool is not available in this chat.', ok: false};
  let args: unknown;
  try { args = call.arguments ? JSON.parse(call.arguments) : {}; } catch { return {content: 'The tool arguments were not valid JSON.', ok: false}; }
  if (!args || typeof args !== 'object' || Array.isArray(args)) return {content: 'The tool arguments must be an object.', ok: false};
  const record = args as Record<string, unknown>;
  const shown = {type: 'mcpToolCall', server: CONNECTED_MCP, tool: call.name === CONNECTED_CALL_TOOL ? `${typeof record.connection === 'string' ? record.connection.slice(0, 60) : '?'}.${typeof record.tool === 'string' ? record.tool.slice(0, 80) : '?'}` : call.name, id: call.id};
  input.onEvent('item/started', {...base, item: shown});
  const result = await runConnectedTool(call.name, record, input.connectedServices);
  input.onEvent('item/completed', {...base, item: {...shown, status: result.ok ? 'completed' : 'failed'}});
  return result;
}

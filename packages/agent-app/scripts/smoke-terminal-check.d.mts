export interface ToolResult { isError: boolean; text: string }
export interface AgentReport { positive: ToolResult; cross: ToolResult; pids?: number[] }
export const CHAT_BINDING_REFUSED: string;
export const TERMINAL_NOT_ALLOWED_PREFIX: string;
export const TERMINAL_EMPTY: string;
export const TERMINAL_NOT_REACHABLE_PREFIX: string;
export const REPORT_PREFIX: string;
export const READ_PROMPT: string;
export function uniqueMarker(): string;
export function splitEcho(marker: string): string;
export function parseAgentReport(text: string): AgentReport;
export function assertTerminalReadResult(result: Partial<ToolResult> | undefined, marker: string): string;
export function assertCrossChatRefused(result: Partial<ToolResult> | undefined, marker?: string): string;

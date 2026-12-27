// Checks for the agent terminal tool in scripts/smoke-packaged.mjs (MUS-SPEC-10-1247A), shared with its unit test so the
// smoke and the test judge a read_thread_terminal answer the same way. A refusal is never a pass.
import {randomBytes} from 'node:crypto';

export const CHAT_BINDING_REFUSED = 'This tool call was refused: its chat token does not match the chat id.';
export const TERMINAL_NOT_ALLOWED_PREFIX = 'The user has not allowed this chat to read their terminal.';
export const TERMINAL_EMPTY = '[terminal has no output yet]';
export const TERMINAL_NOT_REACHABLE_PREFIX = 'Muster’s terminal is not reachable';
export const REPORT_PREFIX = 'MUSTER_SMOKE_REPORT ';
export const READ_PROMPT = 'READ_TERMINAL';

/** A marker no earlier run, shell banner or prompt can contain. */
export function uniqueMarker() { return `MUSTER_SMOKE_${randomBytes(8).toString('hex').toUpperCase()}`; }

/** A shell command that prints the marker without the typed line containing it: the echo of the input stays split.
 *  POSIX shells and PowerShell (Muster's Windows terminal) both join `a""b` into `ab`. */
export function splitEcho(marker) {
  const cut = Math.floor(marker.length / 2);
  return `echo ${marker.slice(0, cut)}""${marker.slice(cut)}\r`;
}

/** The report line the smoke ACP agent answers with; throws when the chat holds anything else. */
export function parseAgentReport(text) {
  const at = typeof text === 'string' ? text.indexOf(REPORT_PREFIX) : -1;
  if (at < 0) throw new Error(`the smoke agent did not report a terminal read. It said: ${JSON.stringify(String(text ?? '').slice(0, 400))}`);
  const line = text.slice(at + REPORT_PREFIX.length).split('\n')[0];
  const report = JSON.parse(line);
  for (const key of ['positive', 'cross']) if (!report?.[key] || typeof report[key].text !== 'string') throw new Error(`the smoke agent report has no ${key} result`);
  return report;
}

function refusalReason(text) {
  if (text.includes(CHAT_BINDING_REFUSED)) return 'refused the chat token';
  if (text.startsWith(TERMINAL_NOT_ALLOWED_PREFIX)) return 'said the chat is not allowed to read the terminal';
  if (text.startsWith(TERMINAL_NOT_REACHABLE_PREFIX)) return 'could not reach Muster';
  if (/^(NO_TOOL|RPC_ERROR|CALL_FAILED) /.test(text)) return 'failed';
  return undefined;
}

/** The chat's own token read its own terminal: no error, no refusal, and the marker the terminal printed. */
export function assertTerminalReadResult(result, marker) {
  if (!marker) throw new Error('no terminal marker to look for');
  const text = typeof result?.text === 'string' ? result.text : '';
  const reason = refusalReason(text) ?? (result?.isError ? 'returned an error' : undefined);
  if (reason) throw new Error(`read_thread_terminal ${reason}: ${JSON.stringify(text.slice(0, 300))}`);
  if (!text.trim() || text.trim() === TERMINAL_EMPTY) throw new Error('read_thread_terminal returned no terminal output');
  if (!text.includes(marker)) throw new Error(`read_thread_terminal did not return the terminal marker. Got: ${JSON.stringify(text.slice(-300))}`);
  return text;
}

/** The same token presented with another chat's id: refused by the chat binding, not merely failing. */
export function assertCrossChatRefused(result, marker) {
  const text = typeof result?.text === 'string' ? result.text : '';
  if (result?.isError !== true || text !== CHAT_BINDING_REFUSED) throw new Error(`a token issued for one chat was not refused for another chat: ${JSON.stringify({isError: result?.isError, text: text.slice(0, 300)})}`);
  if (marker && text.includes(marker)) throw new Error('the refused cross-chat call leaked terminal output');
  return text;
}

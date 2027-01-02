import type {Chat, ChatPermissionMode} from '../shared/protocol.ts';
import {asSentence} from './admission-retry.ts';
import {MODEL_ACCESS_MESSAGE} from '../shared/model-access.ts';
import {redactSecrets} from './secret-redaction.ts';

/** A task may span many provider turns. Its durable lifetime belongs to the
 * service; core budget support must be feature-detected before dispatch. */
export interface ProviderBudgets {
  idleMs?: number;
  requestMs?: number;
  turnMs?: number;
  taskMs?: number;
}
/** The largest budget the core accepts (≈24.8 days): effectively no limit. */
export const UNLIMITED_MS = 2_147_483_647;
/** Agent Mode never cuts a turn off: no absolute turn ceiling and no silence
 * watchdog (long, quiet builds and subagent waits are normal). A run ends when it
 * finishes or the user stops it. Only individual RPC requests keep a timeout. */
export const DEFAULT_AGENT_PROVIDER_BUDGETS = Object.freeze({
  idleMs: UNLIMITED_MS,
  requestMs: 30_000,
  turnMs: UNLIMITED_MS,
});
/** Ceiling the core applies when budgets are unsupported: max(idle*8, 15min) with its legacy 180s idle default. */
export const LEGACY_CORE_TURN_CEILING_MS = Math.max(180_000 * 8, 15 * 60_000);
/** One line that states which ceiling a turn really runs under; for logs and diagnostics. */
export function lifecycleDiagnostic(lifecycleSupported: boolean): string {
  const minutes = (ms: number) => `${Math.round(ms / 60_000)}m`;
  if (lifecycleSupported) return `Core run lifecycle v1: no turn or idle cutoff (runs end when finished or stopped); request timeout ${Math.round(DEFAULT_AGENT_PROVIDER_BUDGETS.requestMs / 1000)}s; cancellation is native.`;
  return `Bundled core has no CODEX_RUN_LIFECYCLE_VERSION: only the idle timeout is honoured and every turn is killed at the legacy ceiling of ${LEGACY_CORE_TURN_CEILING_MS}ms (${minutes(LEGACY_CORE_TURN_CEILING_MS)}). Rebuild dist/runtime/core-client.cjs with MUSTER_CORE_CLIENT_ENTRY pointing at a lifecycle-aware core.`;
}
export function coreBudgetOptions(budgets?: ProviderBudgets, lifecycleSupported = false): { timeoutMs?: number; budgets?: Omit<ProviderBudgets, 'taskMs'> } {
  for (const [name, value] of Object.entries(budgets ?? {})) {
    if (value === undefined) continue;
    if (!Number.isSafeInteger(value) || value <= 0 || value > 2_147_483_647) {
      throw new Error(`Provider ${name} must be a positive finite millisecond budget no greater than 2147483647.`);
    }
    if (name === 'taskMs' || !['idleMs', 'requestMs', 'turnMs'].includes(name) || (!lifecycleSupported && name !== 'idleMs')) throw new Error(`Independent provider ${name} is unsupported by the bundled core. No turn was started.`);
  }
  if (lifecycleSupported) return {budgets: {
    idleMs: budgets?.idleMs ?? DEFAULT_AGENT_PROVIDER_BUDGETS.idleMs,
    requestMs: budgets?.requestMs ?? DEFAULT_AGENT_PROVIDER_BUDGETS.requestMs,
    turnMs: budgets?.turnMs ?? DEFAULT_AGENT_PROVIDER_BUDGETS.turnMs,
  }};
  return budgets?.idleMs === undefined ? {} : { timeoutMs: budgets.idleMs };
}

export interface ProviderRecovery {
  kind: 'admission-rejected' | 'recovery-needed' | 'failed' | 'cancelled';
  /** Advisory only. This adapter never resends a prompt automatically. */
  retryable: boolean;
  reason: string;
  /** Set when the provider rejected the credentials (HTTP 401/403): the fix is in Accounts & providers, not a retry. */
  auth?: {providerId: string; status: 401 | 403};
  /** #1324: the credentials work but cannot use the chosen model (403 "model not allowed"): the fix is another model. */
  modelAccess?: {providerId: string; model?: string};
}

/** #1324: provider wording for "this key or account may not use this model", as OpenAI-compatible routers, LiteLLM-style
 *  proxies, OpenAI, Anthropic and the app-server coding client report it. Each phrase names the model, so a plain 403 stays a sign-in problem. */
const MODEL_ACCESS = new RegExp([
  String.raw`\bmodel[_ -]not[_ -](?:allowed|permitted|authori[sz]ed|entitled)\b`,
  String.raw`\bmodel[_ -](?:access[_ -]denied|forbidden)\b`,
  String.raw`\bnot (?:allowed|permitted|authori[sz]ed|entitled) to (?:use|access|call|request|sample from)\b[^.]{0,60}\bmodels?\b`,
  String.raw`\b(?:no|(?:do|does|did)(?: not|n[’']t) have|lacks?|without) access to (?:the |this |that )?(?:requested |selected |specified )?models?\b`,
  String.raw`\b(?:permission|access) (?:to|for) (?:use |access |call )?(?:the |this |that )?(?:requested |selected |specified )?models?\b`,
  String.raw`\bmodels?\b[^.]{0,60}\b(?:is |are )?not (?:allowed|permitted|enabled|available) (?:for|on|with) (?:this|your) (?:api key|key|account|plan|subscription|organi[sz]ation|org|project|team|user|tier)\b`,
].join('|'), 'i');
/** Anthropic's 403 `permission_error` names "the specified resource": on a Messages request that resource is the model. */
const PERMISSION_RESOURCE = /\bpermission to use the specified (?:resource|model)\b/i;
/** Words of a real sign-in failure: these stay on the sign-in path even when the text also names a model. */
const CREDENTIAL_FAILURE = /\bexpired\b|\brevoked\b|\b(?:invalid|incorrect|missing|bad) (?:api[ _-]?key|key|token|bearer token|credentials?)\b|\binvalid_api_key\b|\bunauthenticated\b/i;

/** #1324: the provider refused the chosen model for these credentials. Only a 401/403 (or a failure without a status) can be
 *  one; a 404 "model not found", a 429 or a 5xx never is. Such a refusal answers the same way every time: it is never retried. */
export function modelAccessDenied(statusCode: number | undefined, message = ''): boolean {
  if (statusCode !== undefined && statusCode !== 401 && statusCode !== 403) return false;
  if (!message || CREDENTIAL_FAILURE.test(message)) return false;
  if (MODEL_ACCESS.test(message)) return true;
  return PERMISSION_RESOURCE.test(message) && (statusCode === 403 || /\b403\b|\bpermission_error\b|\bforbidden\b/i.test(message));
}
/** The HTTP status and text of a provider error in any lane's shape: an app-server `error` notification's `{message, codexErrorInfo:
 *  {…: {httpStatusCode}}, additionalDetails}`, an HTTP body `{error: {message, type}}`, or a thrown error with a nested cause. */
export function providerErrorParts(error: unknown): {statusCode?: number; text: string} {
  const parts: string[] = [], seen = new Set<unknown>();
  let statusCode: number | undefined;
  const visit = (value: unknown, depth: number) => {
    if (value === null || value === undefined || depth > 4 || seen.has(value)) return;
    if (typeof value === 'string') { parts.push(value); return; }
    if (typeof value !== 'object') return;
    seen.add(value);
    const entry = value as Record<string, unknown>;
    for (const key of ['statusCode', 'httpStatusCode', 'status']) {
      const code = entry[key];
      if (statusCode === undefined && typeof code === 'number' && code >= 100 && code <= 599) statusCode = code;
    }
    for (const key of ['message', 'additionalDetails', 'details', 'type', 'code']) if (typeof entry[key] === 'string') parts.push(entry[key] as string);
    for (const [key, child] of Object.entries(entry).slice(0, 20)) if (child && typeof child === 'object' && key !== 'headers') visit(child, depth + 1);
  };
  visit(error, 0);
  return {...(statusCode !== undefined ? {statusCode} : {}), text: parts.join(' ').replace(/\s+/g, ' ').trim().slice(0, 2000)};
}
/** The never-retried recovery for a model the credentials cannot use. The provider's own words follow, when it gave any. */
export function modelAccessRecovery(provider: {id: string}, model: string | undefined, detail = ''): ProviderRecovery {
  const said = redactSecrets(detail.replace(/\s+/g, ' ').trim().slice(0, 300));
  return {kind: 'failed', retryable: false, modelAccess: {providerId: provider.id, ...(model ? {model} : {})},
    reason: `${MODEL_ACCESS_MESSAGE}${said ? ` Provider response: ${said}` : ''}`};
}

/** 401/403 from the status code, or from provider error text ("HTTP 401", "401 Unauthorized", "invalid api key"). */
export function authFailureStatus(statusCode: number | undefined, message = ''): 401 | 403 | undefined {
  if (statusCode === 401 || statusCode === 403) return statusCode;
  if (/\b403\b[^.]{0,40}\bforbidden\b|\bHTTP 403\b|\bstatus(?: code)?:? 403\b/i.test(message)) return 403;
  if (/\bHTTP 401\b|\b401\b[^.]{0,40}\b(?:unauthori[sz]ed|authentication)\b|\bstatus(?: code)?:? 401\b|\b(?:invalid|incorrect|missing) (?:api[ _-]?key|bearer token)\b|\binvalid_api_key\b/i.test(message)) return 401;
  return undefined;
}
/** The actionable, never-retried recovery for rejected credentials. The provider's own words follow, when it gave any. */
export function authRecovery(provider: {id: string; name: string}, status: 401 | 403, detail = ''): ProviderRecovery {
  const said = detail.replace(/\s+/g, ' ').trim().slice(0, 300);
  return {kind: 'failed', retryable: false, auth: {providerId: provider.id, status},
    reason: `${provider.name} rejected the request (${status}). Your API key or sign-in for this provider is missing or expired. Open Accounts & providers to fix it.${said ? ` Provider response: ${said}` : ''}`};
}
export interface DispatchResult {
  status: 'completed' | 'failed';
  errorMessage?: string;
  dispatchState?: 'not-dispatched' | 'dispatched' | 'unknown';
  turnId?: string;
  failure?: {statusCode?: number};
}
export function classifyProviderFailure(result: DispatchResult, evidence: { activity: boolean; terminal: boolean; cancelled: boolean; resetEta?: string; provider?: {id: string; name: string}; model?: string }): ProviderRecovery | undefined {
  const definitelyNotDispatched = result.dispatchState === 'not-dispatched' && !result.turnId && !evidence.activity;
  // A user Stop is a normal ending, never a failure. The native app-server is
  // local and owned by this chat: once it is interrupted (or closed after the
  // grace period) nothing keeps running for this turn, so the chat settles idle
  // and the composer stays usable (F42/F43).
  if (evidence.cancelled) return {
    kind: 'cancelled', retryable: false,
    reason: definitelyNotDispatched || evidence.terminal ? 'Stopped. This attempt will not resume automatically.' : 'Stopped. The provider process for this turn was shut down.',
  };
  if (result.status !== 'failed') return undefined;
  // #1324: a model these credentials may not use is refused the same way every time: never retried, and never a sign-in problem.
  if (evidence.provider && modelAccessDenied(result.failure?.statusCode, result.errorMessage)) return modelAccessRecovery(evidence.provider, evidence.model, result.errorMessage);
  // Rejected credentials never succeed on a resend: no automatic retry, and say where to fix them.
  const auth = (definitelyNotDispatched || evidence.terminal) && evidence.provider ? authFailureStatus(result.failure?.statusCode, result.errorMessage) : undefined;
  if (auth) return authRecovery(evidence.provider!, auth, result.errorMessage);
  if (!definitelyNotDispatched && !evidence.terminal) return {
    kind: 'recovery-needed', retryable: false,
    reason: 'The provider may have accepted this turn. Inspect the existing thread before continuing; the prompt was not resent.',
  };
  if (definitelyNotDispatched && ([503, 429].includes(result.failure?.statusCode ?? 0) || /(?:\b(?:503|429)\b|chat admission capacity is temporarily unavailable)/i.test(result.errorMessage ?? ''))) return {
    kind: 'admission-rejected', retryable: true,
    reason: `${result.failure?.statusCode === 429 || /\b429\b/.test(result.errorMessage ?? '') ? `Rate limited by ${evidence.provider?.name ?? 'the provider'} (429).` : 'The provider is temporarily unavailable.'}${result.errorMessage ? ` ${asSentence(result.errorMessage.replace(/\s+/g, ' ').slice(0, 600))}` : ''} The request was not accepted. Try again later.${evidence.resetEta ? ` ${evidence.resetEta}` : ''}`,
  };
  // Keep the provider's own words: a generic sentence hid the real cause (F19/F45/F55).
  // A turn that provably never dispatched is safe to resend, so it is retryable.
  const detail = (result.errorMessage ?? '').replace(/\s+/g, ' ').trim().slice(0, 600);
  return { kind: 'failed', retryable: definitelyNotDispatched, reason: detail ? `The provider attempt failed: ${detail}` : 'The provider attempt failed.' };
}

/** Resolves a pending host approval as declined on cancellation and always
 * removes the listener. A late host answer cannot approve cancelled work. */
export async function requestWhileOwned<T>(signal: AbortSignal, request: () => Promise<T>): Promise<T | undefined> {
  if (signal.aborted) return undefined;
  let release = () => {};
  const cancelled = new Promise<undefined>(resolve => {
    const listener = () => resolve(undefined);
    signal.addEventListener('abort', listener, { once: true });
    release = () => signal.removeEventListener('abort', listener);
  });
  try {
    const response = await Promise.race([Promise.resolve().then(() => signal.aborted ? undefined : request()), cancelled]);
    return signal.aborted ? undefined : response;
  } finally { release(); }
}


/** Stored access is independent of conversation mode. Ask/Plan always clamp
 * effective privileges, including a saved Full selection for future Agent turns. */
export function providerAccessPolicy(chat: Pick<Chat, 'mode' | 'permissionMode'>): {
  permissionMode: ChatPermissionMode;
  sandbox: 'read-only' | 'workspace-write' | 'danger-full-access';
  approvalPolicy: 'never' | 'on-request' | 'untrusted';
  networkAccess: boolean;
} {
  if (chat.permissionMode !== undefined && !['read-only', 'workspace', 'auto', 'full'].includes(chat.permissionMode)) throw new Error('Invalid chat access policy.');
  const permissionMode = chat.mode === 'agent' ? chat.permissionMode ?? 'workspace' : 'read-only';
  return {
    permissionMode,
    sandbox: permissionMode === 'full' ? 'danger-full-access' : permissionMode === 'workspace' || permissionMode === 'auto' ? 'workspace-write' : 'read-only',
    // R5: Full still asks (and Muster auto-accepts) so a command that would stop the user's own processes can be held for approval.
    // #841: Auto asks about every untrusted command too, so Muster's rules settle the routine ones and show a card for the rest.
    approvalPolicy: permissionMode === 'workspace' ? 'on-request' : permissionMode === 'full' || permissionMode === 'auto' ? 'untrusted' : 'never',
    networkAccess: permissionMode === 'full',
  };
}

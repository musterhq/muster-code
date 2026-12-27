/**
 * Outside-text rule (handoff 1222): a run started by text from outside (a connector message, a webhook, an email, a
 * repository event) may read, but it cannot send, spend, delete or read credentials in that same run unless a person
 * approves that specific call. This file only classifies one tool call; the service decides what to do with the answer.
 *
 * It reuses the Auto-access read-only check (`autoApprove`) as the definition of "read-only" for commands, so there is one
 * list of safe reads, and adds the smallest set of risk words on top: four named classes, plus "unverified" for a call that
 * cannot be shown to be read-only (fail closed: an unknown tool is treated like an unknown sender).
 */
import { autoApproveCommand, commandText } from '../auto-approval.ts';

export type TaintKind = 'send' | 'spend' | 'delete' | 'credentials' | 'unverified';
export interface TaintRisk { kind: TaintKind; label: string }

const LABEL: Record<TaintKind, string> = {
  send: 'send something outside this computer',
  spend: 'spend money or start billable resources',
  delete: 'delete or overwrite data',
  credentials: 'read a credential or secret',
  unverified: 'run something that cannot be shown to be read-only',
};
const risk = (kind: TaintKind): TaintRisk => ({ kind, label: LABEL[kind] });

const CRED_PATH = /(?:\.ssh\/|\bid_(?:rsa|ed25519|ecdsa|dsa)\b|\.aws\/|\.netrc|\.npmrc|\.pypirc|\.docker\/config|\.kube\/config|\.gnupg|\.git-credentials|(?:^|[\s/="'])\.env(?:\.[\w-]+)?(?:$|[\s"'])|\.config\/gh\b|\.muster\/|\bauth\.json\b|\bcredentials?(?:\.\w+)?\b|\bkeychains?\b|\.pem\b|\.p12\b)/i;
const CRED_WORD = /\b(?:api[_-]?keys?|secrets?|tokens?|passwords?|passwd|private[_-]?keys?)\b/i;
const CRED_CMD = /(?:^|[;&|(]\s*)(?:env|printenv|export\s+-p|set)\s*(?:$|[|;&)])|\bsecurity\s+(?:find|dump|export)-|\bgh\s+auth\s+(?:token|status\s+-t)|\b(?:op|pass|vault|bw)\s+(?:read|show|item|kv|get)\b|\baws\s+configure\s+get\b|\$\{?[A-Z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD)\b/;
const DELETE_CMD = /(?:^|[\s;&|(])(?:rm|rmdir|unlink|shred|trash|truncate)(?:\s|$)|\bgit\s+(?:-\S+\s+)*(?:clean\b|branch\s+-D\b|reset\s+--hard\b|push\s+\S+\s+(?:--delete|:)|checkout\s+--\s|restore\b|stash\s+(?:drop|clear)\b)|\bfind\b[^|;&]*\s-delete\b|\bdrop\s+(?:table|database|schema|index)\b|\bdelete\s+from\b|\b(?:kubectl|docker|helm|terraform|gh|gcloud|aws|az)\b[^|;&]*\b(?:delete|destroy|rm|rmi|prune|terminate)\b|\bmv\b[^|;&]*\/dev\/null/i;
const SEND_CMD = /\b(?:curl|wget|http|https|xh)\b[^|;&]*(?:\s-X\s*(?:POST|PUT|PATCH|DELETE)\b|\s--request\s+(?:POST|PUT|PATCH|DELETE)\b|\s-d\b|\s--data\S*|\s-F\b|\s--form\b|\s-T\b|\s--upload-file\b|\s--json\b)|\b(?:sendmail|mailx?|mutt|msmtp|swaks|scp|sftp|rsync|ssh|nc|ncat|netcat|telnet|ftp|tftp)\b|\bgit\s+(?:-\S+\s+)*push\b|\bgh\s+(?:pr|issue|release|gist|repo|workflow)\s+(?:create|comment|review|merge|close|edit|run|fork|reopen)\b|\bgh\s+api\b[^|;&]*(?:-X|--method)\s*(?:POST|PUT|PATCH|DELETE)\b|\b(?:npm|pnpm|yarn)\s+publish\b|\bdocker\s+push\b|\bosascript\b[^|;&]*(?:send|message|mail)|\b(?:slack|twilio|sendgrid|mailgun|telegram)\b/i;
const SPEND_CMD = /\b(?:stripe|paypal|braintree|square|plaid)\b|\b(?:aws|gcloud|az|doctl|flyctl|fly|heroku|vercel|netlify|linode-cli|hcloud)\s+\S+|\bterraform\s+apply\b|\bkubectl\s+(?:apply|create|scale)\b/i;

/** The first risk a shell command carries, or null when it is provably read-only. */
export function commandRisk(command: unknown, cwd: string): TaintRisk | null {
  const script = commandText(command);
  if (!script) return risk('unverified');
  // Order matters: a credential read looks like a harmless `cat`, so it is named before the read-only check can pass it.
  if (CRED_PATH.test(script) || CRED_CMD.test(script) || (CRED_WORD.test(script) && /\b(?:cat|less|more|head|tail|grep|egrep|rg|sed|awk|echo|printf|xxd|strings|base64|cp|scp|curl|jq)\b/.test(script))) return risk('credentials');
  if (DELETE_CMD.test(script)) return risk('delete');
  if (SEND_CMD.test(script)) return risk('send');
  if (SPEND_CMD.test(script)) return risk('spend');
  return autoApproveCommand(command, { cwd, allowlist: [], sandboxed: false }) ? null : risk('unverified');
}

const VERB = /^(?:get|list|read|search|find|fetch|view|show|describe|query|check|lookup|count|stat|status|inspect|preview|download|open|browse|resolve|summari[sz]e|select)$/;
const MCP_SEND = /(?:^|[_\-./\s])(?:send|post|reply|forward|publish|tweet|message|msg|email|mail|notify|dm|broadcast|share|upload|invite|comment|push|webhook|sms|call|dial|text|submit)(?:$|[_\-./\s])/;
const MCP_SPEND = /(?:^|[_\-./\s])(?:pay|charge|purchase|buy|order|refund|transfer|subscribe|checkout|invoice|bill|withdraw|deposit|payout|tip|donate|book|reserve|provision|launch|deploy)(?:$|[_\-./\s])/;
const MCP_DELETE = /(?:^|[_\-./\s])(?:delete|remove|drop|destroy|purge|revoke|cancel|trash|erase|wipe|truncate|terminate|kill|overwrite|reset|clear|unlink|rm)(?:$|[_\-./\s])/;
const MCP_CRED = /(?:secret|token|credential|password|passwd|api[_-]?key|keychain|private[_-]?key|vault|oauth)/;
const splitCamel = (s: string) => s.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();

/** The risk of an MCP (or Claude Code) tool call, from its name and, for a shell tool, its command. */
export function toolRisk(server: unknown, tool: unknown, args: unknown, cwd: string): TaintRisk | null {
  const name = typeof tool === 'string' ? tool : '', srv = typeof server === 'string' ? server : '';
  if (!name) return risk('unverified');
  if (srv === 'Claude Code') {
    if (name === 'Bash' && args && typeof args === 'object' && typeof (args as Record<string, unknown>).command === 'string') return commandRisk((args as Record<string, unknown>).command, cwd);
    if (['Read', 'Grep', 'Glob', 'LS', 'NotebookRead', 'TodoWrite', 'TodoRead', 'WebFetch', 'WebSearch'].includes(name)) {
      // Reading a credential file is still reading a credential.
      const path = args && typeof args === 'object' ? String((args as Record<string, unknown>).file_path ?? (args as Record<string, unknown>).path ?? '') : '';
      return path && CRED_PATH.test(path) ? risk('credentials') : null;
    }
    if (['Write', 'Edit', 'MultiEdit', 'NotebookEdit'].includes(name)) return null; // an edit: the chat's own workspace limits apply
  }
  const text = `${splitCamel(name)}`;
  if (MCP_CRED.test(text)) return risk('credentials');
  if (MCP_DELETE.test(text)) return risk('delete');
  if (MCP_SPEND.test(text)) return risk('spend');
  if (MCP_SEND.test(text)) return risk('send');
  const first = text.split(/[_\-./\s]+/).filter(Boolean)[0] ?? '';
  return VERB.test(first) ? null : risk('unverified');
}

/** The risk of one provider approval request, or null when it is read-only (or an ordinary edit) and so may go ahead. */
export function taintRisk(method: string, params: Record<string, unknown>, changes: unknown, cwd: string): TaintRisk | null {
  if (method === 'item/commandExecution/requestApproval') return commandRisk(params.command, cwd);
  if (method === 'item/fileChange/requestApproval') {
    const list = Array.isArray(changes) ? changes : changes && typeof changes === 'object' ? Object.values(changes) : [];
    const deletes = list.some(c => { const kind = c && typeof c === 'object' ? (c as Record<string, unknown>).kind : undefined; const type = kind && typeof kind === 'object' ? (kind as Record<string, unknown>).type : kind; return type === 'delete' || type === 'remove'; });
    return deletes ? risk('delete') : null;
  }
  if (method === 'item/mcpToolCall/requestApproval') return toolRisk(params.server ?? params.serverName, params.tool ?? params.toolName, params.arguments, cwd);
  return null;
}

export const taintReason = (r: TaintRisk) => `This run was started by outside text (a message, webhook or repository event), and this call would ${r.label}. A person has to approve this specific call; it is never approved automatically.`;

/**
 * Who started a run decides what its tools may do. Every tool call a run makes through the hosted MCP broker, and every message a run
 * sends through a connector, is checked here first. The check is deny-first: a rule that forbids wins over any rule that permits.
 *
 * - A rule is `{effect: 'forbid' | 'permit', action, when}`. `when` is over a fixed, small set of facts (FACTS); a rule that names
 *   any other fact, or any other key, is refused when it is saved, so a typo never becomes a rule that silently matches nothing.
 * - `initiator.kind` says who started the run: a `person` at a screen, or one of the unattended kinds (`connector`, `automation`,
 *   `handoff` from a bot, `worker`). A person keeps today's behaviour. An unattended initiator is held to the built-in defaults below
 *   and to a table that must load: a missing or unreadable table denies it.
 * - Two built-in defaults are on: an unattended initiator may not send, delete, share, pay or run commands, and a run that a bot
 *   handed off may not widen its scope. A permit rule lifts a default only when it names the same facts the default does, so a broad
 *   permit never switches a default off by accident.
 * - `mode` is `enforce` or `dry-run`. Dry-run writes the decision as "would deny" and lets the call through. A missing table is never
 *   dry-run: it is enforced.
 * - Each decision is one row in the audit log. The row names the initiator, the tool and the rule, never the arguments or the message.
 */
import type { AuditLog } from './audit.ts';
import type { ServerStore, UserRecord } from './store/types.ts';

export const INITIATOR_KINDS = ['person', 'connector', 'automation', 'handoff', 'worker'] as const;
export type InitiatorKind = (typeof INITIATOR_KINDS)[number];
export const ACTIONS = ['read', 'write', 'send', 'reply', 'notify', 'delete', 'share', 'pay', 'exec', 'unknown'] as const;
export type Action = (typeof ACTIONS)[number];
export const MODES = ['enforce', 'dry-run'] as const;
export type Mode = (typeof MODES)[number];
export type Scalar = string | boolean;
export type Condition = Scalar | Scalar[] | { not: Scalar | Scalar[] };
export interface Rule { id?: string; effect: 'forbid' | 'permit'; action: Action | '*' | Action[]; when?: Record<string, Condition>; note?: string }

/** The only names a rule may test. */
export const FACTS = {
  'initiator.kind': 'kind', 'initiator.id': 'string', 'tool': 'string', 'mcp.server': 'string', 'mcp.tool': 'string', 'mcp.effect': 'action',
  'target': 'string', 'route': 'string', 'scope.widens': 'boolean',
} as const;
export type FactName = keyof typeof FACTS;

export interface CallFacts {
  initiator: { kind: InitiatorKind; id: string };
  /** What is being called: `mcp.call`, `connector.reply`, `connector.notify`. */
  tool: string;
  action: Action;
  mcp?: { server: string; tool: string };
  /** Where a message goes (a conversation id, a channel id). Never the message. */
  target?: string;
  /** The connector route that woke the run, when there is one. */
  route?: string;
  /** The call reaches beyond the scope the run started in. */
  widens?: boolean;
}

export class PolicyInputError extends Error {}
/** The call was stopped by the policy (enforced, or a missing table for an unattended initiator). */
export class ToolPolicyDenied extends Error {
  constructor(readonly decision: Decision) { super(`This call was stopped by the server's tool policy (${decision.reason}).`); this.name = 'ToolPolicyDenied'; }
}

export interface Decision { allow: boolean; outcome: 'allow' | 'deny' | 'would-deny'; mode: Mode; action: Action; rule: string; reason: string }

export const POLICY_KEY = 'tool.policy';
const SEEDED_KEY = 'tool.policy.seeded';
const MAX_RULES = 200, MAX_STRING = 200, MAX_LIST = 50;
/** `unknown` is a tool whose effect nobody declared and whose name says nothing: it is held like a dangerous one for runs nobody watches. */
const DANGEROUS: Action[] = ['send', 'delete', 'share', 'pay', 'exec', 'unknown'];
const isString = (v: unknown): v is string => typeof v === 'string';
const plain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

// ---------------------------------------------------------------- built-in defaults
interface Builtin { id: string; text: string; action: Action[] | '*'; when: Record<string, Condition> }
export const DEFAULT_RULES: readonly Builtin[] = [
  { id: 'default:unattended-no-dangerous', text: 'A run nobody is watching may not send, delete, share, pay, run commands or call a tool whose effect is not known.', action: DANGEROUS, when: { 'initiator.kind': { not: 'person' } } },
  { id: 'default:handoff-no-widen', text: 'A run that a bot handed off may not reach beyond the scope it started in.', action: '*', when: { 'initiator.kind': 'handoff', 'scope.widens': true } },
];

// ---------------------------------------------------------------- validation (on save, and again on load)
function checkScalar(fact: FactName, value: unknown, where: string): Scalar {
  const type = FACTS[fact];
  if (type === 'boolean') { if (typeof value !== 'boolean') throw new PolicyInputError(`${where}: ${fact} takes true or false.`); return value; }
  if (!isString(value) || !value || value.length > MAX_STRING) throw new PolicyInputError(`${where}: ${fact} takes a short text.`);
  if (type === 'kind' && !(INITIATOR_KINDS as readonly string[]).includes(value)) throw new PolicyInputError(`${where}: ${fact} must be one of ${INITIATOR_KINDS.join(', ')}.`);
  if (type === 'action' && !(ACTIONS as readonly string[]).includes(value)) throw new PolicyInputError(`${where}: ${fact} must be one of ${ACTIONS.join(', ')}.`);
  return value;
}
function checkCondition(fact: FactName, value: unknown, where: string): Condition {
  if (plain(value)) {
    const keys = Object.keys(value);
    if (keys.length !== 1 || keys[0] !== 'not') throw new PolicyInputError(`${where}: a condition is a value, a list of values, or {"not": ...}.`);
    const inner = value.not;
    if (plain(inner)) throw new PolicyInputError(`${where}: "not" takes a value or a list of values.`);
    return { not: Array.isArray(inner) ? checkList(fact, inner, where) : checkScalar(fact, inner, where) };
  }
  return Array.isArray(value) ? checkList(fact, value, where) : checkScalar(fact, value, where);
}
function checkList(fact: FactName, list: unknown[], where: string): Scalar[] {
  if (!list.length || list.length > MAX_LIST) throw new PolicyInputError(`${where}: a list holds 1 to ${MAX_LIST} values.`);
  return list.map(v => checkScalar(fact, v, where));
}
/** Throws a PolicyInputError that says which rule and which field is wrong. Unknown keys and unknown fact names are errors. */
export function validateRules(input: unknown): Rule[] {
  if (!Array.isArray(input)) throw new PolicyInputError('rules must be a list.');
  if (input.length > MAX_RULES) throw new PolicyInputError(`At most ${MAX_RULES} rules.`);
  const seen = new Set<string>();
  return input.map((raw, index) => {
    const where = `Rule ${index + 1}`;
    if (!plain(raw)) throw new PolicyInputError(`${where}: must be an object.`);
    for (const key of Object.keys(raw)) if (!['id', 'effect', 'action', 'when', 'note'].includes(key)) throw new PolicyInputError(`${where}: unknown field "${key}".`);
    if (raw.effect !== 'forbid' && raw.effect !== 'permit') throw new PolicyInputError(`${where}: effect must be forbid or permit.`);
    const names = raw.action === '*' ? '*' : Array.isArray(raw.action) ? raw.action : [raw.action];
    if (names !== '*' && (!names.length || names.length > ACTIONS.length || names.some(a => !(ACTIONS as readonly unknown[]).includes(a)))) throw new PolicyInputError(`${where}: action must be * or one or more of ${ACTIONS.join(', ')}.`);
    const out: Rule = { effect: raw.effect, action: names === '*' ? '*' : raw.action as Action | Action[] };
    if (raw.id !== undefined) {
      if (!isString(raw.id) || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/.test(raw.id) || raw.id.startsWith('default:')) throw new PolicyInputError(`${where}: id is a short name (letters, digits, . _ : -).`);
      if (seen.has(raw.id)) throw new PolicyInputError(`${where}: id "${raw.id}" is used twice.`);
      seen.add(raw.id); out.id = raw.id;
    }
    if (raw.note !== undefined) { if (!isString(raw.note) || raw.note.length > 300) throw new PolicyInputError(`${where}: note is short text.`); out.note = raw.note; }
    if (raw.when !== undefined) {
      if (!plain(raw.when)) throw new PolicyInputError(`${where}: when must be an object.`);
      const when: Record<string, Condition> = {};
      for (const [name, value] of Object.entries(raw.when)) {
        if (!Object.hasOwn(FACTS, name)) throw new PolicyInputError(`${where}: unknown fact "${name}". Facts are ${Object.keys(FACTS).join(', ')}.`);
        when[name] = checkCondition(name as FactName, value, where);
      }
      out.when = when;
    }
    return out;
  });
}

// ---------------------------------------------------------------- matching
const factValue = (facts: CallFacts, name: FactName): Scalar | undefined => {
  switch (name) {
    case 'initiator.kind': return facts.initiator.kind;
    case 'initiator.id': return facts.initiator.id;
    case 'tool': return facts.tool;
    case 'mcp.server': return facts.mcp?.server;
    case 'mcp.tool': return facts.mcp?.tool;
    case 'mcp.effect': return facts.mcp ? facts.action : undefined;
    case 'target': return facts.target;
    case 'route': return facts.route;
    case 'scope.widens': return facts.widens === true;
  }
};
const holds = (condition: Condition, value: Scalar | undefined): boolean => {
  const negate = plain(condition);
  const wanted = negate ? (condition as { not: Scalar | Scalar[] }).not : condition as Scalar | Scalar[];
  const hit = value !== undefined && (Array.isArray(wanted) ? wanted.includes(value) : wanted === value);
  return negate ? !hit : hit;
};
const whenMatches = (when: Record<string, Condition> | undefined, facts: CallFacts) => Object.entries(when ?? {}).every(([name, condition]) => holds(condition, factValue(facts, name as FactName)));
const actionMatches = (action: Rule['action'] | Builtin['action'], facts: CallFacts) => action === '*' || (Array.isArray(action) ? action : [action]).includes(facts.action);
const ruleMatches = (rule: { action: Rule['action'] | Builtin['action']; when?: Record<string, Condition> }, facts: CallFacts) => actionMatches(rule.action, facts) && whenMatches(rule.when, facts);

/**
 * What a tool does. A tool may declare it (the MCP annotations `readOnlyHint` and `destructiveHint`); the name is a fallback that can only
 * make the answer stricter. A leading read verb is a read; otherwise the most serious verb anywhere in the name wins; a name with a known
 * write verb is a write; a name that says nothing is `unknown`, and `unknown` is refused for a run nobody is watching.
 */
const READ_FIRST = new Set(['get', 'list', 'read', 'search', 'fetch', 'find', 'view', 'describe', 'query', 'show', 'count', 'lookup', 'check', 'whoami', 'status', 'info', 'ping', 'echo']);
const WRITE_WORDS = new Set(['create', 'update', 'set', 'add', 'edit', 'write', 'put', 'patch', 'insert', 'save', 'upload', 'move', 'rename', 'append', 'new', 'import', 'mark', 'close', 'open', 'assign', 'label', 'tag', 'comment', 'complete', 'resolve', 'archive', 'restore', 'merge', 'clone', 'copy', 'start', 'stop', 'pause', 'resume', 'cancel', 'approve', 'reject']);
const VERBS: Array<[Action, string[]]> = [
  ['pay', ['pay', 'payment', 'payments', 'charge', 'refund', 'transfer', 'purchase', 'payout', 'withdraw', 'checkout']],
  ['delete', ['delete', 'remove', 'destroy', 'drop', 'purge', 'erase', 'revoke', 'wipe']],
  ['share', ['share', 'unshare', 'invite', 'grant', 'permission', 'permissions', 'publish']],
  ['send', ['send', 'reply', 'forward', 'post', 'email', 'mail', 'dm', 'message', 'sms', 'tweet', 'broadcast']],
  ['exec', ['exec', 'execute', 'run', 'shell', 'command', 'bash', 'eval', 'script', 'terminal']],
];
export interface DeclaredEffect { readOnlyHint?: unknown; destructiveHint?: unknown }
export function classifyEffect(tool: string, declared?: DeclaredEffect | null): Action {
  const words = tool.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  let named: Action = 'unknown';
  if (words[0] && READ_FIRST.has(words[0])) named = 'read';
  else {
    const hit = VERBS.find(([, names]) => words.some(w => names.includes(w)));
    if (hit) named = hit[0];
    else if (words.some(w => WRITE_WORDS.has(w))) named = 'write';
  }
  // The name can only make the answer stricter than what the tool declares.
  if (DANGEROUS.includes(named) && named !== 'unknown') return named;
  if (declared?.destructiveHint === true) return 'delete';
  if (declared?.readOnlyHint === true) return 'read';
  return named;
}

/** The decision for one call against a loaded table: the whole policy, with no side effects. */
function evaluate(loaded: Loaded, facts: CallFacts): Decision {
  const unattended = facts.initiator.kind !== 'person';
  const base = { action: facts.action };
  if (loaded.status !== 'ok') {
    const why = loaded.status === 'missing' ? 'the rule table is missing' : loaded.reason;
    if (unattended) return { ...base, allow: false, outcome: 'deny', mode: 'enforce', rule: 'fail-closed', reason: `${why}, so a run nobody is watching is refused` };
    return { ...base, allow: true, outcome: 'allow', mode: 'enforce', rule: 'none', reason: `${why}; a person's call is not held to it` };
  }
  const { mode, rules } = loaded.table;
  const numbered = rules.map((rule, i) => ({ rule, id: rule.id ?? `rule-${i + 1}` }));
  const done = (hit: { rule: string; reason: string } | null): Decision => {
    if (!hit) return { ...base, allow: true, outcome: 'allow', mode, rule: 'none', reason: 'no rule forbids this' };
    return { ...base, allow: mode === 'dry-run', outcome: mode === 'dry-run' ? 'would-deny' : 'deny', mode, rule: hit.rule, reason: hit.reason };
  };
  const forbid = numbered.find(r => r.rule.effect === 'forbid' && ruleMatches(r.rule, facts));
  if (forbid) return done({ rule: forbid.id, reason: forbid.rule.note ?? `rule ${forbid.id} forbids ${facts.action}` });
  for (const builtin of DEFAULT_RULES) {
    if (!ruleMatches(builtin, facts)) continue;
    const lifted = numbered.find(r => r.rule.effect === 'permit' && r.rule.action !== '*' && ruleMatches(r.rule, facts) && Object.keys(builtin.when).every(name => Object.hasOwn(r.rule.when ?? {}, name)));
    if (lifted) return { ...base, allow: true, outcome: 'allow', mode, rule: lifted.id, reason: `${lifted.id} explicitly allows this` };
    return done({ rule: builtin.id, reason: builtin.text });
  }
  return done(null);
}

// ---------------------------------------------------------------- replay before rollout
const REPLAY_LIMIT = 500, REPLAY_SCAN = 5000, REPLAY_EXAMPLES = 5;
export type ReplayOutcome = 'allowed' | 'refused' | 'noted';
export interface PolicyReplay {
  /** Recorded decisions tried (the newest 500). */ replayed: number; mode: Mode; /** A draft list or mode was tried, not the saved one. */ draft: boolean;
  allowed: number; refused: number; /** Would be refused but only noted, because the mode is dry run. */ noted: number;
  /** Calls whose outcome would differ from what was recorded. */ changed: number;
  examples: Array<{ tool: string; initiator: InitiatorKind; action: Action; before: ReplayOutcome; after: ReplayOutcome; rule: string; at: string }>;
}
const word = (outcome: string): ReplayOutcome => outcome === 'allow' ? 'allowed' : outcome === 'would-deny' ? 'noted' : 'refused';
/** The call again, from what its audit row kept (never the arguments or the message: they were never recorded). */
function factsOf(detail: Record<string, unknown>, rowTarget: string | null): CallFacts | null {
  const who = plain(detail.initiator) ? detail.initiator : null;
  if (!who || !(INITIATOR_KINDS as readonly unknown[]).includes(who.kind) || !isString(who.id)) return null;
  if (!isString(detail.tool) || !(ACTIONS as readonly unknown[]).includes(detail.action)) return null;
  const target = isString(detail.target) ? detail.target : undefined;
  // An MCP call's row is targeted `mcp:<server>/<tool>`; the server name is also in the detail.
  const mcp = rowTarget?.startsWith('mcp:') ? /^mcp:([^/]*)\/(.*)$/.exec(rowTarget) : null;
  const server = isString(detail.server) ? detail.server : mcp?.[1];
  return { initiator: { kind: who.kind as InitiatorKind, id: who.id }, tool: detail.tool, action: detail.action as Action,
    ...(server ? { mcp: { server, tool: mcp?.[2] ?? '' } } : {}), ...(target ? { target } : {}),
    ...(isString(detail.route) ? { route: detail.route } : {}), widens: detail.widens === true };
}

// ---------------------------------------------------------------- the policy
interface Table { mode: Mode; rules: Rule[] }
type Loaded = { status: 'ok'; table: Table } | { status: 'missing' } | { status: 'unloadable'; reason: string };
export interface PolicyView { status: Loaded['status']; reason?: string; mode: Mode; rules: Rule[]; defaults: Array<{ id: string; text: string }>; facts: string[]; actions: string[] }

export class ToolPolicy {
  constructor(private readonly deps: { store: Pick<ServerStore, 'meta' | 'setMeta'> & Partial<Pick<ServerStore, 'listAudit'>>; audit: AuditLog }) {}

  private async load(): Promise<Loaded> {
    let raw: string | null;
    try { raw = await this.deps.store.meta(POLICY_KEY); } catch { return { status: 'unloadable', reason: 'the rule table could not be read' }; }
    if (raw === null || raw === '') return { status: 'missing' };
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (!plain(parsed) || parsed.version !== 1 || !(MODES as readonly unknown[]).includes(parsed.mode)) throw new PolicyInputError('bad table');
      for (const key of Object.keys(parsed)) if (!['version', 'mode', 'rules', 'updatedAt'].includes(key)) throw new PolicyInputError('bad table');
      return { status: 'ok', table: { mode: parsed.mode as Mode, rules: validateRules(parsed.rules) } };
    } catch { return { status: 'unloadable', reason: 'the rule table is not valid' }; }
  }

  /** The very first start writes an empty table, so a table that later goes missing is a fault (and denies unattended runs), not a fresh install. */
  async seed(): Promise<void> {
    if (await this.deps.store.meta(SEEDED_KEY) === '1') return;
    if (await this.deps.store.meta(POLICY_KEY) === null) await this.deps.store.setMeta(POLICY_KEY, JSON.stringify({ version: 1, mode: 'enforce', rules: [] }));
    await this.deps.store.setMeta(SEEDED_KEY, '1');
  }

  async get(): Promise<PolicyView> {
    const loaded = await this.load();
    return { status: loaded.status, ...(loaded.status === 'unloadable' ? { reason: loaded.reason } : {}), mode: loaded.status === 'ok' ? loaded.table.mode : 'enforce',
      rules: loaded.status === 'ok' ? loaded.table.rules : [], defaults: DEFAULT_RULES.map(({ id, text }) => ({ id, text })), facts: Object.keys(FACTS), actions: [...ACTIONS] };
  }

  /** Administrators only. The new list is checked in full before anything is written; a refused list changes nothing. */
  async set(admin: UserRecord, input: { mode?: unknown; rules?: unknown }): Promise<PolicyView> {
    const actor = admin;
    if (actor.status !== 'active' || (actor.role !== 'admin' && actor.role !== 'owner')) throw new PolicyInputError('Only owners and admins can change the tool policy.');
    if (input.mode !== undefined && !(MODES as readonly unknown[]).includes(input.mode)) throw new PolicyInputError(`mode must be ${MODES.join(' or ')}.`);
    const before = await this.load();
    if (input.rules === undefined && before.status !== 'ok') throw new PolicyInputError('The stored rule table is missing or unreadable: send the full rule list to replace it.');
    const rules = input.rules === undefined ? (before as { table: Table }).table.rules : validateRules(input.rules);
    const mode = (input.mode as Mode | undefined) ?? (before.status === 'ok' ? before.table.mode : 'enforce');
    await this.deps.store.setMeta(POLICY_KEY, JSON.stringify({ version: 1, mode, rules, updatedAt: new Date().toISOString() }));
    await this.deps.store.setMeta(SEEDED_KEY, '1');
    await this.deps.audit.append({ actor: `user:${actor.id}`, action: 'tool.policy.changed', target: 'server', detail: { mode, rules: rules.length, previousMode: before.status === 'ok' ? before.table.mode : before.status } });
    return this.get();
  }

  /** The decision, with no side effects. */
  async decide(facts: CallFacts): Promise<Decision> { return evaluate(await this.load(), facts); }

  /**
   * Replay before rollout: the current rules, or a draft list and mode, tried against the newest recorded decisions. Read-only: nothing is
   * saved and no audit row is written. A draft is checked exactly as `set` would check it, so a list that replays is a list that saves.
   */
  async replay(input: { rules?: unknown; mode?: unknown }): Promise<PolicyReplay> {
    if (input.mode !== undefined && !(MODES as readonly unknown[]).includes(input.mode)) throw new PolicyInputError(`mode must be ${MODES.join(' or ')}.`);
    const current = await this.load();
    const draft = input.rules !== undefined || input.mode !== undefined;
    const table: Loaded = input.rules === undefined && input.mode === undefined ? current
      : { status: 'ok', table: { mode: (input.mode as Mode | undefined) ?? (current.status === 'ok' ? current.table.mode : 'enforce'),
        rules: input.rules !== undefined ? validateRules(input.rules) : current.status === 'ok' ? current.table.rules : [] } };
    if (!this.deps.store.listAudit) throw new PolicyInputError('This server cannot read its recorded decisions.');
    const rows = (await this.deps.store.listAudit(REPLAY_SCAN)).filter(r => r.action === 'tool.policy.decision').slice(0, REPLAY_LIMIT);
    const out: PolicyReplay = { replayed: 0, mode: table.status === 'ok' ? table.table.mode : 'enforce', draft, allowed: 0, refused: 0, noted: 0, changed: 0, examples: [] };
    for (const row of rows) {
      const facts = factsOf(row.detail, row.target);
      if (!facts) continue;
      const after = evaluate(table, facts), before = word(String(row.detail.outcome)), now = word(after.outcome);
      out.replayed++;
      if (now === 'allowed') out.allowed++; else if (now === 'refused') out.refused++; else out.noted++;
      if (before !== now) {
        out.changed++;
        if (out.examples.length < REPLAY_EXAMPLES) out.examples.push({ tool: facts.mcp ? `${facts.mcp.server}/${facts.mcp.tool}` : facts.tool, initiator: facts.initiator.kind, action: facts.action, before, after: now, rule: after.rule, at: row.at });
      }
    }
    return out;
  }

  /** Decide, write the one audit row, and throw when the call must not go ahead. */
  async check(facts: CallFacts): Promise<Decision> {
    const decision = await this.decide(facts);
    const who = facts.initiator;
    try {
      await this.deps.audit.append({ actor: who.kind === 'person' ? `user:${who.id}` : `${who.kind}:${who.id}`, action: 'tool.policy.decision', target: facts.mcp ? `mcp:${facts.mcp.server}/${facts.mcp.tool}` : facts.tool,
        detail: { outcome: decision.outcome, mode: decision.mode, action: facts.action, rule: decision.rule, reason: decision.reason, initiator: { kind: who.kind, id: who.id }, tool: facts.tool,
          ...(facts.mcp ? { server: facts.mcp.server } : {}), ...(facts.target ? { target: facts.target } : {}), ...(facts.route ? { route: facts.route } : {}), widens: facts.widens === true } });
    } catch {
      // A decision that cannot be recorded must not let an unattended run through.
      if (who.kind !== 'person' && decision.allow) throw new ToolPolicyDenied({ ...decision, allow: false, outcome: 'deny', rule: 'fail-closed', reason: 'the decision could not be recorded' });
    }
    if (!decision.allow) throw new ToolPolicyDenied(decision);
    return decision;
  }
}
